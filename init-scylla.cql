-- =============================================
-- Farm-to-Fork Supply Chain — ScyllaDB Init
-- =============================================

CREATE KEYSPACE IF NOT EXISTS iot
  WITH REPLICATION = {'class': 'SimpleStrategy', 'replication_factor': 1}
  AND durable_writes = true;

USE iot;

-- Raw sensor events partitioned by shipment + day
CREATE TABLE IF NOT EXISTS sensor_events_by_shipment (
  shipment_id text,
  day text,
  event_time timestamp,
  event_id timeuuid,
  sensor_id text,
  temperature double,
  humidity double,
  gps_lat double,
  gps_lng double,
  battery int,
  PRIMARY KEY ((shipment_id, day), event_time, event_id)
) WITH CLUSTERING ORDER BY (event_time DESC)
  AND default_time_to_live = 31536000
  AND compaction = {'class': 'TimeWindowCompactionStrategy', 'compaction_window_size': 1, 'compaction_window_unit': 'DAYS'};

-- Raw sensor events partitioned by sensor + day
CREATE TABLE IF NOT EXISTS sensor_events_by_sensor (
  sensor_id text,
  day text,
  event_time timestamp,
  event_id timeuuid,
  shipment_id text,
  temperature double,
  humidity double,
  gps_lat double,
  gps_lng double,
  PRIMARY KEY ((sensor_id, day), event_time, event_id)
) WITH CLUSTERING ORDER BY (event_time DESC)
  AND default_time_to_live = 31536000;

-- Violation events (cold chain breaches)
CREATE TABLE IF NOT EXISTS violation_events (
  shipment_id text,
  violation_time timestamp,
  violation_id timeuuid,
  violation_type text,
  threshold double,
  actual_value double,
  duration_seconds int,
  sensor_id text,
  resolved boolean,
  PRIMARY KEY (shipment_id, violation_time, violation_id)
) WITH CLUSTERING ORDER BY (violation_time DESC);

-- Per-shipment daily aggregate stats (counter table)
CREATE TABLE IF NOT EXISTS shipment_daily_stats (
  shipment_id text,
  day text,
  event_count counter,
  violation_count counter,
  max_temp_cent counter,
  PRIMARY KEY (shipment_id, day)
);

-- Location tracking for map playback
CREATE TABLE IF NOT EXISTS shipment_locations (
  shipment_id text,
  event_time timestamp,
  gps_lat double,
  gps_lng double,
  speed_kmh double,
  PRIMARY KEY (shipment_id, event_time)
) WITH CLUSTERING ORDER BY (event_time DESC);

-- Audit log (append-only, immutable)
CREATE TABLE IF NOT EXISTS audit_log (
  entity_id text,
  event_time timestamp,
  event_id timeuuid,
  action text,
  entity_type text,
  details text,
  user_id text,
  hash text,
  prev_hash text,
  PRIMARY KEY (entity_id, event_time, event_id)
) WITH CLUSTERING ORDER BY (event_time DESC);
