/**
 * Shipment Map Playback & Analytics Routes
 * Görev 7 — GPS track, temperature chart, aggregation
 */
const express = require('express');
const router = express.Router();
const scyllaDb = require('../db/scylla');
const { authRequired } = require('../middleware/auth');

// ==================== GPS TRACK ====================

router.get('/shipments/:id/track', authRequired, async (req, res) => {
  try {
    const { id } = req.params;
    const { from, to, limit } = req.query;
    const client = scyllaDb.getClient();

    let query = `SELECT * FROM shipment_locations WHERE shipment_id = ?`;
    const params = [id];

    if (from && to) {
      query += ` AND event_time >= ? AND event_time <= ?`;
      params.push(new Date(from), new Date(to));
    }

    query += ` ORDER BY event_time ASC LIMIT ?`;
    params.push(parseInt(limit) || 1000);

    const result = await client.execute(query, params, { prepare: true });

    const points = result.rows.map(r => ({
      time: r.event_time.toISOString(),
      lat: r.gps_lat,
      lng: r.gps_lng,
      speed: r.speed_kmh || 0,
    }));

    // Reverse since the table is DESC but we want ASC
    if (!(from && to)) points.reverse();

    res.json({
      shipment_id: id,
      points,
      total: points.length,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== METRIC CHART ====================

router.get('/shipments/:id/chart', authRequired, async (req, res) => {
  try {
    const { id } = req.params;
    const metric = req.query.metric || 'temperature';
    const interval = req.query.interval || '5min';
    const day = req.query.day || new Date().toISOString().split('T')[0];

    const client = scyllaDb.getClient();

    // Get raw events for the day
    const result = await client.execute(
      `SELECT event_time, temperature, humidity FROM sensor_events_by_shipment
       WHERE shipment_id = ? AND day = ? ORDER BY event_time ASC`,
      [id, day],
      { prepare: true }
    );

    if (result.rows.length === 0) {
      // Try all days
      const allDays = [];
      const startDate = new Date();
      for (let i = 0; i < 30; i++) {
        const d = new Date(startDate);
        d.setDate(d.getDate() - i);
        allDays.push(d.toISOString().split('T')[0]);
      }

      let allRows = [];
      for (const d of allDays) {
        const r = await client.execute(
          `SELECT event_time, temperature, humidity FROM sensor_events_by_shipment
           WHERE shipment_id = ? AND day = ? ORDER BY event_time ASC`,
          [id, d],
          { prepare: true }
        );
        allRows.push(...r.rows);
      }

      if (allRows.length === 0) {
        return res.json({ shipment_id: id, metric, interval, data: [] });
      }

      // Use first day with data
      allRows.sort((a, b) => a.event_time - b.event_time);
      return res.json({
        shipment_id: id,
        metric,
        interval,
        data: aggregateByInterval(allRows, metric, interval),
      });
    }

    const rows = result.rows;
    rows.sort((a, b) => a.event_time - b.event_time);
    const data = aggregateByInterval(rows, metric, interval);

    res.json({ shipment_id: id, metric, interval, day, data });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

function aggregateByInterval(rows, metric, interval) {
  const intervalMs = parseInterval(interval);
  const buckets = new Map();

  for (const row of rows) {
    const ts = new Date(row.event_time).getTime();
    const bucketKey = Math.floor(ts / intervalMs) * intervalMs;
    const value = metric === 'humidity' ? row.humidity : row.temperature;

    if (!buckets.has(bucketKey)) {
      buckets.set(bucketKey, { values: [], time: new Date(bucketKey).toISOString() });
    }
    if (value !== null && value !== undefined) {
      buckets.get(bucketKey).values.push(value);
    }
  }

  return Array.from(buckets.values()).map(b => ({
    time: b.time,
    min: b.values.length > 0 ? Number(Math.min(...b.values).toFixed(2)) : null,
    max: b.values.length > 0 ? Number(Math.max(...b.values).toFixed(2)) : null,
    avg: b.values.length > 0 ? Number((b.values.reduce((a, v) => a + v, 0) / b.values.length).toFixed(2)) : null,
    count: b.values.length,
  }));
}

function parseInterval(interval) {
  const match = interval.match(/^(\d+)(s|sec|min|h|hour|d|day)$/);
  if (!match) return 5 * 60 * 1000; // default 5 min

  const value = parseInt(match[1]);
  const unit = match[2];

  switch (unit) {
    case 's': case 'sec': return value * 1000;
    case 'min': return value * 60 * 1000;
    case 'h': case 'hour': return value * 60 * 60 * 1000;
    case 'd': case 'day': return value * 24 * 60 * 60 * 1000;
    default: return 5 * 60 * 1000;
  }
}

module.exports = router;
