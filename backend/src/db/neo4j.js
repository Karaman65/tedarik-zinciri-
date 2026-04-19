/**
 * Neo4j Connection Manager
 * CP — consistency critical for food safety
 */
const neo4j = require('neo4j-driver');

let driver = null;

function getDriver() {
  if (!driver) {
    driver = neo4j.driver(
      process.env.NEO4J_URI || 'bolt://localhost:7687',
      neo4j.auth.basic(
        process.env.NEO4J_USER || 'neo4j',
        process.env.NEO4J_PASSWORD || 'tedarik_zinciri_2025'
      ),
      {
        maxConnectionPoolSize: 50,
        connectionAcquisitionTimeout: 10000,
        maxTransactionRetryTime: 30000,
      }
    );
  }
  return driver;
}

function getSession(mode = 'WRITE') {
  const d = getDriver();
  return d.session({
    defaultAccessMode: mode === 'READ' ? neo4j.session.READ : neo4j.session.WRITE,
  });
}

async function runQuery(cypher, params = {}, mode = 'READ') {
  const session = getSession(mode);
  try {
    const result = await session.run(cypher, params);
    return result.records;
  } finally {
    await session.close();
  }
}

async function runWrite(cypher, params = {}) {
  return runQuery(cypher, params, 'WRITE');
}

async function healthCheck() {
  const session = getSession('READ');
  try {
    await session.run('RETURN 1');
    return { status: 'ok', db: 'neo4j' };
  } catch (err) {
    return { status: 'error', db: 'neo4j', error: err.message };
  } finally {
    await session.close();
  }
}

async function initConstraints() {
  const fs = require('fs');
  const path = require('path');

  // Try multiple locations
  const possiblePaths = [
    path.join(__dirname, '..', '..', 'init-neo.cypher'),          // local dev: backend/init-neo.cypher
    path.join(__dirname, '..', '..', '..', 'init-neo.cypher'),    // local dev: project root
    '/app/init-neo.cypher',                                        // Docker volume mount
    '/var/lib/neo4j/import/init-neo.cypher',                       // Neo4j import dir
  ];

  let script = null;
  for (const p of possiblePaths) {
    try { script = fs.readFileSync(p, 'utf-8'); break; } catch { /* try next */ }
  }

  if (!script) {
    console.warn('⚠️ init-neo.cypher not found, using inline constraints');
    script = [
      'CREATE CONSTRAINT batch_id_unique IF NOT EXISTS FOR (b:Batch) REQUIRE b.batch_id IS UNIQUE',
      'CREATE CONSTRAINT lot_id_unique IF NOT EXISTS FOR (l:Lot) REQUIRE l.lot_id IS UNIQUE',
      'CREATE CONSTRAINT shipment_id_unique IF NOT EXISTS FOR (s:Shipment) REQUIRE s.shipment_id IS UNIQUE',
      'CREATE CONSTRAINT farm_id_unique IF NOT EXISTS FOR (f:Farm) REQUIRE f.farm_id IS UNIQUE',
      'CREATE CONSTRAINT factory_id_unique IF NOT EXISTS FOR (fa:Factory) REQUIRE fa.factory_id IS UNIQUE',
      'CREATE CONSTRAINT warehouse_id_unique IF NOT EXISTS FOR (w:Warehouse) REQUIRE w.warehouse_id IS UNIQUE',
      'CREATE CONSTRAINT store_id_unique IF NOT EXISTS FOR (st:Store) REQUIRE st.store_id IS UNIQUE',
      'CREATE CONSTRAINT audit_id_unique IF NOT EXISTS FOR (a:AuditLog) REQUIRE a.audit_id IS UNIQUE',
      'CREATE INDEX batch_gtin IF NOT EXISTS FOR (b:Batch) ON (b.gtin)',
      'CREATE INDEX shipment_status IF NOT EXISTS FOR (s:Shipment) ON (s.status)',
      'CREATE INDEX shipment_sensor IF NOT EXISTS FOR (s:Shipment) ON (s.sensor_id)',
      'CREATE INDEX audit_entity IF NOT EXISTS FOR (a:AuditLog) ON (a.entity_id)',
    ].join('\n');
  }

  const statements = script
    .split('\n')
    .map(l => l.replace(/\/\/.*$/, '').trim())
    .filter(l => l.length > 0);

  const session = getSession('WRITE');
  try {
    for (const stmt of statements) {
      try {
        await session.run(stmt);
      } catch (e) {
        // Constraint may already exist
        if (!e.message.includes('already exists') && !e.message.includes('An equivalent constraint already exists')) {
          console.warn(`Neo4j init warning: ${e.message}`);
        }
      }
    }
    console.log('✅ Neo4j constraints and indexes initialized');
  } finally {
    await session.close();
  }
}

async function close() {
  if (driver) {
    await driver.close();
    driver = null;
  }
}

module.exports = { getDriver, getSession, runQuery, runWrite, healthCheck, initConstraints, close };
