const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const { withTransaction } = require('./pool');
const env = require('../config/env');
const { slugify } = require('../services/slug');

function readJson(fileName) {
  return JSON.parse(fs.readFileSync(path.join(env.rootDir, 'data', fileName), 'utf8'));
}

function appointmentStatus(value) {
  const normalized = String(value || 'confirmed').toLowerCase().replace(/\s+/g, '_');
  return ['pending', 'confirmed', 'completed', 'cancelled', 'rescheduled', 'no_show'].includes(normalized)
    ? normalized
    : 'confirmed';
}

async function importLegacyDemoData() {
  if (!env.databaseEnabled) {
    throw new Error('DATABASE_URL is required to import legacy JSON data.');
  }

  const legacyClinic = readJson('clinic.json');
  const legacyAppointments = readJson('appointments.json');
  const clinic = legacyClinic.clinic || {};
  const doctor = legacyClinic.doctor || {};
  const clinicSlug = env.defaultClinicSlug || slugify(clinic.name);

  return withTransaction(async (client) => {
    await client.query('UPDATE clinics SET is_default = FALSE WHERE is_default = TRUE AND slug <> $1', [clinicSlug]);
    const clinicResult = await client.query(
      `INSERT INTO clinics (
         name, slug, phone, email, address, city, country, timezone, is_default, status
       ) VALUES ($1, $2, $3, $4, $5, $6, 'India', $7, TRUE, 'active')
       ON CONFLICT (slug) DO UPDATE SET
         name = EXCLUDED.name, phone = EXCLUDED.phone, email = EXCLUDED.email,
         address = EXCLUDED.address, city = EXCLUDED.city, timezone = EXCLUDED.timezone,
         is_default = TRUE, status = 'active'
       RETURNING id`,
      [
        clinic.name || 'Demo Clinic',
        clinicSlug,
        clinic.phone || null,
        clinic.email || null,
        clinic.address || null,
        clinic.city || null,
        legacyClinic.timings?.timezone || 'Asia/Kolkata'
      ]
    );
    const clinicId = clinicResult.rows[0].id;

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
         insurances = EXCLUDED.insurances,
         services = EXCLUDED.services,
         faqs = EXCLUDED.faqs,
         chatbot_config = EXCLUDED.chatbot_config`,
      [
        clinicId,
        clinic.tagline || null,
        clinic.shortDescription || null,
        clinic.landmark || null,
        clinic.parking || null,
        clinic.mapUrl || null,
        JSON.stringify(legacyClinic.fees || {}),
        JSON.stringify(legacyClinic.timings || {}),
        JSON.stringify(legacyClinic.insurances || []),
        JSON.stringify(legacyClinic.services || []),
        JSON.stringify(legacyClinic.faqs || []),
        JSON.stringify({ emergencyPhone: clinic.emergencyPhone || '' })
      ]
    );

    let doctorResult = await client.query(
      `SELECT id FROM doctors
       WHERE clinic_id = $1 AND registration_number IS NOT DISTINCT FROM $2
       LIMIT 1`,
      [clinicId, doctor.regNumber || null]
    );
    if (doctorResult.rowCount) {
      await client.query(
        `UPDATE doctors SET name = $2, qualifications = $3, role_title = $4,
          registration_number = $5, bio = $6, experience = $7,
          languages = $8::jsonb, specializations = $9::jsonb, is_active = TRUE
         WHERE id = $1`,
        [
          doctorResult.rows[0].id,
          doctor.name || 'Demo Doctor',
          doctor.qualifications || null,
          doctor.role || null,
          doctor.regNumber || null,
          doctor.bio || null,
          doctor.experience || null,
          JSON.stringify(doctor.languages || []),
          JSON.stringify(doctor.specializations || [])
        ]
      );
    } else {
      doctorResult = await client.query(
        `INSERT INTO doctors (
           clinic_id, name, qualifications, role_title, registration_number,
           bio, experience, languages, specializations
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb)
         RETURNING id`,
        [
          clinicId,
          doctor.name || 'Demo Doctor',
          doctor.qualifications || null,
          doctor.role || null,
          doctor.regNumber || null,
          doctor.bio || null,
          doctor.experience || null,
          JSON.stringify(doctor.languages || []),
          JSON.stringify(doctor.specializations || [])
        ]
      );
    }
    const doctorId = doctorResult.rows[0].id;

    // The legacy password is intentionally ignored. An owner can be safely
    // provisioned only from environment variables, which are hashed here.
    let ownerProvisioned = false;
    if (env.initialOwnerEmail && env.initialOwnerPassword) {
      const hash = await bcrypt.hash(env.initialOwnerPassword, 12);
      await client.query(
        `INSERT INTO users (clinic_id, email, password_hash, name, role)
         VALUES ($1, $2, $3, $4, 'clinic_owner')
         ON CONFLICT (LOWER(email)) DO UPDATE SET
           clinic_id = EXCLUDED.clinic_id,
           password_hash = EXCLUDED.password_hash,
           name = EXCLUDED.name,
           role = 'clinic_owner',
           is_active = TRUE`,
        [clinicId, env.initialOwnerEmail, hash, doctor.name || 'Clinic Owner']
      );
      ownerProvisioned = true;
    }

    let appointmentsImported = 0;
    for (const legacy of legacyAppointments) {
      if (!legacy?.phone || !legacy?.patientName || !legacy?.date || !legacy?.timeSlot) continue;
      const patientResult = await client.query(
        `INSERT INTO patients (clinic_id, name, phone, email)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (clinic_id, phone) DO UPDATE
         SET name = EXCLUDED.name, email = COALESCE(EXCLUDED.email, patients.email)
         RETURNING id`,
        [clinicId, legacy.patientName, legacy.phone, legacy.email || null]
      );
      const insert = await client.query(
        `INSERT INTO appointments (
           clinic_id, doctor_id, patient_id, legacy_id, appointment_date,
           time_slot, reason, source, status, notes, created_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, COALESCE($11::timestamptz, NOW()))
         ON CONFLICT (legacy_id) DO NOTHING`,
        [
          clinicId,
          doctorId,
          patientResult.rows[0].id,
          legacy.id || `legacy-${legacy.date}-${legacy.phone}-${legacy.timeSlot}`,
          legacy.date,
          legacy.timeSlot,
          legacy.reason || 'Dental Consultation',
          legacy.source || 'Legacy JSON Import',
          appointmentStatus(legacy.status),
          legacy.notes || null,
          legacy.createdAt || null
        ]
      );
      appointmentsImported += insert.rowCount;
    }

    await client.query(
      `INSERT INTO audit_logs (clinic_id, action, entity_type, entity_id, metadata)
       VALUES ($1, 'legacy_import', 'clinic', $1, $2::jsonb)`,
      [clinicId, JSON.stringify({ appointmentsImported, ownerProvisioned, source: 'data/*.json' })]
    );

    return { clinicId, clinicSlug, doctorId, appointmentsImported, ownerProvisioned };
  });
}

module.exports = { importLegacyDemoData };
