/**
 * Alert Worker — Cold Chain Monitoring Background Service
 * Subscribes to Redis Pub/Sub and processes alerts
 * Performs periodic threshold checks on active shipments
 */
require('dotenv').config();

const { createClient } = require('redis');
const neo4j = require('neo4j-driver');
const cassandra = require('cassandra-driver');

// ==================== CONNECTIONS ====================

const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379';
const neo4jUri = process.env.NEO4J_URI || 'bolt://localhost:7687';
const neo4jUser = process.env.NEO4J_USER || 'neo4j';
const neo4jPass = process.env.NEO4J_PASSWORD || 'tedarik_zinciri_2025';

let redisClient, redisSub, neo4jDriver, scyllaClient;

async function connect() {
  // Redis
  redisClient = createClient({ url: redisUrl });
  redisClient.on('error', err => console.error('Redis error:', err));
  await redisClient.connect();

  redisSub = createClient({ url: redisUrl });
  redisSub.on('error', err => console.error('Redis sub error:', err));
  await redisSub.connect();

  // Neo4j
  neo4jDriver = neo4j.driver(neo4jUri, neo4j.auth.basic(neo4jUser, neo4jPass));

  // ScyllaDB
  scyllaClient = new cassandra.Client({
    contactPoints: (process.env.SCYLLA_HOSTS || 'localhost').split(','),
    localDataCenter: process.env.SCYLLA_DATACENTER || 'datacenter1',
    keyspace: process.env.SCYLLA_KEYSPACE || 'iot',
    queryOptions: { prepare: true },
  });
  await scyllaClient.connect();

  console.log('✅ Alert Worker — All connections established');
}

// ==================== ALERT SUBSCRIBER ====================

async function subscribeToAlerts() {
  await redisSub.subscribe('alert:coldchain', async (message) => {
    try {
      const alert = JSON.parse(message);
      console.log(`🚨 [ALERT] ${alert.violation_type} — Shipment: ${alert.shipment_id} — Actual: ${alert.actual_value}°C > Threshold: ${alert.threshold}°C`);

      // Log to console (in production: send SMS, email, push notification)
      await processAlert(alert);
    } catch (err) {
      console.error('Alert processing error:', err);
    }
  });

  console.log('📡 Subscribed to alert:coldchain channel');
}

async function processAlert(alert) {
  // In production: send SMS, email, push notification
  // Here we log and maintain statistics

  // Update Redis statistics
  const today = new Date().toISOString().split('T')[0];
  await redisClient.incr(`stats:alerts:${today}`);
  await redisClient.expire(`stats:alerts:${today}`, 7 * 86400); // 7 days

  // Track per-shipment alert count
  await redisClient.incr(`stats:alerts:shipment:${alert.shipment_id}`);

  console.log(`  📨 Mock SMS sent to driver and dispatcher for shipment ${alert.shipment_id}`);
  console.log(`  📧 Mock email sent to quality manager`);
}

// ==================== PERIODIC CHECK ====================

async function periodicCheck() {
  const checkInterval = (parseInt(process.env.ALERT_CHECK_INTERVAL_SEC) || 10) * 1000;

  setInterval(async () => {
    try {
      // Check for GPS offline shipments
      const session = neo4jDriver.session({ defaultAccessMode: neo4j.session.READ });
      try {
        const result = await session.run(
          `MATCH (s:Shipment {status: 'in_transit'})
           RETURN s.shipment_id AS sid, s.sensor_id AS sensor_id`
        );

        for (const record of result.records) {
          const sensorId = record.get('sensor_id');
          const shipmentId = record.get('sid');

          if (!sensorId) continue;

          // Check last reading time
          const lastReading = await redisClient.hGet(`sensor:${sensorId}:last`, 'timestamp');
          if (lastReading) {
            const lastTime = new Date(lastReading).getTime();
            const now = Date.now();
            const offlineSec = (now - lastTime) / 1000;

            const gpsTimeout = parseInt(process.env.ALERT_GPS_OFFLINE_SEC) || 600;

            if (offlineSec > gpsTimeout) {
              console.log(`⚠️ GPS offline: Sensor ${sensorId} (Shipment ${shipmentId}) — ${Math.floor(offlineSec)}s offline`);

              // Create violation
              const violationTime = new Date();
              await scyllaClient.execute(
                `INSERT INTO violation_events (shipment_id, violation_time, violation_id, violation_type, threshold, actual_value, duration_seconds, sensor_id, resolved)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [shipmentId, violationTime, cassandra.types.TimeUuid.now(), 'gps_offline', gpsTimeout, offlineSec, Math.floor(offlineSec), sensorId, false]
              );

              // Publish alert
              await redisClient.publish('alert:coldchain', JSON.stringify({
                shipment_id: shipmentId,
                sensor_id: sensorId,
                violation_type: 'gps_offline',
                threshold: gpsTimeout,
                actual_value: Math.floor(offlineSec),
                timestamp: violationTime.toISOString(),
              }));

              await redisClient.sAdd('alerts:active', `${shipmentId}:gps_offline:${violationTime.getTime()}`);
            }
          }
        }
      } finally {
        await session.close();
      }
    } catch (err) {
      console.error('Periodic check error:', err);
    }
  }, checkInterval);

  console.log(`⏱️ Periodic check running every ${checkInterval / 1000}s`);
}

// ==================== STARTUP ====================

async function start() {
  console.log('🔔 Starting Alert Worker...');

  await connect();
  await subscribeToAlerts();
  await periodicCheck();

  console.log('✅ Alert Worker running and monitoring cold chain\n');

  // Graceful shutdown
  const shutdown = async () => {
    console.log('\n⚡ Alert Worker shutting down...');
    try {
      await redisSub.unsubscribe('alert:coldchain');
      await redisClient.quit();
      await redisSub.quit();
      await neo4jDriver.close();
      await scyllaClient.shutdown();
    } catch {}
    process.exit(0);
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

start().catch(err => {
  console.error('Alert Worker failed to start:', err);
  process.exit(1);
});
