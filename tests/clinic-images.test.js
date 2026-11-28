const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { JsonStore } = require('../src/repositories/json-store');
const { ClinicImageStorage, detectImageMime, validateImageUpload } = require('../src/services/clinic-image-storage');

const pngFixture = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function imageMetadata() {
  return {
    assetId: crypto.randomUUID(),
    mimeType: 'image/png',
    size: pngFixture.length,
    createdAt: new Date().toISOString()
  };
}

test('clinic image uploads require supported matching MIME and file signatures', () => {
  assert.equal(detectImageMime(pngFixture), 'image/png');
  assert.equal(validateImageUpload({ buffer: pngFixture, mimetype: 'image/png' }, 1024), 'image/png');
  assert.throws(
    () => validateImageUpload({ buffer: pngFixture, mimetype: 'image/jpeg' }, 1024),
    /does not match/
  );
  assert.throws(
    () => validateImageUpload({ buffer: Buffer.from('not an image'), mimetype: 'image/png' }, 1024),
    /does not match/
  );
  assert.throws(
    () => validateImageUpload({ buffer: Buffer.alloc(1025), mimetype: 'image/png' }, 1024),
    { statusCode: 413 }
  );
});

test('clinic image storage generates private unique paths and tolerates missing-file cleanup', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'medibot-image-storage-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const storage = new ClinicImageStorage(root);
  const image = await storage.save('clinic-a', { buffer: pngFixture, mimetype: 'image/png' }, 1024);
  const storedPath = storage.imagePath('clinic-a', image);

  assert.match(path.relative(root, storedPath), /^data[\\/]uploads[\\/]clinics[\\/]clinic-a[\\/][0-9a-f-]+\.png$/i);
  assert.deepEqual(fs.readFileSync(storedPath), pngFixture);
  assert.throws(() => storage.imagePath('..\\outside', image), /identifier is invalid/);

  await storage.remove('clinic-a', image);
  await storage.remove('clinic-a', image);
  assert.equal(fs.existsSync(storedPath), false);
});

test('JSON clinic image references persist and remain isolated by clinic', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'medibot-image-json-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'data'));
  fs.writeFileSync(path.join(root, 'data', 'clinic.json'), JSON.stringify({
    clinic: { name: 'Clinic A', adminPassword: 'not-returned' }
  }));
  const store = new JsonStore(root);
  const doctorPhoto = imageMetadata();
  const heroPhoto = imageMetadata();
  const galleryOne = imageMetadata();
  const galleryTwo = imageMetadata();

  await store.updateClinicImage('clinic-b', 'doctor-photo', doctorPhoto, undefined, 2);
  assert.equal(await store.getClinicImage('clinic-b', doctorPhoto.assetId), null);
  assert.equal(await store.updateClinicImage('json-default-clinic', 'doctor-photo', doctorPhoto, undefined, 2)
    .then((result) => result.image.assetId), doctorPhoto.assetId);
  await store.updateClinicImage('json-default-clinic', 'hero-photo', heroPhoto, undefined, 2);
  await store.updateClinicImage('json-default-clinic', 'gallery', galleryOne, undefined, 2);
  await store.updateClinicImage('json-default-clinic', 'gallery', galleryTwo, undefined, 2);

  await assert.rejects(
    store.updateClinicImage('json-default-clinic', 'gallery', imageMetadata(), undefined, 2),
    { statusCode: 409 }
  );

  const publicClinic = await store.getPublicClinic('clinic-a');
  assert.equal(publicClinic.images.doctorPhoto.assetId, doctorPhoto.assetId);
  assert.match(publicClinic.images.doctorPhoto.url, /\/api\/public\/clinics\/clinic-a\/images\//);
  assert.equal(publicClinic.clinic.adminPassword, undefined);
  assert.equal((await store.getClinicImage('json-default-clinic', galleryTwo.assetId)).assetId, galleryTwo.assetId);

  const replacement = imageMetadata();
  const changed = await store.updateClinicImage('json-default-clinic', 'gallery', replacement, galleryOne.assetId, 2);
  assert.equal(changed.replaced[0].assetId, galleryOne.assetId);
  assert.equal(await store.removeClinicImage('clinic-b', 'gallery', galleryTwo.assetId), null);
  assert.equal((await store.removeClinicImage('json-default-clinic', 'gallery', replacement.assetId)).assetId, replacement.assetId);
  assert.equal(await store.getClinicImage('json-default-clinic', replacement.assetId), null);
});
