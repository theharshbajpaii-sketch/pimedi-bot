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

function validateSchedule(value) {
  const schedule = object(value, 'Weekly schedule') || {};
  const days = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
  return Object.fromEntries(days.map((day) => {
    const entry = object(schedule[day], `${day} schedule`) || {};
    if (entry.open !== undefined && typeof entry.open !== 'boolean') {
      throw new ValidationError(`${day} open status must be a boolean.`);
    }
    return [day, {
      open: entry.open === true,
      openTime: text(entry.openTime, `${day} opening time`, { max: 40 }) || '',
      closeTime: text(entry.closeTime, `${day} closing time`, { max: 40 }) || '',
      breakStart: text(entry.breakStart, `${day} break start`, { max: 40 }) || '',
      breakEnd: text(entry.breakEnd, `${day} break end`, { max: 40 }) || '',
      hours: text(entry.hours, `${day} hours`, { max: 100 }) || '',
      breakHours: text(entry.breakHours, `${day} break hours`, { max: 100 }) || ''
    }];
  }));
}

function validateFileId(value, field) {
  const fileId = text(value, field, { required: true, max: 80 });
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|webp|pdf)$/i.test(fileId)) {
    throw new ValidationError(`${field} is invalid.`);
  }
  return fileId;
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

function clinicToday(timezone) {
  let dateParts;
  try {
    dateParts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(new Date());
  } catch (error) {
    if (error instanceof RangeError) throw new ValidationError('Clinic timezone is invalid.');
    throw error;
  }
  const values = Object.fromEntries(dateParts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function validateAppointment(body, timezone = 'UTC') {
  const date = text(body?.date, 'Appointment date', { required: true, max: 10 });
  const parsedDate = new Date(`${date}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      Number.isNaN(parsedDate.getTime()) ||
      parsedDate.toISOString().slice(0, 10) !== date) {
    throw new ValidationError('Appointment date must use YYYY-MM-DD format.');
  }
  if (date < clinicToday(timezone)) {
    throw new ValidationError('Appointment date cannot be in the past.');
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

function validateOnboardingSubmission(body) {
  if (!body || typeof body !== 'object') {
    throw new ValidationError('Submission body must be an object.');
  }

  // Reject attempts to submit passwords, secret keys, or API private tokens.
  const disallowedKeys = new Set(['password', 'razorpaysecret', 'secretkey', 'apisecret', 'apikey']);
  function checkDisallowedKeys(obj) {
    if (!obj || typeof obj !== 'object') return;
    for (const key of Object.keys(obj)) {
      const normalizedKey = key.replace(/[^a-z]/gi, '').toLowerCase();
      if (disallowedKeys.has(normalizedKey) && obj[key]) {
        throw new ValidationError('Private credentials and secret keys must not be submitted.');
      }
      if (typeof obj[key] === 'object') checkDisallowedKeys(obj[key]);
    }
  }
  checkDisallowedKeys(body);

  // STEP 1: Clinic Information
  const clinicInfo = object(body.clinicInfo, 'Clinic information') || {};
  const clinicName = text(clinicInfo.clinicName || body.clinicName, 'Clinic Name', { required: true, max: 200 });
  const completeAddress = text(clinicInfo.completeAddress || clinicInfo.address, 'Complete Address', { required: true, max: 500 });
  const city = text(clinicInfo.city, 'City', { required: true, max: 100 });
  const pinCode = text(clinicInfo.pinCode, 'PIN Code', { required: true, max: 20 });
  const clinicPhone = phone(clinicInfo.clinicPhone || body.phone, 'Clinic Phone', { required: true });
  const whatsappNumber = phone(clinicInfo.whatsappNumber, 'WhatsApp Number');
  const officialEmail = email(clinicInfo.officialEmail || body.email, 'Official Email', { required: true });
  const googleMapsUrl = text(clinicInfo.googleMapsUrl, 'Google Maps Link', { max: 1000 });
  const existingWebsite = text(clinicInfo.existingWebsite, 'Existing Website', { max: 500 });
  const socialLinks = text(clinicInfo.socialLinks, 'Social Links', { max: 500 });

  // STEP 2: Website Launch
  const websiteLaunch = object(body.websiteLaunch, 'Website launch option') || {};
  const launchOption = text(websiteLaunch.launchOption, 'Launch Option', { max: 50 }) || 'integrate_existing';
  const existingWebsiteUrl = text(websiteLaunch.existingWebsiteUrl, 'Existing Website URL', { max: 500 });
  const existingDomain = text(websiteLaunch.existingDomain, 'Existing Domain', { max: 200 });
  const preferredDomain = text(websiteLaunch.preferredDomain, 'Preferred Domain', { max: 200 });

  // STEP 3: Doctor Information (Support Multiple Doctors, minimum 1)
  const doctorsRaw = Array.isArray(body.doctors) ? body.doctors : [];
  if (doctorsRaw.length === 0 || doctorsRaw.length > 20) {
    throw new ValidationError('At least one doctor profile is required.');
  }
  const doctors = doctorsRaw.map((doc, idx) => {
    const docObj = object(doc, `Doctor ${idx + 1}`) || {};
    return {
      fullName: text(docObj.fullName || docObj.name, `Doctor ${idx + 1} Name`, { required: true, max: 160 }),
      qualification: text(docObj.qualification || docObj.qualifications, `Doctor ${idx + 1} Qualification`, { required: true, max: 300 }),
      specialization: text(docObj.specialization || docObj.roleTitle, `Doctor ${idx + 1} Specialization`, { required: true, max: 300 }),
      registrationNumber: text(docObj.registrationNumber || docObj.regNumber, `Doctor ${idx + 1} Registration Number`, { max: 100 }),
      yearsOfExperience: text(docObj.yearsOfExperience || docObj.experience, `Doctor ${idx + 1} Experience`, { required: true, max: 100 }),
      consultationFee: text(docObj.consultationFee, `Doctor ${idx + 1} Consultation Fee`, { required: true, max: 100 }),
      languages: Array.isArray(docObj.languages)
        ? docObj.languages.map((l) => text(l, 'Language', { max: 50 }))
        : (text(docObj.languages, 'Languages', { max: 200 }) || 'English, Hindi').split(',').map((s) => s.trim()).filter(Boolean),
      bio: text(docObj.bio, `Doctor ${idx + 1} Bio`, { max: 3000 }),
      photoFileId: text(docObj.photoFileId, `Doctor ${idx + 1} Photo ID`, { max: 200 }),
      photoUrl: text(docObj.photoUrl, `Doctor ${idx + 1} Photo URL`, { max: 500 })
    };
  });

  // STEP 4: Dental Services
  const servicesRaw = Array.isArray(body.services) ? body.services : [];
  if (servicesRaw.length > 100) throw new ValidationError('Too many services were provided.');
  const services = servicesRaw.map((svc, idx) => {
    const svcObj = object(svc, `Service ${idx + 1}`) || {};
    return {
      name: text(svcObj.name || svcObj.title, `Service ${idx + 1} Name`, { required: true, max: 200 }),
      description: text(svcObj.description, `Service ${idx + 1} Description`, { max: 1000 }),
      fee: text(svcObj.fee, `Service ${idx + 1} Fee`, { max: 100 }),
      duration: text(svcObj.duration, `Service ${idx + 1} Duration`, { max: 100 })
    };
  });

  // STEP 5: Clinic Timings
  const timings = object(body.timings, 'Clinic timings') || {};
  const schedule = timings.schedule === undefined ? undefined : validateSchedule(timings.schedule);
  const slotDuration = text(timings.slotDuration, 'Appointment slot duration', { max: 50 }) || '30 minutes';
  const maxAppointmentsPerSlot = text(timings.maxAppointmentsPerSlot, 'Max appointments per slot', { max: 50 }) || '1';

  // STEP 6: Appointment Settings
  const appointmentSettings = object(body.appointmentSettings, 'Appointment settings') || {};

  // STEP 7: Payment Settings
  const paymentSettings = object(body.paymentSettings, 'Payment settings') || {};

  // STEP 8: Email & Notifications
  const notifications = object(body.notifications, 'Notification settings') || {};

  // STEP 9: MediBot Knowledge Base
  const knowledgeBase = object(body.knowledgeBase, 'Knowledge base') || {};

  // STEP 10: Patient Booking Fields
  const bookingFields = object(body.bookingFields, 'Booking fields') || {};

  // STEP 11: Branding
  const branding = object(body.branding, 'Branding') || {};

  // STEP 12: Domain & Technical Information
  const technicalInfo = object(body.technicalInfo, 'Technical information') || {};

  // STEP 13: Billing Information
  const billing = object(body.billing, 'Billing') || {};
  const legalName = text(billing.legalName, 'Legal / Business Name', { required: true, max: 200 });
  const billingAddress = text(billing.billingAddress, 'Billing Address', { required: true, max: 500 });
  const billingEmail = email(billing.billingEmail, 'Billing Email', { required: true });
  const gstin = text(billing.gstin, 'GSTIN', { max: 50 });

  // STEP 14: Additional Requirements
  const additionalReqs = object(body.additionalReqs, 'Additional requirements') || {};

  // Files
  const filesRaw = Array.isArray(body.files) ? body.files : [];
  if (filesRaw.length > 30) throw new ValidationError('Too many files were provided.');
  const files = filesRaw.map((file, index) => {
    const fileObj = object(file, `File ${index + 1}`) || {};
    const size = fileObj.size;
    if (!Number.isInteger(size) || size < 0 || size > 5 * 1024 * 1024) {
      throw new ValidationError(`File ${index + 1} has an invalid size.`);
    }
    return {
      fileId: validateFileId(fileObj.fileId, `File ${index + 1} ID`),
      originalName: text(fileObj.originalName, 'Original Name', { required: true, max: 255 }),
      mimeType: text(fileObj.mimeType, 'MIME Type', { required: true, max: 100 }),
      size,
      category: text(fileObj.category, 'File Category', { max: 50 })
    };
  });

  return {
    clinicName,
    email: officialEmail,
    phone: clinicPhone,
    clinicInfo: {
      clinicName,
      completeAddress,
      city,
      pinCode,
      clinicPhone,
      whatsappNumber,
      officialEmail,
      googleMapsUrl,
      existingWebsite,
      socialLinks
    },
    websiteLaunch: {
      launchOption,
      existingWebsiteUrl,
      existingDomain,
      preferredDomain
    },
    doctors,
    services,
    timings: {
      schedule,
      slotDuration,
      maxAppointmentsPerSlot,
      doctorSchedules: timings.doctorSchedules || []
    },
    appointmentSettings: {
      onlineBooking: Boolean(appointmentSettings.onlineBooking !== false),
      onlinePaymentRequired: Boolean(appointmentSettings.onlinePaymentRequired),
      walkInsAllowed: Boolean(appointmentSettings.walkInsAllowed !== false),
      cancellationAllowed: Boolean(appointmentSettings.cancellationAllowed !== false),
      cancellationPolicy: text(appointmentSettings.cancellationPolicy, 'Cancellation Policy', { max: 1000 }) || '',
      reschedulingAllowed: Boolean(appointmentSettings.reschedulingAllowed !== false),
      reschedulingPolicy: text(appointmentSettings.reschedulingPolicy, 'Rescheduling Policy', { max: 1000 }) || '',
      confirmationType: text(appointmentSettings.confirmationType, 'Confirmation Type', { max: 50 }) || 'automatic'
    },
    paymentSettings: {
      hasRazorpay: text(paymentSettings.hasRazorpay, 'Razorpay Status', { max: 50 }) || 'no',
      kycStatus: text(paymentSettings.kycStatus, 'KYC Status', { max: 100 }) || '',
      preferredMethods: arrayOfText(paymentSettings.preferredMethods, 'Preferred payment methods', 10) || ['UPI', 'Credit/Debit Cards', 'Net Banking']
    },
    notifications: {
      officialEmail: email(notifications.officialEmail || officialEmail, 'Notification Email'),
      senderDisplayName: text(notifications.senderDisplayName, 'Sender Display Name', { max: 100 }) || clinicName,
      events: notifications.events || {
        appointmentConfirmation: true,
        paymentConfirmation: true,
        cancellation: true,
        rescheduling: true,
        reminder: true,
        followUp: true
      },
      whatsapp: {
        required: Boolean(notifications.whatsapp?.required),
        provider: text(notifications.whatsapp?.provider, 'WhatsApp Provider', { max: 100 }) || ''
      },
      sms: {
        required: Boolean(notifications.sms?.required)
      }
    },
    knowledgeBase: {
      clinicFaqs: knowledgeBase.clinicFaqs || {},
      dentalInfo: knowledgeBase.dentalInfo || {},
      customInfo: text(knowledgeBase.customInfo, 'Custom FAQ info', { max: 4000 }) || ''
    },
    bookingFields: {
      requiredFields: arrayOfText(bookingFields.requiredFields, 'Required booking fields', 20) || ['name', 'phone', 'email', 'service', 'date', 'time'],
      optionalFields: arrayOfText(bookingFields.optionalFields, 'Optional booking fields', 20) || []
    },
    branding: {
      logoFileId: text(branding.logoFileId, 'Logo File ID', { max: 200 }),
      photoFileIds: arrayOfText(branding.photoFileIds, 'Branding photo IDs', 30) || [],
      primaryColor: text(branding.primaryColor, 'Primary Color', { max: 30 }) || '#06b6d4',
      secondaryColor: text(branding.secondaryColor, 'Secondary Color', { max: 30 }) || '#0d9488',
      designPreference: text(branding.designPreference, 'Design Preference', { max: 50 }) || 'Modern',
      referenceWebsite: text(branding.referenceWebsite, 'Reference Website', { max: 500 }) || '',
      tagline: text(branding.tagline, 'Branding Tagline', { max: 300 }) || ''
    },
    technicalInfo: {
      existingDomain: text(technicalInfo.existingDomain, 'Technical Domain', { max: 200 }),
      domainProvider: text(technicalInfo.domainProvider, 'Domain Provider', { max: 100 }),
      existingHosting: text(technicalInfo.existingHosting, 'Hosting Provider', { max: 100 }),
      websitePlatform: text(technicalInfo.websitePlatform, 'Website Platform', { max: 100 }),
      technicalContact: {
        name: text(technicalInfo.technicalContact?.name, 'Technical Contact Name', { max: 100 }),
        phone: phone(technicalInfo.technicalContact?.phone, 'Technical Contact Phone'),
        email: email(technicalInfo.technicalContact?.email, 'Technical Contact Email')
      }
    },
    billing: {
      legalName,
      billingAddress,
      billingEmail,
      gstin: gstin || ''
    },
    additionalReqs: {
      notes: text(additionalReqs.notes, 'Additional Notes', { max: 4000 }) || '',
      multipleStaffAccounts: Boolean(additionalReqs.multipleStaffAccounts),
      separateAdminAccount: Boolean(additionalReqs.separateAdminAccount),
      otherRequirements: text(additionalReqs.otherRequirements, 'Other Requirements', { max: 2000 }) || ''
    },
    files
  };
}

module.exports = {
  ValidationError,
  validateLogin,
  validateRegister,
  validateAppointment,
  validateAppointmentUpdate,
  validateClinicConfig,
  validateOnboardingSubmission
};
