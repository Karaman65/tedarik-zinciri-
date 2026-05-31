/**
 * IoT Sensor Event Ingest Routes
 * Görev 3 — Sensor events → ScyllaDB + Redis dedup + Alert check
 */
const express = require('express');
const router = express.Router();
const cassandra = require('cassandra-driver');
const scyllaDb = require('../db/scylla');
const redisDb = require('../db/redis');
const neo4j = require('../db/neo4j');
const { deviceAuth, authRequired } = require('../middleware/auth');
const { validateRequired, validateTemperature, validateHumidity, validateCoordinates } = require('../middleware/validation');

function buildDedupKey({ sensor_id, shipment_id, temperature, humidity, gps_lat, gps_lng, timestamp, eventTime }) {
  if (timestamp) {
    return `dedup:${sensor_id}:${eventTime.getTime()}`;
  }

  const receivedSecond = Math.floor(eventTime.getTime() / 1000);
  return [
    'dedup',
    sensor_id,
    shipment_id,
    receivedSecond,
    temperature,
    humidity ?? 0,
    gps_lat ?? 0,
    gps_lng ?? 0,
  ].join(':');
}

// ==================== SINGLE EVENT INGEST ====================

router.post('/sensors/event', deviceAuth, async (req, res) => {
  try {
    const { sensor_id, shipment_id, temperature, humidity, gps_lat, gps_lng, battery, timestamp } = req.body;

    const check = validateRequired(req.body, ['sensor_id', 'shipment_id', 'temperature']);
    if (!check.valid) return res.status(400).json({ error: check.error });

    if (!validateTemperature(temperature)) {
      return res.status(400).json({ error: 'Invalid temperature value (-100 to 100)' });
    }

    const eventTime = timestamp ? new Date(timestamp) : new Date();
    const day = eventTime.toISOString().split('T')[0];
    const eventId = cassandra.types.TimeUuid.now();

    // Redis dedup check
    const redis = await redisDb.getClient();
    const dedupKey = buildDedupKey({ sensor_id, shipment_id, temperature, humidity, gps_lat, gps_lng, timestamp, eventTime });
    const isNew = await redis.set(dedupKey, '1', { NX: true, EX: 60 });

    if (!isNew) {
      return res.status(200).json({ message: 'Duplicate event ignored', duplicate: true });
    }

    const client = scyllaDb.getClient();

    // Parallel writes to 3 ScyllaDB tables
    const promises = [
      // 1. sensor_events_by_shipment
      client.execute(
        `INSERT INTO sensor_events_by_shipment
         (shipment_id, day, event_time, event_id, sensor_id, temperature, humidity, gps_lat, gps_lng, battery)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [shipment_id, day, eventTime, eventId, sensor_id,
         temperature, humidity || 0, gps_lat || 0, gps_lng || 0, battery || 100],
        { prepare: true }
      ),
      // 2. sensor_events_by_sensor
      client.execute(
        `INSERT INTO sensor_events_by_sensor
         (sensor_id, day, event_time, event_id, shipment_id, temperature, humidity, gps_lat, gps_lng)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [sensor_id, day, eventTime, eventId, shipment_id,
         temperature, humidity || 0, gps_lat || 0, gps_lng || 0],
        { prepare: true }
      ),
      // 3. shipment_locations (if GPS provided)
      (gps_lat && gps_lng) ?
        client.execute(
          `INSERT INTO shipment_locations
           (shipment_id, event_time, gps_lat, gps_lng, speed_kmh)
           VALUES (?, ?, ?, ?, ?)`,
          [shipment_id, eventTime, gps_lat, gps_lng, 0],
          { prepare: true }
        ) : Promise.resolve(),
      // 4. Update counter table
      client.execute(
        `UPDATE shipment_daily_stats SET event_count = event_count + 1 WHERE shipment_id = ? AND day = ?`,
        [shipment_id, day],
        { prepare: true }
      ),
    ];

    await Promise.all(promises);

    // Update last reading in Redis
    await redis.hSet(`sensor:${sensor_id}:last`, {
      temperature: temperature.toString(),
      humidity: (humidity || 0).toString(),
      gps_lat: (gps_lat || 0).toString(),
      gps_lng: (gps_lng || 0).toString(),
      battery: (battery || 100).toString(),
      timestamp: eventTime.toISOString(),
      shipment_id,
    });

    // Alert evaluation inline (fast path)
    await evaluateAlertInline(redis, client, sensor_id, shipment_id, temperature, humidity, eventTime);

    res.status(201).json({ message: 'Event ingested', event_id: eventId.toString() });
  } catch (err) {
    console.error('Sensor event error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ==================== BULK EVENT INGEST ====================

router.post('/sensors/events/bulk', deviceAuth, async (req, res) => {
  try {
    const { events } = req.body;
    if (!Array.isArray(events) || events.length === 0) {
      return res.status(400).json({ error: 'Events array required' });
    }

    const redis = await redisDb.getClient();
    const client = scyllaDb.getClient();

    let ingested = 0;
    let duplicates = 0;
    const batchQueries = [];

    for (const evt of events) {
      const { sensor_id, shipment_id, temperature, humidity, gps_lat, gps_lng, battery, timestamp } = evt;

      if (!sensor_id || !shipment_id || temperature === undefined) {
        continue;
      }

      const eventTime = timestamp ? new Date(timestamp) : new Date();
      const day = eventTime.toISOString().split('T')[0];
      const eventId = cassandra.types.TimeUuid.now();

      // Dedup
      const dedupKey = buildDedupKey({ sensor_id, shipment_id, temperature, humidity, gps_lat, gps_lng, timestamp, eventTime });
      const isNew = await redis.set(dedupKey, '1', { NX: true, EX: 60 });
      if (!isNew) { duplicates++; continue; }

      batchQueries.push({
        query: `INSERT INTO sensor_events_by_shipment
                (shipment_id, day, event_time, event_id, sensor_id, temperature, humidity, gps_lat, gps_lng, battery)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [shipment_id, day, eventTime, eventId, sensor_id,
                 temperature, humidity || 0, gps_lat || 0, gps_lng || 0, battery || 100],
      });

      batchQueries.push({
        query: `INSERT INTO sensor_events_by_sensor
                (sensor_id, day, event_time, event_id, shipment_id, temperature, humidity, gps_lat, gps_lng)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [sensor_id, day, eventTime, eventId, shipment_id,
                 temperature, humidity || 0, gps_lat || 0, gps_lng || 0],
      });

      if (gps_lat && gps_lng) {
        batchQueries.push({
          query: `INSERT INTO shipment_locations (shipment_id, event_time, gps_lat, gps_lng, speed_kmh) VALUES (?, ?, ?, ?, ?)`,
          params: [shipment_id, eventTime, gps_lat, gps_lng, 0],
        });
      }

      // Update Redis last reading
      await redis.hSet(`sensor:${sensor_id}:last`, {
        temperature: temperature.toString(),
        humidity: (humidity || 0).toString(),
        timestamp: eventTime.toISOString(),
        shipment_id,
      });

      ingested++;
    }

    // Execute batch writes
    if (batchQueries.length > 0) {
      // ScyllaDB batch is limited to ~100 statements, so chunk
      const chunkSize = 60;
      for (let i = 0; i < batchQueries.length; i += chunkSize) {
        const chunk = batchQueries.slice(i, i + chunkSize);
        await client.batch(chunk, { prepare: true, logged: false });
      }
    }

    res.status(201).json({ message: 'Bulk ingest complete', ingested, duplicates, total: events.length });
  } catch (err) {
    console.error('Bulk ingest error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ==================== GET SENSOR DATA ====================

router.get('/sensors/:sensor_id/readings', authRequired, async (req, res) => {
  try {
    const { sensor_id } = req.params;
    const day = req.query.day || new Date().toISOString().split('T')[0];
    const limit = parseInt(req.query.limit) || 100;

    const client = scyllaDb.getClient();
    const result = await client.execute(
      `SELECT * FROM sensor_events_by_sensor WHERE sensor_id = ? AND day = ? LIMIT ?`,
      [sensor_id, day, limit],
      { prepare: true }
    );

    res.json({ sensor_id, day, readings: result.rows, total: result.rows.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/sensors/:sensor_id/last', async (req, res) => {
  try {
    const redis = await redisDb.getClient();
    const last = await redis.hGetAll(`sensor:${req.params.sensor_id}:last`);
    if (!last || Object.keys(last).length === 0) {
      return res.status(404).json({ error: 'No readings found' });
    }
    res.json({ sensor_id: req.params.sensor_id, ...last });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== INLINE ALERT EVALUATION ====================

async function evaluateAlertInline(redis, scyllaClient, sensorId, shipmentId, temperature, humidity, eventTime) {
  try {
    // Get shipment thresholds from Redis cache or Neo4j
    let shipmentData = await redis.hGetAll(`shipment:${shipmentId}:thresholds`);

    if (!shipmentData || Object.keys(shipmentData).length === 0) {
      // Fetch from Neo4j
      const neo4jResult = await neo4j.runQuery(
        `MATCH (s:Shipment {shipment_id: $shipmentId})
         RETURN s.required_temp_max AS temp_max, s.required_temp_min AS temp_min,
                s.required_humidity_max AS hum_max, s.status AS status`,
        { shipmentId }
      );

      if (neo4jResult.length > 0) {
        const r = neo4jResult[0];
        shipmentData = {
          temp_max: (r.get('temp_max') ?? 4).toString(),
          temp_min: (r.get('temp_min') ?? -18).toString(),
          hum_max: (r.get('hum_max') ?? 60).toString(),
          status: r.get('status') || 'in_transit',
        };
        await redis.hSet(`shipment:${shipmentId}:thresholds`, shipmentData);
        await redis.expire(`shipment:${shipmentId}:thresholds`, 300);
      } else {
        return; // No shipment found
      }
    }

    const tempMax = parseFloat(shipmentData.temp_max);
    const humMax = parseFloat(shipmentData.hum_max);

    let violations = [];

    // Temperature violation
    if (temperature > tempMax) {
      violations.push({
        type: 'temp_exceed',
        threshold: tempMax,
        actual: temperature,
      });
    }

    // Humidity violation
    if (humidity && humidity > humMax) {
      violations.push({
        type: 'humidity_exceed',
        threshold: humMax,
        actual: humidity,
      });
    }

    // Process violations
    for (const v of violations) {
      const violationId = cassandra.types.TimeUuid.now();

      // Insert violation into ScyllaDB
      await scyllaClient.execute(
        `INSERT INTO violation_events
         (shipment_id, violation_time, violation_id, violation_type, threshold, actual_value, duration_seconds, sensor_id, resolved)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [shipmentId, eventTime, violationId, v.type, v.threshold, v.actual, 0, sensorId, false],
        { prepare: true }
      );

      // Update violation counter
      const day = eventTime.toISOString().split('T')[0];
      await scyllaClient.execute(
        `UPDATE shipment_daily_stats SET violation_count = violation_count + 1 WHERE shipment_id = ? AND day = ?`,
        [shipmentId, day],
        { prepare: true }
      );

      // Mark shipment as compromised in Neo4j
      await neo4j.runWrite(
        `MATCH (s:Shipment {shipment_id: $shipmentId}) SET s.status = 'compromised'`,
        { shipmentId }
      );

      // Publish alert via Redis Pub/Sub
      const alertPayload = JSON.stringify({
        shipment_id: shipmentId,
        sensor_id: sensorId,
        violation_type: v.type,
        threshold: v.threshold,
        actual_value: v.actual,
        timestamp: eventTime.toISOString(),
      });

      await redis.publish('alert:coldchain', alertPayload);

      // Add to active alerts set
      await redis.sAdd('alerts:active', `${shipmentId}:${v.type}:${eventTime.getTime()}`);

      // Store alert detail
      await redis.set(
        `alert:detail:${shipmentId}:${v.type}:${eventTime.getTime()}`,
        alertPayload,
        { EX: 86400 }
      );

      console.log(`🚨 ALERT: ${v.type} on shipment ${shipmentId} — ${v.actual}°C > ${v.threshold}°C`);
    }
  } catch (err) {
    console.error('Alert evaluation error:', err);
  }
}

module.exports = router;
