/**
 * Supply Chain Entity CRUD Routes
 * Görev 2 — Farm, Factory, Batch, Lot, Shipment, Warehouse, Store
 */
const express = require('express');
const router = express.Router();
const QRCode = require('qrcode');
const neo4j = require('../db/neo4j');
const { adminRequired, authRequired } = require('../middleware/auth');
const { validateRequired, validateGtin, validateCoordinates } = require('../middleware/validation');
const { appendAuditLog } = require('../services/audit');

// ==================== FARMS ====================

router.post('/farms', authRequired, async (req, res) => {
  try {
    const { farm_id, name, location_lat, location_lng, tarim_sicil_no, certifications, address } = req.body;
    const check = validateRequired(req.body, ['farm_id', 'name']);
    if (!check.valid) return res.status(400).json({ error: check.error });

    const result = await neo4j.runWrite(
      `MERGE (f:Farm {farm_id: $farm_id})
       ON CREATE SET f.name = $name,
                     f.location_lat = $location_lat,
                     f.location_lng = $location_lng,
                     f.tarim_sicil_no = $tarim_sicil_no,
                     f.certifications = $certifications,
                     f.address = $address,
                     f.created_at = datetime()
       RETURN f, CASE WHEN f.created_at = datetime() THEN true ELSE false END AS created`,
      {
        farm_id,
        name,
        location_lat: location_lat || 0,
        location_lng: location_lng || 0,
        tarim_sicil_no: tarim_sicil_no || '',
        certifications: certifications || [],
        address: address || '',
      }
    );

    const farm = result[0].get('f').properties;
    await appendAuditLog(farm_id, 'Farm', 'CREATE', farm, req.user?.sub || 'system');
    res.status(201).json({ message: 'Farm created', farm });
  } catch (err) {
    if (err.message.includes('already exists')) return res.status(409).json({ error: 'Farm already exists' });
    console.error('Farm create error:', err);
    res.status(500).json({ error: err.message });
  }
});

router.get('/farms', authRequired, async (req, res) => {
  try {
    const result = await neo4j.runQuery('MATCH (f:Farm) RETURN f ORDER BY f.name LIMIT 1000');
    const farms = result.map(r => r.get('f').properties);
    res.json({ farms, total: farms.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/farms/:id', authRequired, async (req, res) => {
  try {
    const result = await neo4j.runQuery(
      'MATCH (f:Farm {farm_id: $id}) RETURN f',
      { id: req.params.id }
    );
    if (result.length === 0) return res.status(404).json({ error: 'Farm not found' });
    res.json(result[0].get('f').properties);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== FACTORIES ====================

router.post('/factories', authRequired, async (req, res) => {
  try {
    const { factory_id, name, gmp_cert, location_lat, location_lng, address } = req.body;
    const check = validateRequired(req.body, ['factory_id', 'name']);
    if (!check.valid) return res.status(400).json({ error: check.error });

    const result = await neo4j.runWrite(
      `MERGE (fa:Factory {factory_id: $factory_id})
       ON CREATE SET fa.name = $name,
                     fa.gmp_cert = $gmp_cert,
                     fa.location_lat = $location_lat,
                     fa.location_lng = $location_lng,
                     fa.address = $address,
                     fa.created_at = datetime()
       RETURN fa`,
      {
        factory_id,
        name,
        gmp_cert: gmp_cert || '',
        location_lat: location_lat || 0,
        location_lng: location_lng || 0,
        address: address || '',
      }
    );

    const factory = result[0].get('fa').properties;
    await appendAuditLog(factory_id, 'Factory', 'CREATE', factory, req.user?.sub || 'system');
    res.status(201).json({ message: 'Factory created', factory });
  } catch (err) {
    console.error('Factory create error:', err);
    res.status(500).json({ error: err.message });
  }
});

router.get('/factories', authRequired, async (req, res) => {
  try {
    const result = await neo4j.runQuery('MATCH (fa:Factory) RETURN fa ORDER BY fa.name LIMIT 1000');
    const factories = result.map(r => r.get('fa').properties);
    res.json({ factories, total: factories.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== WAREHOUSES ====================

router.post('/warehouses', authRequired, async (req, res) => {
  try {
    const { warehouse_id, name, location_lat, location_lng, temp_zones, address } = req.body;
    const check = validateRequired(req.body, ['warehouse_id', 'name']);
    if (!check.valid) return res.status(400).json({ error: check.error });

    const result = await neo4j.runWrite(
      `MERGE (w:Warehouse {warehouse_id: $warehouse_id})
       ON CREATE SET w.name = $name,
                     w.location_lat = $location_lat,
                     w.location_lng = $location_lng,
                     w.temp_zones = $temp_zones,
                     w.address = $address,
                     w.created_at = datetime()
       RETURN w`,
      {
        warehouse_id,
        name,
        location_lat: location_lat || 0,
        location_lng: location_lng || 0,
        temp_zones: temp_zones || ['ambient'],
        address: address || '',
      }
    );

    const warehouse = result[0].get('w').properties;
    await appendAuditLog(warehouse_id, 'Warehouse', 'CREATE', warehouse, req.user?.sub || 'system');
    res.status(201).json({ message: 'Warehouse created', warehouse });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/warehouses', authRequired, async (req, res) => {
  try {
    const result = await neo4j.runQuery('MATCH (w:Warehouse) RETURN w ORDER BY w.name LIMIT 1000');
    res.json({ warehouses: result.map(r => r.get('w').properties) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== STORES ====================

router.post('/stores', authRequired, async (req, res) => {
  try {
    const { store_id, name, location_lat, location_lng, address } = req.body;
    const check = validateRequired(req.body, ['store_id', 'name']);
    if (!check.valid) return res.status(400).json({ error: check.error });

    const result = await neo4j.runWrite(
      `MERGE (st:Store {store_id: $store_id})
       ON CREATE SET st.name = $name,
                     st.location_lat = $location_lat,
                     st.location_lng = $location_lng,
                     st.address = $address,
                     st.created_at = datetime()
       RETURN st`,
      {
        store_id, name,
        location_lat: location_lat || 0,
        location_lng: location_lng || 0,
        address: address || '',
      }
    );

    const store = result[0].get('st').properties;
    await appendAuditLog(store_id, 'Store', 'CREATE', store, req.user?.sub || 'system');
    res.status(201).json({ message: 'Store created', store });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/stores', authRequired, async (req, res) => {
  try {
    const result = await neo4j.runQuery('MATCH (st:Store) RETURN st ORDER BY st.name LIMIT 1000');
    res.json({ stores: result.map(r => r.get('st').properties) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== BATCHES ====================

router.post('/batches', authRequired, async (req, res) => {
  try {
    const { batch_id, farm_id, factory_id, gtin, product_name, produced_at, expires_at, quantity, unit, organic } = req.body;
    const check = validateRequired(req.body, ['batch_id', 'farm_id', 'product_name']);
    if (!check.valid) return res.status(400).json({ error: check.error });

    if (gtin && !validateGtin(gtin)) {
      return res.status(400).json({ error: 'Invalid GTIN format (13-14 digits required)' });
    }

    // Create Batch + HARVESTED relationship to Farm + optional PROCESSED_AT
    let cypher = `
      MATCH (f:Farm {farm_id: $farm_id})
      MERGE (b:Batch {batch_id: $batch_id})
      ON CREATE SET b.gtin = $gtin,
                    b.product_name = $product_name,
                    b.produced_at = datetime($produced_at),
                    b.expires_at = datetime($expires_at),
                    b.quantity = $quantity,
                    b.unit = $unit,
                    b.organic = $organic,
                    b.created_at = datetime()
      MERGE (f)-[:HARVESTED]->(b)
    `;

    const params = {
      batch_id,
      farm_id,
      gtin: gtin || '',
      product_name,
      produced_at: produced_at || new Date().toISOString(),
      expires_at: expires_at || new Date(Date.now() + 365 * 86400000).toISOString(),
      quantity: quantity || 0,
      unit: unit || 'pack',
      organic: organic || false,
    };

    if (factory_id) {
      cypher += `
      WITH b
      MATCH (fa:Factory {factory_id: $factory_id})
      MERGE (b)-[:PROCESSED_AT {date: datetime()}]->(fa)
      `;
      params.factory_id = factory_id;
    }

    cypher += ` RETURN b`;

    const result = await neo4j.runWrite(cypher, params);
    if (result.length === 0) return res.status(404).json({ error: 'Farm not found' });

    const batch = result[0].get('b').properties;

    // Generate QR URL
    const qrUrl = `/trace/${gtin || batch_id}/${batch_id}`;

    await appendAuditLog(batch_id, 'Batch', 'CREATE', { ...batch, qr_url: qrUrl }, req.user?.sub || 'system');
    res.status(201).json({ message: 'Batch created', batch, qr_url: qrUrl });
  } catch (err) {
    console.error('Batch create error:', err);
    res.status(500).json({ error: err.message });
  }
});

router.get('/batches', authRequired, async (req, res) => {
  try {
    const result = await neo4j.runQuery(
      `MATCH (b:Batch)
       OPTIONAL MATCH (f:Farm)-[:HARVESTED]->(b)
       RETURN b, f.name AS farm_name ORDER BY b.created_at DESC LIMIT 1000`
    );
    const batches = result.map(r => ({
      ...r.get('b').properties,
      farm_name: r.get('farm_name'),
    }));
    res.json({ batches, total: batches.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/batches/:id', authRequired, async (req, res) => {
  try {
    const result = await neo4j.runQuery(
      `MATCH (b:Batch {batch_id: $id})
       OPTIONAL MATCH (f:Farm)-[:HARVESTED]->(b)
       OPTIONAL MATCH (b)-[:PROCESSED_AT]->(fa:Factory)
       RETURN b, f, fa`,
      { id: req.params.id }
    );
    if (result.length === 0) return res.status(404).json({ error: 'Batch not found' });
    const r = result[0];
    res.json({
      batch: r.get('b').properties,
      farm: r.get('f')?.properties || null,
      factory: r.get('fa')?.properties || null,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== LOTS ====================

router.post('/lots', authRequired, async (req, res) => {
  try {
    const { lot_id, batch_id, package_code, quantity } = req.body;
    const check = validateRequired(req.body, ['lot_id', 'batch_id']);
    if (!check.valid) return res.status(400).json({ error: check.error });

    const result = await neo4j.runWrite(
      `MATCH (b:Batch {batch_id: $batch_id})
       MERGE (l:Lot {lot_id: $lot_id})
       ON CREATE SET l.batch_id = $batch_id,
                     l.package_code = $package_code,
                     l.quantity = $quantity,
                     l.created_at = datetime()
       MERGE (b)-[:PACKAGED_INTO]->(l)
       RETURN l`,
      {
        lot_id,
        batch_id,
        package_code: package_code || '',
        quantity: quantity || 0,
      }
    );

    if (result.length === 0) return res.status(404).json({ error: 'Batch not found' });
    const lot = result[0].get('l').properties;
    await appendAuditLog(lot_id, 'Lot', 'CREATE', lot, req.user?.sub || 'system');
    res.status(201).json({ message: 'Lot created', lot });
  } catch (err) {
    console.error('Lot create error:', err);
    res.status(500).json({ error: err.message });
  }
});

router.get('/lots', authRequired, async (req, res) => {
  try {
    const result = await neo4j.runQuery(
      `MATCH (l:Lot)
       OPTIONAL MATCH (b:Batch)-[:PACKAGED_INTO]->(l)
       RETURN l, b.batch_id AS batch_id ORDER BY l.created_at DESC LIMIT 1000`
    );
    res.json({ lots: result.map(r => ({ ...r.get('l').properties, batch_id: r.get('batch_id') })) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== SHIPMENTS ====================

router.post('/shipments', authRequired, async (req, res) => {
  try {
    const {
      shipment_id, from_id, from_type, to_id, to_type,
      lots, vehicle_plate, driver_id,
      start_at, end_at, required_temp_min, required_temp_max,
      required_humidity_max, sensor_id
    } = req.body;

    const check = validateRequired(req.body, ['shipment_id', 'from_id', 'to_id']);
    if (!check.valid) return res.status(400).json({ error: check.error });

    // Create Shipment node
    const shipmentResult = await neo4j.runWrite(
      `MERGE (s:Shipment {shipment_id: $shipment_id})
       ON CREATE SET s.from_id = $from_id,
                     s.to_id = $to_id,
                     s.vehicle_plate = $vehicle_plate,
                     s.driver_id = $driver_id,
                     s.start_at = datetime($start_at),
                     s.end_at = CASE WHEN $end_at IS NOT NULL THEN datetime($end_at) ELSE null END,
                     s.required_temp_min = $required_temp_min,
                     s.required_temp_max = $required_temp_max,
                     s.required_humidity_max = $required_humidity_max,
                     s.sensor_id = $sensor_id,
                     s.status = 'in_transit',
                     s.created_at = datetime()
       RETURN s`,
      {
        shipment_id,
        from_id,
        to_id,
        vehicle_plate: vehicle_plate || '',
        driver_id: driver_id || '',
        start_at: start_at || new Date().toISOString(),
        end_at: end_at || null,
        required_temp_min: required_temp_min ?? -18,
        required_temp_max: required_temp_max ?? 4,
        required_humidity_max: required_humidity_max ?? 60,
        sensor_id: sensor_id || '',
      }
    );

    // Create FROM relationship (try Factory, then Warehouse)
    await neo4j.runWrite(
      `MATCH (s:Shipment {shipment_id: $shipment_id})
       OPTIONAL MATCH (from_fa:Factory {factory_id: $from_id})
       OPTIONAL MATCH (from_wh:Warehouse {warehouse_id: $from_id})
       WITH s, coalesce(from_fa, from_wh) AS origin
       WHERE origin IS NOT NULL
       MERGE (s)-[:FROM]->(origin)`,
      { shipment_id, from_id }
    );

    // Create TO relationship (try Warehouse, then Store)
    await neo4j.runWrite(
      `MATCH (s:Shipment {shipment_id: $shipment_id})
       OPTIONAL MATCH (to_wh:Warehouse {warehouse_id: $to_id})
       OPTIONAL MATCH (to_st:Store {store_id: $to_id})
       WITH s, coalesce(to_wh, to_st) AS destination
       WHERE destination IS NOT NULL
       MERGE (s)-[:TO]->(destination)`,
      { shipment_id, to_id }
    );

    // Link lots to shipment
    if (lots && lots.length > 0) {
      await neo4j.runWrite(
        `MATCH (s:Shipment {shipment_id: $shipment_id})
         UNWIND $lots AS lotId
         MATCH (l:Lot {lot_id: lotId})
         MERGE (l)-[:PART_OF_SHIPMENT]->(s)`,
        { shipment_id, lots }
      );
    }

    const shipment = shipmentResult[0].get('s').properties;
    await appendAuditLog(shipment_id, 'Shipment', 'CREATE', shipment, req.user?.sub || 'system');
    res.status(201).json({ message: 'Shipment created', shipment });
  } catch (err) {
    console.error('Shipment create error:', err);
    res.status(500).json({ error: err.message });
  }
});

router.get('/shipments', authRequired, async (req, res) => {
  try {
    const status = req.query.status;
    let cypher = `MATCH (s:Shipment)`;
    const params = {};

    if (status) {
      cypher += ` WHERE s.status = $status`;
      params.status = status;
    }

    cypher += ` RETURN s ORDER BY s.created_at DESC LIMIT 1000`;
    const result = await neo4j.runQuery(cypher, params);
    res.json({ shipments: result.map(r => r.get('s').properties) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/shipments/:id', authRequired, async (req, res) => {
  try {
    const result = await neo4j.runQuery(
      `MATCH (s:Shipment {shipment_id: $id})
       OPTIONAL MATCH (s)-[:FROM]->(origin)
       OPTIONAL MATCH (s)-[:TO]->(dest)
       OPTIONAL MATCH (l:Lot)-[:PART_OF_SHIPMENT]->(s)
       RETURN s, origin, dest, collect(l.lot_id) AS lots`,
      { id: req.params.id }
    );
    if (result.length === 0) return res.status(404).json({ error: 'Shipment not found' });
    const r = result[0];
    res.json({
      shipment: r.get('s').properties,
      origin: r.get('origin')?.properties || null,
      destination: r.get('dest')?.properties || null,
      lots: r.get('lots'),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== BATCH MIX (MIXED_INTO) ====================

router.post('/batches/mix', authRequired, async (req, res) => {
  try {
    const { parent_batch_ids, child_batch_id, product_name, quantity, gtin } = req.body;
    const check = validateRequired(req.body, ['parent_batch_ids', 'child_batch_id', 'product_name']);
    if (!check.valid) return res.status(400).json({ error: check.error });

    const result = await neo4j.runWrite(
      `MERGE (child:Batch {batch_id: $child_batch_id})
       ON CREATE SET child.product_name = $product_name,
                     child.quantity = $quantity,
                     child.gtin = $gtin,
                     child.organic = false,
                     child.created_at = datetime()
       WITH child
       UNWIND $parent_batch_ids AS pid
       MATCH (parent:Batch {batch_id: pid})
       MERGE (parent)-[:MIXED_INTO]->(child)
       RETURN child, collect(parent.organic) AS parent_organics`,
      {
        parent_batch_ids,
        child_batch_id,
        product_name,
        quantity: quantity || 0,
        gtin: gtin || '',
      }
    );

    // Organic inheritance — all parents must be organic
    if (result.length > 0) {
      const parentOrganics = result[0].get('parent_organics');
      const allOrganic = parentOrganics.every(o => o === true);

      await neo4j.runWrite(
        `MATCH (b:Batch {batch_id: $child_batch_id}) SET b.organic = $organic`,
        { child_batch_id, organic: allOrganic }
      );
    }

    await appendAuditLog(child_batch_id, 'Batch', 'MIX', { parent_batch_ids, child_batch_id }, req.user?.sub || 'system');
    res.status(201).json({ message: 'Batch mixed', child_batch_id });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== LOT SOLD TO STORE ====================

router.post('/lots/:lot_id/sell', authRequired, async (req, res) => {
  try {
    const { store_id, sold_at } = req.body;
    const check = validateRequired(req.body, ['store_id']);
    if (!check.valid) return res.status(400).json({ error: check.error });

    await neo4j.runWrite(
      `MATCH (l:Lot {lot_id: $lot_id}), (st:Store {store_id: $store_id})
       MERGE (l)-[:SOLD_TO {date: datetime($sold_at)}]->(st)`,
      {
        lot_id: req.params.lot_id,
        store_id,
        sold_at: sold_at || new Date().toISOString(),
      }
    );

    await appendAuditLog(req.params.lot_id, 'Lot', 'SOLD', { store_id }, req.user?.sub || 'system');
    res.json({ message: 'Lot sold to store' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== LOT STORED AT WAREHOUSE ====================

router.post('/lots/:lot_id/store', authRequired, async (req, res) => {
  try {
    const { warehouse_id, from_date, to_date } = req.body;
    const check = validateRequired(req.body, ['warehouse_id']);
    if (!check.valid) return res.status(400).json({ error: check.error });

    await neo4j.runWrite(
      `MATCH (l:Lot {lot_id: $lot_id}), (w:Warehouse {warehouse_id: $warehouse_id})
       MERGE (l)-[:STORED_AT {from: datetime($from_date), to: CASE WHEN $to_date IS NOT NULL THEN datetime($to_date) ELSE null END}]->(w)`,
      {
        lot_id: req.params.lot_id,
        warehouse_id,
        from_date: from_date || new Date().toISOString(),
        to_date: to_date || null,
      }
    );

    res.json({ message: 'Lot stored at warehouse' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== QR CODE GENERATION ====================

router.get('/qr/:gtin/:batch_id', async (req, res) => {
  try {
    const url = `${req.protocol}://${req.get('host')}/trace/${req.params.gtin}/${req.params.batch_id}`;
    const qr = await QRCode.toDataURL(url, { width: 300, margin: 2 });
    res.json({ qr_code: qr, url });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
