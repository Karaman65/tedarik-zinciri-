/**
 * ScyllaDB Connection Manager
 * AP — availability for high-volume IoT ingest
 */
const cassandra = require('cassandra-driver');

let client = null;

function getClient() {
  if (!client) {
    client = new cassandra.Client({
      contactPoints: (process.env.SCYLLA_HOSTS || 'localhost').split(','),
      localDataCenter: process.env.SCYLLA_DATACENTER || 'datacenter1',
      keyspace: process.env.SCYLLA_KEYSPACE || 'iot',
      pooling: {
        coreConnectionsPerHost: { [cassandra.types.distance.local]: 2 },
        maxRequestsPerConnection: 32768,
      },
      queryOptions: {
        consistency: cassandra.types.consistencies.localOne,
        prepare: true,
      },
    });
  }
  return client;
}

async function initKeyspace() {
  const tempClient = new cassandra.Client({
    contactPoints: (process.env.SCYLLA_HOSTS || 'localhost').split(','),
    localDataCenter: process.env.SCYLLA_DATACENTER || 'datacenter1',
  });

  const fs = require('fs');
  const path = require('path');

  // Try multiple locations
  const possiblePaths = [
    path.join(__dirname, '..', '..', '..', 'init-scylla.cql'),  // project root
    path.join(__dirname, '..', '..', 'init-scylla.cql'),        // backend root
    '/app/init-scylla.cql',                                      // Docker mount
  ];

  let script = null;
  for (const p of possiblePaths) {
    try { script = fs.readFileSync(p, 'utf-8'); break; } catch { /* try next */ }
  }

  if (!script) {
    console.error('❌ init-scylla.cql not found!');
    return;
  }

  // Remove lines starting with --
  const cleanedScript = script.split('\n').filter(line => !line.trim().startsWith('--')).join('\n');

  // Split by semicolons
  const statements = cleanedScript
    .split(';')
    .map(s => s.trim())
    .filter(s => s.length > 0);

  try {
    let retries = 5;
    while (retries > 0) {
      try {
        await tempClient.connect();
        break;
      } catch (err) {
        console.warn(`ScyllaDB connection attempt failed. Retries left: ${retries - 1}`);
        retries--;
        if (retries === 0) throw err;
        await new Promise(res => setTimeout(res, 5000));
      }
    }

    for (const stmt of statements) {
      try {
        await tempClient.execute(stmt);
      } catch (e) {
        if (!e.message.includes('already exists')) {
          console.warn(`ScyllaDB init warning: ${e.message}`);
        }
      }
    }
    console.log('✅ ScyllaDB keyspace and tables initialized');
  } finally {
    await tempClient.shutdown();
  }
}

async function healthCheck() {
  try {
    const c = getClient();
    await c.execute('SELECT now() FROM system.local');
    return { status: 'ok', db: 'scylladb' };
  } catch (err) {
    return { status: 'error', db: 'scylladb', error: err.message };
  }
}

async function close() {
  if (client) {
    await client.shutdown();
    client = null;
  }
}

module.exports = { getClient, initKeyspace, healthCheck, close };
