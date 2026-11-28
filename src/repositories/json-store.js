const fs = require('fs');
const path = require('path');
const { slugify } = require('../services/slug');

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function stripAdminPassword(data) {
  const safe = clone(data);
  if (safe.clinic) delete safe.clinic.adminPassword;
  return safe;
}

function mergeDefined(base, incoming) {
  const result = { ...base };
  for (const [key, value] of Object.entries(incoming || {})) {
    if (value !== undefined) result[key] = value;
  }
  return result;
}

const IMAGE_KIND_KEYS = Object.freeze({
  'doctor-photo': 'doctorPhoto',
  'hero-photo': 'heroPhoto',
  gallery: 'gallery'
});

function mapImageToPublic(image, slug) {
  if (!image) return null;
  return {
    ...image,
    url: `/api/public/clinics/${encodeURIComponent(slug)}/images/${encodeURIComponent(image.assetId)}`
  };
}

function mapImagesToPublic(images, slug) {
  const source = images && typeof images === 'object' ? images : {};
  return {
    doctorPhoto: mapImageToPublic(source.doctorPhoto, slug),
    heroPhoto: mapImageToPublic(source.heroPhoto, slug),
    gallery: Array.isArray(source.gallery)
      ? source.gallery.map((image) => mapImageToPublic(image, slug))
      : []
  };
}

class JsonStore {
  constructor(rootDir) {
    this.clinicFile = path.join(rootDir, 'data', 'clinic.json');
    this.appointmentsFile = path.join(rootDir, 'data', 'appointments.json');
    this.onboardingFile = path.join(rootDir, 'data', 'onboarding.json');
  }

  readClinic() {
    return JSON.parse(fs.readFileSync(this.clinicFile, 'utf8'));
  }

  writeClinic(data) {
    fs.writeFileSync(this.clinicFile, JSON.stringify(data, null, 2), 'utf8');
  }

  readAppointments() {
    if (!fs.existsSync(this.appointmentsFile)) return [];
    return JSON.parse(fs.readFileSync(this.appointmentsFile, 'utf8'));
  }

  writeAppointments(data) {
    fs.writeFileSync(this.appointmentsFile, JSON.stringify(data, null, 2), 'utf8');
  }

  readOnboarding() {
    if (!fs.existsSync(this.onboardingFile)) return [];
    return JSON.parse(fs.readFileSync(this.onboardingFile, 'utf8'));
  }

  writeOnboarding(data) {
    fs.writeFileSync(this.onboardingFile, JSON.stringify(data, null, 2), 'utf8');
  }

  async getPublicClinic(slug) {
    const data = this.readClinic();
    const currentSlug = slugify(data.clinic?.name);
    if (slug && slug !== currentSlug && slug !== 'your-dental-clinic') return null;
    const safe = stripAdminPassword(data);
    safe.clinic = { ...safe.clinic, id: 'json-default-clinic', slug: currentSlug };
    safe.images = mapImagesToPublic(data.images, currentSlug);
    return safe;
  }

  async getAdminClinic(clinicId) {
    if (clinicId !== 'json-default-clinic') return null;
    const data = this.readClinic();
    const safe = stripAdminPassword(data);
    const slug = slugify(data.clinic?.name);
    safe.clinic = { ...safe.clinic, id: 'json-default-clinic', slug };
    safe.images = mapImagesToPublic(data.images, slug);
    return safe;
  }

  async updateClinic(clinicId, payload) {
    if (clinicId !== 'json-default-clinic') return null;
    const current = this.readClinic();
    const updated = {
      ...current,
      clinic: mergeDefined(current.clinic, payload.clinic),
      doctor: mergeDefined(current.doctor, payload.doctor),
      fees: mergeDefined(current.fees, payload.fees),
      timings: mergeDefined(current.timings, payload.timings)
    };
    // JSON mode is only a backwards-compatible development fallback. Never
    // accept password updates through the clinic configuration endpoint.
    updated.clinic.adminPassword = current.clinic.adminPassword;
    this.writeClinic(updated);
    const safe = stripAdminPassword(updated);
    const slug = slugify(updated.clinic?.name);
    safe.clinic = { ...safe.clinic, id: 'json-default-clinic', slug };
    safe.images = mapImagesToPublic(updated.images, slug);
    return safe;
  }

  async updateClinicImage(clinicId, kind, image, replaceAssetId, galleryLimit) {
    if (clinicId !== 'json-default-clinic') return null;
    const key = IMAGE_KIND_KEYS[kind];
    if (!key) return null;
    const data = this.readClinic();
    const images = {
      doctorPhoto: null,
      heroPhoto: null,
      gallery: Array.isArray(data.images?.gallery) ? data.images.gallery : [],
      ...(data.images || {})
    };
    if (!Array.isArray(images.gallery)) images.gallery = [];
    let replaced = [];

    if (key === 'gallery') {
      if (replaceAssetId) {
        const index = images.gallery.findIndex((entry) => entry.assetId === replaceAssetId);
        if (index < 0) return null;
        replaced = [images.gallery[index]];
        images.gallery[index] = image;
      } else {
        if (images.gallery.length >= galleryLimit) {
          const error = new Error(`The clinic gallery is full. Remove an image before adding another (limit ${galleryLimit}).`);
          error.statusCode = 409;
          throw error;
        }
        images.gallery.push(image);
      }
    } else {
      if (images[key]) replaced = [images[key]];
      images[key] = image;
    }

    data.images = images;
    this.writeClinic(data);
    return { image, replaced };
  }

  async removeClinicImage(clinicId, kind, assetId) {
    if (clinicId !== 'json-default-clinic') return null;
    const key = IMAGE_KIND_KEYS[kind];
    if (!key) return null;
    const data = this.readClinic();
    const images = {
      doctorPhoto: null,
      heroPhoto: null,
      gallery: Array.isArray(data.images?.gallery) ? data.images.gallery : [],
      ...(data.images || {})
    };
    if (!Array.isArray(images.gallery)) images.gallery = [];

    if (key === 'gallery') {
      const index = images.gallery.findIndex((entry) => entry.assetId === assetId);
      if (index < 0) return null;
      const [removed] = images.gallery.splice(index, 1);
      data.images = images;
      this.writeClinic(data);
      return removed;
    }

    if (!images[key] || images[key].assetId !== assetId) return null;
    const removed = images[key];
    images[key] = null;
    data.images = images;
    this.writeClinic(data);
    return removed;
  }

  async getClinicImage(clinicId, assetId) {
    if (clinicId !== 'json-default-clinic') return null;
    const images = this.readClinic().images || {};
    return [images.doctorPhoto, images.heroPhoto, ...(Array.isArray(images.gallery) ? images.gallery : [])]
      .find((image) => image?.assetId === assetId) || null;
  }

  async listAppointments(clinicId) {
    if (!clinicId) return [];
    return this.readAppointments().filter((appointment) =>
      (appointment.clinicId || 'json-default-clinic') === clinicId
    );
  }

  async createAppointment(clinicId, input) {
    const appointments = this.readAppointments();
    const slotAlreadyRequested = appointments.some((appointment) =>
      (appointment.clinicId || 'json-default-clinic') === clinicId &&
      appointment.date === input.date &&
      appointment.timeSlot === input.timeSlot &&
      ['pending', 'confirmed'].includes(String(appointment.status).toLowerCase())
    );
    if (slotAlreadyRequested) {
      const error = new Error('An appointment request already exists for that time. Please choose another time.');
      error.statusCode = 409;
      throw error;
    }

    const newAppointment = {
      id: `APT-${Math.floor(1000 + Math.random() * 9000)}`,
      clinicId,
      patientName: input.patientName,
      phone: input.phone,
      email: input.email || '',
      date: input.date,
      timeSlot: input.timeSlot,
      reason: input.reason || 'Dental Consultation',
      source: input.source || 'Web Form',
      status: 'Pending',
      createdAt: new Date().toISOString()
    };
    appointments.unshift(newAppointment);
    this.writeAppointments(appointments);
    return newAppointment;
  }

  async updateAppointment(clinicId, appointmentId, update) {
    const appointments = this.readAppointments();
    const index = appointments.findIndex((appointment) =>
      appointment.id === appointmentId &&
      (appointment.clinicId || 'json-default-clinic') === clinicId
    );
    if (index < 0) return null;
    if (update.status) {
      appointments[index].status = update.status.charAt(0).toUpperCase() + update.status.slice(1).replace('_', ' ');
    }
    if (update.notes !== undefined) appointments[index].notes = update.notes;
    this.writeAppointments(appointments);
    return appointments[index];
  }

  async listOnboardingSubmissions(filter = {}, clinicId) {
    const submissions = this.readOnboarding();
    let result = clinicId
      ? submissions.filter((submission) => submission.clinicId === clinicId)
      : [...submissions];
    if (filter.status && filter.status !== 'ALL') {
      result = result.filter((sub) => sub.status === filter.status);
    }
    if (filter.search) {
      const searchLower = filter.search.toLowerCase();
      result = result.filter((sub) =>
        (sub.clinicName && sub.clinicName.toLowerCase().includes(searchLower)) ||
        (sub.referenceId && sub.referenceId.toLowerCase().includes(searchLower)) ||
        (sub.email && sub.email.toLowerCase().includes(searchLower)) ||
        (sub.phone && sub.phone.toLowerCase().includes(searchLower))
      );
    }
    return result;
  }

  async getOnboardingSubmission(idOrRef, clinicId) {
    const submissions = this.readOnboarding();
    return submissions.find((sub) =>
      (sub.id === idOrRef || sub.referenceId === idOrRef) &&
      (!clinicId || sub.clinicId === clinicId)
    ) || null;
  }

  async hasOnboardingFileAccess(fileId, clinicId) {
    if (!clinicId) return false;
    return this.readOnboarding().some((submission) =>
      submission.clinicId === clinicId &&
      Array.isArray(submission.files) &&
      submission.files.some((file) => file.fileId === fileId)
    );
  }

  async checkDuplicateOnboarding({ email, phone, clinicName }) {
    const submissions = this.readOnboarding();
    const recentThresholdMs = 10 * 60 * 1000; // 10 minutes
    const now = Date.now();
    return submissions.some((sub) => {
      const submissionTime = new Date(sub.submittedAt || sub.createdAt).getTime();
      if (now - submissionTime > recentThresholdMs) return false;
      const sameEmail = email && sub.email && sub.email.toLowerCase() === email.toLowerCase();
      const samePhone = phone && sub.phone && sub.phone === phone;
      const sameClinic = clinicName && sub.clinicName && sub.clinicName.toLowerCase() === clinicName.toLowerCase();
      return (sameEmail || samePhone) && sameClinic;
    });
  }

  async createOnboardingSubmission(input) {
    const submissions = this.readOnboarding();
    const refCode = Math.random().toString(36).substring(2, 6).toUpperCase();
    const referenceId = input.referenceId || `ONB-2026-${refCode}`;
    const now = new Date().toISOString();

    const newSubmission = {
      id: `onb-${Math.random().toString(36).substring(2, 10)}`,
      referenceId,
      clinicId: input.clinicId || null,
      clinicName: input.clinicInfo?.clinicName || input.clinicName || 'Your Dental Clinic',
      email: input.clinicInfo?.officialEmail || input.email || '',
      phone: input.clinicInfo?.clinicPhone || input.phone || '',
      status: 'submitted',
      websiteLaunch: input.websiteLaunch || {},
      clinicInfo: input.clinicInfo || {},
      doctors: input.doctors || [],
      services: input.services || [],
      timings: input.timings || {},
      appointmentSettings: input.appointmentSettings || {},
      paymentSettings: input.paymentSettings || {},
      notifications: input.notifications || {},
      knowledgeBase: input.knowledgeBase || {},
      bookingFields: input.bookingFields || {},
      branding: input.branding || {},
      technicalInfo: input.technicalInfo || {},
      billing: input.billing || {},
      additionalReqs: input.additionalReqs || {},
      files: input.files || [],
      adminNotes: '',
      submittedAt: now,
      createdAt: now,
      updatedAt: now
    };

    submissions.unshift(newSubmission);
    this.writeOnboarding(submissions);
    return newSubmission;
  }

  async updateOnboardingSubmission(idOrRef, updates = {}, clinicId) {
    const submissions = this.readOnboarding();
    const index = submissions.findIndex((sub) =>
      (sub.id === idOrRef || sub.referenceId === idOrRef) &&
      (!clinicId || sub.clinicId === clinicId)
    );
    if (index < 0) return null;

    const sub = submissions[index];
    if (updates.status) sub.status = updates.status;
    if (updates.adminNotes !== undefined) sub.adminNotes = updates.adminNotes;
    sub.updatedAt = new Date().toISOString();

    submissions[index] = sub;
    this.writeOnboarding(submissions);
    return sub;
  }

  async getLegacyAdminPassword() {
    return this.readClinic()?.clinic?.adminPassword || null;
  }
}

module.exports = { JsonStore, stripAdminPassword, mergeDefined, IMAGE_KIND_KEYS, mapImageToPublic, mapImagesToPublic };
