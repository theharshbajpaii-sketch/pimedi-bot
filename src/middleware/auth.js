function getBearerToken(req) {
  const header = req.get('authorization') || '';
  if (!header.startsWith('Bearer ')) return null;
  return header.slice('Bearer '.length).trim() || null;
}

function createAuthMiddleware(authService) {
  async function requireAuth(req, res, next) {
    try {
      const token = getBearerToken(req);
      const user = await authService.authenticateAccessToken(token);
      if (!user) return res.status(401).json({ error: 'Authentication is required or the session has expired.' });
      req.auth = user;
      req.accessToken = token;
      return next();
    } catch (error) {
      return next(error);
    }
  }

  function requireRole(...roles) {
    return (req, res, next) => {
      if (!req.auth) return res.status(401).json({ error: 'Authentication is required.' });
      if (!roles.includes(req.auth.role)) return res.status(403).json({ error: 'You do not have permission for this action.' });
      return next();
    };
  }

  function requireClinicAccess(options = {}) {
    const { clinicIdParam = 'clinicId', allowPlatformAdmin = true } = options;
    return (req, res, next) => {
      if (!req.auth) return res.status(401).json({ error: 'Authentication is required.' });
      const requestedClinicId = req.params[clinicIdParam] || req.body?.clinicId || req.query?.clinicId || req.auth.clinicId;
      if (allowPlatformAdmin && req.auth.role === 'platform_admin') {
        req.clinicId = requestedClinicId;
        return next();
      }
      if (!req.auth.clinicId || !requestedClinicId || req.auth.clinicId !== requestedClinicId) {
        return res.status(403).json({ error: 'You do not have access to this clinic.' });
      }
      req.clinicId = req.auth.clinicId;
      return next();
    };
  }

  return { requireAuth, requireRole, requireClinicAccess, getBearerToken };
}

module.exports = { createAuthMiddleware };
