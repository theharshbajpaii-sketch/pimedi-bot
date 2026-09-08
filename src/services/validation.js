const { isValidSlug, slugify } = require('./slug');

class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ValidationError';
    this.statusCode = 400;
  }
}

function text(value, field, { required = false, max = 5000 } = {}) {
  if (value === undefined || value === null) {
    if (required) throw new ValidationError(`${field} is required.`);
    return undefined;
  }
  if (typeof value !== 'string') throw new ValidationError(`${field} must be text.`);
  const cleaned = value.trim();
  if (required && !cleaned) throw new ValidationError(`${field} is required.`);
  if (cleaned.length > max) throw new ValidationError(`${field} is too long.`);
  return cleaned;
}

function email(value, field = 'Email', { required = false } = {}) {
  const cleaned = text(value, field, { required, max: 254 });
  if (!cleaned) return cleaned;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned)) {
    throw new ValidationError(`${field} must be a valid email address.`);
  }
  return cleaned.toLowerCase();
}

function phone(value, field = 'Phone', { required = false } = {}) {
  const cleaned = text(value, field, { required, max: 32 });
  if (!cleaned) return cleaned;
  if (!/^\+?[0-9][0-9\s()-]{6,30}$/.test(cleaned)) {
    throw new ValidationError(`${field} must be a valid phone number.`);
  }
  return cleaned;
}

function arrayOfText(value, field, maxItems = 20) {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > maxItems) {
    throw new ValidationError(`${field} must be a list with at most ${maxItems} items.`);
  }
  return value.map((item) => text(item, field, { required: true, max: 160 }));
}

function object(value, field) {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ValidationError(`${field} must be an object.`);
  }
  return value;
}

function validateLogin(body) {
  return {
    email: email(body?.email, 'Email', { required: true }),
    password: text(body?.password, 'Password', { required: true, max: 256 })
  };
}

function validateRegister(body) {
  const password = text(body?.password, 'Password', { required: true, max: 256 });
  if (password.length < 10) {
    throw new ValidationError('Password must be at least 10 characters long.');
  }
  const clinicName = text(body?.clinicName, 'Clinic name', { required: true, max: 160 });
  const requestedSlug = text(body?.clinicSlug, 'Clinic slug', { max: 80 });
  const clinicSlug = requestedSlug ? requestedSlug.toLowerCase() : slugify(clinicName);
  if (!isValidSlug(clinicSlug)) {
    throw new ValidationError('Clinic slug may only contain lowercase letters, numbers, and hyphens.');
  }
  return {
    name: text(body?.name, 'Name', { required: true, max: 160 }),
    email: email(body?.email, 'Email', { required: true }),
    password,
    phone: phone(body?.phone, 'Phone'),
    clinicName,
    clinicSlug
  };
}

function validateAppointment(body) {
  const date = text(body?.date, 'Appointment date', { required: true, max: 10 });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) {
    throw new ValidationError('Appointment date must use YYYY-MM-DD format.');
  }
  return {
    clinicSlug: body?.clinicSlug ? text(body.clinicSlug, 'Clinic slug', { max: 80 }).toLowerCase() : undefined,
    doctorId: body?.doctorId ? text(body.doctorId, 'Doctor ID', { max: 64 }) : undefined,
    patientName: text(body?.patientName, 'Patient name', { required: true, max: 160 }),
    phone: phone(body?.phone, 'Phone', { required: true }),
    email: email(body?.email, 'Email'),
    date,
    timeSlot: text(body?.timeSlot, 'Time slot', { required: true, max: 80 }),
    reason: text(body?.reason, 'Reason', { max: 1000 }),
    source: text(body?.source, 'Source', { max: 80 })
  };
}

function validateAppointmentUpdate(body) {
  const allowed = new Set(['pending', 'confirmed', 'completed', 'cancelled', 'rescheduled', 'no_show']);
  const status = body?.status === undefined ? undefined : text(body.status, 'Status', { required: true, max: 30 }).toLowerCase();
  if (status && !allowed.has(status)) throw new ValidationError('Invalid appointment status.');
  return { status, notes: text(body?.notes, 'Notes', { max: 4000 }) };
}

function validateClinicConfig(body) {
  const clinic = object(body?.clinic, 'Clinic') || {};
  const doctor = object(body?.doctor, 'Doctor') || {};
  const fees = object(body?.fees, 'Fees') || {};
  const timings = object(body?.timings, 'Timings') || {};

  return {
    clinic: {
      name: text(clinic.name, 'Clinic name', { max: 160 }),
      tagline: text(clinic.tagline, 'Clinic tagline', { max: 300 }),
      shortDescription: text(clinic.shortDescription, 'Clinic description', { max: 3000 }),
      phone: phone(clinic.phone, 'Reception phone'),
      emergencyPhone: phone(clinic.emergencyPhone, 'Helpline phone'),
      email: email(clinic.email, 'Clinic email'),
      address: text(clinic.address, 'Address', { max: 500 }),
      city: text(clinic.city, 'City', { max: 160 }),
      landmark: text(clinic.landmark, 'Landmark', { max: 500 }),
      parking: text(clinic.parking, 'Parking information', { max: 500 }),
      mapUrl: text(clinic.mapUrl, 'Map URL', { max: 2000 })
    },
    doctor: {
      name: text(doctor.name, 'Doctor name', { max: 160 }),
      qualifications: text(doctor.qualifications, 'Qualifications', { max: 500 }),
      experience: text(doctor.experience, 'Experience', { max: 160 }),
      role: text(doctor.role, 'Doctor role', { max: 300 }),
      bio: text(doctor.bio, 'Doctor biography', { max: 3000 }),
      specializations: arrayOfText(doctor.specializations, 'Specializations'),
      languages: arrayOfText(doctor.languages, 'Languages')
    },
    fees: {
      generalFormatted: text(fees.generalFormatted, 'General fee', { max: 80 }),
      followUpFormatted: text(fees.followUpFormatted, 'Follow-up fee', { max: 160 }),
      teleConsultationFormatted: text(fees.teleConsultationFormatted, 'Tele-consultation fee', { max: 80 }),
      seniorDiscount: text(fees.seniorDiscount, 'Concession information', { max: 300 })
    },
    timings: {
      weekday: text(timings.weekday, 'Weekday timings', { max: 300 }),
      saturday: text(timings.saturday, 'Saturday timings', { max: 300 }),
      sunday: text(timings.sunday, 'Sunday timings', { max: 300 })
    }
  };
}

module.exports = {
  ValidationError,
  validateLogin,
  validateRegister,
  validateAppointment,
  validateAppointmentUpdate,
  validateClinicConfig
};
