/**
 * Dashboard & Admin Routes
 * Görev 9 — Yönetim paneli, recall simulation, audit trail
 */
const express = require('express');
const router = express.Router();
const neo4j = require('../db/neo4j');
const scyllaDb = require('../db/scylla');
const redisDb = require('../db/redis');
const { adminRequired, authRequired } = require('../middleware/auth');
const { appendAuditLog, getAuditTrail } = require('../services/audit');
const { parse } = require('csv-parse/sync');
const multer = require('multer');
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

// ==================== DASHBOARD ====================

router.get('/admin/dashboard', authRequired, async (req, res) => {
  try {
    const startTime = Date.now();

    // 1. Active shipments count
    const activeShipments = await neo4j.runQuery(
      `MATCH (s:Shipment {status: 'in_transit'}) RETURN count(s) AS count`
    );

    // 2. Compromised shipments
    const compromisedShipments = await neo4j.runQuery(
      `MATCH (s:Shipment {status: 'compromised'}) RETURN count(s) AS count`
    );

    // 3. Total entities
    const totals = await neo4j.runQuery(
      `MATCH (f:Farm) WITH count(f) AS farms
       MATCH (fa:Factory) WITH farms, count(fa) AS factories
       MATCH (b:Batch) WITH farms, factories, count(b) AS batches
       MATCH (l:Lot) WITH farms, factories, batches, count(l) AS lots
       MATCH (s:Shipment) WITH farms, factories, batches, lots, count(s) AS shipments
       MATCH (w:Warehouse) WITH farms, factories, batches, lots, shipments, count(w) AS warehouses
       MATCH (st:Store) WITH farms, factories, batches, lots, shipments, warehouses, count(st) AS stores
       RETURN farms, factories, batches, lots, shipments, warehouses, stores`
    );

    // 4. Organic batches share
    const organicCount = await neo4j.runQuery(
      `MATCH (b:Batch) RETURN count(b) AS total, sum(CASE WHEN b.organic = true THEN 1 ELSE 0 END) AS organic`
    );

    // 5. Top compromised routes
    const compromisedRoutes = await neo4j.runQuery(
      `MATCH (s:Shipment {status: 'compromised'})-[:FROM]->(origin), (s)-[:TO]->(dest)
       RETURN origin.name AS from_name, dest.name AS to_name, count(s) AS violation_count
       ORDER BY violation_count DESC LIMIT 5`
    );

    // 6. Today violations from Redis
    const redis = await redisDb.getClient();
    const activeAlerts = await redis.sCard('alerts:active');

    // 7. Recent batches
    const recentBatches = await neo4j.runQuery(
      `MATCH (b:Batch)
       RETURN b.batch_id AS batch_id, b.product_name AS product, b.organic AS organic
       ORDER BY b.created_at DESC LIMIT 10`
    );

    const t = totals.length > 0 ? totals[0] : null;
    const o = organicCount.length > 0 ? organicCount[0] : null;

    res.json({
      query_time_ms: Date.now() - startTime,
      metrics: {
        active_shipments: activeShipments[0]?.get('count')?.toNumber?.() ?? 0,
        compromised_shipments: compromisedShipments[0]?.get('count')?.toNumber?.() ?? 0,
        active_alerts: activeAlerts,
        total_farms: t?.get('farms')?.toNumber?.() ?? 0,
        total_factories: t?.get('factories')?.toNumber?.() ?? 0,
        total_batches: t?.get('batches')?.toNumber?.() ?? 0,
        total_lots: t?.get('lots')?.toNumber?.() ?? 0,
        total_shipments: t?.get('shipments')?.toNumber?.() ?? 0,
        total_warehouses: t?.get('warehouses')?.toNumber?.() ?? 0,
        total_stores: t?.get('stores')?.toNumber?.() ?? 0,
        organic_batch_total: o?.get('total')?.toNumber?.() ?? 0,
        organic_batch_count: o?.get('organic')?.toNumber?.() ?? 0,
        organic_batch_percentage: o ? ((o.get('organic')?.toNumber?.() ?? 0) / Math.max(1, o.get('total')?.toNumber?.() ?? 1) * 100).toFixed(1) : '0',
      },
      top_compromised_routes: compromisedRoutes.map(r => ({
        from: r.get('from_name'),
        to: r.get('to_name'),
        violation_count: r.get('violation_count')?.toNumber?.() ?? 0,
      })),
      recent_batches: recentBatches.map(r => ({
        batch_id: r.get('batch_id'),
        product: r.get('product'),
        organic: r.get('organic'),
      })),
    });
  } catch (err) {
    console.error('Dashboard error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ==================== RECALL SIMULATION ====================

router.get('/admin/recall/simulate', authRequired, async (req, res) => {
  try {
    const { batch_id } = req.query;
    if (!batch_id) return res.status(400).json({ error: 'batch_id query param required' });

    const startTime = Date.now();

    // Downstream traversal (same as recall but labeled as simulation)
    const result = await neo4j.runQuery(
      `MATCH path = (source:Batch {batch_id: $bid})-[:PACKAGED_INTO|PART_OF_SHIPMENT|STORED_AT|SOLD_TO|MIXED_INTO*]->(destination)
       WHERE destination:Store OR destination:Warehouse
       RETURN DISTINCT
         labels(destination)[0] AS dest_type,
         CASE WHEN destination:Store THEN destination.store_id ELSE destination.warehouse_id END AS dest_id,
         destination.name AS dest_name,
         [n IN nodes(path) WHERE n:Lot | n.lot_id][0] AS lot_id,
         [n IN nodes(path) WHERE n:Lot | n.quantity][0] AS quantity
       LIMIT 1000`,
      { bid: batch_id }
    );

    const affected = result.map(r => ({
      type: r.get('dest_type'),
      id: r.get('dest_id'),
      name: r.get('dest_name'),
      lot_id: r.get('lot_id'),
      quantity: r.get('quantity')?.toNumber?.() ?? r.get('quantity') ?? 0,
    }));

    const stores = affected.filter(a => a.type === 'Store');
    const warehouses = affected.filter(a => a.type === 'Warehouse');

    const totalQuantity = affected.reduce((sum, a) => sum + (a.quantity || 0), 0);

    res.json({
      simulation: true,
      batch_id,
      query_time_ms: Date.now() - startTime,
      impact: {
        total_destinations: affected.length,
        stores_affected: stores.length,
        warehouses_affected: warehouses.length,
        total_units_at_risk: totalQuantity,
        estimated_recall_cost_tl: totalQuantity * 15, // rough estimate
      },
      stores,
      warehouses,
      recommendation: stores.length > 50
        ? 'CRITICAL: Large-scale recall. Notify Tarım ve Orman Bakanlığı immediately.'
        : stores.length > 10
        ? 'WARNING: Moderate recall. Initiate targeted store notifications.'
        : 'LOW: Small-scale issue. Direct store contact sufficient.',
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== AUDIT TRAIL ====================

router.get('/admin/audit-trail/:entity_id', authRequired, async (req, res) => {
  try {
    const trail = await getAuditTrail(req.params.entity_id);
    res.json(trail);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== BULK IMPORT ====================

router.post('/admin/bulk-import', adminRequired, upload.single('file'), async (req, res) => {
  try {
    const { type } = req.body; // 'farms', 'factories', 'batches', etc.

    if (!req.file) return res.status(400).json({ error: 'CSV file required' });

    const content = req.file.buffer.toString('utf-8');
    const records = parse(content, { columns: true, skip_empty_lines: true, trim: true });

    let imported = 0;
    let errors = [];

    for (const record of records) {
      try {
        switch (type) {
          case 'farms':
            await neo4j.runWrite(
              `MERGE (f:Farm {farm_id: $farm_id})
               ON CREATE SET f.name = $name, f.address = $address,
                             f.certifications = split($certifications, '|'),
                             f.tarim_sicil_no = $tarim_sicil_no,
                             f.location_lat = toFloat($location_lat),
                             f.location_lng = toFloat($location_lng),
                             f.created_at = datetime()`,
              record
            );
            break;
          case 'factories':
            await neo4j.runWrite(
              `MERGE (fa:Factory {factory_id: $factory_id})
               ON CREATE SET fa.name = $name, fa.gmp_cert = $gmp_cert,
                             fa.address = $address, fa.created_at = datetime()`,
              record
            );
            break;
          case 'warehouses':
            await neo4j.runWrite(
              `MERGE (w:Warehouse {warehouse_id: $warehouse_id})
               ON CREATE SET w.name = $name, w.address = $address, w.created_at = datetime()`,
              record
            );
            break;
          case 'stores':
            await neo4j.runWrite(
              `MERGE (st:Store {store_id: $store_id})
               ON CREATE SET st.name = $name, st.address = $address, st.created_at = datetime()`,
              record
            );
            break;
          case 'batches':
            await neo4j.runWrite(
              `MATCH (f:Farm {farm_id: $farm_id})
               MERGE (b:Batch {batch_id: $batch_id})
               ON CREATE SET b.gtin = $gtin, b.product_name = $product_name,
                             b.quantity = toInteger($quantity), b.organic = ($organic = 'true'),
                             b.created_at = datetime()
               MERGE (f)-[:HARVESTED]->(b)`,
              record
            );
            break;
          default:
            return res.status(400).json({ error: 'Invalid type. Use: farms, factories, warehouses, stores, batches' });
        }
        imported++;
      } catch (e) {
        errors.push({ record, error: e.message });
      }
    }

    await appendAuditLog('bulk-import', 'System', 'BULK_IMPORT', { type, imported, errors: errors.length }, req.user?.sub);

    res.json({
      message: 'Bulk import complete',
      type,
      total: records.length,
      imported,
      errors: errors.length,
      error_details: errors.slice(0, 10), // first 10
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
