const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');

const MIME_EXTENSIONS = Object.freeze({
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp'
});

function detectImageMime(buffer) {
  if (!Buffer.isBuffer(buffer)) return null;
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

function validateImageUpload(file, maxBytes) {
  if (!file || !Buffer.isBuffer(file.buffer) || file.buffer.length === 0) {
    const error = new Error('Choose an image file to upload.');
    error.statusCode = 400;
    throw error;
  }
  if (file.buffer.length > maxBytes) {
    const error = new Error(`Image is too large. Maximum allowed size is ${Math.floor(maxBytes / (1024 * 1024))} MB.`);
    error.statusCode = 413;
    throw error;
  }

  const detectedMime = detectImageMime(file.buffer);
  if (!detectedMime || !MIME_EXTENSIONS[detectedMime] || file.mimetype !== detectedMime) {
    const error = new Error('Image content does not match a supported JPEG, PNG, or WebP format.');
    error.statusCode = 400;
    throw error;
  }
  return detectedMime;
}

class ClinicImageStorage {
  constructor(rootDir) {
    this.rootDir = path.resolve(rootDir, 'data', 'uploads', 'clinics');
  }

  clinicDirectory(clinicId) {
    if (typeof clinicId !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(clinicId)) {
      const error = new Error('Clinic identifier is invalid.');
      error.statusCode = 400;
      throw error;
    }
    const directory = path.resolve(this.rootDir, clinicId);
    if (!directory.startsWith(`${this.rootDir}${path.sep}`)) {
      const error = new Error('Clinic storage path is invalid.');
      error.statusCode = 400;
      throw error;
    }
    return directory;
  }

  imagePath(clinicId, image) {
    if (!image || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(image.assetId)) {
      const error = new Error('Image reference is invalid.');
      error.statusCode = 400;
      throw error;
    }
    const extension = MIME_EXTENSIONS[image.mimeType];
    if (!extension) {
      const error = new Error('Image format is not supported.');
      error.statusCode = 400;
      throw error;
    }
    return path.join(this.clinicDirectory(clinicId), `${image.assetId}${extension}`);
  }

  async save(clinicId, file, maxBytes) {
    const mimeType = validateImageUpload(file, maxBytes);
    const assetId = crypto.randomUUID();
    const image = {
      assetId,
      mimeType,
      size: file.buffer.length,
      createdAt: new Date().toISOString()
    };
    const directory = this.clinicDirectory(clinicId);
    const filePath = this.imagePath(clinicId, image);
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(filePath, file.buffer, { flag: 'wx', mode: 0o600 });
    return image;
  }

  async remove(clinicId, image) {
    const filePath = this.imagePath(clinicId, image);
    try {
      await fs.unlink(filePath);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
}

module.exports = { ClinicImageStorage, detectImageMime, validateImageUpload, MIME_EXTENSIONS };
