const { Pool } = require('pg');
const env = require('../config/env');

let pool = null;

function createSslConfig({ enabled = env.databaseSsl, isProduction = env.isProduction, ca = env.databaseSslCa } = {}) {
  if (!enabled) {
    if (isProduction) throw new Error('PostgreSQL TLS cannot be disabled in production.');
    return false;
  }
  return {
    rejectUnauthorized: true,
    ...(ca ? { ca } : {})
  };
}

function getPool() {
  if (!env.databaseEnabled) {
    throw new Error('PostgreSQL is not configured. Set DATABASE_URL before using database features.');
  }

  if (!pool) {
    pool = new Pool({
      connectionString: env.databaseUrl,
      ssl: createSslConfig(),
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000
    });

    pool.on('error', (error) => {
      console.error('Unexpected PostgreSQL pool error:', error.code || 'unknown database error');
    });
  }

  return pool;
}

async function query(text, params) {
  return getPool().query(text, params);
}

async function withTransaction(callback) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function ping() {
  await query('SELECT 1');
}

async function closePool() {
  if (pool) await pool.end();
  pool = null;
}

module.exports = { getPool, query, withTransaction, ping, closePool, createSslConfig };
