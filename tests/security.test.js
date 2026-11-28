const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const SafeRender = require('../public/js/safe-render');
const { validateAppointment, validateOnboardingSubmission, ValidationError } = require('../src/services/validation');
const { JsonStore } = require('../src/repositories/json-store');
const { mapPublicClinic } = require('../src/repositories/clinic-store');
const { createAuthMiddleware } = require('../src/middleware/auth');
const { createSslConfig } = require('../src/db/pool');
const { AuthService } = require('../src/services/auth-service');
const env = require('../src/config/env');
const { loadLocalEnvFile } = require('../src/config/env');

function onboardingPayload() {
  return {
    clinicInfo: {
      clinicName: 'Example Dental',
      completeAddress: '1 Test Street',
      city: 'Pune',
      pinCode: '411001',
      clinicPhone: '+91 98765 43210',
      officialEmail: 'clinic@example.test'
    },
    doctors: [{
      fullName: 'Dr Example',
      qualification: 'BDS',
      specialization: 'General Dentistry',
      yearsOfExperience: '5 years',
      consultationFee: '500'
    }],
    billing: {
      legalName: 'Example Dental LLP',
      billingAddress: '1 Test Street',
      billingEmail: 'billing@example.test'
    }
  };
}

test('safe rendering escapes executable markup before applying formatting', () => {
  const attack = '<img src=x onerror=alert(1)>';
  assert.equal(SafeRender.escapeHtml(attack), '&lt;img src=x onerror=alert(1)&gt;');
  assert.equal(SafeRender.formatMarkdown(`**${attack}**`), '<strong>&lt;img src=x onerror=alert(1)&gt;</strong>');
  assert.equal(SafeRender.safeHttpUrl('javascript:alert(1)'), null);
  assert.equal(SafeRender.safeHttpUrl('https://clinic.example.test/'), 'https://clinic.example.test/');
});

test('onboarding validation rejects non-text payment methods and ignores client clinic IDs', () => {
  const input = onboardingPayload();
  input.clinicId = 'another-clinic';
  input.paymentSettings = { preferredMethods: ['<script>alert(1)</script>'] };
  const validated = validateOnboardingSubmission(input);
  assert.equal(validated.clinicId, undefined);
  assert.deepEqual(validated.paymentSettings.preferredMethods, ['<script>alert(1)</script>']);
  assert.throws(() => validateOnboardingSubmission({
    ...onboardingPayload(),
    paymentSettings: { preferredMethods: [{ html: '<img src=x onerror=alert(1)>' }] }
  }), ValidationError);
});

test('onboarding validation rejects non-boolean clinic open status', () => {
  const body = {
    ...onboardingPayload(),
    timings: { schedule: { monday: { open: 'false' } } }
  };
  assert.throws(() => validateOnboardingSubmission(body), ValidationError);
});

test('onboarding validation does not infer clinic hours when no schedule is provided', () => {
  const validated = validateOnboardingSubmission(onboardingPayload());
  assert.equal(validated.timings.schedule, undefined);
});

test('onboarding validation rejects SVG file references and secret-shaped key names', () => {
  assert.throws(() => validateOnboardingSubmission({
    ...onboardingPayload(),
    files: [{
      fileId: '00000000-0000-4000-8000-000000000000.svg',
      originalName: 'logo.svg',
      mimeType: 'image/svg+xml',
      size: 12
    }]
  }), ValidationError);

  assert.throws(() => validateOnboardingSubmission({
    ...onboardingPayload(),
    technicalInfo: { API_KEY: 'must-not-be-submitted' }
  }), ValidationError);
});

test('appointment dates must be real calendar dates and not be in the clinic timezone past', () => {
  const appointment = {
    patientName: 'Test Patient',
    phone: '+1 555 010 1234',
    date: '2099-12-31',
    timeSlot: '10:00 AM'
  };

  assert.equal(validateAppointment(appointment, 'Asia/Kolkata').date, appointment.date);
  assert.throws(() => validateAppointment({ ...appointment, date: '2099-02-30' }, 'UTC'), ValidationError);
  assert.throws(() => validateAppointment({ ...appointment, date: '2000-01-01' }, 'UTC'), /cannot be in the past/i);
});

test('public clinic mapping preserves its database timezone for booking validation', () => {
  const clinic = mapPublicClinic({
    clinic_id: 'clinic-id',
    slug: 'sample-clinic',
    clinic_name: 'Sample Clinic',
    timezone: 'America/New_York',
    fees: {},
    timings: {}
  });

  assert.equal(clinic.clinic.timezone, 'America/New_York');
  assert.equal(clinic.timings.timezone, 'America/New_York');
});

test('JSON appointment reads and updates stay within the requested clinic', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'medibot-security-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'data'));
  fs.writeFileSync(path.join(root, 'data', 'clinic.json'), JSON.stringify({
    clinic: { name: 'JSON default clinic', adminPassword: 'local-only' }
  }));
  fs.writeFileSync(path.join(root, 'data', 'appointments.json'), JSON.stringify([
    { id: 'a1', clinicId: 'clinic-a', patientName: 'Clinic A' },
    { id: 'b1', clinicId: 'clinic-b', patientName: 'Clinic B' },
    { id: 'legacy', patientName: 'Legacy default clinic' }
  ]));

  const store = new JsonStore(root);
  assert.equal(await store.getAdminClinic('clinic-b'), null);
  assert.equal(await store.getAdminClinic('json-default-clinic').then((clinic) => clinic.clinic.name), 'JSON default clinic');
  assert.equal(await store.updateClinic('clinic-b', { clinic: { name: 'Attacker clinic' } }), null);
  assert.deepEqual((await store.listAppointments('clinic-a')).map((appointment) => appointment.id), ['a1']);
  assert.deepEqual((await store.listAppointments('json-default-clinic')).map((appointment) => appointment.id), ['legacy']);
  assert.equal(await store.updateAppointment('clinic-a', 'b1', { status: 'cancelled' }), null);
  assert.equal((await store.updateAppointment('clinic-b', 'b1', { status: 'cancelled' })).status, 'Cancelled');
});

test('JSON appointment requests remain pending and duplicate active slots are rejected per clinic', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'medibot-booking-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'data'));

  const store = new JsonStore(root);
  const request = {
    patientName: 'Test Patient',
    phone: '+1 555 010 1234',
    date: '2099-12-31',
    timeSlot: '10:00 AM'
  };
  const appointment = await store.createAppointment('clinic-a', request);

  assert.equal(appointment.status, 'Pending');
  await assert.rejects(
    store.createAppointment('clinic-a', request),
    { statusCode: 409 }
  );
  assert.equal((await store.createAppointment('clinic-b', request)).status, 'Pending');
});

test('JSON onboarding records and uploaded files are scoped to their clinic', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'medibot-onboarding-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'data'));
  fs.writeFileSync(path.join(root, 'data', 'onboarding.json'), JSON.stringify([
    {
      id: 'submission-a',
      referenceId: 'ONB-A',
      clinicId: 'clinic-a',
      files: [{ fileId: 'file-a' }]
    },
    {
      id: 'submission-b',
      referenceId: 'ONB-B',
      clinicId: 'clinic-b',
      files: [{ fileId: 'file-b' }]
    },
    {
      id: 'unassigned',
      referenceId: 'ONB-PUBLIC',
      clinicId: null,
      files: [{ fileId: 'file-public' }]
    }
  ]));

  const store = new JsonStore(root);
  assert.deepEqual((await store.listOnboardingSubmissions({}, 'clinic-a')).map((submission) => submission.id), ['submission-a']);
  assert.equal((await store.getOnboardingSubmission('ONB-B', 'clinic-a')), null);
  assert.equal(await store.hasOnboardingFileAccess('file-b', 'clinic-a'), false);
  assert.equal(await store.hasOnboardingFileAccess('file-a', 'clinic-a'), true);
  assert.equal(await store.updateOnboardingSubmission('submission-b', { status: 'completed' }, 'clinic-a'), null);
});

test('clinic middleware denies a different tenant and accepts the authenticated clinic', async () => {
  const { requireAuth, requireRole, requireClinicAccess } = createAuthMiddleware({
    authenticateAccessToken: async () => ({
      id: 'owner-a',
      role: 'clinic_owner',
      clinicId: 'clinic-a'
    })
  });
  const req = {
    get: () => 'Bearer test-token',
    params: {},
    query: {},
    body: { clinicId: 'clinic-b' }
  };
  const res = {
    statusCode: null,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
  let nextCalled = false;
  const next = () => { nextCalled = true; };

  await requireAuth(req, res, async () => {
    requireRole('clinic_owner')(req, res, () => {
      requireClinicAccess()(req, res, next);
    });
  });

  assert.equal(res.statusCode, 403);
  assert.equal(nextCalled, false);

  req.body = {};
  res.statusCode = null;
  res.body = null;
  await requireAuth(req, res, async () => {
    requireRole('clinic_owner')(req, res, () => {
      requireClinicAccess()(req, res, next);
    });
  });
  assert.equal(nextCalled, true);
  assert.equal(req.clinicId, 'clinic-a');
});

test('PostgreSQL SSL verifies certificates and cannot be disabled in production', () => {
  assert.deepEqual(createSslConfig({ enabled: true, isProduction: true }), { rejectUnauthorized: true });
  assert.deepEqual(createSslConfig({ enabled: true, isProduction: true, ca: 'trusted-ca' }), {
    rejectUnauthorized: true,
    ca: 'trusted-ca'
  });
  assert.equal(createSslConfig({ enabled: false, isProduction: false }), false);
  assert.throws(() => createSslConfig({ enabled: false, isProduction: true }), /cannot be disabled in production/);
});

test('legacy JSON authentication is unavailable in production', async () => {
  const previous = env.isProduction;
  env.isProduction = true;
  try {
    const auth = new AuthService({ jsonStore: { getLegacyAdminPassword: async () => 'unused' } });
    await assert.rejects(
      auth.loginFallback({ email: 'owner@example.test', password: 'unused' }),
      { statusCode: 503 }
    );
  } finally {
    env.isProduction = previous;
  }
});

test('local env file loads only in development without overriding process values', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'medibot-local-env-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, '.env.local'), [
    '# development-only test fixture',
    'LOCAL_TEST_VALUE="loaded value"',
    'PRESERVED_VALUE=from-file'
  ].join('\n'));

  const developmentEnv = { PRESERVED_VALUE: 'from-process' };
  loadLocalEnvFile(developmentEnv, 'development', root);
  assert.equal(developmentEnv.LOCAL_TEST_VALUE, 'loaded value');
  assert.equal(developmentEnv.PRESERVED_VALUE, 'from-process');

  const productionEnv = {};
  loadLocalEnvFile(productionEnv, 'production', root);
  assert.deepEqual(productionEnv, {});
});

test('local development password override authenticates through the JSON login flow', async () => {
  const previous = {
    adminEmail: process.env.LEGACY_ADMIN_EMAIL,
    adminPassword: process.env.LEGACY_ADMIN_PASSWORD,
    isProduction: env.isProduction,
    databaseEnabled: env.databaseEnabled
  };
  process.env.LEGACY_ADMIN_EMAIL = 'dev-admin@example.test';
  process.env.LEGACY_ADMIN_PASSWORD = 'development-only-strong-password';
  env.isProduction = false;
  env.databaseEnabled = false;

  try {
    const auth = new AuthService({
      jsonStore: { getLegacyAdminPassword: async () => { throw new Error('Environment override should be used'); } }
    });
    const result = await auth.login({
      email: 'dev-admin@example.test',
      password: 'development-only-strong-password'
    });

    assert.equal(result.user.email, 'dev-admin@example.test');
    assert.equal(result.user.role, 'clinic_owner');
    assert.ok(await auth.authenticateAccessToken(result.accessToken));
  } finally {
    if (previous.adminEmail === undefined) delete process.env.LEGACY_ADMIN_EMAIL;
    else process.env.LEGACY_ADMIN_EMAIL = previous.adminEmail;
    if (previous.adminPassword === undefined) delete process.env.LEGACY_ADMIN_PASSWORD;
    else process.env.LEGACY_ADMIN_PASSWORD = previous.adminPassword;
    env.isProduction = previous.isProduction;
    env.databaseEnabled = previous.databaseEnabled;
  }
});

test('JSON-mode admin login refuses the plaintext legacy password when no local override exists', async () => {
  const previous = {
    adminPassword: process.env.LEGACY_ADMIN_PASSWORD,
    isProduction: env.isProduction,
    databaseEnabled: env.databaseEnabled
  };
  delete process.env.LEGACY_ADMIN_PASSWORD;
  env.isProduction = false;
  env.databaseEnabled = false;

  try {
    const auth = new AuthService({
      jsonStore: { getLegacyAdminPassword: async () => 'must-not-be-used' }
    });
    await assert.rejects(
      auth.loginFallback({ email: 'owner@yourclinic.com', password: 'must-not-be-used' }),
      { statusCode: 503 }
    );
  } finally {
    if (previous.adminPassword === undefined) delete process.env.LEGACY_ADMIN_PASSWORD;
    else process.env.LEGACY_ADMIN_PASSWORD = previous.adminPassword;
    env.isProduction = previous.isProduction;
    env.databaseEnabled = previous.databaseEnabled;
  }
});
