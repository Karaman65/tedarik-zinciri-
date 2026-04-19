/**
 * Certification & Organic Tracking Routes
 * Görev 8 — Organic, coğrafi işaret, sertifika takibi
 */
const express = require('express');
const router = express.Router();
const neo4j = require('../db/neo4j');
const { authRequired } = require('../middleware/auth');

// ==================== BATCH CERTIFICATIONS ====================

router.get('/batches/:id/certifications', authRequired, async (req, res) => {
  try {
    const { id } = req.params;

    // Get batch info
    const batchResult = await neo4j.runQuery(
      `MATCH (b:Batch {batch_id: $id}) RETURN b`,
      { id }
    );

    if (batchResult.length === 0) {
      return res.status(404).json({ error: 'Batch not found' });
    }

    const batch = batchResult[0].get('b').properties;

    // Get direct farm certifications
    const directFarm = await neo4j.runQuery(
      `MATCH (f:Farm)-[:HARVESTED]->(b:Batch {batch_id: $id})
       RETURN f.farm_id AS farm_id, f.name AS farm_name, f.certifications AS certs`,
      { id }
    );

    // Get factory certifications
    const factoryCerts = await neo4j.runQuery(
      `MATCH (b:Batch {batch_id: $id})-[:PROCESSED_AT]->(fa:Factory)
       RETURN fa.factory_id AS factory_id, fa.name AS factory_name, fa.gmp_cert AS gmp_cert`,
      { id }
    );

    // Check for MIXED_INTO parents
    const parentBatches = await neo4j.runQuery(
      `MATCH (parent:Batch)-[:MIXED_INTO]->(b:Batch {batch_id: $id})
       OPTIONAL MATCH (f:Farm)-[:HARVESTED]->(parent)
       RETURN parent.batch_id AS batch_id, parent.organic AS organic,
              f.certifications AS farm_certs, f.name AS farm_name`,
      { id }
    );

    // Calculate inherited certifications
    let farmCerts = [];
    let parentData = [];

    if (directFarm.length > 0) {
      farmCerts = directFarm[0].get('certs') || [];
    }

    const hasParents = parentBatches.length > 0;

    if (hasParents) {
      // Mix rule: ALL parents must have a cert for it to inherit
      parentData = parentBatches.map(r => ({
        batch_id: r.get('batch_id'),
        organic: r.get('organic'),
        certifications: r.get('farm_certs') || [],
        farm_name: r.get('farm_name'),
      }));

      // Intersection of all parent certifications
      if (parentData.length > 0) {
        let intersection = new Set(parentData[0].certifications);
        for (let i = 1; i < parentData.length; i++) {
          const parentCertsSet = new Set(parentData[i].certifications);
          intersection = new Set([...intersection].filter(c => parentCertsSet.has(c)));
        }
        farmCerts = [...intersection];
      }
    }

    // Check organic rule
    const organicVerified = hasParents
      ? parentData.every(p => p.organic === true)
      : batch.organic === true;

    // Geographic indication certs
    const giCerts = farmCerts.filter(c => c.startsWith('gi_'));
    const otherCerts = farmCerts.filter(c => !c.startsWith('gi_'));

    res.json({
      batch_id: id,
      product_name: batch.product_name,
      certifications: farmCerts,
      organic_verified: organicVerified,
      geographic_indications: giCerts,
      other_certifications: otherCerts,
      factory_certifications: factoryCerts.map(r => ({
        factory_id: r.get('factory_id'),
        factory_name: r.get('factory_name'),
        gmp_cert: r.get('gmp_cert'),
      })),
      parent_batches: parentData.length > 0 ? parentData : undefined,
      inheritance_rule: hasParents ? 'all_must_have_for_mix' : 'direct_from_farm',
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
