/**
 * Farm-to-Fork Traceability API — Main Entry Point
 * Neo4j + ScyllaDB + Redis
 */
require('dotenv').config();

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');

const neo4jDb = require('./db/neo4j');
const scyllaDb = require('./db/scylla');
const redisDb = require('./db/redis');
const { generateToken } = require('./middleware/auth');

// Routes
const entitiesRouter = require('./routes/entities');
const sensorsRouter = require('./routes/sensors');
const alertsRouter = require('./routes/alerts');
const recallRouter = require('./routes/recall');
const traceRouter = require('./routes/trace');
const shipmentsRouter = require('./routes/shipments');
const certificationsRouter = require('./routes/certifications');
const adminRouter = require('./routes/admin');

const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

// ==================== MIDDLEWARE ====================

app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(morgan('combined'));

// Serve frontend static files
app.use(express.static(path.join(__dirname, '..', 'public')));

// ==================== HEALTH CHECK ====================

app.get('/health', async (req, res) => {
  const [neo4jHealth, scyllaHealth, redisHealth] = await Promise.all([
    neo4jDb.healthCheck(),
    scyllaDb.healthCheck(),
    redisDb.healthCheck(),
  ]);

  const allOk = neo4jHealth.status === 'ok' && scyllaHealth.status === 'ok' && redisHealth.status === 'ok';

  res.status(allOk ? 200 : 503).json({
    status: allOk ? 'healthy' : 'degraded',
    timestamp: new Date().toISOString(),
    services: { neo4j: neo4jHealth, scylladb: scyllaHealth, redis: redisHealth },
  });
});

// ==================== AUTH TOKEN ENDPOINT ====================

app.post('/auth/token', (req, res) => {
  const { role, sub } = req.body;
  if (!role || !['admin', 'device', 'user'].includes(role)) {
    return res.status(400).json({ error: 'Role must be admin, device, or user' });
  }
  const token = generateToken({ role, sub: sub || `system-${role}` });
  res.json({ token, role, expires_in: process.env.JWT_EXPIRES_IN || '24h' });
});

// ==================== ROUTES ====================

app.use('/', entitiesRouter);
app.use('/', sensorsRouter);
app.use('/', alertsRouter);
app.use('/', recallRouter);
app.use('/', traceRouter);
app.use('/', shipmentsRouter);
app.use('/', certificationsRouter);
app.use('/', adminRouter);

// ==================== ERROR HANDLING ====================

app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  res.status(500).json({
    error: 'Internal Server Error',
    message: process.env.NODE_ENV === 'production' ? undefined : err.message,
  });
});

app.use((req, res) => {
  res.status(404).json({ error: 'Endpoint not found', path: req.path });
});

// ==================== STARTUP ====================

async function start() {
  try {
    console.log('🚀 Starting Farm-to-Fork Traceability API...');

    // Initialize ScyllaDB keyspace and tables
    console.log('📦 Initializing ScyllaDB...');
    await scyllaDb.initKeyspace();

    // Connect ScyllaDB client
    const scyllaClient = scyllaDb.getClient();
    await scyllaClient.connect();
    console.log('✅ ScyllaDB connected');

    // Initialize Neo4j constraints
    console.log('📊 Initializing Neo4j...');
    await neo4jDb.initConstraints();

    // Connect Redis
    console.log('🔴 Connecting Redis...');
    await redisDb.getClient();
    console.log('✅ Redis connected');

    // Start server
    const server = app.listen(PORT, '0.0.0.0', () => {
      console.log(`\n✅ Farm-to-Fork API running on port ${PORT}`);
      console.log(`📋 Health: http://localhost:${PORT}/health`);
      console.log(`🔐 Get token: POST http://localhost:${PORT}/auth/token`);
      console.log(`📖 API ready for requests\n`);
    });

    // Graceful shutdown
    const shutdown = async (signal) => {
      console.log(`\n⚡ ${signal} received. Graceful shutdown...`);
      server.close(async () => {
        await neo4jDb.close();
        await scyllaDb.close();
        await redisDb.close();
        console.log('👋 All connections closed. Goodbye!');
        process.exit(0);
      });

      // Force close after 10s
      setTimeout(() => {
        console.error('Forced shutdown after timeout');
        process.exit(1);
      }, 10000);
    };

    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));

  } catch (err) {
    console.error('❌ Failed to start:', err);
    process.exit(1);
  }
}

start();

module.exports = app;
