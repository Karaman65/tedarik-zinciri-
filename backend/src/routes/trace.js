/**
 * Origin/Trace Query Routes — Consumer QR Scan
 * Görev 6 — Upstream tracing, public, cold chain status
 */
const express = require('express');
const router = express.Router();
const neo4j = require('../db/neo4j');
const scyllaDb = require('../db/scylla');
const redisDb = require('../db/redis');

// ==================== ORIGIN TRACE (PUBLIC) ====================

router.get('/trace/:gtin/:batch_id', async (req, res) => {
  try {
    const { gtin, batch_id } = req.params;
    const startTime = Date.now();

    // Rate limiting via Redis
    const redis = await redisDb.getClient();
    const ip = req.ip || req.connection.remoteAddress || 'unknown';
    const rateKey = `rate:qr:${ip}`;
    const count = await redis.incr(rateKey);
    if (count === 1) await redis.expire(rateKey, 60);
    if (count > 100) {
      return res.status(429).json({ error: 'Rate limit exceeded. Max 100 requests/minute.' });
    }

    // Check Redis cache
    const cacheKey = `cache:origin:${gtin}:${batch_id}`;
    const cached = await redis.get(cacheKey);
    if (cached) {
      const data = JSON.parse(cached);
      data.cache_hit = true;
      data.query_time_ms = Date.now() - startTime;
      return res.json(data);
    }

    // Find batch by gtin + batch_id
    const batchResult = await neo4j.runQuery(
      `MATCH (b:Batch {batch_id: $batch_id})
       WHERE b.gtin = $gtin OR $gtin = b.batch_id
       RETURN b`,
      { batch_id, gtin }
    );

    if (batchResult.length === 0) {
      return res.status(404).json({ error: 'Product not found' });
    }

    const batch = batchResult[0].get('b').properties;

    // Upstream traversal — find origin Farm
    const originResult = await neo4j.runQuery(
      `MATCH path = (f:Farm)-[:HARVESTED]->(b:Batch {batch_id: $batch_id})
       RETURN f.name AS farm_name, f.address AS farm_location,
              f.certifications AS farm_certifications, f.farm_id AS farm_id
       LIMIT 1`,
      { batch_id }
    );

    // Also check through MIXED_INTO
    let origin = null;
    if (originResult.length > 0) {
      const r = originResult[0];
      origin = {
        farm: r.get('farm_name'),
        farm_id: r.get('farm_id'),
        location: r.get('farm_location'),
        certifications: r.get('farm_certifications') || [],
      };
    } else {
      // Deeper traversal for mixed batches
      const mixOrigin = await neo4j.runQuery(
        `MATCH path = (f:Farm)-[:HARVESTED]->(:Batch)-[:MIXED_INTO*]->(b:Batch {batch_id: $batch_id})
         RETURN DISTINCT f.name AS farm_name, f.address AS farm_location,
                f.certifications AS farm_certifications, f.farm_id AS farm_id`,
        { batch_id }
      );
      if (mixOrigin.length > 0) {
        const r = mixOrigin[0];
        origin = {
          farm: r.get('farm_name'),
          farm_id: r.get('farm_id'),
          location: r.get('farm_location'),
          certifications: r.get('farm_certifications') || [],
        };
      }
    }

    // Get factory info
    const factoryResult = await neo4j.runQuery(
      `MATCH (b:Batch {batch_id: $batch_id})-[:PROCESSED_AT]->(fa:Factory)
       RETURN fa.name AS factory_name, fa.address AS factory_address
       LIMIT 1`,
      { batch_id }
    );

    let processedAt = null;
    if (factoryResult.length > 0) {
      processedAt = `${factoryResult[0].get('factory_name')} (${factoryResult[0].get('factory_address')})`;
    }

    // Build journey
    const journeyResult = await neo4j.runQuery(
      `MATCH path = (b:Batch {batch_id: $batch_id})-[:PACKAGED_INTO|PART_OF_SHIPMENT|STORED_AT|SOLD_TO*]->(dest)
       UNWIND nodes(path) AS n
       RETURN DISTINCT
         labels(n)[0] AS label,
         coalesce(n.name, n.batch_id, n.lot_id, n.shipment_id, '') AS name,
         coalesce(n.address, '') AS location,
         coalesce(toString(n.start_at), toString(n.created_at), '') AS date
       LIMIT 20`,
      { batch_id }
    );

    const journey = journeyResult.map(r => ({
      step: r.get('label'),
      location: r.get('location') || r.get('name'),
      name: r.get('name'),
      date: r.get('date'),
    }));

    // Cold chain compliance from ScyllaDB
    let coldChainOk = true;
    const shipmentsResult = await neo4j.runQuery(
      `MATCH (b:Batch {batch_id: $batch_id})-[:PACKAGED_INTO]->(:Lot)-[:PART_OF_SHIPMENT]->(s:Shipment)
       RETURN s.shipment_id AS sid, s.status AS status`,
      { batch_id }
    );

    const shipmentStatuses = [];
    for (const sr of shipmentsResult) {
      const status = sr.get('status');
      shipmentStatuses.push({ shipment_id: sr.get('sid'), status });
      if (status === 'compromised') coldChainOk = false;
    }

    // Check organic verification via certification path
    const organicVerified = batch.organic === true;

    const response = {
      product: batch.product_name,
      gtin: batch.gtin,
      batch_id,
      origin: origin || { farm: 'Unknown', location: 'Unknown', certifications: [] },
      processed_at: processedAt,
      journey,
      cold_chain_ok: coldChainOk,
      cold_chain_details: shipmentStatuses,
      organic_verified: organicVerified,
      expiration: batch.expires_at ? batch.expires_at.toString() : null,
      query_time_ms: Date.now() - startTime,
      cache_hit: false,
    };

    // Cache 5 minutes
    await redis.set(cacheKey, JSON.stringify(response), { EX: 300 });

    res.json(response);
  } catch (err) {
    console.error('Trace query error:', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
