// =============================================
// Farm-to-Fork Supply Chain — Neo4j Init Script
// =============================================

// --- Constraints (uniqueness) ---
CREATE CONSTRAINT batch_id_unique IF NOT EXISTS FOR (b:Batch) REQUIRE b.batch_id IS UNIQUE;
CREATE CONSTRAINT lot_id_unique IF NOT EXISTS FOR (l:Lot) REQUIRE l.lot_id IS UNIQUE;
CREATE CONSTRAINT shipment_id_unique IF NOT EXISTS FOR (s:Shipment) REQUIRE s.shipment_id IS UNIQUE;
CREATE CONSTRAINT farm_id_unique IF NOT EXISTS FOR (f:Farm) REQUIRE f.farm_id IS UNIQUE;
CREATE CONSTRAINT factory_id_unique IF NOT EXISTS FOR (fa:Factory) REQUIRE fa.factory_id IS UNIQUE;
CREATE CONSTRAINT warehouse_id_unique IF NOT EXISTS FOR (w:Warehouse) REQUIRE w.warehouse_id IS UNIQUE;
CREATE CONSTRAINT store_id_unique IF NOT EXISTS FOR (st:Store) REQUIRE st.store_id IS UNIQUE;

// --- Indexes ---
CREATE INDEX batch_gtin IF NOT EXISTS FOR (b:Batch) ON (b.gtin);
CREATE INDEX shipment_status IF NOT EXISTS FOR (s:Shipment) ON (s.status);
CREATE INDEX shipment_sensor IF NOT EXISTS FOR (s:Shipment) ON (s.sensor_id);
CREATE INDEX batch_organic IF NOT EXISTS FOR (b:Batch) ON (b.organic);
CREATE INDEX farm_certifications IF NOT EXISTS FOR (f:Farm) ON (f.certifications);

// --- Audit Log Node ---
CREATE CONSTRAINT audit_id_unique IF NOT EXISTS FOR (a:AuditLog) REQUIRE a.audit_id IS UNIQUE;
CREATE INDEX audit_entity IF NOT EXISTS FOR (a:AuditLog) ON (a.entity_id);
CREATE INDEX audit_timestamp IF NOT EXISTS FOR (a:AuditLog) ON (a.timestamp);
