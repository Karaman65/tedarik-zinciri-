/**
 * Redis Connection Manager
 * AP — alerts, cache, dedup
 */
const { createClient } = require('redis');

let client = null;
let subscriber = null;

async function getClient() {
  if (!client) {
    client = createClient({
      url: process.env.REDIS_URL || 'redis://localhost:6379',
      socket: { reconnectStrategy: (retries) => Math.min(retries * 100, 5000) },
    });
    client.on('error', (err) => console.error('Redis error:', err));
    await client.connect();
  }
  return client;
}

async function getSubscriber() {
  if (!subscriber) {
    subscriber = createClient({
      url: process.env.REDIS_URL || 'redis://localhost:6379',
    });
    subscriber.on('error', (err) => console.error('Redis subscriber error:', err));
    await subscriber.connect();
  }
  return subscriber;
}

async function healthCheck() {
  try {
    const c = await getClient();
    await c.ping();
    return { status: 'ok', db: 'redis' };
  } catch (err) {
    return { status: 'error', db: 'redis', error: err.message };
  }
}

async function close() {
  if (client) { await client.quit(); client = null; }
  if (subscriber) { await subscriber.quit(); subscriber = null; }
}

module.exports = { getClient, getSubscriber, healthCheck, close };
