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

class JsonStore {
  constructor(rootDir) {
    this.clinicFile = path.join(rootDir, 'data', 'clinic.json');
    this.appointmentsFile = path.join(rootDir, 'data', 'appointments.json');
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

  async getPublicClinic(slug) {
    const data = this.readClinic();
    const currentSlug = slugify(data.clinic?.name);
    if (slug && slug !== currentSlug) return null;
    return stripAdminPassword(data);
  }

  async getAdminClinic() {
    return stripAdminPassword(this.readClinic());
  }

  async updateClinic(_clinicId, payload) {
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
    return stripAdminPassword(updated);
  }

  async listAppointments() {
    return this.readAppointments();
  }

  async createAppointment(_clinicId, input) {
    const appointments = this.readAppointments();
    const newAppointment = {
      id: `APT-${Math.floor(1000 + Math.random() * 9000)}`,
      patientName: input.patientName,
      phone: input.phone,
      email: input.email || '',
      date: input.date,
      timeSlot: input.timeSlot,
      reason: input.reason || 'Dental Consultation',
      source: input.source || 'Web Form',
      status: 'Confirmed',
      createdAt: new Date().toISOString()
    };
    appointments.unshift(newAppointment);
    this.writeAppointments(appointments);
    return newAppointment;
  }

  async updateAppointment(_clinicId, appointmentId, update) {
    const appointments = this.readAppointments();
    const index = appointments.findIndex((appointment) => appointment.id === appointmentId);
    if (index < 0) return null;
    if (update.status) {
      appointments[index].status = update.status.charAt(0).toUpperCase() + update.status.slice(1).replace('_', ' ');
    }
    if (update.notes !== undefined) appointments[index].notes = update.notes;
    this.writeAppointments(appointments);
    return appointments[index];
  }

  async getLegacyAdminPassword() {
    return this.readClinic()?.clinic?.adminPassword || null;
  }
}

module.exports = { JsonStore, stripAdminPassword, mergeDefined };
