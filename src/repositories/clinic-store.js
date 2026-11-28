const { withTransaction, query } = require('../db/pool');
const { JsonStore, mergeDefined, IMAGE_KIND_KEYS, mapImagesToPublic } = require('./json-store');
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
  const slug = row.slug || '';
  const timezone = row.timezone || timings.timezone || '';
  if (timezone) timings.timezone = timezone;
  return {
    clinic: {
      id: row.clinic_id,
      slug,
      name: row.clinic_name,
      timezone,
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
    images: mapImagesToPublic(parseJson(row.images, {}), slug),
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
    s.fees, s.timings, s.images, s.insurances, s.services, s.faqs,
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
    if (this.mode === 'json') return this.json.getAdminClinic(clinicId);
    const result = await query(`${CLINIC_SELECT} WHERE c.id = $1 LIMIT 1`, [clinicId]);
    return mapPublicClinic(result.rows[0]);
  }

  async updateClinicImage(clinicId, kind, image, replaceAssetId, galleryLimit) {
    if (!IMAGE_KIND_KEYS[kind]) return null;
    if (this.mode === 'json') {
      return this.json.updateClinicImage(clinicId, kind, image, replaceAssetId, galleryLimit);
    }

    return withTransaction(async (client) => {
      const clinicResult = await client.query(
        `SELECT c.id, s.images
         FROM clinics c
         LEFT JOIN clinic_settings s ON s.clinic_id = c.id
         WHERE c.id = $1 AND c.status = 'active'
         FOR UPDATE OF c`,
        [clinicId]
      );
      if (!clinicResult.rows[0]) return null;

      const images = {
        doctorPhoto: null,
        heroPhoto: null,
        gallery: [],
        ...parseJson(clinicResult.rows[0].images, {})
      };
      if (!Array.isArray(images.gallery)) images.gallery = [];
      const key = IMAGE_KIND_KEYS[kind];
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

      await client.query(
        `INSERT INTO clinic_settings (clinic_id, images) VALUES ($1, $2::jsonb)
         ON CONFLICT (clinic_id) DO UPDATE SET images = EXCLUDED.images`,
        [clinicId, JSON.stringify(images)]
      );
      return { image, replaced };
    });
  }

  async removeClinicImage(clinicId, kind, assetId) {
    if (!IMAGE_KIND_KEYS[kind]) return null;
    if (this.mode === 'json') return this.json.removeClinicImage(clinicId, kind, assetId);

    return withTransaction(async (client) => {
      const clinicResult = await client.query(
        `SELECT c.id, s.images
         FROM clinics c
         LEFT JOIN clinic_settings s ON s.clinic_id = c.id
         WHERE c.id = $1 AND c.status = 'active'
         FOR UPDATE OF c`,
        [clinicId]
      );
      if (!clinicResult.rows[0]) return null;

      const images = {
        doctorPhoto: null,
        heroPhoto: null,
        gallery: [],
        ...parseJson(clinicResult.rows[0].images, {})
      };
      if (!Array.isArray(images.gallery)) images.gallery = [];
      const key = IMAGE_KIND_KEYS[kind];
      let removed;

      if (key === 'gallery') {
        const index = images.gallery.findIndex((entry) => entry.assetId === assetId);
        if (index < 0) return null;
        [removed] = images.gallery.splice(index, 1);
      } else {
        if (!images[key] || images[key].assetId !== assetId) return null;
        removed = images[key];
        images[key] = null;
      }

      await client.query(
        `INSERT INTO clinic_settings (clinic_id, images) VALUES ($1, $2::jsonb)
         ON CONFLICT (clinic_id) DO UPDATE SET images = EXCLUDED.images`,
        [clinicId, JSON.stringify(images)]
      );
      return removed;
    });
  }

  async getClinicImage(clinicId, assetId) {
    const clinic = await this.getAdminClinic(clinicId);
    if (!clinic) return null;
    const images = clinic.images || {};
    return [images.doctorPhoto, images.heroPhoto, ...(images.gallery || [])]
      .find((image) => image?.assetId === assetId) || null;
  }

  async getPublicClinicImage(slug, assetId) {
    const clinic = await this.getPublicClinic(slug);
    if (!clinic?.clinic?.id) return null;
    const image = await this.getClinicImage(clinic.clinic.id, assetId);
    return image ? { ...image, clinicId: clinic.clinic.id } : null;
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
           fees, timings, images, insurances, services, faqs, chatbot_config
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9::jsonb, $10::jsonb, $11::jsonb, $12::jsonb, $13::jsonb)
         ON CONFLICT (clinic_id) DO UPDATE SET
           tagline = EXCLUDED.tagline,
           short_description = EXCLUDED.short_description,
           landmark = EXCLUDED.landmark,
           parking = EXCLUDED.parking,
           map_url = EXCLUDED.map_url,
           fees = EXCLUDED.fees,
           timings = EXCLUDED.timings,
           images = EXCLUDED.images,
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
          JSON.stringify(parseJson(settings.images, current.images || {})),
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
    if (this.mode === 'json') return this.json.listAppointments(clinicId);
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
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending')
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
          error.message = 'An appointment request already exists for that time. Please choose another time.';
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

  async checkDuplicateOnboarding({ email, phone, clinicName }) {
    if (this.mode === 'json') return this.json.checkDuplicateOnboarding({ email, phone, clinicName });
    const result = await query(
      `SELECT id FROM onboarding_submissions
       WHERE (LOWER(email) = LOWER($1) OR phone = $2)
         AND LOWER(clinic_name) = LOWER($3)
         AND submitted_at > NOW() - INTERVAL '10 minutes'
       LIMIT 1`,
      [email || '', phone || '', clinicName || '']
    );
    return Boolean(result.rows.length);
  }

  async createOnboardingSubmission(input) {
    if (this.mode === 'json') {
      return this.json.createOnboardingSubmission({ ...input, clinicId: 'json-default-clinic' });
    }

    const refCode = Math.random().toString(36).substring(2, 6).toUpperCase();
    const referenceId = input.referenceId || `ONB-2026-${refCode}`;
    const clinicName = input.clinicInfo?.clinicName || input.clinicName || 'Your Dental Clinic';
    const email = input.clinicInfo?.officialEmail || input.email || '';
    const phone = input.clinicInfo?.clinicPhone || input.phone || '';

    const result = await query(
      `INSERT INTO onboarding_submissions (
         reference_id, clinic_id, clinic_name, email, phone, status,
         website_launch, clinic_info, doctors, services, timings,
         appointment_settings, payment_settings, notifications, knowledge_base,
         booking_fields, branding, technical_info, billing, additional_reqs,
         files, admin_notes
       ) VALUES (
         $1, $2, $3, $4, $5, 'submitted',
         $6::jsonb, $7::jsonb, $8::jsonb, $9::jsonb, $10::jsonb,
         $11::jsonb, $12::jsonb, $13::jsonb, $14::jsonb,
         $15::jsonb, $16::jsonb, $17::jsonb, $18::jsonb, $19::jsonb,
         $20::jsonb, ''
       ) RETURNING *`,
      [
        referenceId,
        null,
        clinicName,
        email,
        phone,
        JSON.stringify(input.websiteLaunch || {}),
        JSON.stringify(input.clinicInfo || {}),
        JSON.stringify(input.doctors || []),
        JSON.stringify(input.services || []),
        JSON.stringify(input.timings || {}),
        JSON.stringify(input.appointmentSettings || {}),
        JSON.stringify(input.paymentSettings || {}),
        JSON.stringify(input.notifications || {}),
        JSON.stringify(input.knowledgeBase || {}),
        JSON.stringify(input.bookingFields || {}),
        JSON.stringify(input.branding || {}),
        JSON.stringify(input.technicalInfo || {}),
        JSON.stringify(input.billing || {}),
        JSON.stringify(input.additionalReqs || {}),
        JSON.stringify(input.files || [])
      ]
    );

    return mapOnboardingSubmission(result.rows[0]);
  }

  async listOnboardingSubmissions(filter = {}, clinicId) {
    if (this.mode === 'json') return this.json.listOnboardingSubmissions(filter, clinicId);

    let sql = 'SELECT * FROM onboarding_submissions';
    const conditions = [];
    const params = [];

    if (clinicId) {
      params.push(clinicId);
      conditions.push(`clinic_id = $${params.length}`);
    }

    if (filter.status && filter.status !== 'ALL') {
      params.push(filter.status);
      conditions.push(`status = $${params.length}`);
    }

    if (filter.search) {
      params.push(`%${filter.search.toLowerCase()}%`);
      const searchParam = `$${params.length}`;
      conditions.push(`(
        LOWER(clinic_name) LIKE ${searchParam} OR
        LOWER(reference_id) LIKE ${searchParam} OR
        LOWER(email) LIKE ${searchParam} OR
        phone LIKE ${searchParam}
      )`);
    }

    if (conditions.length > 0) {
      sql += ' WHERE ' + conditions.join(' AND ');
    }

    sql += ' ORDER BY created_at DESC';

    const result = await query(sql, params);
    return result.rows.map(mapOnboardingSubmission);
  }

  async getOnboardingSubmission(idOrRef, clinicId) {
    if (this.mode === 'json') return this.json.getOnboardingSubmission(idOrRef, clinicId);

    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(idOrRef);
    const params = [idOrRef];
    let sql = isUuid
      ? 'SELECT * FROM onboarding_submissions WHERE id = $1'
      : 'SELECT * FROM onboarding_submissions WHERE reference_id = $1';
    if (clinicId) {
      params.push(clinicId);
      sql += ` AND clinic_id = $${params.length}`;
    }
    sql += ' LIMIT 1';
    const result = await query(sql, params);
    return mapOnboardingSubmission(result.rows[0]);
  }

  async updateOnboardingSubmission(idOrRef, updates = {}, clinicId) {
    if (this.mode === 'json') return this.json.updateOnboardingSubmission(idOrRef, updates, clinicId);

    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(idOrRef);
    const identifierCol = isUuid ? 'id' : 'reference_id';
    const clinicCondition = clinicId ? ' AND clinic_id = $4' : '';

    const result = await query(
      `UPDATE onboarding_submissions
       SET status = COALESCE($2, status),
           admin_notes = COALESCE($3, admin_notes)
       WHERE ${identifierCol} = $1${clinicCondition}
       RETURNING *`,
      clinicId
        ? [idOrRef, updates.status || null, updates.adminNotes === undefined ? null : updates.adminNotes, clinicId]
        : [idOrRef, updates.status || null, updates.adminNotes === undefined ? null : updates.adminNotes]
    );

    return mapOnboardingSubmission(result.rows[0]);
  }

  async hasOnboardingFileAccess(fileId, clinicId) {
    if (this.mode === 'json') return this.json.hasOnboardingFileAccess(fileId, clinicId);
    if (!clinicId) return false;
    const result = await query(
      'SELECT 1 FROM onboarding_submissions WHERE clinic_id = $1 AND files @> $2::jsonb LIMIT 1',
      [clinicId, JSON.stringify([{ fileId }])]
    );
    return result.rowCount > 0;
  }

  async applyOnboardingToClinic(idOrRef, clinicId, scopeClinicId) {
    const submission = await this.getOnboardingSubmission(idOrRef, scopeClinicId);
    if (!submission) return null;

    const leadDoctor = (submission.doctors && submission.doctors[0]) || {};
    const timingsObj = submission.timings || {};
    const formatDay = (day, label) => {
      const entry = timingsObj.schedule?.[day];
      if (!entry) return '';
      if (!entry.open) return `${label}: Closed`;
      const hours = entry.hours || (entry.openTime && entry.closeTime ? `${entry.openTime} – ${entry.closeTime}` : '');
      return `${label}: ${hours || 'Hours not provided'}`;
    };
    const weekdayTimings = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday']
      .map((day) => formatDay(day, day.charAt(0).toUpperCase() + day.slice(1)))
      .filter(Boolean)
      .join('; ') || 'Hours not provided';
    const saturdayTimings = formatDay('saturday', 'Saturday') || 'Hours not provided';
    const sundayTimings = formatDay('sunday', 'Sunday') || 'Hours not provided';

    const payload = {
      clinic: {
        name: submission.clinicInfo?.clinicName || submission.clinicName,
        phone: submission.clinicInfo?.clinicPhone || submission.phone,
        email: submission.clinicInfo?.officialEmail || submission.email,
        address: submission.clinicInfo?.completeAddress || '',
        city: submission.clinicInfo?.city || '',
        tagline: submission.branding?.tagline || '',
        shortDescription: submission.clinicInfo?.shortDescription || '',
        parking: submission.knowledgeBase?.parking || '',
        mapUrl: submission.clinicInfo?.googleMapsUrl || ''
      },
      doctor: {
        name: leadDoctor.fullName || leadDoctor.name || '',
        qualifications: leadDoctor.qualification || leadDoctor.qualifications || '',
        role: leadDoctor.specialization || '',
        experience: leadDoctor.experience || leadDoctor.yearsOfExperience || '',
        bio: leadDoctor.bio || '',
        specializations: leadDoctor.specialization ? [leadDoctor.specialization] : [],
        languages: Array.isArray(leadDoctor.languages) ? leadDoctor.languages : (leadDoctor.languages || '').split(',').map(s => s.trim()).filter(Boolean)
      },
      fees: {
        generalFormatted: leadDoctor.consultationFee ? `₹${leadDoctor.consultationFee}` : '',
        followUpFormatted: '',
        teleConsultationFormatted: ''
      },
      timings: {
        weekday: weekdayTimings,
        saturday: saturdayTimings,
        sunday: sundayTimings
      }
    };

    const targetClinicId = clinicId || submission.clinicId || (await this.getClinicIdBySlug());
    if (targetClinicId) {
      await this.updateClinic(targetClinicId, payload);
    }
    await this.updateOnboardingSubmission(idOrRef, { status: 'in_progress' }, scopeClinicId);
    return { success: true, updatedConfig: payload };
  }
}

function mapOnboardingSubmission(row) {
  if (!row) return null;
  return {
    id: row.id,
    referenceId: row.reference_id || row.referenceId,
    clinicId: row.clinic_id || row.clinicId || null,
    clinicName: row.clinic_name || row.clinicName,
    email: row.email,
    phone: row.phone,
    status: row.status,
    websiteLaunch: parseJson(row.website_launch, row.websiteLaunch || {}),
    clinicInfo: parseJson(row.clinic_info, row.clinicInfo || {}),
    doctors: parseJson(row.doctors, row.doctors || []),
    services: parseJson(row.services, row.services || []),
    timings: parseJson(row.timings, row.timings || {}),
    appointmentSettings: parseJson(row.appointment_settings, row.appointmentSettings || {}),
    paymentSettings: parseJson(row.payment_settings, row.paymentSettings || {}),
    notifications: parseJson(row.notifications, row.notifications || {}),
    knowledgeBase: parseJson(row.knowledge_base, row.knowledgeBase || {}),
    bookingFields: parseJson(row.booking_fields, row.bookingFields || {}),
    branding: parseJson(row.branding, row.branding || {}),
    technicalInfo: parseJson(row.technical_info, row.technicalInfo || {}),
    billing: parseJson(row.billing, row.billing || {}),
    additionalReqs: parseJson(row.additional_reqs, row.additionalReqs || {}),
    files: parseJson(row.files, row.files || []),
    adminNotes: row.admin_notes || row.adminNotes || '',
    submittedAt: row.submitted_at || row.submittedAt,
    createdAt: row.created_at || row.createdAt,
    updatedAt: row.updated_at || row.updatedAt
  };
}

module.exports = { ClinicStore, mapPublicClinic, titleStatus, mapOnboardingSubmission };
