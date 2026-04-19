# 🌿 Farm-to-Fork — Tedarik Zinciri İzlenebilirlik Platformu

> **NoSQL Veritabanı Sistemleri — Bahar 2025-2026**
> **P16 — Tedarik Zinciri İzlenebilirlik**

---

## 👤 Öğrenci Bilgileri

| Alan | Değer |
|------|-------|
| Ad Soyad | `[Ahmet KARAMAN]` |
| Öğrenci No | `[23080410029]` |
| Ders | NoSQL Veritabanı Sistemleri |
| Dönem | Bahar 2025-2026 |

> ⚠️ **Öğrenci bilgilerini doldurmalısınız!**

---

## 📋 Proje Özeti

Gıda ve tüketici ürünlerinin **üreticiden tüketiciye** (Farm-to-Fork) kadar tüm zincirini izlenebilir kılan platform.

Ayrıca sisteme tam uyumlu, premium **Dark-Mode Arayüz (Dashboard UI)** geliştirilmiştir. Bu arayüz üzerinden tüm operasyonlar görsel olarak (harita, grafik, formlar) yönetilebilir.

### Kullanılan Teknolojiler

| Teknoloji | Rol | CAP |
|-----------|-----|-----|
| **Neo4j 5** | Supply Chain Graph (Entity, Relationship, Recall) | CP |
| **ScyllaDB** | IoT Sensör Time-Series (Sıcaklık, Nem, GPS) | AP |
| **Redis 7** | Alerts Pub/Sub, Cache, Deduplication | AP |
| **Node.js + Express** | Backend API | — |

### Mimari
```text
┌─────────────────────────────────────────────────────────┐
│                 FRONTEND DASHBOARD UI                   │
│  (Modern Dark-Mode, NGINX Alpine, Separate Container)   │
└──────────────────────────┬──────────────────────────────┘
                           │ HTTP / REST API (port 3000)
┌──────────────────────────▼──────────────────────────────┐
│                    NODE.JS BACKEND                      │
│     (Express.js, JWT, rate-limit, robust error hand.)   │
└──────┬───────────────────┬──────────────────────┬───────┘
       │ (Bolt)            │ (CQL)                │ (TCP)
┌──────▼──────┐     ┌──────▼──────┐       ┌───────▼───────┐
│    NEO4J    │     │  SCYLLADB   │       │     REDIS     │
│ (Relational │     │ (Time-Series│       │  (Cache/Pub-  │
│  Graph Data)│     │ & Append-   │       │   Sub Queue)  │
│             │     │ Only Audit) │       │               │
└─────────────┘     └──────┬──────┘       └───────┬───────┘
                           │                      │
                           │                      │
                  ┌────────▼──────────────────────▼───────┐
                  │      NODE.JS ALERT WORKER             │
                  │   (Background processing, Cron jobs,  │
                  │        Redis Subscribe events)        │
                  └───────────────────────────────────────┘
```

---

## 🚀 Kurulum ve Çalıştırma

### Gereksinimler
- Docker Desktop
- Docker Compose v2
- Node.js 20+ (opsiyonel, test için)

### Adım 1: Ortam Değişkenlerini Ayarla
```bash
cp .env.example .env
```

### Adım 2: Docker ile Başlat
```bash
docker compose up -d
```

> ⏱️ İlk başlatmada ScyllaDB ~60-90 saniye bekleyebilir. Servisler hazır olduğunda, aşağıdaki adresten harika **Frontend Arayüzüne** erişebilirsiniz:
>
> 🌐 **[http://localhost:8080](http://localhost:8080)**
> *(Karşınıza çıkacak olan Dashboard üzerinden "Token Al" ve tüm grafikleri inceleyebilirsiniz)*

### Adım 3: Servisleri Kontrol Et
```bash
# Health check
curl http://localhost:3000/health
```

### Adım 4: Seed Data (Opsiyonel)
```bash
# Docker içinden
docker exec -it traceability-api node src/seed.js

# VEYA lokal
cd backend && npm install && node src/seed.js
```

Seed sonrası: 50 çiftlik, 200+ batch, 100 shipment, 500k+ sensor event.

---

## 📡 API Kullanımı

### Token Alma
```bash
# Admin token
curl -X POST http://localhost:3000/auth/token \
  -H "Content-Type: application/json" \
  -d '{"role":"admin","sub":"admin-user"}'

# Device token (IoT sensör)
curl -X POST http://localhost:3000/auth/token \
  -H "Content-Type: application/json" \
  -d '{"role":"device","sub":"SNS-042"}'
```

### Senaryo 1: Tedarik Zinciri Oluşturma
```bash
TOKEN="<admin-token>"

# Çiftlik oluştur
curl -X POST http://localhost:3000/farms \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"farm_id":"FRM-001","name":"Germencik İncir","certifications":["organic","gi_aydin_inciri"]}'

# Batch oluştur
curl -X POST http://localhost:3000/batches \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"batch_id":"BATCH-001","farm_id":"FRM-001","gtin":"8690123456789","product_name":"Kuru İncir 500g","quantity":2000,"organic":true}'

# Lot oluştur
curl -X POST http://localhost:3000/lots \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"lot_id":"LOT-001","batch_id":"BATCH-001","quantity":100}'
```

### Senaryo 2: IoT Sensör Verisi + Alarm
```bash
DEVICE_TOKEN="<device-token>"

# Normal sıcaklık
curl -X POST http://localhost:3000/sensors/event \
  -H "Authorization: Bearer $DEVICE_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"sensor_id":"SNS-042","shipment_id":"SHP-042","temperature":3.5,"humidity":45,"gps_lat":40.9,"gps_lng":29.1}'

# ❌ Eşik aşımı → Alarm üretilir
curl -X POST http://localhost:3000/sensors/event \
  -H "Authorization: Bearer $DEVICE_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"sensor_id":"SNS-042","shipment_id":"SHP-042","temperature":7.8,"humidity":55,"gps_lat":40.95,"gps_lng":29.15}'
```

### Senaryo 3: Recall Sorgusu (<100ms)
```bash
curl http://localhost:3000/recall/BATCH-001 \
  -H "Authorization: Bearer $TOKEN"
# → 67ms'de tüm mağaza ve depoları listeler
```

### Senaryo 4: Tüketici QR Tarama (Public)
```bash
# Auth gerektirmez
curl http://localhost:3000/trace/8690123456789/BATCH-001
# → Ürün yolculuğu: Çiftlik → Fabrika → Depo → Market
```

---

## 📊 API Endpoint Listesi

| Metod | Endpoint | Açıklama | Auth |
|-------|----------|----------|------|
| GET | `/health` | 3 DB sağlık kontrolü | ❌ |
| POST | `/auth/token` | JWT token al | ❌ |
| POST | `/farms` | Çiftlik oluştur | ✅ |
| GET | `/farms` | Çiftlik listesi | ✅ |
| POST | `/factories` | Fabrika oluştur | ✅ |
| POST | `/warehouses` | Depo oluştur | ✅ |
| POST | `/stores` | Mağaza oluştur | ✅ |
| POST | `/batches` | Batch oluştur | ✅ |
| POST | `/batches/mix` | Batch karıştır | ✅ |
| POST | `/lots` | Lot oluştur | ✅ |
| POST | `/lots/:id/sell` | Lot'u mağazaya sat | ✅ |
| POST | `/lots/:id/store` | Lot'u depola | ✅ |
| POST | `/shipments` | Sevkiyat oluştur | ✅ |
| GET | `/shipments/:id` | Sevkiyat detayı | ✅ |
| POST | `/sensors/event` | IoT event gönder | 🔧 |
| POST | `/sensors/events/bulk` | Toplu IoT event | 🔧 |
| GET | `/sensors/:id/last` | Son okuma (Redis) | ❌ |
| GET | `/alerts/active` | Aktif alarmlar | ✅ |
| GET | `/alerts/history` | Alarm geçmişi | ✅ |
| GET | `/alerts/stream` | SSE alarm akışı | ❌ |
| GET | `/recall/:batch_id` | Downstream recall | ✅ |
| GET | `/recall/:batch_id/stores-only` | Sadece mağazalar | ✅ |
| GET | `/recall/:batch_id/csv` | CSV export | ✅ |
| GET | `/trace/:gtin/:batch` | QR scan (public) | ❌ |
| GET | `/shipments/:id/track` | GPS track | ✅ |
| GET | `/shipments/:id/chart` | Metrik chart | ✅ |
| GET | `/batches/:id/certifications` | Sertifikalar | ✅ |
| GET | `/admin/dashboard` | Yönetim paneli | ✅ |
| GET | `/admin/recall/simulate` | Recall simülasyonu | ✅ |
| GET | `/admin/audit-trail/:id` | Audit trail | ✅ |
| POST | `/admin/bulk-import` | CSV bulk import | 👑 |
| GET | `/qr/:gtin/:batch` | QR kod üret | ❌ |

> ✅ = Auth gerekli, 🔧 = Device/Admin, 👑 = Admin only, ❌ = Public

---

## 🧪 Test

### Integration Test
```bash
# API çalışırken
cd tests
node --test integration.test.js
```

### HTTP Client (VS Code)
`requests.http` dosyasını VS Code REST Client eklentisi ile açın.

---

## 📁 Proje Yapısı

```
tedarik-zinciri/
├── README.md                      # Bu dosya
├── docker-compose.yml             # 6 servis (Neo4j, ScyllaDB, Redis, Backend, Alert Worker, Frontend)
├── .env.example                   # Ortam değişkenleri şablonu
├── .gitignore
├── init-neo.cypher                # Neo4j constraint & index init
├── init-scylla.cql                # ScyllaDB keyspace & table init
├── requests.http                  # API test dosyası
│
├── backend/
│   ├── Dockerfile
│   ├── package.json
│   └── src/
│       ├── index.js               # Ana uygulama
│       ├── seed.js                # 500k+ event seed
│       ├── db/
│       │   ├── neo4j.js           # Neo4j bağlantı yöneticisi
│       │   ├── scylla.js          # ScyllaDB bağlantı yöneticisi
│       │   └── redis.js           # Redis bağlantı yöneticisi
│       ├── middleware/
│       │   ├── auth.js            # JWT auth middleware
│       │   └── validation.js      # Input doğrulama
│       ├── services/
│       │   └── audit.js           # Append-only audit trail
│       └── routes/
│           ├── entities.js        # Farm, Factory, Batch, Lot, Shipment CRUD
│           ├── sensors.js         # IoT sensor ingest + dedup
│           ├── alerts.js          # Cold chain alert engine + SSE
│           ├── recall.js          # Downstream recall query
│           ├── trace.js           # Consumer QR origin trace
│           ├── shipments.js       # GPS track + chart analytics
│           ├── certifications.js  # Organic/GI certification tracking
│           └── admin.js           # Dashboard, simulation, audit, bulk import
├── alert-worker/
│   ├── Dockerfile
│   ├── package.json
│   └── src/
│       └── index.js               # Redis Pub/Sub listener + periodic GPS check
│
├── frontend/
│   ├── Dockerfile                 # Nginx alpine server
│   └── index.html                 # Single page application
│
├── tests/
│   └── integration.test.js        # Tüm 9 görev testi
│
└── docs/
    └── production-readiness.md    # 10 bölüm production doküman
```

---

## 🏆 Görev Tablosu

| # | Görev | Puan | Durum |
|---|-------|------|-------|
| 1 | Docker Compose & Triple NoSQL | 3p | ✅ |
| 2 | Supply Chain Entity CRUD | 3p | ✅ |
| 3 | IoT Sensor Event Ingest | 3p | ✅ |
| 4 | Cold Chain Alert Engine | 3p | ✅ |
| 5 | Recall Query (Downstream) | 3p | ✅ |
| 6 | Origin Query (Consumer QR) | 2p | ✅ |
| 7 | Shipment Map Playback | 2p | ✅ |
| 8 | Certification & Organic | 2p | ✅ |
| 9 | Dashboard & Reporting | 2p | ✅ |
| - | Uygulama Kalitesi | 5p | ✅ |
| - | Production Dokümantasyonu | 10p | ✅ |
| A | Bonus: Blockchain Sim | +1p | ✅ (Hash chain) |

---

## 🔑 Önemli Teknik Kararlar

1. **Audit Trail Immutable:** Yalnızca INSERT, UPDATE/DELETE yok. Hash chain ile tamper detection.
2. **Parameterized Queries:** Tüm Cypher ve CQL sorguları parametreli — injection koruması.
3. **Deduplication:** Redis SETNX ile duplicate sensör event engeli.
4. **MERGE (Idempotent):** Tüm CRUD'lar MERGE kullanır — tekrar çalıştırma güvenli.
5. **Graceful Shutdown:** SIGTERM/SIGINT → tüm bağlantılar düzgün kapatılır.

---

## 📚 Referanslar

- [Neo4j Supply Chain Management](https://neo4j.com/use-cases/supply-chain-management/)
- [ScyllaDB IoT Use Cases](https://www.scylladb.com/learn/nosql/)
- [Redis Pub/Sub](https://redis.io/docs/latest/develop/interact/pubsub/)
- [EU 2017/625 — Official Controls](https://eur-lex.europa.eu/eli/reg/2017/625/oj)
- [T.C. 5996 Sayılı Kanun](https://www.mevzuat.gov.tr/mevzuatmetin/1.5.5996.pdf)
- [FSSC 22000](https://www.fssc.com/)
- [FDA FSMA Rule 204](https://www.fda.gov/food/food-safety-modernization-act-fsma/fsma-final-rule-requirements-additional-traceability-records-certain-foods)
