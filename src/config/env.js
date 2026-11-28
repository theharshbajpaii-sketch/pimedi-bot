const path = require('path');
const fs = require('fs');

const rootDir = path.resolve(__dirname, '..', '..');
const nodeEnv = process.env.NODE_ENV || 'development';

function loadLocalEnvFile(targetEnv = process.env, environment = nodeEnv, directory = rootDir) {
  if (environment !== 'development') return;

  const localEnvPath = path.join(directory, '.env.local');
  if (!fs.existsSync(localEnvPath)) return;

  const lines = fs.readFileSync(localEnvPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!match || match[1] in targetEnv) continue;

    let value = match[2];
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    targetEnv[match[1]] = value;
  }
}

loadLocalEnvFile();

function positiveInteger(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

const databaseUrl = process.env.DATABASE_URL?.trim();

module.exports = {
  nodeEnv,
  isProduction: nodeEnv === 'production',
  port: positiveInteger(process.env.PORT, 3000),
  databaseUrl: databaseUrl || null,
  databaseEnabled: Boolean(databaseUrl),
  databaseSsl: process.env.DATABASE_SSL !== 'false',
  databaseSslCa: process.env.DATABASE_SSL_CA?.replace(/\\n/g, '\n') || null,
  defaultClinicSlug: process.env.DEFAULT_CLINIC_SLUG || 'your-dental-clinic',
  appOrigin: process.env.APP_ORIGIN || null,
  accessTokenTtlMinutes: positiveInteger(process.env.ACCESS_TOKEN_TTL_MINUTES, 15),
  refreshTokenTtlDays: positiveInteger(process.env.REFRESH_TOKEN_TTL_DAYS, 30),
  clinicImageMaxBytes: positiveInteger(process.env.CLINIC_IMAGE_MAX_FILE_SIZE_MB, 5) * 1024 * 1024,
  clinicImageGalleryLimit: Math.min(20, positiveInteger(process.env.CLINIC_IMAGE_GALLERY_LIMIT, 8)),
  initialOwnerEmail: process.env.INITIAL_OWNER_EMAIL?.trim().toLowerCase() || null,
  initialOwnerPassword: process.env.INITIAL_OWNER_PASSWORD || null,
  rootDir,
  loadLocalEnvFile
};
