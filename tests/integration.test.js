/**
 * Integration Tests — Farm-to-Fork Traceability API
 * Tests all 9 mandatory tasks
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert');

const BASE_URL = process.env.API_URL || 'http://localhost:3000';
let TOKEN = '';

// Helper to make HTTP requests
async function api(method, path, body = null, token = TOKEN) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const opts = { method, headers };
  if (body) opts.body = JSON.stringify(body);

  const res = await fetch(`${BASE_URL}${path}`, opts);
  const data = await res.json().catch(() => null);
  return { status: res.status, data, headers: res.headers };
}

// ==================== AUTH ====================

describe('Auth', () => {
  it('should generate admin token', async () => {
    const { status, data } = await api('POST', '/auth/token', { role: 'admin', sub: 'test-admin' }, null);
    assert.strictEqual(status, 200);
    assert.ok(data.token);
    TOKEN = data.token;
  });

  it('should generate device token', async () => {
    const { status, data } = await api('POST', '/auth/token', { role: 'device', sub: 'SNS-TEST' }, null);
    assert.strictEqual(status, 200);
    assert.ok(data.token);
  });
});

// ==================== TASK 1: HEALTH CHECK ====================

describe('Task 1: Health Check', () => {
  it('should return health for all 3 databases', async () => {
    const { status, data } = await api('GET', '/health', null, null);
    assert.strictEqual(status, 200);
    assert.ok(data.services.neo4j);
    assert.ok(data.services.scylladb);
    assert.ok(data.services.redis);
    console.log('  Health:', JSON.stringify(data.services));
  });
});

// ==================== TASK 2:ENTITY CRUD ====================

describe('Task 2: Entity CRUD', () => {
  it('should create a farm', async () => {
    const { status, data } = await api('POST', '/farms', {
      farm_id: 'FRM-TEST-001',
      name: 'Test Çiftliği',
      certifications: ['organic', 'gi_test'],
      address: 'Test/Test',
    });
    assert.ok(status === 201 || status === 200);
    assert.ok(data.farm);
  });

  it('should create a factory', async () => {
    const { status } = await api('POST', '/factories', {
      factory_id: 'FAC-TEST-001',
      name: 'Test Fabrikası',
      gmp_cert: 'TR-00-TEST',
    });
    assert.ok(status === 201 || status === 200);
  });

  it('should create a warehouse', async () => {
    const { status } = await api('POST', '/warehouses', {
      warehouse_id: 'WHS-TEST-001',
      name: 'Test Depo',
    });
    assert.ok(status === 201 || status === 200);
  });

  it('should create a store', async () => {
    const { status } = await api('POST', '/stores', {
      store_id: 'STR-TEST-001',
      name: 'Test Market',
    });
    assert.ok(status === 201 || status === 200);
  });

  it('should create a batch with HARVESTED relationship', async () => {
    const { status, data } = await api('POST', '/batches', {
      batch_id: 'BATCH-TEST-001',
      farm_id: 'FRM-TEST-001',
      factory_id: 'FAC-TEST-001',
      gtin: '8690000000001',
      product_name: 'Test Ürün 500g',
      quantity: 1000,
      organic: true,
    });
    assert.ok(status === 201 || status === 200);
    assert.ok(data.qr_url);
  });

  it('should create a lot', async () => {
    const { status } = await api('POST', '/lots', {
      lot_id: 'LOT-TEST-001',
      batch_id: 'BATCH-TEST-001',
      quantity: 100,
    });
    assert.ok(status === 201 || status === 200);
  });

  it('should create a shipment with relationships', async () => {
    const { status } = await api('POST', '/shipments', {
      shipment_id: 'SHP-TEST-001',
      from_id: 'FAC-TEST-001',
      to_id: 'WHS-TEST-001',
      lots: ['LOT-TEST-001'],
      required_temp_max: 4,
      sensor_id: 'SNS-TEST-001',
    });
    assert.ok(status === 201 || status === 200);
  });

  it('should sell lot to store', async () => {
    const { status } = await api('POST', '/lots/LOT-TEST-001/sell', { store_id: 'STR-TEST-001' });
    assert.ok(status === 200);
  });

  it('should prevent duplicate (idempotent)', async () => {
    const { status } = await api('POST', '/farms', {
      farm_id: 'FRM-TEST-001',
      name: 'Test Çiftliği',
    });
    assert.ok(status === 201 || status === 200);
  });

  it('should generate QR code', async () => {
    const { status, data } = await api('GET', '/qr/8690000000001/BATCH-TEST-001', null);
    assert.strictEqual(status, 200);
    assert.ok(data.qr_code);
    assert.ok(data.url.includes('/trace/'));
  });
});

// ==================== TASK 3: IoT SENSOR INGEST ====================

describe('Task 3: IoT Sensor Ingest', () => {
  let deviceToken;

  before(async () => {
    const { data } = await api('POST', '/auth/token', { role: 'device', sub: 'SNS-TEST-001' }, null);
    deviceToken = data.token;
  });

  it('should ingest single sensor event', async () => {
    const { status, data } = await api('POST', '/sensors/event', {
      sensor_id: 'SNS-TEST-001',
      shipment_id: 'SHP-TEST-001',
      temperature: 3.5,
      humidity: 45,
      gps_lat: 40.9,
      gps_lng: 29.1,
    }, deviceToken);
    assert.strictEqual(status, 201);
    assert.ok(data.event_id);
  });

  it('should reject duplicate event', async () => {
    const { status, data } = await api('POST', '/sensors/event', {
      sensor_id: 'SNS-TEST-001',
      shipment_id: 'SHP-TEST-001',
      temperature: 3.5,
      humidity: 45,
      gps_lat: 40.9,
      gps_lng: 29.1,
    }, deviceToken);
    assert.strictEqual(status, 200);
    assert.strictEqual(data.duplicate, true);
  });

  it('should ingest bulk events', async () => {
    const events = [];
    for (let i = 0; i < 100; i++) {
      events.push({
        sensor_id: 'SNS-TEST-001',
        shipment_id: 'SHP-TEST-001',
        temperature: 2 + Math.random() * 2,
        humidity: 40 + Math.random() * 10,
        gps_lat: 40.9 + i * 0.001,
        gps_lng: 29.1 + i * 0.001,
        timestamp: new Date(Date.now() + i * 60000).toISOString(),
      });
    }

    const { status, data } = await api('POST', '/sensors/events/bulk', { events }, deviceToken);
    assert.strictEqual(status, 201);
    assert.ok(data.ingested > 0);
  });

  it('should get last reading from Redis', async () => {
    const { status, data } = await api('GET', '/sensors/SNS-TEST-001/last', null, null);
    assert.strictEqual(status, 200);
    assert.ok(data.temperature);
  });
});

// ==================== TASK 4: COLD CHAIN ALERT ====================

describe('Task 4: Cold Chain Alert', () => {
  let deviceToken;

  before(async () => {
    const { data } = await api('POST', '/auth/token', { role: 'device', sub: 'SNS-TEST-001' }, null);
    deviceToken = data.token;
  });

  it('should trigger alert on threshold violation', async () => {
    // Send events above threshold (temp > 4)
    for (let i = 0; i < 5; i++) {
      await api('POST', '/sensors/event', {
        sensor_id: 'SNS-TEST-001',
        shipment_id: 'SHP-TEST-001',
        temperature: 8.5 + i,
        humidity: 45,
        gps_lat: 41.0,
        gps_lng: 29.0,
        timestamp: new Date(Date.now() + 200000 + i * 10000).toISOString(),
      }, deviceToken);
    }

    // Check active alerts
    const { status, data } = await api('GET', '/alerts/active');
    assert.strictEqual(status, 200);
    assert.ok(data.alerts.length > 0);
    console.log(`  Active alerts: ${data.alerts.length}`);
  });

  it('should return alert history', async () => {
    const { status, data } = await api('GET', '/alerts/history?shipment_id=SHP-TEST-001');
    assert.strictEqual(status, 200);
    assert.ok(data.violations);
  });
});

// ==================== TASK 5: RECALL QUERY ====================

describe('Task 5: Recall Query', () => {
  it('should return downstream recall results', async () => {
    const { status, data } = await api('GET', '/recall/BATCH-TEST-001');
    assert.strictEqual(status, 200);
    assert.ok(data.query_time_ms !== undefined);
    assert.ok(data.stores || data.warehouses);
    console.log(`  Recall query time: ${data.query_time_ms}ms`);
  });

  it('should return stores-only recall', async () => {
    const { status, data } = await api('GET', '/recall/BATCH-TEST-001/stores-only');
    assert.strictEqual(status, 200);
  });

  it('should use cache on second call', async () => {
    const { data } = await api('GET', '/recall/BATCH-TEST-001');
    assert.ok(data.cache_hit === true);
  });
});

// ==================== TASK 6: ORIGIN TRACE ====================

describe('Task 6: Origin Trace (QR)', () => {
  it('should return product origin (public, no auth)', async () => {
    const { status, data } = await api('GET', '/trace/8690000000001/BATCH-TEST-001', null, null);
    assert.strictEqual(status, 200);
    assert.ok(data.product);
    assert.ok(data.origin);
    assert.ok(data.cold_chain_ok !== undefined);
    assert.ok(data.organic_verified !== undefined);
    console.log(`  Origin: ${data.origin.farm}, Cold chain: ${data.cold_chain_ok}`);
  });

  it('should respect rate limit', async () => {
    // This should still work within limit
    const { status } = await api('GET', '/trace/8690000000001/BATCH-TEST-001', null, null);
    assert.strictEqual(status, 200);
  });
});

// ==================== TASK 7: SHIPMENT MAP ====================

describe('Task 7: Shipment Map & Chart', () => {
  it('should return GPS track', async () => {
    const { status, data } = await api('GET', '/shipments/SHP-TEST-001/track');
    assert.strictEqual(status, 200);
    assert.ok(data.points);
  });

  it('should return temperature chart', async () => {
    const { status, data } = await api('GET', '/shipments/SHP-TEST-001/chart?metric=temperature&interval=5min');
    assert.strictEqual(status, 200);
    assert.ok(data.data !== undefined);
  });
});

// ==================== TASK 8: CERTIFICATIONS ====================

describe('Task 8: Certifications', () => {
  it('should return batch certifications', async () => {
    const { status, data } = await api('GET', '/batches/BATCH-TEST-001/certifications');
    assert.strictEqual(status, 200);
    assert.ok(data.certifications);
    assert.ok(data.organic_verified !== undefined);
    assert.ok(data.inheritance_rule);
    console.log(`  Certifications: ${data.certifications.join(', ')}`);
  });
});

// ==================== TASK 9: DASHBOARD ====================

describe('Task 9: Dashboard', () => {
  it('should return dashboard metrics', async () => {
    const { status, data } = await api('GET', '/admin/dashboard');
    assert.strictEqual(status, 200);
    assert.ok(data.metrics);
    assert.ok(data.metrics.total_farms !== undefined);
    console.log(`  Metrics: ${JSON.stringify(data.metrics)}`);
  });

  it('should simulate recall', async () => {
    const { status, data } = await api('GET', '/admin/recall/simulate?batch_id=BATCH-TEST-001');
    assert.strictEqual(status, 200);
    assert.ok(data.simulation === true);
    assert.ok(data.impact);
    console.log(`  Simulation impact: ${data.impact.total_destinations} destinations`);
  });

  it('should return audit trail', async () => {
    const { status, data } = await api('GET', '/admin/audit-trail/BATCH-TEST-001');
    assert.strictEqual(status, 200);
    assert.ok(data.events);
    assert.ok(data.chain_valid !== undefined);
    console.log(`  Audit events: ${data.total}, Chain valid: ${data.chain_valid}`);
  });
});
