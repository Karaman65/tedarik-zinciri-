/**
 * Input Validation Helpers
 */

function validateGtin(gtin) {
  // GTIN-13 or GTIN-14
  return /^\d{13,14}$/.test(gtin);
}

function validateCoordinates(lat, lng) {
  return typeof lat === 'number' && typeof lng === 'number' &&
    lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

function validateDate(dateStr) {
  const d = new Date(dateStr);
  return !isNaN(d.getTime());
}

function validateBatchId(id) {
  return typeof id === 'string' && id.length > 0 && id.length <= 100;
}

function validateTemperature(temp) {
  return typeof temp === 'number' && temp >= -100 && temp <= 100;
}

function validateHumidity(hum) {
  return typeof hum === 'number' && hum >= 0 && hum <= 100;
}

function validateRequired(obj, fields) {
  const missing = fields.filter(f => obj[f] === undefined || obj[f] === null || obj[f] === '');
  if (missing.length > 0) {
    return { valid: false, error: `Missing required fields: ${missing.join(', ')}` };
  }
  return { valid: true };
}

module.exports = {
  validateGtin,
  validateCoordinates,
  validateDate,
  validateBatchId,
  validateTemperature,
  validateHumidity,
  validateRequired,
};
