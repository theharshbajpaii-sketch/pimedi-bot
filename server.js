const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const cookieParser = require('cookie-parser');
const env = require('./src/config/env');
const { ClinicStore } = require('./src/repositories/clinic-store');
const { AuthService } = require('./src/services/auth-service');
const { buildChatResponse } = require('./src/services/chat-service');
const { ClinicImageStorage } = require('./src/services/clinic-image-storage');
const { createAuthMiddleware } = require('./src/middleware/auth');
const { isValidSlug } = require('./src/services/slug');
const {
  ValidationError,
  validateLogin,
  validateRegister,
  validateAppointment,
  validateAppointmentUpdate,
  validateClinicConfig,
  validateOnboardingSubmission
} = require('./src/services/validation');
const { ping } = require('./src/db/pool');

const app = express();
const PORT = env.port;
const store = new ClinicStore();
const clinicImageStorage = new ClinicImageStorage(env.rootDir);
const authService = new AuthService({ jsonStore: store.json });
const { requireAuth, requireRole, requireClinicAccess, getBearerToken } = createAuthMiddleware(authService);

app.set('trust proxy', 1);

const configuredOrigins = (env.appOrigin || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'cross-origin' } }));
const corsOptions = {
  origin(origin, callback) {
    if (configuredOrigins.includes(origin)) return callback(null, true);
    return callback(new Error('Origin is not allowed by CORS policy.'));
  },
  credentials: true
};
app.use((req, res, next) => {
  const origin = req.get('Origin');
  // Same-origin requests need no CORS headers and should not require APP_ORIGIN.
  if (!origin || origin === `${req.protocol}://${req.get('host')}`) return next();
  if (!configuredOrigins.includes(origin)) {
    return res.status(403).json({ error: 'Origin is not allowed by CORS policy.' });
  }
  return cors(corsOptions)(req, res, next);
});
app.use(express.json({ limit: '100kb' }));
app.use(cookieParser());
app.use(express.static(path.join(__dirname, 'public')));

// ==========================================
// AUTH, PUBLIC, AND TENANT-SCOPED API ROUTES
// ==========================================

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts. Please try again later.' }
});

const chatLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many chat requests. Please try again later.' }
});

const appointmentRequestLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many appointment requests. Please try again later.' }
});

const clinicImageLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many image uploads. Please wait before trying again.' }
});

const clinicImageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.clinicImageMaxBytes, files: 1, fields: 1 },
  fileFilter(req, file, callback) {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) {
      const error = new ValidationError('Only JPG, JPEG, PNG, and WebP images are supported.');
      return callback(error);
    }
    return callback(null, true);
  }
});

function parseClinicImageUpload(req, res, next) {
  clinicImageUpload.single('image')(req, res, (error) => {
    if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({
        error: `Image is too large. Maximum allowed size is ${Math.floor(env.clinicImageMaxBytes / (1024 * 1024))} MB.`
      });
    }
    if (error) return res.status(error.statusCode || 400).json({ error: error.message || 'Image upload failed.' });
    return next();
  });
}

function isValidImageKind(kind) {
  return ['doctor-photo', 'hero-photo', 'gallery'].includes(kind);
}

function requestContext(req) {
  return { userAgent: req.get('user-agent'), ip: req.ip };
}

function refreshCookieOptions() {
  return {
    httpOnly: true,
    secure: env.isProduction,
    sameSite: 'lax',
    path: '/api/auth',
    maxAge: env.refreshTokenTtlDays * 24 * 60 * 60 * 1000
  };
}

function sendAuthResponse(res, result, statusCode = 200) {
  res.cookie('pill_refresh_token', result.refreshToken, refreshCookieOptions());
  return res.status(statusCode).json({
    success: true,
    accessToken: result.accessToken,
    accessExpiresAt: result.accessExpiresAt,
    user: result.user
  });
}

function requestedClinicSlug(req, body = {}) {
  const slug = body.clinicSlug || req.query.clinicSlug || env.defaultClinicSlug;
  if (!isValidSlug(slug)) {
    throw new ValidationError('Clinic URL is invalid.');
  }
  return slug;
}

async function resolvePublicClinic(req, body = {}) {
  const slug = requestedClinicSlug(req, body);
  const clinic = await store.getPublicClinic(slug);
  if (!clinic) {
    const error = new Error('Clinic was not found.');
    error.statusCode = 404;
    throw error;
  }
  return clinic;
}

app.post('/api/auth/register', authLimiter, async (req, res, next) => {
  try {
    const input = validateRegister(req.body);
    const result = await authService.register(input, requestContext(req));
    return sendAuthResponse(res, result, 201);
  } catch (error) {
    return next(error);
  }
});

app.post('/api/auth/login', authLimiter, async (req, res, next) => {
  try {
    const result = await authService.login(validateLogin(req.body), requestContext(req));
    return sendAuthResponse(res, result);
  } catch (error) {
    return next(error);
  }
});

app.post('/api/auth/refresh', authLimiter, async (req, res, next) => {
  try {
    const result = await authService.refresh(req.cookies.pill_refresh_token, requestContext(req));
    return sendAuthResponse(res, result);
  } catch (error) {
    return next(error);
  }
});

app.post('/api/auth/logout', async (req, res, next) => {
  try {
    await authService.logout({
      accessToken: getBearerToken(req),
      refreshToken: req.cookies.pill_refresh_token
    });
    res.clearCookie('pill_refresh_token', refreshCookieOptions());
    return res.json({ success: true });
  } catch (error) {
    return next(error);
  }
});

app.get('/api/auth/me', requireAuth, (req, res) => res.json({ user: req.auth }));

// Deprecated compatibility alias. It now issues a real server-validated
// session, never a prefix-based demo token.
app.post('/api/admin/login', authLimiter, async (req, res, next) => {
  try {
    const result = await authService.login(validateLogin(req.body), requestContext(req));
    res.cookie('pill_refresh_token', result.refreshToken, refreshCookieOptions());
    return res.json({ success: true, token: result.accessToken, user: result.user });
  } catch (error) {
    return next(error);
  }
});

// Public clinic compatibility route. Root/demo URL resolves to the configured
// default clinic; a clinicSlug query enables tenant-aware patient pages.
app.get('/api/clinic', async (req, res, next) => {
  try {
    return res.json(await resolvePublicClinic(req));
  } catch (error) {
    return next(error);
  }
});

app.get('/api/public/clinics/:slug', async (req, res, next) => {
  try {
    if (!isValidSlug(req.params.slug)) throw new ValidationError('Clinic URL is invalid.');
    const clinic = await store.getPublicClinic(req.params.slug);
    if (!clinic) return res.status(404).json({ error: 'Clinic was not found.' });
    return res.json(clinic);
  } catch (error) {
    return next(error);
  }
});

app.get('/api/public/clinics/:slug/images/:assetId', async (req, res, next) => {
  try {
    if (!isValidSlug(req.params.slug) ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(req.params.assetId)) {
      return res.status(404).json({ error: 'Clinic image was not found.' });
    }

    const image = await store.getPublicClinicImage(req.params.slug, req.params.assetId);
    if (!image) return res.status(404).json({ error: 'Clinic image was not found.' });

    const filePath = clinicImageStorage.imagePath(image.clinicId, image);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    return res.sendFile(filePath, (error) => {
      if (!error || res.headersSent) return;
      if (error.code === 'ENOENT') return res.status(404).json({ error: 'Clinic image was not found.' });
      return next(error);
    });
  } catch (error) {
    return next(error);
  }
});

const clinicReadAccess = [requireAuth, requireRole('platform_admin', 'clinic_owner', 'doctor', 'staff'), requireClinicAccess()];
const clinicWriteAccess = [requireAuth, requireRole('platform_admin', 'clinic_owner', 'staff'), requireClinicAccess()];

app.get('/api/admin/clinic', ...clinicReadAccess, async (req, res, next) => {
  try {
    const data = await store.getAdminClinic(req.clinicId);
    if (!data) return res.status(404).json({ error: 'Clinic was not found.' });
    return res.json({
      ...data,
      imageLimits: {
        maxFileSizeBytes: env.clinicImageMaxBytes,
        gallery: env.clinicImageGalleryLimit
      }
    });
  } catch (error) {
    return next(error);
  }
});

app.post('/api/admin/clinic/images/:kind', ...clinicWriteAccess, clinicImageLimiter, parseClinicImageUpload, async (req, res, next) => {
  let uploadedImage;
  try {
    if (!isValidImageKind(req.params.kind)) return res.status(400).json({ error: 'Image category is invalid.' });
    if (!req.file) return res.status(400).json({ error: 'Choose an image file to upload.' });

    const replaceAssetId = req.body?.replaceAssetId || undefined;
    if (replaceAssetId && (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(replaceAssetId) || req.params.kind !== 'gallery')) {
      return res.status(400).json({ error: 'Replacement image reference is invalid.' });
    }

    uploadedImage = await clinicImageStorage.save(req.clinicId, req.file, env.clinicImageMaxBytes);
    let updated;
    try {
      updated = await store.updateClinicImage(
        req.clinicId,
        req.params.kind,
        uploadedImage,
        replaceAssetId,
        env.clinicImageGalleryLimit
      );
    } catch (error) {
      await clinicImageStorage.remove(req.clinicId, uploadedImage).catch((cleanupError) => {
        console.error('Unable to remove unreferenced clinic image:', cleanupError.code || 'storage error');
      });
      uploadedImage = null;
      throw error;
    }

    if (!updated) {
      await clinicImageStorage.remove(req.clinicId, uploadedImage);
      uploadedImage = null;
      return res.status(404).json({ error: 'Clinic or image to replace was not found.' });
    }

    const committedImage = uploadedImage;
    uploadedImage = null;
    for (const previousImage of updated.replaced) {
      await clinicImageStorage.remove(req.clinicId, previousImage).catch((cleanupError) => {
        console.error('Unable to remove replaced clinic image:', cleanupError.code || 'storage error');
      });
    }

    const clinic = await store.getAdminClinic(req.clinicId);
    const images = clinic?.images || {};
    return res.status(201).json({
      success: true,
      message: 'Clinic image saved successfully.',
      images,
      image: [images.doctorPhoto, images.heroPhoto, ...(images.gallery || [])]
        .find((entry) => entry?.assetId === committedImage.assetId) || null,
      imageLimits: { gallery: env.clinicImageGalleryLimit, maxFileSizeBytes: env.clinicImageMaxBytes }
    });
  } catch (error) {
    if (uploadedImage) {
      await clinicImageStorage.remove(req.clinicId, uploadedImage).catch((cleanupError) => {
        console.error('Unable to remove unreferenced clinic image:', cleanupError.code || 'storage error');
      });
    }
    return next(error);
  }
});

app.delete('/api/admin/clinic/images/:kind/:assetId', ...clinicWriteAccess, async (req, res, next) => {
  try {
    if (!isValidImageKind(req.params.kind)) return res.status(400).json({ error: 'Image category is invalid.' });
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(req.params.assetId)) {
      return res.status(400).json({ error: 'Image reference is invalid.' });
    }

    const removed = await store.removeClinicImage(req.clinicId, req.params.kind, req.params.assetId);
    if (!removed) return res.status(404).json({ error: 'Clinic image was not found.' });

    await clinicImageStorage.remove(req.clinicId, removed).catch((error) => {
      console.error('Unable to remove clinic image file:', error.code || 'storage error');
    });
    const clinic = await store.getAdminClinic(req.clinicId);
    return res.json({ success: true, message: 'Clinic image removed.', images: clinic?.images || {} });
  } catch (error) {
    return next(error);
  }
});

async function updateCurrentClinic(req, res, next) {
  try {
    const data = await store.updateClinic(req.clinicId, validateClinicConfig(req.body));
    if (!data) return res.status(404).json({ error: 'Clinic was not found.' });
    return res.json({ success: true, message: 'Clinic configuration updated successfully.', data });
  } catch (error) {
    return next(error);
  }
}

app.put('/api/admin/clinic', ...clinicWriteAccess, updateCurrentClinic);
// Existing client compatibility: secure this legacy route instead of removing it.
app.post('/api/clinic', ...clinicWriteAccess, updateCurrentClinic);

// Explicit tenant routes for the multi-clinic dashboard foundation. A user from
// Clinic A cannot access Clinic B because requireClinicAccess compares IDs.
app.get('/api/clinics/:clinicId/settings', requireAuth, requireRole('platform_admin', 'clinic_owner', 'doctor', 'staff'), requireClinicAccess(), async (req, res, next) => {
  try {
    const data = await store.getAdminClinic(req.clinicId);
    if (!data) return res.status(404).json({ error: 'Clinic was not found.' });
    return res.json(data);
  } catch (error) {
    return next(error);
  }
});

app.put('/api/clinics/:clinicId/settings', requireAuth, requireRole('platform_admin', 'clinic_owner', 'staff'), requireClinicAccess(), updateCurrentClinic);

const appointmentAdminAccess = [requireAuth, requireRole('platform_admin', 'clinic_owner', 'doctor', 'staff'), requireClinicAccess()];

async function listCurrentClinicAppointments(req, res, next) {
  try {
    return res.json(await store.listAppointments(req.clinicId));
  } catch (error) {
    return next(error);
  }
}

app.get('/api/admin/appointments', ...appointmentAdminAccess, listCurrentClinicAppointments);
app.get('/api/appointments', ...appointmentAdminAccess, listCurrentClinicAppointments);
app.get('/api/clinics/:clinicId/appointments', requireAuth, requireRole('platform_admin', 'clinic_owner', 'doctor', 'staff'), requireClinicAccess(), listCurrentClinicAppointments);

app.post('/api/appointments', appointmentRequestLimiter, async (req, res, next) => {
  try {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return res.status(400).json({ error: 'A JSON object is required.' });
    }
    const clinic = await resolvePublicClinic(req, req.body);
    const input = validateAppointment(req.body, clinic.clinic?.timezone || clinic.timings?.timezone || 'UTC');
    const appointment = await store.createAppointment(clinic.clinic.id || 'json-default-clinic', input);
    return res.status(201).json({ success: true, message: 'Appointment request received.', appointment });
  } catch (error) {
    return next(error);
  }
});

async function updateCurrentClinicAppointment(req, res, next) {
  try {
    const appointment = await store.updateAppointment(req.clinicId, req.params.id, validateAppointmentUpdate(req.body));
    if (!appointment) return res.status(404).json({ error: 'Appointment not found.' });
    return res.json({ success: true, appointment });
  } catch (error) {
    return next(error);
  }
}

app.patch('/api/admin/appointments/:id', ...appointmentAdminAccess, updateCurrentClinicAppointment);
app.patch('/api/appointments/:id', ...appointmentAdminAccess, updateCurrentClinicAppointment);
app.patch('/api/clinics/:clinicId/appointments/:id', requireAuth, requireRole('platform_admin', 'clinic_owner', 'doctor', 'staff'), requireClinicAccess(), updateCurrentClinicAppointment);

// ==========================================
// ONBOARDING PORTAL & SECURE ASSET STORAGE
// ==========================================

const UPLOAD_DIR = path.join(__dirname, 'data', 'uploads', 'onboarding');
if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf'
]);
const ALLOWED_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.pdf']);

function hasExpectedUploadSignature(filePath, extension) {
  const bytes = fs.readFileSync(filePath);
  if (extension === '.jpg' || extension === '.jpeg') {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (extension === '.png') {
    return bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  }
  if (extension === '.webp') {
    return bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
  }
  if (extension === '.pdf') return bytes.toString('ascii', 0, 5) === '%PDF-';
  return false;
}

const onboardingStorage = multer.diskStorage({
  destination(req, file, cb) {
    cb(null, UPLOAD_DIR);
  },
  filename(req, file, cb) {
    const ext = path.extname(file.originalname).toLowerCase();
    const safeExt = ALLOWED_EXTENSIONS.has(ext) ? ext : '.bin';
    const uniqueId = crypto.randomUUID();
    cb(null, `${uniqueId}${safeExt}`);
  }
});

function onboardingFileFilter(req, file, cb) {
  const ext = path.extname(file.originalname).toLowerCase();
  const expectedMime = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.pdf': 'application/pdf'
  }[ext];
  if (!expectedMime || !ALLOWED_MIME_TYPES.has(file.mimetype) || file.mimetype !== expectedMime) {
    return cb(new ValidationError('Invalid file format. Only JPEG, PNG, WEBP images and PDF documents are allowed.'));
  }
  cb(null, true);
}

const uploadOnboardingFile = multer({
  storage: onboardingStorage,
  fileFilter: onboardingFileFilter,
  limits: { fileSize: 5 * 1024 * 1024 } // 5MB max
});

const onboardingLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many onboarding requests. Please wait a few moments before trying again.' }
});

const uploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Upload limit exceeded. Please wait a moment.' }
});

// Secure file upload endpoint for onboarding assets
app.post('/api/onboarding/upload', uploadLimiter, (req, res, next) => {
  uploadOnboardingFile.single('file')(req, res, (err) => {
    if (err) {
      if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({ error: 'File is too large. Maximum allowed size is 5MB.' });
      }
      return next(err);
    }
    if (!req.file) {
      return res.status(400).json({ error: 'No file was provided.' });
    }
    const extension = path.extname(req.file.originalname).toLowerCase();
    if (!hasExpectedUploadSignature(req.file.path, extension)) {
      fs.unlinkSync(req.file.path);
      return res.status(400).json({ error: 'The uploaded file content does not match its declared format.' });
    }
    return res.status(201).json({
      success: true,
      file: {
        fileId: req.file.filename,
        originalName: req.file.originalname,
        mimeType: req.file.mimetype,
        size: req.file.size
      }
    });
  });
});

// Public onboarding form submission endpoint
app.post('/api/onboarding', onboardingLimiter, async (req, res, next) => {
  try {
    const validated = validateOnboardingSubmission(req.body);

    const isDuplicate = await store.checkDuplicateOnboarding({
      email: validated.email,
      phone: validated.phone,
      clinicName: validated.clinicName
    });

    if (isDuplicate) {
      return res.status(409).json({
        error: 'An onboarding submission with these clinic contact details was recently received. Our onboarding team is already reviewing it.'
      });
    }

    const submission = await store.createOnboardingSubmission(validated);

    return res.status(201).json({
      success: true,
      message: 'Onboarding details submitted successfully!',
      referenceId: submission.referenceId,
      submittedAt: submission.submittedAt,
      status: submission.status
    });
  } catch (error) {
    return next(error);
  }
});

// Admin: List onboarding submissions
app.get('/api/admin/onboarding', ...appointmentAdminAccess, async (req, res, next) => {
  try {
    const filter = {
      status: req.query.status || 'ALL',
      search: req.query.search || ''
    };
    const clinicId = req.auth.role === 'platform_admin' ? undefined : req.clinicId;
    const submissions = await store.listOnboardingSubmissions(filter, clinicId);
    return res.json(submissions);
  } catch (error) {
    return next(error);
  }
});

// Admin: Get complete submission details
app.get('/api/admin/onboarding/:idOrRef', ...appointmentAdminAccess, async (req, res, next) => {
  try {
    const clinicId = req.auth.role === 'platform_admin' ? undefined : req.clinicId;
    const submission = await store.getOnboardingSubmission(req.params.idOrRef, clinicId);
    if (!submission) return res.status(404).json({ error: 'Onboarding submission not found.' });
    return res.json(submission);
  } catch (error) {
    return next(error);
  }
});

// Admin: Update onboarding status and notes
app.patch('/api/admin/onboarding/:idOrRef', ...clinicWriteAccess, async (req, res, next) => {
  try {
    const allowedStatuses = new Set([
      'draft',
      'submitted',
      'under_review',
      'in_progress',
      'awaiting_information',
      'ready_for_deployment',
      'completed'
    ]);

    const status = req.body.status ? String(req.body.status).toLowerCase().trim() : undefined;
    if (status && !allowedStatuses.has(status)) {
      return res.status(400).json({ error: 'Invalid onboarding status value.' });
    }

    const clinicId = req.auth.role === 'platform_admin' ? undefined : req.clinicId;
    const updated = await store.updateOnboardingSubmission(req.params.idOrRef, {
      status,
      adminNotes: req.body.adminNotes !== undefined ? String(req.body.adminNotes).slice(0, 5000) : undefined
    }, clinicId);

    if (!updated) return res.status(404).json({ error: 'Onboarding submission not found.' });
    return res.json({ success: true, submission: updated });
  } catch (error) {
    return next(error);
  }
});

// Admin: Apply onboarding data to active clinic configuration
app.post('/api/admin/onboarding/:idOrRef/apply', ...clinicWriteAccess, async (req, res, next) => {
  try {
    const targetClinicId = req.body.clinicId || req.clinicId;
    const scopeClinicId = req.auth.role === 'platform_admin' ? undefined : req.clinicId;
    const result = await store.applyOnboardingToClinic(req.params.idOrRef, targetClinicId, scopeClinicId);
    if (!result) return res.status(404).json({ error: 'Onboarding submission not found.' });
    return res.json({ success: true, message: 'Onboarding data applied to clinic configuration successfully.', ...result });
  } catch (error) {
    return next(error);
  }
});

// Admin: Securely retrieve private onboarding uploads
app.get('/api/admin/onboarding/files/:fileId', ...appointmentAdminAccess, async (req, res, next) => {
  try {
    const fileId = path.basename(req.params.fileId);
    if (!/^[0-9a-fA-F-]{36}\.(jpg|jpeg|png|webp|pdf)$/i.test(fileId)) {
      return res.status(400).json({ error: 'Invalid file reference identifier.' });
    }
    if (req.auth.role !== 'platform_admin' && !(await store.hasOnboardingFileAccess(fileId, req.clinicId))) {
      return res.status(404).json({ error: 'Requested file was not found.' });
    }
    const filePath = path.join(UPLOAD_DIR, fileId);
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'Requested file was not found.' });
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-cache, no-store, must-revalidate');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    if (fileId.endsWith('.pdf')) res.setHeader('Content-Disposition', 'attachment');
    return res.sendFile(filePath);
  } catch (error) {
    return next(error);
  }
});

// ==========================================
// MEDIBOT DENTAL ASSISTANT & SAFETY RESPONSES
// ==========================================

app.post('/api/chat', chatLimiter, async (req, res, next) => {
  try {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return res.status(400).json({ error: 'A JSON object is required.' });
    }

    const { message, history, lang = 'en' } = req.body;
    if (typeof message !== 'string' || !message.trim() || message.trim().length > 4000) {
      return res.status(400).json({ error: 'Message text is required and must be under 4,000 characters.' });
    }
    if (lang !== 'en' && lang !== 'hi') {
      return res.status(400).json({ error: 'Language must be en or hi.' });
    }
    if (history !== undefined && (
      !Array.isArray(history) ||
      history.length > 20 ||
      history.some((entry) => !entry || !['user', 'bot'].includes(entry.role) ||
        typeof entry.content !== 'string' || entry.content.length > 1000)
    )) {
      return res.status(400).json({ error: 'Conversation history is invalid.' });
    }

    const clinicData = await resolvePublicClinic(req, { clinicSlug: req.body.clinicSlug });
    return res.json(buildChatResponse({
      message: message.trim(),
      history: history || [],
      lang,
      clinicData
    }));
  } catch (error) {
    return next(error);
  }
});
// Client Clinic Onboarding Page Route
app.get('/onboarding', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'onboarding.html'));
});

// Admin Page Route
app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

// Convert known validation and authorization failures to safe API responses.
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  const status = error instanceof ValidationError ? 400 : (error.statusCode || 500);
  if (status >= 500) {
    console.error('Request failed:', { status, code: error.code || 'unknown' });
  }
  return res.status(status).json({
    error: status >= 500 ? 'Something went wrong. Please try again later.' : error.message
  });
});

// Default fallback to index.html
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Start Server
app.listen(PORT, () => {
  console.log(`====================================================`);
  console.log(`🦷 Your Dental Clinic SaaS Demo & MediBot running at: http://localhost:${PORT}`);
  console.log(`📋 Clinic Onboarding Portal available at: http://localhost:${PORT}/onboarding`);
  console.log(`🔐 Admin Panel available at: http://localhost:${PORT}/admin`);
  if (env.databaseEnabled) {
    ping()
      .then(() => console.log('✅ PostgreSQL mode is active.'))
      .catch((error) => console.error('❌ PostgreSQL is configured but unavailable:', error.code || 'unknown database error'));
  } else {
    console.warn('⚠️ DATABASE_URL is not set: JSON compatibility mode is active. It is for local/demo use only; production requires PostgreSQL.');
  }
  console.log(`====================================================`);
});

