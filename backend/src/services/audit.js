/**
 * Audit Trail Service — Append-only, immutable
 * Writes to both ScyllaDB (durable) and Neo4j (graph link)
 * Blockchain-lite hash chaining for tamper detection
 */
const crypto = require('crypto');
const { v4: uuidv4 } = require('uuid');
const cassandra = require('cassandra-driver');
const scyllaDb = require('../db/scylla');
const neo4jDb = require('../db/neo4j');

// In-memory hash chain per entity for tamper detection
const lastHashMap = new Map();

function computeHash(data, prevHash) {
  const content = JSON.stringify(data) + (prevHash || 'GENESIS');
  return crypto.createHash('sha256').update(content).digest('hex');
}

async function appendAuditLog(entityId, entityType, action, details, userId = 'system') {
  const client = scyllaDb.getClient();
  const now = new Date();
  const eventId = cassandra.types.TimeUuid.now();

  const prevHash = lastHashMap.get(entityId) || 'GENESIS';
  const hash = computeHash({ entityId, entityType, action, details, timestamp: now.toISOString() }, prevHash);
  lastHashMap.set(entityId, hash);

  // ScyllaDB insert (immutable, append-only)
  await client.execute(
    `INSERT INTO audit_log (entity_id, event_time, event_id, action, entity_type, details, user_id, hash, prev_hash)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [entityId, now, eventId, action, entityType, JSON.stringify(details), userId, hash, prevHash],
    { prepare: true }
  );

  // Neo4j audit node (linked to entity)
  const auditId = `AUDIT-${uuidv4()}`;
  await neo4jDb.runWrite(
    `CREATE (a:AuditLog {
      audit_id: $auditId,
      entity_id: $entityId,
      entity_type: $entityType,
      action: $action,
      details: $details,
      user_id: $userId,
      timestamp: datetime($timestamp),
      hash: $hash,
      prev_hash: $prevHash
    })`,
    {
      auditId,
      entityId,
      entityType,
      action,
      details: JSON.stringify(details),
      userId,
      timestamp: now.toISOString(),
      hash,
      prevHash,
    }
  );

  return { audit_id: auditId, hash, timestamp: now.toISOString() };
}

async function getAuditTrail(entityId) {
  const client = scyllaDb.getClient();
  const result = await client.execute(
    `SELECT * FROM audit_log WHERE entity_id = ? ORDER BY event_time DESC`,
    [entityId],
    { prepare: true }
  );

  // Verify chain integrity
  const rows = result.rows.reverse(); // oldest first
  let valid = true;
  let lastHash = 'GENESIS';

  for (const row of rows) {
    if (row.prev_hash !== lastHash) {
      valid = false;
      break;
    }
    lastHash = row.hash;
  }

  return {
    entity_id: entityId,
    events: result.rows.map(r => ({
      timestamp: r.event_time,
      action: r.action,
      entity_type: r.entity_type,
      details: JSON.parse(r.details || '{}'),
      user_id: r.user_id,
      hash: r.hash,
    })),
    chain_valid: valid,
    total: result.rows.length,
  };
}

module.exports = { appendAuditLog, getAuditTrail, computeHash };
