/**
 * Recall Query Routes — Downstream Tracing
 * Görev 5 — "Bu batch nereye gitti?" <100ms
 */
const express = require('express');
const router = express.Router();
const neo4j = require('../db/neo4j');
const redisDb = require('../db/redis');
const { authRequired } = require('../middleware/auth');
const { stringify } = require('csv-stringify/sync');

// ==================== RECALL (DOWNSTREAM) ====================

router.get('/recall/:batch_id', authRequired, async (req, res) => {
  try {
    const { batch_id } = req.params;
    const startTime = Date.now();

    // Check Redis cache first
    const redis = await redisDb.getClient();
    const cached = await redis.get(`cache:recall:${batch_id}`);
    if (cached) {
      const data = JSON.parse(cached);
      data.cache_hit = true;
      data.query_time_ms = Date.now() - startTime;
      return res.json(data);
    }

    // Neo4j recursive downstream traversal
    const result = await neo4j.runQuery(
      `MATCH path = (source:Batch {batch_id: $bid})-[:PACKAGED_INTO|PART_OF_SHIPMENT|STORED_AT|SOLD_TO|MIXED_INTO*]->(destination)
       WHERE destination:Store OR destination:Warehouse
       RETURN DISTINCT
         labels(destination)[0] AS dest_type,
         CASE
           WHEN destination:Store THEN destination.store_id
           WHEN destination:Warehouse THEN destination.warehouse_id
         END AS dest_id,
         destination.name AS dest_name,
         destination.location_lat AS dest_lat,
         destination.location_lng AS dest_lng,
         destination.address AS dest_address,
         [n IN nodes(path) |
           labels(n)[0] + ':' + coalesce(n.name, n.batch_id, n.lot_id, n.shipment_id, n.warehouse_id, n.store_id, '')
         ] AS chain,
         [n IN nodes(path) WHERE n:Lot | n.lot_id][0] AS lot_id,
         [n IN nodes(path) WHERE n:Lot | n.quantity][0] AS quantity
       LIMIT 1000`,
      { bid: batch_id }
    );

    const queryTime = Date.now() - startTime;

    const stores = [];
    const warehouses = [];

    for (const record of result) {
      const entry = {
        dest_id: record.get('dest_id'),
        name: record.get('dest_name'),
        lot_id: record.get('lot_id') || null,
        quantity: record.get('quantity')?.toNumber?.() ?? record.get('quantity') ?? 0,
        chain: record.get('chain'),
        location: {
          lat: record.get('dest_lat'),
          lng: record.get('dest_lng'),
        },
        address: record.get('dest_address'),
      };

      if (record.get('dest_type') === 'Store') {
        entry.store_id = entry.dest_id;
        stores.push(entry);
      } else {
        entry.warehouse_id = entry.dest_id;
        warehouses.push(entry);
      }
    }

    const response = {
      batch_id,
      query_time_ms: queryTime,
      total_destinations: stores.length + warehouses.length,
      stores,
      warehouses,
      cache_hit: false,
      next_action: stores.length > 0 ? 'issue_recall_notification_to_stores' : 'no_retail_distribution_found',
    };

    // Cache for 5 minutes
    await redis.set(`cache:recall:${batch_id}`, JSON.stringify(response), { EX: 300 });

    res.json(response);
  } catch (err) {
    console.error('Recall query error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ==================== STORES-ONLY RECALL ====================

router.get('/recall/:batch_id/stores-only', authRequired, async (req, res) => {
  try {
    const { batch_id } = req.params;
    const startTime = Date.now();

    const result = await neo4j.runQuery(
      `MATCH (source:Batch {batch_id: $bid})-[:PACKAGED_INTO|PART_OF_SHIPMENT|STORED_AT|SOLD_TO|MIXED_INTO*]->(st:Store)
       RETURN DISTINCT st.store_id AS store_id, st.name AS name, st.address AS address
       LIMIT 1000`,
      { bid: batch_id }
    );

    const stores = result.map(r => ({
      store_id: r.get('store_id'),
      name: r.get('name'),
      address: r.get('address'),
    }));

    res.json({
      batch_id,
      query_time_ms: Date.now() - startTime,
      stores,
      total: stores.length,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== CSV EXPORT ====================

router.get('/recall/:batch_id/csv', authRequired, async (req, res) => {
  try {
    const { batch_id } = req.params;

    const result = await neo4j.runQuery(
      `MATCH path = (source:Batch {batch_id: $bid})-[:PACKAGED_INTO|PART_OF_SHIPMENT|STORED_AT|SOLD_TO|MIXED_INTO*]->(destination)
       WHERE destination:Store OR destination:Warehouse
       RETURN DISTINCT
         labels(destination)[0] AS type,
         CASE WHEN destination:Store THEN destination.store_id ELSE destination.warehouse_id END AS id,
         destination.name AS name,
         destination.address AS address,
         [n IN nodes(path) WHERE n:Lot | n.lot_id][0] AS lot_id,
         [n IN nodes(path) WHERE n:Lot | n.quantity][0] AS quantity
       LIMIT 5000`,
      { bid: batch_id }
    );

    const rows = result.map(r => ({
      type: r.get('type'),
      id: r.get('id'),
      name: r.get('name'),
      address: r.get('address'),
      lot_id: r.get('lot_id'),
      quantity: r.get('quantity')?.toNumber?.() ?? r.get('quantity') ?? 0,
    }));

    const csv = stringify(rows, {
      header: true,
      columns: ['type', 'id', 'name', 'address', 'lot_id', 'quantity'],
    });

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="recall_${batch_id}.csv"`);
    res.send(csv);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
