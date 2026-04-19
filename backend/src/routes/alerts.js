/**
 * Alert Routes — Cold Chain Alert Engine
 * Görev 4 — Threshold rules, alarm, Pub/Sub, SSE
 */
const express = require('express');
const router = express.Router();
const scyllaDb = require('../db/scylla');
const redisDb = require('../db/redis');
const neo4j = require('../db/neo4j');
const { authRequired } = require('../middleware/auth');

// ==================== ACTIVE ALERTS ====================

router.get('/alerts/active', authRequired, async (req, res) => {
  try {
    const redis = await redisDb.getClient();
    const activeKeys = await redis.sMembers('alerts:active');

    const alerts = [];
    for (const key of activeKeys) {
      const detail = await redis.get(`alert:detail:${key}`);
      if (detail) {
        alerts.push(JSON.parse(detail));
      }
    }

    // Sort by timestamp desc
    alerts.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));

    res.json({ alerts, total: alerts.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== ALERT HISTORY ====================

router.get('/alerts/history', authRequired, async (req, res) => {
  try {
    const { shipment_id, limit } = req.query;
    const client = scyllaDb.getClient();

    let query, params;
    if (shipment_id) {
      query = `SELECT * FROM violation_events WHERE shipment_id = ? LIMIT ?`;
      params = [shipment_id, parseInt(limit) || 100];
    } else {
      // Get from compromised shipments
      const neo4jResult = await neo4j.runQuery(
        `MATCH (s:Shipment {status: 'compromised'}) RETURN s.shipment_id AS sid LIMIT 50`
      );
      const shipmentIds = neo4jResult.map(r => r.get('sid'));

      const allViolations = [];
      for (const sid of shipmentIds) {
        const result = await client.execute(
          `SELECT * FROM violation_events WHERE shipment_id = ? LIMIT ?`,
          [sid, parseInt(limit) || 20],
          { prepare: true }
        );
        allViolations.push(...result.rows);
      }

      allViolations.sort((a, b) => new Date(b.violation_time) - new Date(a.violation_time));
      return res.json({ violations: allViolations.slice(0, parseInt(limit) || 100), total: allViolations.length });
    }

    const result = await client.execute(query, params, { prepare: true });
    res.json({ violations: result.rows, total: result.rows.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== SSE STREAM ====================

router.get('/alerts/stream', async (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'Access-Control-Allow-Origin': '*',
  });

  res.write('data: {"type":"connected","message":"Alert stream connected"}\n\n');

  try {
    const subscriber = await redisDb.getSubscriber();

    const messageHandler = (message) => {
      res.write(`event: coldchain_violation\ndata: ${message}\n\n`);
    };

    await subscriber.subscribe('alert:coldchain', messageHandler);

    // Heartbeat every 30 seconds
    const heartbeat = setInterval(() => {
      res.write(`event: heartbeat\ndata: {"time":"${new Date().toISOString()}"}\n\n`);
    }, 30000);

    // Cleanup on close
    req.on('close', async () => {
      clearInterval(heartbeat);
      try {
        await subscriber.unsubscribe('alert:coldchain');
      } catch { /* ignore */ }
    });
  } catch (err) {
    res.write(`data: {"type":"error","message":"${err.message}"}\n\n`);
    res.end();
  }
});

// ==================== RESOLVE ALERT ====================

router.post('/alerts/resolve', authRequired, async (req, res) => {
  try {
    const { shipment_id, violation_type } = req.body;
    if (!shipment_id) return res.status(400).json({ error: 'shipment_id required' });

    const redis = await redisDb.getClient();

    // Remove from active alerts
    const activeKeys = await redis.sMembers('alerts:active');
    for (const key of activeKeys) {
      if (key.startsWith(`${shipment_id}:`)) {
        if (!violation_type || key.includes(violation_type)) {
          await redis.sRem('alerts:active', key);
          await redis.del(`alert:detail:${key}`);
        }
      }
    }

    // Update violation_events in ScyllaDB (mark as resolved)
    const client = scyllaDb.getClient();
    const violations = await client.execute(
      `SELECT * FROM violation_events WHERE shipment_id = ? AND resolved = false ALLOW FILTERING`,
      [shipment_id],
      { prepare: true }
    );

    for (const v of violations.rows) {
      await client.execute(
        `UPDATE violation_events SET resolved = true
         WHERE shipment_id = ? AND violation_time = ? AND violation_id = ?`,
        [shipment_id, v.violation_time, v.violation_id],
        { prepare: true }
      );
    }

    res.json({ message: 'Alert resolved', shipment_id });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
