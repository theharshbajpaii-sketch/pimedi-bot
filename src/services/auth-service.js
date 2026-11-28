const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { query, withTransaction } = require('../db/pool');
const env = require('../config/env');

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function createToken() {
  return crypto.randomBytes(48).toString('base64url');
}

function addMinutes(date, minutes) {
  return new Date(date.getTime() + minutes * 60 * 1000);
}

function addDays(date, days) {
  return new Date(date.getTime() + days * 24 * 60 * 60 * 1000);
}

function toAuthUser(row) {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    phone: row.phone || null,
    role: row.role,
    clinicId: row.clinic_id || null
  };
}

class AuthService {
  constructor({ jsonStore }) {
    this.jsonStore = jsonStore;
    this.fallbackSessions = new Map();
    this.fallbackRefreshIndex = new Map();
    this.fallbackEmail = process.env.LEGACY_ADMIN_EMAIL || 'owner@yourclinic.com';
  }

  get databaseMode() {
    return env.databaseEnabled;
  }

  async register(input, context = {}) {
    if (!this.databaseMode) {
      const error = new Error('Registration requires PostgreSQL. Configure DATABASE_URL to create a clinic owner account.');
      error.statusCode = 503;
      throw error;
    }

    const passwordHash = await bcrypt.hash(input.password, 12);
    try {
      return await withTransaction(async (client) => {
        const clinicResult = await client.query(
          `INSERT INTO clinics (name, slug, is_default, status)
           VALUES ($1, $2, FALSE, 'active') RETURNING id`,
          [input.clinicName, input.clinicSlug]
        );
        const clinicId = clinicResult.rows[0].id;
        await client.query('INSERT INTO clinic_settings (clinic_id) VALUES ($1)', [clinicId]);
        const userResult = await client.query(
          `INSERT INTO users (clinic_id, email, password_hash, name, phone, role)
           VALUES ($1, $2, $3, $4, $5, 'clinic_owner')
           RETURNING id, email, name, phone, role, clinic_id`,
          [clinicId, input.email, passwordHash, input.name, input.phone || null]
        );
        const user = toAuthUser(userResult.rows[0]);
        await client.query(
          `INSERT INTO doctors (clinic_id, user_id, name, role_title)
           VALUES ($1, $2, $3, 'Clinic Owner / Doctor Profile')`,
          [clinicId, user.id, input.name]
        );
        const session = await this.createDatabaseSession(client, user, context);
        await client.query(
          `INSERT INTO audit_logs (clinic_id, user_id, action, entity_type, entity_id, metadata)
           VALUES ($1, $2, 'clinic_registered', 'clinic', $1, '{}'::jsonb)`,
          [clinicId, user.id]
        );
        return { user, ...session };
      });
    } catch (error) {
      if (error.code === '23505') {
        const conflict = new Error('An account email or clinic URL is already in use.');
        conflict.statusCode = 409;
        throw conflict;
      }
      throw error;
    }
  }

  async login(input, context = {}) {
    if (!this.databaseMode) return this.loginFallback(input, context);
    const result = await query(
      `SELECT id, email, password_hash, name, phone, role, clinic_id, is_active
       FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1`,
      [input.email]
    );
    const row = result.rows[0];
    if (!row || !row.is_active || !(await bcrypt.compare(input.password, row.password_hash))) {
      const error = new Error('Invalid email or password.');
      error.statusCode = 401;
      throw error;
    }

    const user = toAuthUser(row);
    const session = await withTransaction(async (client) => {
      await client.query('UPDATE users SET last_login_at = NOW() WHERE id = $1', [user.id]);
      return this.createDatabaseSession(client, user, context);
    });
    return { user, ...session };
  }

  async createDatabaseSession(client, user, context) {
    const now = new Date();
    const accessToken = createToken();
    const refreshToken = createToken();
    const accessExpiresAt = addMinutes(now, env.accessTokenTtlMinutes);
    const refreshExpiresAt = addDays(now, env.refreshTokenTtlDays);
    await client.query(
      `INSERT INTO auth_sessions (
         user_id, access_token_hash, refresh_token_hash, access_expires_at,
         refresh_expires_at, user_agent, ip_address
       ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        user.id,
        hashToken(accessToken),
        hashToken(refreshToken),
        accessExpiresAt,
        refreshExpiresAt,
        context.userAgent || null,
        context.ip || null
      ]
    );
    return { accessToken, refreshToken, accessExpiresAt, refreshExpiresAt };
  }

  async authenticateAccessToken(accessToken) {
    if (!accessToken) return null;
    if (!this.databaseMode) return this.authenticateFallback(accessToken);
    const result = await query(
      `SELECT s.id AS session_id, u.id, u.email, u.name, u.phone, u.role, u.clinic_id
       FROM auth_sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.access_token_hash = $1
         AND s.revoked_at IS NULL
         AND s.access_expires_at > NOW()
         AND u.is_active = TRUE
       LIMIT 1`,
      [hashToken(accessToken)]
    );
    const row = result.rows[0];
    if (!row) return null;
    await query('UPDATE auth_sessions SET last_used_at = NOW() WHERE id = $1', [row.session_id]);
    return { ...toAuthUser(row), sessionId: row.session_id };
  }

  async refresh(refreshToken, context = {}) {
    if (!refreshToken) {
      const error = new Error('Refresh session is missing.');
      error.statusCode = 401;
      throw error;
    }
    if (!this.databaseMode) return this.refreshFallback(refreshToken, context);

    return withTransaction(async (client) => {
      const result = await client.query(
        `SELECT s.id AS session_id, u.id, u.email, u.name, u.phone, u.role, u.clinic_id
         FROM auth_sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.refresh_token_hash = $1
           AND s.revoked_at IS NULL
           AND s.refresh_expires_at > NOW()
           AND u.is_active = TRUE
         FOR UPDATE`,
        [hashToken(refreshToken)]
      );
      const row = result.rows[0];
      if (!row) {
        const error = new Error('Refresh session has expired or is invalid.');
        error.statusCode = 401;
        throw error;
      }
      await client.query('UPDATE auth_sessions SET revoked_at = NOW() WHERE id = $1', [row.session_id]);
      const user = toAuthUser(row);
      const session = await this.createDatabaseSession(client, user, context);
      return { user, ...session };
    });
  }

  async logout({ accessToken, refreshToken }) {
    if (this.databaseMode) {
      const hashes = [accessToken, refreshToken].filter(Boolean).map(hashToken);
      if (hashes.length) {
        await query(
          'UPDATE auth_sessions SET revoked_at = NOW() WHERE revoked_at IS NULL AND (access_token_hash = ANY($1) OR refresh_token_hash = ANY($1))',
          [hashes]
        );
      }
      return;
    }
    if (accessToken) this.revokeFallbackAccess(accessToken);
    if (refreshToken) this.revokeFallbackRefresh(refreshToken);
  }

  async loginFallback(input, context) {
    if (env.isProduction) {
      const error = new Error('Legacy JSON authentication is unavailable in production. Configure DATABASE_URL.');
      error.statusCode = 503;
      throw error;
    }
    const legacyPassword = process.env.LEGACY_ADMIN_PASSWORD;
    if (!legacyPassword) {
      const error = new Error('Set LEGACY_ADMIN_PASSWORD in the local development environment to enable JSON-mode admin login.');
      error.statusCode = 503;
      throw error;
    }
    const expectedEmail = this.fallbackEmail.toLowerCase();
    if (!legacyPassword || input.email.toLowerCase() !== expectedEmail || input.password !== legacyPassword) {
      const error = new Error('Invalid email or password.');
      error.statusCode = 401;
      throw error;
    }
    console.warn('Legacy JSON authentication is active. Configure DATABASE_URL before production use.');
    const user = {
      id: 'json-demo-owner',
      email: expectedEmail,
      name: 'Demo Clinic Owner',
      phone: null,
      role: 'clinic_owner',
      clinicId: 'json-default-clinic'
    };
    const session = this.createFallbackSession(user, context);
    return { user, ...session };
  }

  createFallbackSession(user) {
    const now = new Date();
    const accessToken = createToken();
    const refreshToken = createToken();
    const session = {
      user,
      accessTokenHash: hashToken(accessToken),
      refreshTokenHash: hashToken(refreshToken),
      accessExpiresAt: addMinutes(now, env.accessTokenTtlMinutes),
      refreshExpiresAt: addDays(now, env.refreshTokenTtlDays),
      revoked: false
    };
    this.fallbackSessions.set(session.accessTokenHash, session);
    this.fallbackRefreshIndex.set(session.refreshTokenHash, session);
    return {
      accessToken,
      refreshToken,
      accessExpiresAt: session.accessExpiresAt,
      refreshExpiresAt: session.refreshExpiresAt
    };
  }

  authenticateFallback(accessToken) {
    const session = this.fallbackSessions.get(hashToken(accessToken));
    if (!session || session.revoked || session.accessExpiresAt <= new Date()) return null;
    return { ...session.user, sessionId: session.accessTokenHash };
  }

  refreshFallback(refreshToken) {
    const session = this.fallbackRefreshIndex.get(hashToken(refreshToken));
    if (!session || session.revoked || session.refreshExpiresAt <= new Date()) {
      const error = new Error('Refresh session has expired or is invalid.');
      error.statusCode = 401;
      throw error;
    }
    session.revoked = true;
    this.fallbackSessions.delete(session.accessTokenHash);
    this.fallbackRefreshIndex.delete(session.refreshTokenHash);
    return { user: session.user, ...this.createFallbackSession(session.user) };
  }

  revokeFallbackAccess(accessToken) {
    const session = this.fallbackSessions.get(hashToken(accessToken));
    if (!session) return;
    session.revoked = true;
    this.fallbackSessions.delete(session.accessTokenHash);
    this.fallbackRefreshIndex.delete(session.refreshTokenHash);
  }

  revokeFallbackRefresh(refreshToken) {
    const session = this.fallbackRefreshIndex.get(hashToken(refreshToken));
    if (!session) return;
    session.revoked = true;
    this.fallbackSessions.delete(session.accessTokenHash);
    this.fallbackRefreshIndex.delete(session.refreshTokenHash);
  }
}

module.exports = { AuthService };
