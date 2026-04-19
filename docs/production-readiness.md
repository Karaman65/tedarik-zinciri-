# Production Readiness Document — Farm-to-Fork Traceability Platform

> **Proje:** P16 — Tedarik Zinciri İzlenebilirlik
> **Sürüm:** 1.0.0
> **Tarih:** Nisan 2025
> **Hazırlayan:** Tedarik Zinciri Geliştirme Ekibi

---

## İçindekiler

1. [Audit Trail & Immutability](#1-audit-trail--immutability)
2. [Scale — IoT Ingest & Query Performance](#2-scale--iot-ingest--query-performance)
3. [AB 2017/625 Uyum & Veri Minimizasyonu](#3-ab-2017625-uyum--veri-minimizasyonu)
4. [Neo4j Production Yapılandırması](#4-neo4j-production-yapılandırması)
5. [ScyllaDB Production Yapılandırması](#5-scylladb-production-yapılandırması)
6. [Redis Production Yapılandırması](#6-redis-production-yapılandırması)
7. [Güvenlik (Security)](#7-güvenlik-security)
8. [İzleme ve Gözlemlenebilirlik (Monitoring & Observability)](#8-i̇zleme-ve-gözlemlenebilirlik-monitoring--observability)
9. [Yedekleme ve Felaket Kurtarma (Backup & DR)](#9-yedekleme-ve-felaket-kurtarma-backup--dr)
10. [CI/CD ve Deployment](#10-cicd-ve-deployment)

---

## 1. Audit Trail & Immutability

### 1.1 Problem
Gıda güvenliği olaylarında audit trail **yasal delil** niteliğindedir. Bir batch kaydının sonradan değiştirilmesi, soruşturmayı baltalayabilir. **5996 sayılı Kanun** ve **AB 2017/625** kayıtların bütünlüğünü zorunlu kılar.

### 1.2 Mimari Yaklaşım

#### Append-Only (Değiştirilemez) Audit Log
- Tüm entity CRUD işlemleri `audit_log` tablosuna yazılır
- ScyllaDB tablosu **sadece INSERT** içerir — **UPDATE/DELETE yok**
- Application layer'da UPDATE query'si **tamamen engellendi**
- Neo4j'de `AuditLog` node'ları oluşturulur — silinmez

#### Blockchain-Lite Hash Chain
```
Event N:
  data = {entity_id, action, details, timestamp}
  prev_hash = Event(N-1).hash
  hash = SHA-256(JSON(data) + prev_hash)
```

- Her audit event önceki event'in hash'ini referans eder
- Zincir kırılırsa → **tamper detected** (kurcalama tespit edildi)
- Genesis block'u `prev_hash: "GENESIS"` ile başlar
- `GET /admin/audit-trail/:entity_id` → `chain_valid: true/false`

#### Doğrulama
```javascript
// Chain verification
let valid = true;
let lastHash = 'GENESIS';
for (const event of events) {
  if (event.prev_hash !== lastHash) { valid = false; break; }
  lastHash = event.hash;
}
```

### 1.3 Saklama Süresi
- **ScyllaDB raw audit log:** TTL yok → süresiz (10 yıl+ legal requirement)
- **Neo4j AuditLog node:** Kalıcı
- MASAK uyumlu: 10 yıl saklama garantisi

### 1.4 Production Önerileri
- Audit log tablosuna `ALTER TABLE ... WITH gc_grace_seconds = 0` **uygulanmamalı**
- ScyllaDB tombstone'lar audit log'da oluşmamalı (DELETE yok zaten)
- Harici backup'a audit log öncelikli dahil edilmeli
- Fraud detection: hash chain verification günlük cron job

---

## 2. Scale — IoT Ingest & Query Performance

### 2.1 Yük Analizi

| Parametre | Değer |
|-----------|-------|
| Sensör sayısı | 10,000 |
| Event frekansı | 1/dakika |
| Günlük event | 14.4 milyon |
| Aylık event | ~432 milyon |
| Yıllık event | ~5.2 milyar |
| Event boyutu | ~200 byte |
| Günlük veri | ~2.88 GB |
| Yıllık veri | ~1 TB |

### 2.2 ScyllaDB Partition Strategy

**Partition Key:** `(shipment_id, day)`
- Bir shipment günde max ~1440 event (dakikada 1)
- Partition boyutu: ~288 KB → **ideal** (ScyllaDB önerisi <100MB)
- Day bucketing sayesinde partitioning doğal olarak dağılır

**Tehlike:** Aşırı büyük partition'lar → **hot partition** riski
- Çözüm: `day` bucketing zaten uygulanmış
- Ultra yoğun sensörler (saniyede 1) için `hour` bucketing'e geçilebilir

**Compaction:** `TimeWindowCompactionStrategy` (TWCS)
- IoT time-series için ideal — eski SSTable'ları verimli birleştirir
- `compaction_window_size: 1`, `compaction_window_unit: DAYS`

### 2.3 Neo4j Recall Query Optimizasyonu

**Hedef:** 10k batch + 100k relationship → **<100ms recall**

**Stratejiler:**
1. **İndeks kullanımı:** `batch_id_unique` constraint + `batch_gtin` index
2. **İlişki tiplerini sınırlama:** Cypher'da explicit relationship types → DB her yöne taramaz
3. **LIMIT:** Downstream traversal'da `LIMIT 1000` → sonsuz döngü yok
4. **Redis cache:** Recall sonucu 5 dakika cache → tekrar sorgu **<1ms**
5. **Warm-up:** Sık sorgulanan batch'ler için periodically cache'e yazma

**Benchmark beklentisi:**
```
10k batch / 100k relationship:
  - Cold query: ~50-80ms
  - Warm (cached): <5ms
  - Cache hit rate: >80%
```

### 2.4 Horizontal Scaling

**ScyllaDB:**
- Yeni node ekleme: `nodetool status`, automatic rebalancing
- vnodes: 256 (default), shard-per-core mimarisi
- Multi-datacenter: `NetworkTopologyStrategy` ile

**Neo4j:**
- Causal Cluster (Enterprise): Primary + Replica
- Community Edition: Single node (ödev kapsamı yeterli)
- Read replicas ile recall query yükü dağıtılabilir

**Redis:**
- Redis Cluster: 6+ node (3 master + 3 slave)
- Pub/Sub cluster-wide yayılır
- Sentinel ile high availability

---

## 3. AB 2017/625 Uyum & Veri Minimizasyonu

### 3.1 Regülasyon Gereksinimleri

**AB 2017/625 (Official Controls Regulation):**
- Gıda zincirinin her aşamasında izlenebilirlik zorunlu
- "One step back, one step forward" prensibi
- Hızlı geri çağırma (recall) kapasitesi
- Kayıtların minimum 5 yıl saklanması

**5996 Sayılı Kanun (Türkiye):**
- Gıda güvenliği verilerinin kayıt zorunluluğu
- Tarım Bakanlığı'na hızlı raporlama
- Üreticiden tüketiciye izlenebilirlik
- Organik ve coğrafi işaret iddiaları kanıtlanabilir olmalı

**KVKK / GDPR:**
- Kişisel veri minimizasyonu — **tüketici kişisel bilgisi TOPLANMAZ**
- Sensör verileri → IoT cihaz ID üzerinden, sürücü kişisel verisi yok
- QR taramada IP loglanmaz (sadece rate limit counter)

### 3.2 Veri Minimizasyonu Tasarımı

| Veri Katmanı | Toplanan | Toplanmayan |
|-------------|----------|-------------|
| Batch/Lot | ID, ürün, miktar, tarih | Tüketici bilgisi |
| Shipment | Plaka, güzergah, sıcaklık | Sürücü kişisel verisi |
| QR Scan | Timestamp, batch_id | Tüketici IP'si, konumu |
| Sensör | Cihaz ID, sıcaklık, GPS | Kim'e ait bilgisi |

### 3.3 Coğrafi İşaret ve Organik Sertifika Doğrulama

- Farm node'larına sertifika bilgisi (`certifications[]`) eklenir
- Batch organiklik durumu farm'dan miras alır
- **Mix kuralı:** Tüm parent batch'ler organik olmalı → tüm sertifikaların kesişimi
- Coğrafi işaret (`gi_*`) sertifikaları → üretim lokasyonu + tarım bakanlığı sicil no ile doğrulanır

---

## 4. Neo4j Production Yapılandırması

### 4.1 Memory Tuning
```properties
# neo4j.conf
dbms.memory.heap.initial_size=2g
dbms.memory.heap.max_size=4g
dbms.memory.pagecache.size=4g  # tüm graph memory'de tutulsun
```

### 4.2 Index & Constraint Best Practices
- Tüm lookup property'lerine index
- Unique constraint → implicit index oluşturur
- Composite index: `(Batch, gtin)` for QR lookup
- Full-text index: Ürün adı araması (future feature)

### 4.3 Query Optimization
- **PROFILE/EXPLAIN** ile query plan analizi
- Parametreli sorgular (injection koruması + plan cache)
- `allShortestPaths()` yerine explicit relationship types
- Early termination: `LIMIT` kullanımı

### 4.4 Backup
```bash
# Online backup (Enterprise) veya dump (Community)
neo4j-admin database dump neo4j --to-path=/backup/
# Cron: günlük 03:00
```

---

## 5. ScyllaDB Production Yapılandırması

### 5.1 Cluster Sizing

| Parametre | Geliştirme | Production |
|-----------|-----------|------------|
| Node sayısı | 1 | 3-5 |
| CPU/node | 2 | 8-16 |
| RAM/node | 2 GB | 16-32 GB |
| Disk | 50 GB | 500 GB NVMe |
| Replication | 1 | 3 |

### 5.2 Compaction Strategy
- **sensor_events_by_shipment:** TWCS (TimeWindow) — IoT time-series ideal
- **violation_events:** STCS (SizeTiered) — düşük yazım hacmi
- **audit_log:** STCS — append-only, tombstone yok

### 5.3 TTL & Data Lifecycle
| Tablo | TTL | Gerekçe |
|-------|-----|---------|
| sensor_events_by_* | 1 yıl | Raw data hacimli, aggregate yeterli |
| violation_events | Sınırsız | Yasal delil |
| audit_log | Sınırsız | 10 yıl saklama zorunluluğu |
| shipment_daily_stats | Sınırsız | Aggregated, düşük hacim |
| shipment_locations | 1 yıl | GPS track archive'lanabilir |

### 5.4 Monitoring
- `nodetool status` — cluster sağlığı
- `nodetool cfstats` — tablo istatistikleri
- Prometheus + ScyllaDB Monitoring Stack

---

## 6. Redis Production Yapılandırması

### 6.1 Memory Management
```conf
maxmemory 2gb
maxmemory-policy allkeys-lru
# Cache anahtarları TTL'le yönetilir, LRU fallback
```

### 6.2 Persistence
- **AOF (Append Only File):** Her yazım loglanır → veri kaybı minimize
- `appendfsync everysec` — kabul edilebilir performans/güvenlik dengesi
- RDB snapshot: günlük backup complement

### 6.3 Pub/Sub Production Concerns
- Subscriber disconnect edilirse mesaj kaybolur → **at-most-once** delivery
- Kritik alert'ler ScyllaDB'ye **de** yazılır (durability)
- Pub/Sub sadece real-time notification, kaynak ScyllaDB

### 6.4 Key Namespace
- `cache:*` → 300s TTL, LRU eviction uyumlu
- `dedup:*` → 60s TTL, otomatik temizleme
- `alert:*` → Set, manual cleanup veya TTL
- `sensor:*:last` → Son okuma, TTL yok, sayısı sınırlı

---

## 7. Güvenlik (Security)

### 7.1 Authentication & Authorization
- **JWT token:** HS256, configurable expiry
- **Roller:**
  - `admin` → Tüm endpoint'lere erişim
  - `device` → Sadece sensor ingest + last reading
  - `user` → Entity okuma, trace, certifications
- **Public:** `/trace/:gtin/:batch` ve `/health` — auth gerektirmez

### 7.2 Input Validation
- GTIN: 13-14 digit kontrolü
- Koordinat: lat [-90,90], lng [-180,180]
- Sıcaklık: [-100, 100] aralığı
- Tarih: ISO 8601 format doğrulama
- ID: String uzunluk kontrolü, XSS temizlik

### 7.3 Injection Prevention
- **Cypher injection:** Tüm sorgular parameterized (`$variable`)
- **CQL injection:** Prepared statements (`?` placeholders)
- **Redis command injection:** SDK üzerinden, raw command yok

### 7.4 Transport Security
- Production'da TLS/HTTPS zorunlu (nginx/traefik reverse proxy)
- Inter-service communication Docker network ile izole
- Neo4j bolt+s, Redis TLS modları

### 7.5 Secret Management
- `.env` dosyası `.gitignore`'da — **ASLA commit edilmez**
- Production: Kubernetes Secrets veya HashiCorp Vault
- JWT secret minimum 256-bit entropi

---

## 8. İzleme ve Gözlemlenebilirlik (Monitoring & Observability)

### 8.1 Structured Logging
```json
{
  "timestamp": "2025-09-20T14:30:00Z",
  "level": "warn",
  "service": "traceability-api",
  "event": "cold_chain_violation",
  "shipment_id": "SHP-042",
  "sensor_id": "SNS-042",
  "temperature": 7.8,
  "threshold": 4,
  "action": "alert_published"
}
```

- JSON formatında log → ELK Stack (Elasticsearch + Kibana) ile analiz
- Log level: `error > warn > info > debug`
- Audit event'leri `info` level'da loglanır

### 8.2 Metrics
- **API:** Response time (p50, p95, p99), error rate, throughput
- **Neo4j:** Query time, connection pool usage, cache hit ratio
- **ScyllaDB:** Write latency, read latency, compaction pending
- **Redis:** Memory usage, pub/sub messages, cache hit/miss
- **Custom:** Recall query time, sensor ingest rate, violation count

### 8.3 Alerting (Operasyonel)
- Response time p99 > 500ms → Slack notification
- Error rate > 1% → PagerDuty
- ScyllaDB disk usage > 80% → disk alert
- Redis memory > 90% → eviction warning

### 8.4 Health Check Endpoint
```json
GET /health
{
  "status": "healthy",
  "services": {
    "neo4j": {"status": "ok"},
    "scylladb": {"status": "ok"},
    "redis": {"status": "ok"}
  }
}
```
- Kubernetes liveness/readiness probe olarak kullanılır
- 503 status → downstream sistem müdahale eder

---

## 9. Yedekleme ve Felaket Kurtarma (Backup & DR)

### 9.1 Backup Stratejisi

| Component | Yöntem | Frekans | Saklama |
|-----------|--------|---------|---------|
| Neo4j | `neo4j-admin dump` | Günlük 03:00 | 30 gün |
| ScyllaDB | `nodetool snapshot` | Günlük 04:00 | 30 gün |
| Redis AOF | Continuous | Sürekli | 7 gün |
| Redis RDB | `BGSAVE` | 6 saatte 1 | 30 gün |

### 9.2 Recovery Procedure
1. **Redis:** AOF replay → son state'e dönüş (dakikalar)
2. **ScyllaDB:** Snapshot restore → `nodetool refresh` (saatler)
3. **Neo4j:** Database restore → `neo4j-admin database load` (dakikalar)

### 9.3 RPO/RTO
- **RPO (Recovery Point Objective):** < 1 saat (ScyllaDB audit log kaybı max)
- **RTO (Recovery Time Objective):** < 2 saat (full cluster restore)

### 9.4 Multi-Region DR
- ScyllaDB: `NetworkTopologyStrategy` ile multi-DC replication
- Neo4j: Cross-DC replication (Enterprise)
- Redis: Sentinel + Cluster cross-region

---

## 10. CI/CD ve Deployment

### 10.1 Pipeline

```yaml
# .github/workflows/ci.yml
name: CI/CD Pipeline

on: [push, pull_request]

jobs:
  test:
    runs-on: ubuntu-latest
    services:
      neo4j: { image: 'neo4j:5-community' }
      scylla: { image: 'scylladb/scylla:latest' }
      redis: { image: 'redis:7-alpine' }
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
      - run: cd backend && npm ci
      - run: cd backend && npm test
      - run: docker compose build

  deploy:
    needs: test
    if: github.ref == 'refs/heads/main'
    steps:
      - run: docker compose -f docker-compose.prod.yml up -d
```

### 10.2 Environment Strategy
| Ortam | Amaç | DB Scale |
|-------|------|----------|
| Development | Local geliştirme | Single node |
| Staging | Entegrasyon test | 3-node cluster |
| Production | Canlı sistem | 5-node cluster |

### 10.3 Zero-Downtime Deployment
- Rolling update: Kubernetes pod'ları sırayla güncellenir
- Health check: `/health` endpoint'i ile readiness kontrolü
- Database migration: Schema değişiklikleri backward-compatible
- Blue-green: Docker Compose `--scale` ile

### 10.4 Monitoring After Deploy
- Canary deployment: %10 traffic → yeni version
- Automated rollback: Error rate > 5% → geri dön
- Smoke test: CI pipeline'da integration test

---

## Sonuç

Bu platform, Türkiye'nin gıda güvenliği altyapısını **dijital dönüşüme** hazırlamaktadır. Neo4j'in güçlü graph traversal kapasitesi ile recall sorguları milisaniyeler içinde cevaplanır, ScyllaDB'nin yüksek yazım hacmi IoT sensör verilerini sorunsuz karşılar, Redis'in pub/sub mekanizması anlık alarm sağlar.

**Üç veritabanının CAP teoremi konumları tasarım gereğidir:**
- Neo4j (CP): Tutarlılık → yanlış recall = can kaybı
- ScyllaDB (AP): Erişilebilirlik → milyonlarca sensör event akışı
- Redis (AP): Hız → anlık alarm, cache

Platform; **AB 2017/625**, **5996 sayılı Kanun**, **FSSC 22000**, **KVKK** uyumludur ve Türkiye'nin gıda tedarik zinciri izlenebilirlik ihtiyacını karşılamaya hazırdır.
