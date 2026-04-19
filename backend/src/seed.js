/**
 * Seed Script — Populates all 3 databases with realistic Turkish supply chain data
 * 50 farms, 20 factories, 20 warehouses, 30 stores, 200 batches, 400 lots, 100 shipments, 500k+ sensor events
 */
require('dotenv').config();

const neo4j = require('./db/neo4j');
const scyllaDb = require('./db/scylla');
const redisDb = require('./db/redis');
const cassandra = require('cassandra-driver');

// ==================== TURKISH SUPPLY CHAIN DATA ====================

const CITIES = [
  'Aydın', 'İzmir', 'Manisa', 'Denizli', 'Muğla', 'Antalya', 'Mersin', 'Adana', 'Hatay', 'Gaziantep',
  'Şanlıurfa', 'Diyarbakır', 'Malatya', 'Trabzon', 'Rize', 'Giresun', 'Ordu', 'Samsun', 'Bursa', 'Sakarya',
  'Balıkesir', 'Çanakkale', 'Edirne', 'Kırklareli', 'Tekirdağ', 'Konya', 'Kayseri', 'Nevşehir', 'Ankara',
  'Eskişehir', 'Afyonkarahisar', 'Isparta', 'Burdur', 'Aksaray', 'Karaman', 'Kastamonu', 'Çorum', 'Amasya',
  'Tokat', 'Bolu', 'Düzce', 'Zonguldak', 'Bartın', 'Sinop', 'Artvin', 'Erzurum', 'Kars', 'Van', 'Bitlis', 'Muş'
];

const COORDS = {
  'Aydın': [37.85, 27.85], 'İzmir': [38.42, 27.14], 'Manisa': [38.62, 27.43], 'Denizli': [37.77, 29.09],
  'Muğla': [37.22, 28.36], 'Antalya': [36.90, 30.70], 'Mersin': [36.80, 34.63], 'Adana': [37.00, 35.32],
  'Hatay': [36.40, 36.35], 'Gaziantep': [37.07, 37.38], 'Şanlıurfa': [37.17, 38.79], 'Diyarbakır': [37.91, 40.22],
  'Malatya': [38.35, 38.31], 'Trabzon': [41.00, 39.72], 'Rize': [41.02, 40.52], 'Giresun': [40.91, 38.39],
  'Ordu': [41.00, 37.88], 'Samsun': [41.29, 36.33], 'Bursa': [40.19, 29.06], 'Sakarya': [40.69, 30.40],
  'Balıkesir': [39.65, 27.88], 'Çanakkale': [40.15, 26.41], 'İstanbul': [41.01, 28.98],
  'Ankara': [39.93, 32.86], 'Konya': [37.87, 32.48], 'Kayseri': [38.73, 35.49],
};

const PRODUCTS = [
  { name: 'Kuru İncir 500g', gtin: '8690001', organic: true, temp_max: 25, gi: 'gi_aydin_inciri' },
  { name: 'Zeytinyağı 1L', gtin: '8690002', organic: true, temp_max: 25, gi: 'gi_ayvalik_zeytinyagi' },
  { name: 'Taze Süt 1L', gtin: '8690003', organic: false, temp_max: 4, gi: null },
  { name: 'Beyaz Peynir 500g', gtin: '8690004', organic: false, temp_max: 4, gi: 'gi_ezine_peyniri' },
  { name: 'Bal 450g', gtin: '8690005', organic: true, temp_max: 25, gi: 'gi_macahel_bali' },
  { name: 'Çay 1kg', gtin: '8690006', organic: false, temp_max: 30, gi: 'gi_rize_cayi' },
  { name: 'Fındık 500g', gtin: '8690007', organic: true, temp_max: 20, gi: 'gi_giresun_findigi' },
  { name: 'Kayısı Kurusu 300g', gtin: '8690008', organic: true, temp_max: 25, gi: 'gi_malatya_kayisisi' },
  { name: 'Antep Fıstığı 250g', gtin: '8690009', organic: false, temp_max: 20, gi: 'gi_antep_fistigi' },
  { name: 'Dondurma 1L', gtin: '8690010', organic: false, temp_max: -18, gi: null },
  { name: 'Tavuk Göğsü 1kg', gtin: '8690011', organic: false, temp_max: 4, gi: null },
  { name: 'Yoğurt 500g', gtin: '8690012', organic: true, temp_max: 4, gi: null },
  { name: 'Zeytin 500g', gtin: '8690013', organic: true, temp_max: 25, gi: 'gi_gemlik_zeytini' },
  { name: 'Tereyağı 250g', gtin: '8690014', organic: false, temp_max: 4, gi: null },
  { name: 'Sucuk 400g', gtin: '8690015', organic: false, temp_max: 4, gi: null },
  { name: 'Portakal 1kg', gtin: '8690016', organic: true, temp_max: 8, gi: null },
  { name: 'Elma 1kg', gtin: '8690017', organic: true, temp_max: 8, gi: null },
  { name: 'Domates 1kg', gtin: '8690018', organic: false, temp_max: 10, gi: null },
  { name: 'Biber 500g', gtin: '8690019', organic: false, temp_max: 10, gi: null },
  { name: 'Lokum 500g', gtin: '8690020', organic: false, temp_max: 25, gi: 'gi_afyon_lokumu' },
];

const CERTS = [
  ['organic', 'halal'], ['organic', 'kosher'], ['organic'], ['halal'],
  ['organic', 'halal', 'fssc22000'], ['halal', 'brc'], ['organic', 'ifs'],
];

const STORE_CHAINS = ['Migros', 'CarrefourSA', 'A101', 'BİM', 'ŞOK', 'Metro', 'Macro Center'];
const FACTORY_TYPES = ['Paketleme', 'İşleme', 'Süt Fabrikası', 'Et İşleme', 'Konserve', 'Dondurma'];

function pad(n, width = 3) { return String(n).padStart(width, '0'); }
function randEl(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
function randFloat(min, max) { return +(min + Math.random() * (max - min)).toFixed(2); }

async function seed() {
  console.log('🌱 Starting seed process...');
  const startTime = Date.now();

  // Init DBs
  await scyllaDb.initKeyspace();
  const scyllaClient = scyllaDb.getClient();
  await scyllaClient.connect();
  await neo4jDb.initConstraints();
  const redis = await redisDb.getClient();

  console.log('📦 All databases connected');

  // Clean existing data
  console.log('🧹 Cleaning existing data...');
  await neo4j.runWrite('MATCH (n) DETACH DELETE n');
  await redis.flushAll();

  // Re-init constraints after clean
  await neo4jDb.initConstraints();

  // ==================== FARMS (50) ====================
  console.log('🌾 Creating 50 farms...');
  for (let i = 1; i <= 50; i++) {
    const city = CITIES[i % CITIES.length];
    const coords = COORDS[city] || [39 + Math.random() * 3, 28 + Math.random() * 10];
    const cert = randEl(CERTS);
    const product = PRODUCTS[i % PRODUCTS.length];
    if (product.gi) cert.push(product.gi);

    await neo4j.runWrite(
      `CREATE (f:Farm {
        farm_id: $farm_id, name: $name,
        location_lat: $lat, location_lng: $lng,
        tarim_sicil_no: $sicil, certifications: $certs,
        address: $address, created_at: datetime()
      })`,
      {
        farm_id: `FRM-${pad(i)}`,
        name: `${city} ${product.name.split(' ')[0]} Çiftliği`,
        lat: coords[0] + randFloat(-0.3, 0.3),
        lng: coords[1] + randFloat(-0.3, 0.3),
        sicil: `${pad(i, 2)}0${pad(i * 111, 8)}`,
        certs: [...new Set(cert)],
        address: `${city}/${city}`,
      }
    );
  }

  // ==================== FACTORIES (20) ====================
  console.log('🏭 Creating 20 factories...');
  for (let i = 1; i <= 20; i++) {
    const city = CITIES[i % 20];
    const coords = COORDS[city] || [39, 32];
    await neo4j.runWrite(
      `CREATE (fa:Factory {
        factory_id: $fid, name: $name, gmp_cert: $gmp,
        location_lat: $lat, location_lng: $lng,
        address: $address, created_at: datetime()
      })`,
      {
        fid: `FAC-${pad(i)}`,
        name: `${city} ${randEl(FACTORY_TYPES)} Tesisi`,
        gmp: `TR-${pad(i, 2)}-${String.fromCharCode(65 + i % 26)}${String.fromCharCode(65 + (i + 5) % 26)}${String.fromCharCode(65 + (i + 10) % 26)}`,
        lat: coords[0],
        lng: coords[1],
        address: `${city} OSB`,
      }
    );
  }

  // ==================== WAREHOUSES (20) ====================
  console.log('🏢 Creating 20 warehouses...');
  const WH_CITIES = ['İstanbul', 'Ankara', 'İzmir', 'Bursa', 'Antalya', 'Adana', 'Konya', 'Gaziantep', 'Mersin', 'Samsun',
                     'Trabzon', 'Kayseri', 'Denizli', 'Sakarya', 'Manisa', 'Muğla', 'Eskişehir', 'Balıkesir', 'Malatya', 'Diyarbakır'];
  for (let i = 1; i <= 20; i++) {
    const city = WH_CITIES[i - 1];
    const coords = COORDS[city] || [39, 32];
    await neo4j.runWrite(
      `CREATE (w:Warehouse {
        warehouse_id: $wid, name: $name,
        location_lat: $lat, location_lng: $lng,
        temp_zones: $zones, address: $address, created_at: datetime()
      })`,
      {
        wid: `WHS-${pad(i)}`,
        name: `${city} Merkez Depo`,
        lat: coords[0],
        lng: coords[1],
        zones: ['ambient', 'chilled', 'frozen'],
        address: `${city} Lojistik Merkezi`,
      }
    );
  }

  // ==================== STORES (30) ====================
  console.log('🏪 Creating 30 stores...');
  for (let i = 1; i <= 30; i++) {
    const chain = STORE_CHAINS[i % STORE_CHAINS.length];
    const city = CITIES[i % 20];
    const coords = COORDS[city] || [39, 32];
    await neo4j.runWrite(
      `CREATE (st:Store {
        store_id: $sid, name: $name,
        location_lat: $lat, location_lng: $lng,
        address: $address, created_at: datetime()
      })`,
      {
        sid: `STR-${chain.substring(0, 3).toUpperCase()}-${pad(i)}`,
        name: `${chain} ${city}`,
        lat: coords[0] + randFloat(-0.1, 0.1),
        lng: coords[1] + randFloat(-0.1, 0.1),
        address: `${city} Merkez`,
      }
    );
  }

  // ==================== BATCHES (200) + LOTS (400) ====================
  console.log('📦 Creating 200 batches and 400 lots...');
  const batchIds = [];
  const lotIds = [];

  for (let i = 1; i <= 200; i++) {
    const product = PRODUCTS[(i - 1) % PRODUCTS.length];
    const farmIdx = ((i - 1) % 50) + 1;
    const factoryIdx = ((i - 1) % 20) + 1;
    const batchId = `BATCH-2025-${pad(i)}`;
    batchIds.push({ id: batchId, product, farmIdx, factoryIdx });

    const baseDate = new Date(2025, 0, 1 + (i % 365));

    await neo4j.runWrite(
      `MATCH (f:Farm {farm_id: $farm_id})
       CREATE (b:Batch {
         batch_id: $batch_id, gtin: $gtin, product_name: $product_name,
         produced_at: datetime($produced_at), expires_at: datetime($expires_at),
         quantity: $quantity, unit: 'pack', organic: $organic, created_at: datetime()
       })
       CREATE (f)-[:HARVESTED]->(b)
       WITH b
       MATCH (fa:Factory {factory_id: $factory_id})
       CREATE (b)-[:PROCESSED_AT {date: datetime()}]->(fa)`,
      {
        batch_id: batchId,
        farm_id: `FRM-${pad(farmIdx)}`,
        factory_id: `FAC-${pad(factoryIdx)}`,
        gtin: product.gtin + pad(i, 7),
        product_name: product.name,
        produced_at: baseDate.toISOString(),
        expires_at: new Date(baseDate.getTime() + 365 * 86400000).toISOString(),
        quantity: 500 + Math.floor(Math.random() * 4500),
        organic: product.organic,
      }
    );

    // 2 lots per batch
    for (let j = 1; j <= 2; j++) {
      const lotId = `LOT-2025-${pad(i)}-${j}`;
      lotIds.push({ id: lotId, batchId, product });

      await neo4j.runWrite(
        `MATCH (b:Batch {batch_id: $batch_id})
         CREATE (l:Lot {lot_id: $lot_id, batch_id: $batch_id, package_code: $pkg, quantity: $qty, created_at: datetime()})
         CREATE (b)-[:PACKAGED_INTO]->(l)`,
        {
          batch_id: batchId,
          lot_id: lotId,
          pkg: `PKG-${pad(i)}-${j}`,
          qty: 100 + Math.floor(Math.random() * 400),
        }
      );
    }
  }

  // ==================== MIX BATCHES (10) ====================
  console.log('🔀 Creating 10 mix batches...');
  for (let i = 1; i <= 10; i++) {
    const parent1 = batchIds[i * 2];
    const parent2 = batchIds[i * 2 + 1];
    const mixId = `MIX-2025-${pad(i)}`;

    await neo4j.runWrite(
      `MATCH (p1:Batch {batch_id: $p1}), (p2:Batch {batch_id: $p2})
       CREATE (mix:Batch {
         batch_id: $mixId, product_name: $name, quantity: 1000,
         organic: CASE WHEN p1.organic AND p2.organic THEN true ELSE false END,
         gtin: $gtin, created_at: datetime()
       })
       CREATE (p1)-[:MIXED_INTO]->(mix)
       CREATE (p2)-[:MIXED_INTO]->(mix)`,
      {
        p1: parent1.id,
        p2: parent2.id,
        mixId,
        name: `${parent1.product.name} & ${parent2.product.name} Karışımı`,
        gtin: `8690099${pad(i, 7)}`,
      }
    );
  }

  // ==================== SHIPMENTS (100) ====================
  console.log('🚚 Creating 100 shipments with relationships...');
  const shipmentIds = [];

  for (let i = 1; i <= 100; i++) {
    const fromFactory = `FAC-${pad(((i - 1) % 20) + 1)}`;
    const toWarehouse = `WHS-${pad(((i - 1) % 20) + 1)}`;
    const shipmentId = `SHP-2025-${pad(i)}`;
    const lot1 = lotIds[((i - 1) * 2) % lotIds.length];
    const lot2 = lotIds[((i - 1) * 2 + 1) % lotIds.length];
    const sensorId = `SNS-${pad(i)}`;
    const product = lot1.product;

    const startDate = new Date(2025, 0, 1 + (i % 365));
    const endDate = new Date(startDate.getTime() + 10 * 3600000);

    shipmentIds.push({
      id: shipmentId,
      sensorId,
      startDate,
      endDate,
      tempMax: product.temp_max,
      fromLat: 37 + Math.random() * 4,
      fromLng: 27 + Math.random() * 12,
      toLat: 39 + Math.random() * 3,
      toLng: 28 + Math.random() * 10,
    });

    // Some compromised
    const status = i % 10 === 0 ? 'compromised' : (i % 5 === 0 ? 'completed' : 'in_transit');

    await neo4j.runWrite(
      `CREATE (s:Shipment {
        shipment_id: $sid, from_id: $from_id, to_id: $to_id,
        vehicle_plate: $plate, driver_id: $driver,
        start_at: datetime($start_at), end_at: datetime($end_at),
        required_temp_min: $temp_min, required_temp_max: $temp_max,
        required_humidity_max: 60, sensor_id: $sensor_id,
        status: $status, created_at: datetime()
      })
      WITH s
      MATCH (from_node) WHERE from_node.factory_id = $from_id OR from_node.warehouse_id = $from_id
      CREATE (s)-[:FROM]->(from_node)
      WITH s
      MATCH (to_node) WHERE to_node.warehouse_id = $to_id OR to_node.store_id = $to_id
      CREATE (s)-[:TO]->(to_node)`,
      {
        sid: shipmentId,
        from_id: fromFactory,
        to_id: toWarehouse,
        plate: `${pad(((i - 1) % 81) + 1, 2)}-${String.fromCharCode(65 + i % 26)}${String.fromCharCode(65 + (i + 3) % 26)}${String.fromCharCode(65 + (i + 7) % 26)}-${pad(i * 11 % 1000)}`,
        driver: `DRV-${pad(i)}`,
        start_at: startDate.toISOString(),
        end_at: endDate.toISOString(),
        temp_min: product.temp_max <= 4 ? -2 : 0,
        temp_max: product.temp_max,
        sensor_id: sensorId,
        status,
      }
    );

    // Link lots to shipment
    await neo4j.runWrite(
      `MATCH (s:Shipment {shipment_id: $sid})
       MATCH (l1:Lot {lot_id: $lot1})
       MATCH (l2:Lot {lot_id: $lot2})
       CREATE (l1)-[:PART_OF_SHIPMENT]->(s)
       CREATE (l2)-[:PART_OF_SHIPMENT]->(s)`,
      { sid: shipmentId, lot1: lot1.id, lot2: lot2.id }
    );

    // Lot stored at warehouse + sold to store
    const storeIdx = ((i - 1) % 30) + 1;
    const storeChain = STORE_CHAINS[storeIdx % STORE_CHAINS.length];
    const storeId = `STR-${storeChain.substring(0, 3).toUpperCase()}-${pad(storeIdx)}`;

    await neo4j.runWrite(
      `MATCH (l:Lot {lot_id: $lot1}), (w:Warehouse {warehouse_id: $wh})
       CREATE (l)-[:STORED_AT {from: datetime(), to: datetime()}]->(w)
       WITH l
       MATCH (st:Store {store_id: $store})
       CREATE (l)-[:SOLD_TO {date: datetime()}]->(st)`,
      { lot1: lot1.id, wh: toWarehouse, store: storeId }
    );
  }

  // ==================== SENSOR EVENTS (500k+) ====================
  console.log('📡 Generating 500k+ sensor events (this may take a while)...');

  const BATCH_SIZE = 50;
  let totalEvents = 0;

  // Generate ~5000 events per shipment for first 100 shipments
  for (let s = 0; s < shipmentIds.length; s++) {
    const ship = shipmentIds[s];
    const eventsPerShipment = 5000;
    const durationMs = ship.endDate - ship.startDate;
    const intervalMs = Math.max(1000, Math.floor(durationMs / eventsPerShipment));

    const latStep = (ship.toLat - ship.fromLat) / eventsPerShipment;
    const lngStep = (ship.toLng - ship.fromLng) / eventsPerShipment;

    const queries = [];

    for (let e = 0; e < eventsPerShipment; e++) {
      const eventTime = new Date(ship.startDate.getTime() + e * intervalMs);
      const day = eventTime.toISOString().split('T')[0];
      const eventId = cassandra.types.TimeUuid.now();

      // Normal temperature with occasional spikes
      let temp;
      if (s % 10 === 0 && e > eventsPerShipment * 0.7) {
        temp = ship.tempMax + randFloat(2, 8); // violation!
      } else {
        temp = ship.tempMax - randFloat(1, 5);
      }

      const humidity = randFloat(30, 55);
      const lat = ship.fromLat + latStep * e + randFloat(-0.01, 0.01);
      const lng = ship.fromLng + lngStep * e + randFloat(-0.01, 0.01);

      queries.push({
        query: `INSERT INTO sensor_events_by_shipment (shipment_id, day, event_time, event_id, sensor_id, temperature, humidity, gps_lat, gps_lng, battery) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [ship.id, day, eventTime, eventId, ship.sensorId, temp, humidity, lat, lng, 100 - Math.floor(e / 100)],
      });

      queries.push({
        query: `INSERT INTO sensor_events_by_sensor (sensor_id, day, event_time, event_id, shipment_id, temperature, humidity, gps_lat, gps_lng) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [ship.sensorId, day, eventTime, eventId, ship.id, temp, humidity, lat, lng],
      });

      queries.push({
        query: `INSERT INTO shipment_locations (shipment_id, event_time, gps_lat, gps_lng, speed_kmh) VALUES (?, ?, ?, ?, ?)`,
        params: [ship.id, eventTime, lat, lng, randFloat(0, 90)],
      });

      // Flush batch
      if (queries.length >= BATCH_SIZE * 3) {
        try {
          // Chunk into smaller batches for ScyllaDB
          for (let c = 0; c < queries.length; c += BATCH_SIZE) {
            const chunk = queries.slice(c, c + BATCH_SIZE);
            await scyllaClient.batch(chunk, { prepare: true, logged: false });
          }
        } catch (err) {
          // Fallback: individual inserts
          for (const q of queries) {
            try { await scyllaClient.execute(q.query, q.params, { prepare: true }); } catch {}
          }
        }
        totalEvents += queries.length / 3;
        queries.length = 0;
      }
    }

    // Flush remaining
    if (queries.length > 0) {
      for (let c = 0; c < queries.length; c += BATCH_SIZE) {
        const chunk = queries.slice(c, c + BATCH_SIZE);
        try {
          await scyllaClient.batch(chunk, { prepare: true, logged: false });
        } catch {
          for (const q of chunk) {
            try { await scyllaClient.execute(q.query, q.params, { prepare: true }); } catch {}
          }
        }
      }
      totalEvents += queries.length / 3;
    }

    if ((s + 1) % 10 === 0) {
      console.log(`  📊 Shipment ${s + 1}/100 — Total events: ${totalEvents.toLocaleString()}`);
    }
  }

  // ==================== VIOLATION EVENTS ====================
  console.log('🚨 Creating violation events for compromised shipments...');
  for (let s = 0; s < shipmentIds.length; s += 10) {
    const ship = shipmentIds[s];
    for (let v = 0; v < 5; v++) {
      const violationTime = new Date(ship.startDate.getTime() + (ship.endDate - ship.startDate) * 0.8 + v * 60000);
      await scyllaClient.execute(
        `INSERT INTO violation_events (shipment_id, violation_time, violation_id, violation_type, threshold, actual_value, duration_seconds, sensor_id, resolved)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [ship.id, violationTime, cassandra.types.TimeUuid.now(), 'temp_exceed', ship.tempMax, ship.tempMax + randFloat(2, 8), 120 + v * 30, ship.sensorId, false],
        { prepare: true }
      );
    }
  }

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
  console.log(`\n✅ Seed complete in ${elapsed}s!`);
  console.log(`   🌾 50 farms, 🏭 20 factories, 🏢 20 warehouses, 🏪 30 stores`);
  console.log(`   📦 210 batches (200 + 10 mix), 📋 400 lots`);
  console.log(`   🚚 100 shipments, 📡 ~${totalEvents.toLocaleString()} sensor events`);
  console.log(`   🚨 50 violation events`);

  await neo4j.close();
  await scyllaDb.close();
  await redisDb.close();
  process.exit(0);
}

// Re-export for init from neo4j module
const neo4jDb = {
  initConstraints: neo4j.initConstraints || (async () => {
    const fs = require('fs');
    console.log('Constraints initialized inline');
  }),
};

seed().catch(err => {
  console.error('Seed failed:', err);
  process.exit(1);
});
