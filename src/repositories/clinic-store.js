const { withTransaction, query } = require('../db/pool');
const { JsonStore, mergeDefined } = require('./json-store');
const env = require('../config/env');

function parseJson(value, fallback) {
  if (value === null || value === undefined) return fallback;
  return typeof value === 'string' ? JSON.parse(value) : value;
}

function dateToYmd(value) {
  if (!value) return value;
  if (typeof value === 'string') return value.slice(0, 10);
  return value.toISOString().slice(0, 10);
}

function titleStatus(value) {
  return String(value || '').split('_').map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(' ');
}

function mapPublicClinic(row) {
  if (!row) return null;
  const fees = parseJson(row.fees, {});
  const timings = parseJson(row.timings, {});
  return {
    clinic: {
      id: row.clinic_id,
      slug: row.slug,
      name: row.clinic_name,
      tagline: row.tagline || '',
      shortDescription: row.short_description || '',
      phone: row.phone || '',
      emergencyPhone: row.emergency_phone || '',
      email: row.email || '',
      address: row.address || '',
      city: row.city || '',
      landmark: row.landmark || '',
      parking: row.parking || '',
      mapUrl: row.map_url || ''
    },
    doctor: row.doctor_id ? {
      id: row.doctor_id,
      name: row.doctor_name,
      qualifications: row.qualifications || '',
      role: row.role_title || '',
      experience: row.experience || '',
      regNumber: row.registration_number || '',
      bio: row.bio || '',
      languages: parseJson(row.languages, []),
      specializations: parseJson(row.specializations, [])
    } : null,
    fees,
    timings,
    insurances: parseJson(row.insurances, []),
    services: parseJson(row.services, []),
    faqs: parseJson(row.faqs, [])
  };
}

const CLINIC_SELECT = `
  SELECT
    c.id AS clinic_id, c.name AS clinic_name, c.slug, c.phone, c.email,
    c.address, c.city, c.timezone,
    s.tagline, s.short_description, s.landmark, s.parking, s.map_url,
    s.fees, s.timings, s.insurances, s.services, s.faqs,
    s.chatbot_config->>'emergencyPhone' AS emergency_phone,
    d.id AS doctor_id, d.name AS doctor_name, d.qualifications, d.role_title,
    d.registration_number, d.bio, d.experience, d.languages, d.specializations
  FROM clinics c
  LEFT JOIN clinic_settings s ON s.clinic_id = c.id
  LEFT JOIN LATERAL (
    SELECT * FROM doctors
    WHERE clinic_id = c.id AND is_active = TRUE
    ORDER BY created_at ASC
    LIMIT 1
  ) d ON TRUE
`;

function mergeConfig(current, payload) {
  return {
    clinic: mergeDefined(current.clinic || {}, payload.clinic || {}),
    doctor: mergeDefined(current.doctor || {}, payload.doctor || {}),
    fees: mergeDefined(current.fees || {}, payload.fees || {}),
    timings: mergeDefined(current.timings || {}, payload.timings || {})
  };
}

class ClinicStore {
  constructor() {
    this.mode = env.databaseEnabled ? 'postgres' : 'json';
    this.json = new JsonStore(env.rootDir);
  }

  async getPublicClinic(slug) {
    if (this.mode === 'json') return this.json.getPublicClinic(slug);
    const params = slug ? [slug] : [];
    const filter = slug ? 'WHERE c.slug = $1 AND c.status = \'active\'' : 'WHERE c.is_default = TRUE AND c.status = \'active\'';
    const result = await query(`${CLINIC_SELECT} ${filter} LIMIT 1`, params);
    return mapPublicClinic(result.rows[0]);
  }

  async getDefaultClinic() {
    const configuredClinic = await this.getPublicClinic(env.defaultClinicSlug);
    return configuredClinic || this.getPublicClinic();
  }

  async getAdminClinic(clinicId) {
    if (this.mode === 'json') return this.json.getAdminClinic();
    const result = await query(`${CLINIC_SELECT} WHERE c.id = $1 LIMIT 1`, [clinicId]);
    return mapPublicClinic(result.rows[0]);
  }

  async getClinicIdBySlug(slug) {
    if (this.mode === 'json') return 'json-default-clinic';
    const result = await query(
      'SELECT id FROM clinics WHERE slug = $1 AND status = \'active\' LIMIT 1',
      [slug || env.defaultClinicSlug]
    );
    return result.rows[0]?.id || null;
  }

  async updateClinic(clinicId, payload) {
    if (this.mode === 'json') return this.json.updateClinic(clinicId, payload);
    const current = await this.getAdminClinic(clinicId);
    if (!current) return null;
    const merged = mergeConfig(current, payload);

    return withTransaction(async (client) => {
      await client.query(
        `UPDATE clinics SET name = $2, phone = $3, email = $4, address = $5, city = $6
         WHERE id = $1`,
        [
          clinicId,
          merged.clinic.name || current.clinic.name,
          merged.clinic.phone || null,
          merged.clinic.email || null,
          merged.clinic.address || null,
          merged.clinic.city || null
        ]
      );

      const currentDoctor = current.doctor;
      if (currentDoctor?.id) {
        await client.query(
          `UPDATE doctors
           SET name = $2, qualifications = $3, experience = $4, role_title = $5,
               bio = $6, languages = $7::jsonb, specializations = $8::jsonb
           WHERE id = $1 AND clinic_id = $9`,
          [
            currentDoctor.id,
            merged.doctor.name || currentDoctor.name,
            merged.doctor.qualifications || null,
            merged.doctor.experience || null,
            merged.doctor.role || null,
            merged.doctor.bio || null,
            JSON.stringify(merged.doctor.languages || currentDoctor.languages || []),
            JSON.stringify(merged.doctor.specializations || currentDoctor.specializations || []),
            clinicId
          ]
        );
      }

      const settingsResult = await client.query('SELECT * FROM clinic_settings WHERE clinic_id = $1 FOR UPDATE', [clinicId]);
      const settings = settingsResult.rows[0] || {};
      const chatbotConfig = {
        ...parseJson(settings.chatbot_config, {}),
        emergencyPhone: merged.clinic.emergencyPhone || current.clinic.emergencyPhone || ''
      };
      await client.query(
        `INSERT INTO clinic_settings (
           clinic_id, tagline, short_description, landmark, parking, map_url,
           fees, timings, insurances, services, faqs, chatbot_config
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9::jsonb, $10::jsonb, $11::jsonb, $12::jsonb)
         ON CONFLICT (clinic_id) DO UPDATE SET
           tagline = EXCLUDED.tagline,
           short_description = EXCLUDED.short_description,
           landmark = EXCLUDED.landmark,
           parking = EXCLUDED.parking,
           map_url = EXCLUDED.map_url,
           fees = EXCLUDED.fees,
           timings = EXCLUDED.timings,
           chatbot_config = EXCLUDED.chatbot_config`,
        [
          clinicId,
          merged.clinic.tagline || current.clinic.tagline || null,
          merged.clinic.shortDescription || current.clinic.shortDescription || null,
          merged.clinic.landmark || current.clinic.landmark || null,
          merged.clinic.parking || current.clinic.parking || null,
          merged.clinic.mapUrl || current.clinic.mapUrl || null,
          JSON.stringify(merged.fees),
          JSON.stringify(merged.timings),
          JSON.stringify(parseJson(settings.insurances, current.insurances || [])),
          JSON.stringify(parseJson(settings.services, current.services || [])),
          JSON.stringify(parseJson(settings.faqs, current.faqs || [])),
          JSON.stringify(chatbotConfig)
        ]
      );

      const refreshed = await client.query(`${CLINIC_SELECT} WHERE c.id = $1 LIMIT 1`, [clinicId]);
      return mapPublicClinic(refreshed.rows[0]);
    });
  }

  async listAppointments(clinicId) {
    if (this.mode === 'json') return this.json.listAppointments();
    const result = await query(
      `SELECT a.id, a.appointment_date, a.time_slot, a.reason, a.source, a.status,
              a.notes, a.payment_status, a.created_at,
              p.name AS patient_name, p.phone, p.email, d.name AS doctor_name
       FROM appointments a
       JOIN patients p ON p.id = a.patient_id AND p.clinic_id = a.clinic_id
       JOIN doctors d ON d.id = a.doctor_id AND d.clinic_id = a.clinic_id
       WHERE a.clinic_id = $1
       ORDER BY a.appointment_date DESC, a.time_slot DESC, a.created_at DESC`,
      [clinicId]
    );
    return result.rows.map((row) => ({
      id: row.id,
      patientName: row.patient_name,
      phone: row.phone,
      email: row.email || '',
      date: dateToYmd(row.appointment_date),
      timeSlot: row.time_slot,
      reason: row.reason || '',
      source: row.source,
      status: titleStatus(row.status),
      notes: row.notes || '',
      paymentStatus: row.payment_status,
      doctorName: row.doctor_name,
      createdAt: row.created_at
    }));
  }

  async createAppointment(clinicId, input) {
    if (this.mode === 'json') return this.json.createAppointment(clinicId, input);
    return withTransaction(async (client) => {
      let doctorResult;
      if (input.doctorId) {
        doctorResult = await client.query(
          'SELECT id, name FROM doctors WHERE id = $1 AND clinic_id = $2 AND is_active = TRUE',
          [input.doctorId, clinicId]
        );
      } else {
        doctorResult = await client.query(
          'SELECT id, name FROM doctors WHERE clinic_id = $1 AND is_active = TRUE ORDER BY created_at ASC LIMIT 1',
          [clinicId]
        );
      }
      const doctor = doctorResult.rows[0];
      if (!doctor) {
        const error = new Error('No active doctor is available for this clinic.');
        error.statusCode = 409;
        throw error;
      }

      const patientResult = await client.query(
        `INSERT INTO patients (clinic_id, name, phone, email)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (clinic_id, phone) DO UPDATE
         SET name = EXCLUDED.name, email = COALESCE(EXCLUDED.email, patients.email)
         RETURNING id`,
        [clinicId, input.patientName, input.phone, input.email || null]
      );

      try {
        const appointmentResult = await client.query(
          `INSERT INTO appointments (
             clinic_id, doctor_id, patient_id, appointment_date, time_slot, reason, source, status
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'confirmed')
           RETURNING id, appointment_date, time_slot, reason, source, status, created_at`,
          [
            clinicId,
            doctor.id,
            patientResult.rows[0].id,
            input.date,
            input.timeSlot,
            input.reason || 'Dental Consultation',
            input.source || 'Web Form'
          ]
        );
        const appointment = appointmentResult.rows[0];
        return {
          id: appointment.id,
          patientName: input.patientName,
          phone: input.phone,
          email: input.email || '',
          date: dateToYmd(appointment.appointment_date),
          timeSlot: appointment.time_slot,
          reason: appointment.reason,
          source: appointment.source,
          status: titleStatus(appointment.status),
          doctorName: doctor.name,
          createdAt: appointment.created_at
        };
      } catch (error) {
        if (error.code === '23505') {
          error.statusCode = 409;
          error.message = 'That appointment slot has just been booked. Please choose another time.';
        }
        throw error;
      }
    });
  }

  async updateAppointment(clinicId, appointmentId, update) {
    if (this.mode === 'json') return this.json.updateAppointment(clinicId, appointmentId, update);
    const result = await query(
      `UPDATE appointments
       SET status = COALESCE($3, status), notes = COALESCE($4, notes)
       WHERE id = $1 AND clinic_id = $2
       RETURNING id, appointment_date, time_slot, reason, source, status, notes, created_at`,
      [appointmentId, clinicId, update.status || null, update.notes === undefined ? null : update.notes]
    );
    if (!result.rowCount) return null;
    const appointment = result.rows[0];
    return {
      id: appointment.id,
      date: dateToYmd(appointment.appointment_date),
      timeSlot: appointment.time_slot,
      reason: appointment.reason,
      source: appointment.source,
      status: titleStatus(appointment.status),
      notes: appointment.notes || '',
      createdAt: appointment.created_at
    };
  }
}

module.exports = { ClinicStore, mapPublicClinic, titleStatus };
