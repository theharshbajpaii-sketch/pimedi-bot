const path = require('path');

function positiveInteger(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

const databaseUrl = process.env.DATABASE_URL?.trim();
const nodeEnv = process.env.NODE_ENV || 'development';

module.exports = {
  nodeEnv,
  isProduction: nodeEnv === 'production',
  port: positiveInteger(process.env.PORT, 3000),
  databaseUrl: databaseUrl || null,
  databaseEnabled: Boolean(databaseUrl),
  databaseSsl: process.env.DATABASE_SSL !== 'false',
  defaultClinicSlug: process.env.DEFAULT_CLINIC_SLUG || 'your-dental-clinic',
  appOrigin: process.env.APP_ORIGIN || null,
  accessTokenTtlMinutes: positiveInteger(process.env.ACCESS_TOKEN_TTL_MINUTES, 15),
  refreshTokenTtlDays: positiveInteger(process.env.REFRESH_TOKEN_TTL_DAYS, 30),
  initialOwnerEmail: process.env.INITIAL_OWNER_EMAIL?.trim().toLowerCase() || null,
  initialOwnerPassword: process.env.INITIAL_OWNER_PASSWORD || null,
  rootDir: path.resolve(__dirname, '..', '..')
};
