/**
 * JWT Authentication Middleware
 * Roles: admin, device, public
 */
const jwt = require('jsonwebtoken');

const JWT_SECRET = process.env.JWT_SECRET || 'super-secret-farm-to-fork-jwt-key-2025';

function generateToken(payload) {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: process.env.JWT_EXPIRES_IN || '24h' });
}

function verifyToken(token) {
  return jwt.verify(token, JWT_SECRET);
}

/** Auth middleware — requires valid JWT */
function authRequired(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authorization token required' });
  }
  try {
    const token = authHeader.split(' ')[1];
    req.user = verifyToken(token);
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

/** Admin-only middleware */
function adminRequired(req, res, next) {
  authRequired(req, res, () => {
    if (req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Admin access required' });
    }
    next();
  });
}

/** Device auth — for IoT sensors */
function deviceAuth(req, res, next) {
  authRequired(req, res, () => {
    if (req.user.role !== 'device' && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Device or admin access required' });
    }
    next();
  });
}

/** Optional auth — sets req.user if token exists */
function optionalAuth(req, res, next) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    try {
      req.user = verifyToken(authHeader.split(' ')[1]);
    } catch { /* ignore */ }
  }
  next();
}

module.exports = { generateToken, verifyToken, authRequired, adminRequired, deviceAuth, optionalAuth };
