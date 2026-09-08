const express = require('express');
const cors = require('cors');
const path = require('path');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const cookieParser = require('cookie-parser');
const env = require('./src/config/env');
const { ClinicStore } = require('./src/repositories/clinic-store');
const { AuthService } = require('./src/services/auth-service');
const { createAuthMiddleware } = require('./src/middleware/auth');
const { isValidSlug } = require('./src/services/slug');
const {
  ValidationError,
  validateLogin,
  validateRegister,
  validateAppointment,
  validateAppointmentUpdate,
  validateClinicConfig
} = require('./src/services/validation');
const { ping } = require('./src/db/pool');

const app = express();
const PORT = env.port;
const store = new ClinicStore();
const authService = new AuthService({ jsonStore: store.json });
const { requireAuth, requireRole, requireClinicAccess, getBearerToken } = createAuthMiddleware(authService);

app.set('trust proxy', 1);

const configuredOrigins = (env.appOrigin || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(cors({
  origin(origin, callback) {
    // Browsers on the same Render/custom domain do not send Origin for every
    // navigation. Cross-origin API callers must be explicitly configured.
    if (!origin || configuredOrigins.includes(origin)) return callback(null, true);
    return callback(new Error('Origin is not allowed by CORS policy.'));
  },
  credentials: true
}));
app.use(express.json({ limit: '100kb' }));
app.use(cookieParser());
app.use(express.static(path.join(__dirname, 'public')));

// ==========================================
// AUTH, PUBLIC, AND TENANT-SCOPED API ROUTES
// ==========================================

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts. Please try again later.' }
});

function requestContext(req) {
  return { userAgent: req.get('user-agent'), ip: req.ip };
}

function refreshCookieOptions() {
  return {
    httpOnly: true,
    secure: env.isProduction,
    sameSite: 'lax',
    path: '/api/auth',
    maxAge: env.refreshTokenTtlDays * 24 * 60 * 60 * 1000
  };
}

function sendAuthResponse(res, result, statusCode = 200) {
  res.cookie('pill_refresh_token', result.refreshToken, refreshCookieOptions());
  return res.status(statusCode).json({
    success: true,
    accessToken: result.accessToken,
    accessExpiresAt: result.accessExpiresAt,
    user: result.user
  });
}

function requestedClinicSlug(req, body = {}) {
  const slug = body.clinicSlug || req.query.clinicSlug || env.defaultClinicSlug;
  if (!isValidSlug(slug)) {
    throw new ValidationError('Clinic URL is invalid.');
  }
  return slug;
}

async function resolvePublicClinic(req, body = {}) {
  const slug = requestedClinicSlug(req, body);
  const clinic = await store.getPublicClinic(slug);
  if (!clinic) {
    const error = new Error('Clinic was not found.');
    error.statusCode = 404;
    throw error;
  }
  return clinic;
}

app.post('/api/auth/register', authLimiter, async (req, res, next) => {
  try {
    const input = validateRegister(req.body);
    const result = await authService.register(input, requestContext(req));
    return sendAuthResponse(res, result, 201);
  } catch (error) {
    return next(error);
  }
});

app.post('/api/auth/login', authLimiter, async (req, res, next) => {
  try {
    const result = await authService.login(validateLogin(req.body), requestContext(req));
    return sendAuthResponse(res, result);
  } catch (error) {
    return next(error);
  }
});

app.post('/api/auth/refresh', authLimiter, async (req, res, next) => {
  try {
    const result = await authService.refresh(req.cookies.pill_refresh_token, requestContext(req));
    return sendAuthResponse(res, result);
  } catch (error) {
    return next(error);
  }
});

app.post('/api/auth/logout', async (req, res, next) => {
  try {
    await authService.logout({
      accessToken: getBearerToken(req),
      refreshToken: req.cookies.pill_refresh_token
    });
    res.clearCookie('pill_refresh_token', refreshCookieOptions());
    return res.json({ success: true });
  } catch (error) {
    return next(error);
  }
});

app.get('/api/auth/me', requireAuth, (req, res) => res.json({ user: req.auth }));

// Deprecated compatibility alias. It now issues a real server-validated
// session, never a prefix-based demo token.
app.post('/api/admin/login', authLimiter, async (req, res, next) => {
  try {
    const result = await authService.login(validateLogin(req.body), requestContext(req));
    res.cookie('pill_refresh_token', result.refreshToken, refreshCookieOptions());
    return res.json({ success: true, token: result.accessToken, user: result.user });
  } catch (error) {
    return next(error);
  }
});

// Public clinic compatibility route. Root/demo URL resolves to the configured
// default clinic; a clinicSlug query enables tenant-aware patient pages.
app.get('/api/clinic', async (req, res, next) => {
  try {
    return res.json(await resolvePublicClinic(req));
  } catch (error) {
    return next(error);
  }
});

app.get('/api/public/clinics/:slug', async (req, res, next) => {
  try {
    if (!isValidSlug(req.params.slug)) throw new ValidationError('Clinic URL is invalid.');
    const clinic = await store.getPublicClinic(req.params.slug);
    if (!clinic) return res.status(404).json({ error: 'Clinic was not found.' });
    return res.json(clinic);
  } catch (error) {
    return next(error);
  }
});

const clinicReadAccess = [requireAuth, requireRole('platform_admin', 'clinic_owner', 'doctor', 'staff'), requireClinicAccess()];
const clinicWriteAccess = [requireAuth, requireRole('platform_admin', 'clinic_owner', 'staff'), requireClinicAccess()];

app.get('/api/admin/clinic', ...clinicReadAccess, async (req, res, next) => {
  try {
    const data = await store.getAdminClinic(req.clinicId);
    if (!data) return res.status(404).json({ error: 'Clinic was not found.' });
    return res.json(data);
  } catch (error) {
    return next(error);
  }
});

async function updateCurrentClinic(req, res, next) {
  try {
    const data = await store.updateClinic(req.clinicId, validateClinicConfig(req.body));
    if (!data) return res.status(404).json({ error: 'Clinic was not found.' });
    return res.json({ success: true, message: 'Clinic configuration updated successfully.', data });
  } catch (error) {
    return next(error);
  }
}

app.put('/api/admin/clinic', ...clinicWriteAccess, updateCurrentClinic);
// Existing client compatibility: secure this legacy route instead of removing it.
app.post('/api/clinic', ...clinicWriteAccess, updateCurrentClinic);

// Explicit tenant routes for the multi-clinic dashboard foundation. A user from
// Clinic A cannot access Clinic B because requireClinicAccess compares IDs.
app.get('/api/clinics/:clinicId/settings', requireAuth, requireRole('platform_admin', 'clinic_owner', 'doctor', 'staff'), requireClinicAccess(), async (req, res, next) => {
  try {
    const data = await store.getAdminClinic(req.clinicId);
    if (!data) return res.status(404).json({ error: 'Clinic was not found.' });
    return res.json(data);
  } catch (error) {
    return next(error);
  }
});

app.put('/api/clinics/:clinicId/settings', requireAuth, requireRole('platform_admin', 'clinic_owner', 'staff'), requireClinicAccess(), updateCurrentClinic);

const appointmentAdminAccess = [requireAuth, requireRole('platform_admin', 'clinic_owner', 'doctor', 'staff'), requireClinicAccess()];

async function listCurrentClinicAppointments(req, res, next) {
  try {
    return res.json(await store.listAppointments(req.clinicId));
  } catch (error) {
    return next(error);
  }
}

app.get('/api/admin/appointments', ...appointmentAdminAccess, listCurrentClinicAppointments);
app.get('/api/appointments', ...appointmentAdminAccess, listCurrentClinicAppointments);
app.get('/api/clinics/:clinicId/appointments', requireAuth, requireRole('platform_admin', 'clinic_owner', 'doctor', 'staff'), requireClinicAccess(), listCurrentClinicAppointments);

app.post('/api/appointments', async (req, res, next) => {
  try {
    const input = validateAppointment(req.body);
    const clinic = await resolvePublicClinic(req, input);
    const appointment = await store.createAppointment(clinic.clinic.id || 'json-default-clinic', input);
    return res.status(201).json({ success: true, message: 'Appointment booked successfully!', appointment });
  } catch (error) {
    return next(error);
  }
});

async function updateCurrentClinicAppointment(req, res, next) {
  try {
    const appointment = await store.updateAppointment(req.clinicId, req.params.id, validateAppointmentUpdate(req.body));
    if (!appointment) return res.status(404).json({ error: 'Appointment not found.' });
    return res.json({ success: true, appointment });
  } catch (error) {
    return next(error);
  }
}

app.patch('/api/admin/appointments/:id', ...appointmentAdminAccess, updateCurrentClinicAppointment);
app.patch('/api/appointments/:id', ...appointmentAdminAccess, updateCurrentClinicAppointment);
app.patch('/api/clinics/:clinicId/appointments/:id', requireAuth, requireRole('platform_admin', 'clinic_owner', 'doctor', 'staff'), requireClinicAccess(), updateCurrentClinicAppointment);

// ==========================================
// MEDIBOT DENTAL AI ASSISTANT & GUARDRAIL API
// ==========================================

// Dental medication, heavy painkillers, and self-surgery keywords for strict safety guardrail (English & Hindi)
const DIRECT_MEDICAL_ADVICE_KEYWORDS = [
  // Dental antibiotics, heavy narcotics / prescription dosages
  'amoxicillin', 'augmentin', 'metronidazole', 'clindamycin', 'ketorolac', 'tramadol',
  'antibiotic dosage', 'antibiotic dose', 'prescribe antibiotic', 'prescribe painkiller',
  'which antibiotic to take', 'which medicine for tooth pain', 'how many mg', 'dose for toothache',
  'diagnose my infection', 'cure my abscess', 'how to pull my own tooth', 'extract tooth at home',
  'drain abscess at home', 'pull out my tooth',
  // Hindi terms asking for prescription medicine / dosage or home extraction
  'दवा की खुराक', 'कौन सी दवाई खाऊं', 'दांत दर्द की दवा', 'एंटीबायोटिक', 'दवा का नाम', 'नुस्खा बताएं', 'घर पर दांत निकालना'
];

function containsDirectPrescriptionOrDiagnosisRequest(text) {
  const lower = text.toLowerCase();
  return DIRECT_MEDICAL_ADVICE_KEYWORDS.some(kw => lower.includes(kw) || text.includes(kw));
}

app.post('/api/chat', async (req, res, next) => {
  try {
    const { message, history, lang = 'en' } = req.body;
    if (!message || typeof message !== 'string' || message.trim().length > 4000) {
      return res.status(400).json({ error: 'Message text is required and must be under 4,000 characters.' });
    }

    const isHindi = (lang === 'hi');
    const clinicData = await resolvePublicClinic(req, { clinicSlug: req.body.clinicSlug });
    const text = message.trim();
    const lower = text.toLowerCase();

    const doctorName = clinicData?.doctor?.name || 'Dr. Your Name';
    const clinicName = clinicData?.clinic?.name || 'Your Dental Clinic';
    const phone = clinicData?.clinic?.phone || '+91 XXXXX XXXXX';
    const emgPhone = clinicData?.clinic?.emergencyPhone || '+91 XXXXX XXXXX';
    const address = clinicData?.clinic?.address || '123 Healthcare Avenue, Suite 400';
    const landmark = clinicData?.clinic?.landmark || 'Near Central Metro Station';
    const parking = clinicData?.clinic?.parking || 'Dedicated on-site patient parking with elevator access';
    const city = clinicData?.clinic?.city || 'Your City, India';
    const weekday = clinicData?.timings?.weekday || 'Mon – Sat: 10:00 AM – 1:30 PM & 5:00 PM – 8:30 PM';
    const saturday = clinicData?.timings?.saturday || 'Saturday: 10:00 AM – 1:30 PM & 5:00 PM – 8:30 PM';
    const sunday = clinicData?.timings?.sunday || 'Sunday: 10:30 AM – 1:30 PM (Prior Appointment Only)';
    const genFee = clinicData?.fees?.generalFormatted || 'Consultation — Set Your Price';
    const followFee = clinicData?.fees?.followUpFormatted || 'Follow-Up — Set Your Price';
    const teleFee = clinicData?.fees?.teleConsultationFormatted || 'Online Video Consult — Set Your Price';
    const seniorDisc = clinicData?.fees?.seniorDiscount || '10% Concession for Senior Citizens (60+) & Students (Configurable)';
    const doc = clinicData?.doctor;
    const qual = doc?.qualifications || 'BDS, MDS (Oral & Maxillofacial Surgery / Implantology)';
    const exp = doc?.experience || '10+ Years Clinical Practice';
    const specs = doc?.specializations ? doc.specializations.slice(0, 4).join(', ') : 'Root Canal Treatment, Dental Implants, Teeth Cleaning, Braces & Aligners';

    // 1. Direct Booking Request Handling
    if (
      lower.includes('book') ||
      lower.includes('appointment') ||
      lower.includes('schedule') ||
      lower.includes('consultation slot') ||
      lower.includes('see doctor') ||
      lower.includes('see dentist') ||
      lower.includes('want to visit') ||
      text.includes('अपॉइंटमेंट') ||
      text.includes('बुक') ||
      text.includes('मिलना है') ||
      text.includes('दिखाना है') ||
      text.includes('तारीख')
    ) {
      if (isHindi) {
        return res.json({
          reply: `मुझे **${clinicName}** में आपके डेंटल परामर्श (अपॉइंटमेंट) को शेड्यूल करने में बेहद खुशी होगी! 🗓️\n\nआप यहीं चैट में या नीचे बटन दबाकर अपनी पसंदीदा तारीख और समय चुन सकते हैं:`,
          action: 'show_booking_modal',
          suggestions: [
            '📅 तारीख और समय चुनें',
            '💰 परामर्श शुल्क (फीस)',
            '⏰ क्लिनिक का समय',
            '📍 क्लिनिक का पता'
          ]
        });
      }
      return res.json({
        reply: `I would be glad to help you schedule a dental consultation at **${clinicName}**! 🗓️\n\nYou can select your preferred date and time slot directly in chat or below:`,
        action: 'show_booking_modal',
        suggestions: [
          '📅 Pick Date & Time Slot',
          '💰 Consultation Fees',
          '⏰ Clinic Working Hours',
          '📍 Clinic Location'
        ]
      });
    }

    // 2. Strict Medical Guardrail Check (Direct Prescription / Drug Dosage Requests)
    if (containsDirectPrescriptionOrDiagnosisRequest(text)) {
      if (isHindi) {
        return res.json({
          reply: `⚠️ **चिकित्सीय सुरक्षा सूचना (Medical Safety Guardrail)**\n\nमैं **मेडीबॉट (MediBot)** हूँ, क्लिनिक का प्रशासनिक AI सहायक।\n\nसुरक्षा नियमों के तहत, मैं **एंटीबायोटिक या पेनकिलर दवाइयों की खुराक (Dosage), प्रिस्क्रिप्शन, या स्वयं-चिकित्सा (Self-medication) की सलाह देने के लिए अधिकृत नहीं हूँ**। दांतों और मसूड़ों के संक्रमण के लिए बिना डॉक्टर की सलाह के दवा लेना हानिकारक हो सकता है।\n\nसटीक डायग्नोसिस, डिजिटल एक्स-रे और सही ट्रीटमेंट प्लान के लिए कृपया **${clinicName}** में व्यक्तिगत परामर्श लें।`,
          isMedicalGuardrail: true,
          action: 'offer_booking',
          suggestions: [
            `📅 परामर्श बुक करें`,
            '💰 परामर्श शुल्क',
            `📞 क्लिनिक हेल्पलाइन: ${emgPhone}`,
            '📍 क्लिनिक का पता'
          ]
        });
      }
      return res.json({
        reply: `⚠️ **Medical Safety Notice (Guardrail Active)**\n\nI am **MediBot**, the clinic's administrative AI assistant.\n\nAs an automated concierge, I am **strictly programmed not to prescribe antibiotics, suggest drug dosages, or give diagnostic medical advice**. Taking dental medications or attempting home extractions without professional evaluation can lead to severe complications.\n\nFor an accurate oral examination, digital intraoral imaging, and a personalized dental plan, please schedule a consultation at **${clinicName}**.`,
        isMedicalGuardrail: true,
        action: 'offer_booking',
        suggestions: [
          `📅 Book Dental Consultation`,
          '💰 Consultation Fees',
          `📞 Call Helpline: ${emgPhone}`,
          '📍 View Clinic Location'
        ]
      });
    }

    // 3. FAQ: Tooth Pain, Toothache, Cavity, Sensitivity & Emergency Triage
    if (
      lower.includes('tooth pain') ||
      lower.includes('toothache') ||
      lower.includes('pain in tooth') ||
      lower.includes('cavity') ||
      lower.includes('cavities') ||
      lower.includes('sensitivity') ||
      lower.includes('sensitive') ||
      lower.includes('decay') ||
      lower.includes('broken tooth') ||
      lower.includes('chipped tooth') ||
      lower.includes('severe pain') ||
      text.includes('दांत दर्द') ||
      text.includes('दांत में दर्द') ||
      text.includes('कैविटी') ||
      text.includes('सड़न') ||
      text.includes('झनझनाहट') ||
      text.includes('सेंसिटिविटी') ||
      text.includes('ठंडा गरम') ||
      text.includes('टूटा दांत')
    ) {
      if (isHindi) {
        return res.json({
          reply: `🦷 **दांत दर्द, कैविटी और सेंसिटिविटी का उपचार**:\n\nदांत में दर्द कई कारणों से हो सकता है जैसे कि गहरी सड़न (कैविटी), नसों का इन्फेक्शन, दांत का टूटना या इनेमल घिसना। **${clinicName}** में हम आधुनिक व सुरक्षित उपचार प्रदान करते हैं:\n• **डिजिटल ओरल जांच**: दर्द के सटीक कारण का पता लगाने हेतु डिजिटल इंट्राओरल एक्स-रे\n• **टूथ-कलर्ड फिलिंग**: शुरुआती कैविटी को ठीक करने हेतु प्राकृतिक रंग की कम्पोजिट फिलिंग\n• **दर्द-रहित रूट कैनाल (RCT)**: नसों के गहरे इन्फेक्शन को ठीक कर प्राकृतिक दांत को सुरक्षित बचाना\n• **सेंसिटिविटी केयर**: झनझनाहट और ठंडा-गर्म लगने की समस्या के लिए डीसेंसिटाइजिंग थेरेपी\n\nक्या आप डॉक्टर से जांच के लिए अपॉइंटमेंट बुक करना चाहेंगे?`,
          suggestions: [
            '📅 दांत दर्द की जांच बुक करें',
            '💰 परामर्श शुल्क',
            '⏰ क्लिनिक का समय',
            '📍 क्लिनिक का पता'
          ]
        });
      }
      return res.json({
        reply: `🦷 **Tooth Pain, Cavities & Dental Sensitivity**:\n\nTooth pain can have several causes such as deep dental decay, tooth fracture, nerve inflammation, or infection. At **${clinicName}**, we provide gentle and comprehensive diagnostic evaluation:\n• **Digital Intraoral Imaging**: Low-radiation digital X-rays to pinpoint the underlying cause.\n• **Tooth-Colored Fillings**: Seamless composite resin restorations for early-to-moderate cavities.\n• **Painless Root Canal Therapy**: Immediate relief from throbbing pain while preserving your natural tooth.\n• **Desensitizing Care**: Enamel-strengthening fluoride and bonding treatments for sensitive teeth.\n\nWould you like to schedule an oral examination?`,
        suggestions: [
          '📅 Book Dental Visit',
          '💰 Consultation Fees',
          '⏰ Clinic Working Hours',
          '📍 Clinic Location'
        ]
      });
    }

    // 4. FAQ: Teeth Cleaning, Scaling, Polishing & Teeth Whitening
    if (
      lower.includes('cleaning') ||
      lower.includes('scaling') ||
      lower.includes('polishing') ||
      lower.includes('whitening') ||
      lower.includes('teeth whitening') ||
      lower.includes('stain') ||
      lower.includes('tartar') ||
      lower.includes('plaque') ||
      lower.includes('yellow teeth') ||
      text.includes('सफाई') ||
      text.includes('स्केलिंग') ||
      text.includes('पॉलिशिंग') ||
      text.includes('व्हाइटनिंग') ||
      text.includes('पीलापन') ||
      text.includes('दाग') ||
      text.includes('चमकदार')
    ) {
      if (isHindi) {
        return res.json({
          reply: `✨ **दांतों की सफाई (Scaling) और टीथ व्हाइटनिंग**:\n\n**${clinicName}** में स्वस्थ और चमकदार मुस्कान के लिए आधुनिक सुविधाएं उपलब्ध हैं:\n• **अल्ट्रासोनिक स्केलिंग व पॉलिशिंग**: इनेमल को नुकसान पहुँचाए बिना टार्टर, प्लाक और चाय/कॉफी के जिद्दी दाग हटाना\n• **लेज़र टीथ व्हाइटनिंग**: क्लिनिक में सुरक्षित व्हाइटनिंग प्रक्रिया जिससे दांत कई शेड चमकदार बनते हैं\n• **ताजा सांस व मसूड़ों का स्वास्थ्य**: मसूड़ों से खून आना और दुर्गंध रोकने के लिए डीप क्लीनिंग`,
          suggestions: [
            '📅 दांतों की सफाई बुक करें',
            '💰 फीस का विवरण',
            '⏰ क्लिनिक का समय',
            '📍 क्लिनिक का पता'
          ]
        });
      }
      return res.json({
        reply: `✨ **Professional Teeth Cleaning & Laser Whitening**:\n\nAt **${clinicName}**, we help you maintain optimum oral hygiene and a bright smile:\n• **Ultrasonic Scaling & Polishing**: Gently eliminates plaque, tartar calculus, and external stains without harming tooth enamel.\n• **In-Office Laser Whitening**: Safe, professional brightening that lifts deep discoloration in a single visit.\n• **Fresh Breath & Gum Protection**: Prevents gingivitis, bad breath, and long-term gum recession.`,
        suggestions: [
          '📅 Book Cleaning Slot',
          '💰 Consultation Fees',
          '⏰ Clinic OPD Timings',
          '📍 Clinic Address'
        ]
      });
    }

    // 5. FAQ: Root Canal Treatment (RCT) & Dental Fillings
    if (
      lower.includes('root canal') ||
      lower.includes('rct') ||
      lower.includes('filling') ||
      lower.includes('composite') ||
      lower.includes('nerve') ||
      lower.includes('endodontic') ||
      text.includes('रूट कैनाल') ||
      text.includes('आरसीटी') ||
      text.includes('फिलिंग') ||
      text.includes('मसाला भरना') ||
      text.includes('नसों का इलाज')
    ) {
      if (isHindi) {
        return res.json({
          reply: `🦷 **रूट कैनाल ट्रीटमेंट (RCT) एवं डेंटल फिलिंग**:\n\n**${clinicName}** में आधुनिक रूट कैनाल पूरी तरह दर्द-रहित और सुरक्षित तकनीक से किया जाता है:\n• **रोटरी एंडोडॉन्टिक्स**: स्थानीय एनेस्थीसिया के तहत संक्रमित नसों की सटीक सफाई और बायो-कम्पैटिबल सीलिंग\n• **प्राकृतिक दांत का संरक्षण**: दांत निकालने के बजाय उसे बचाकर कई सालों तक उपयोग योग्य बनाना\n• **टूथ-कलर्ड फिलिंग्स**: प्राकृतिक दांत के रंग जैसी टिकाऊ कम्पोजिट फिलिंग\n• **क्राउन / कैप प्रोटेक्शन**: आरसीटी के बाद दांत को मजबूती देने के लिए जिर्कोनिया या सेरेमिक कैप`,
          suggestions: [
            '📅 रूट कैनाल परामर्श बुक करें',
            '💰 परामर्श शुल्क',
            '⏰ क्लिनिक का समय',
            '📍 क्लिनिक का पता'
          ]
        });
      }
      return res.json({
        reply: `🦷 **Root Canal Treatment (RCT) & Modern Fillings**:\n\nModern endodontic therapy at **${clinicName}** is designed to save your natural tooth with complete comfort:\n• **Painless Rotary Endodontics**: Precision cleaning and hermetic sealing of infected root canals under local anesthesia.\n• **Natural Tooth Preservation**: Eliminates infection and pain while avoiding the need for extraction.\n• **Aesthetic Composite Fillings**: Strong, tooth-colored restorations that blend seamlessly with natural enamel.\n• **Post-RCT Crown Placement**: Zirconia or ceramic crowns to restore 100% chewing strength.`,
        suggestions: [
          '📅 Book RCT Consultation',
          '💰 Consultation Fees',
          '⏰ Clinic Working Hours',
          '📍 Clinic Directions'
        ]
      });
    }

    // 6. FAQ: Dental Implants, Crowns, Bridges & Tooth Replacement
    if (
      lower.includes('implant') ||
      lower.includes('crown') ||
      lower.includes('bridge') ||
      lower.includes('missing tooth') ||
      lower.includes('missing teeth') ||
      lower.includes('denture') ||
      lower.includes('zirconia') ||
      lower.includes('ceramic cap') ||
      text.includes('इम्प्लांट') ||
      text.includes('इम्पलांट') ||
      text.includes('क्राउन') ||
      text.includes('कैप') ||
      text.includes('ब्रिज') ||
      text.includes('नया दांत') ||
      text.includes('बत्तीसी') ||
      text.includes('डेंचर')
    ) {
      if (isHindi) {
        return res.json({
          reply: `🔩 **डेंटल इम्प्लांट एवं नए दांत लगाना (Restorations)**:\n\nगायब या टूटे दांतों को बदलने के लिए **${clinicName}** में आधुनिक विकल्प उपलब्ध हैं:\n• **टाइटेनियम डेंटल इम्प्लांट्स**: प्राकृतिक दांतों की तरह मजबूत और जीवनभर चलने वाला स्थायी समाधान\n• **जिर्कोनिया व सेरेमिक क्राउन (कैप)**: प्राकृतिक चमक और अत्यधिक मजबूती वाले कैप\n• **फिक्स्ड डेंटल ब्रिज**: बिना सर्जरी के गायब दांतों की जगह नए दांत लगाना\n• **फुल-माउथ रिहैबिलिटेशन**: चबाने और बोलने की क्षमता को 100% रीस्टोर करना`,
          suggestions: [
            '📅 इम्प्लांट परामर्श बुक करें',
            '💰 परामर्श शुल्क',
            '⏰ क्लिनिक का समय',
            '📍 क्लिनिक का पता'
          ]
        });
      }
      return res.json({
        reply: `🔩 **Dental Implants & Restorative Crowns**:\n\nAt **${clinicName}**, we restore full chewing function and confident aesthetics for missing or damaged teeth:\n• **Permanent Titanium Dental Implants**: Biocompatible artificial roots that integrate with bone for a lifelong, natural-feeling hold.\n• **Custom Zirconia & Ceramic Crowns**: Highly durable, metal-free aesthetic crowns customized to match your tooth shade.\n• **Fixed Bridges**: Secure multi-tooth replacements anchored by adjacent teeth.\n• **Full-Arch Restorations**: Comprehensive tooth replacement solutions tailored to your oral health.`,
        suggestions: [
          '📅 Book Implant Consultation',
          '💰 Consultation Fees',
          '⏰ Clinic Working Hours',
          '📍 Clinic Location'
        ]
      });
    }

    // 7. FAQ: Braces, Aligners & Orthodontics
    if (
      lower.includes('brace') ||
      lower.includes('braces') ||
      lower.includes('aligner') ||
      lower.includes('aligners') ||
      lower.includes('invisalign') ||
      lower.includes('crooked') ||
      lower.includes('orthodontic') ||
      lower.includes('gap in teeth') ||
      lower.includes('bite') ||
      text.includes('ब्रेस') ||
      text.includes('ब्रेसेस') ||
      text.includes('अलाइनर') ||
      text.includes('टेढ़े मेढ़े') ||
      text.includes('दांत सीधे') ||
      text.includes('तार लगाना') ||
      text.includes('गैप')
    ) {
      if (isHindi) {
        return res.json({
          reply: `😁 **दांतों के ब्रेसेस एवं इनविजिबल अलाइनर्स**:\n\nटेढ़े-मेढ़े दांतों और गैप को ठीक करने के लिए **${clinicName}** में आधुनिक ऑर्थोडॉन्टिक समाधान उपलब्ध हैं:\n• **क्लियर इनविजिबल अलाइनर्स**: पारदर्शी, हटाने योग्य ट्रे जो बिना किसी तार के दांतों को सीधा करती हैं\n• **मेटल व सेरेमिक ब्रेसेस**: जटिल क्राउडिंग और बाइट सुधारने का अत्यधिक प्रभावी व विश्वसनीय तरीका\n• **कस्टम स्माइल असेसमेंट**: डिजिटल 3D स्कैनिंग द्वारा पूर्व-अनुमानित परिणाम`,
          suggestions: [
            '📅 ब्रेसेस परामर्श बुक करें',
            '💰 परामर्श शुल्क',
            '⏰ क्लिनिक का समय',
            '📍 क्लिनिक का पता'
          ]
        });
      }
      return res.json({
        reply: `😁 **Braces & Invisible Clear Aligners**:\n\nAchieve a straight, harmonious smile with advanced orthodontic solutions at **${clinicName}**:\n• **Clear Invisible Aligners**: Custom transparent, removable trays that straighten teeth discreetly with no dietary restrictions.\n• **Metal & Ceramic Braces**: Time-tested precision systems for correcting crowding, gaps, and severe bite misalignments.\n• **Digital Smile Mapping**: 3D intraoral planning to preview your treatment outcome.`,
        suggestions: [
          '📅 Book Orthodontic Consult',
          '💰 Consultation Fees',
          '⏰ Clinic Working Hours',
          '📍 Clinic Directions'
        ]
      });
    }

    // 8. FAQ: Wisdom Tooth & Tooth Extraction
    if (
      lower.includes('wisdom') ||
      lower.includes('extraction') ||
      lower.includes('remove tooth') ||
      lower.includes('pull tooth') ||
      lower.includes('impacted') ||
      text.includes('अक्ल दाढ़') ||
      text.includes('दाढ़') ||
      text.includes('दांत निकालना') ||
      text.includes('एक्सट्रैक्शन')
    ) {
      if (isHindi) {
        return res.json({
          reply: `🦷 **अक्ल दाढ़ (Wisdom Tooth) और दर्द-रहित दांत निकालना**:\n\nअक्ल दाढ़ के दर्द या फंसे होने पर **${clinicName}** में सुरक्षित व सौम्य उपचार उपलब्ध है:\n• **सटीक व दर्द-रहित निष्कर्षण**: आधुनिक लोकल एनेस्थीसिया के साथ सौम्य प्रक्रिया जिससे दर्द नहीं होता\n• **इम्पैक्टेड दाढ़ का सर्जिकल प्रबंधन**: जबड़े की नसों की सुरक्षा करते हुए न्यूनतम परेशानी में दाढ़ निकालना\n• **पोस्ट-एक्सट्रैक्शन केयर**: त्वरित रिकवरी के लिए स्पष्ट निर्देश व फॉलो-अप सहायता`,
          suggestions: [
            '📅 अक्ल दाढ़ जांच बुक करें',
            '💰 परामर्श शुल्क',
            '⏰ क्लिनिक का समय',
            '📍 क्लिनिक का पता'
          ]
        });
      }
      return res.json({
        reply: `🦷 **Wisdom Tooth Care & Gentle Extractions**:\n\nImpacted or misaligned wisdom teeth can cause acute jaw pain, swelling, and crowding:\n• **Painless Surgical Extraction**: Gentle removal under profound local anesthesia with minimal recovery time.\n• **Bone-Preserving Technique**: Atraumatic procedure preserving surrounding jaw structures.\n• **Post-Operative Recovery Guidance**: Step-by-step healing instructions and priority follow-up care.`,
        suggestions: [
          '📅 Book Extraction Consult',
          '💰 Consultation Fees',
          '⏰ Clinic Working Hours',
          '📍 Clinic Location'
        ]
      });
    }

    // 9. FAQ: Gum Treatment, Bleeding Gums, Gingivitis & Periodontics
    if (
      lower.includes('gum') ||
      lower.includes('gums') ||
      lower.includes('bleeding') ||
      lower.includes('gingivitis') ||
      lower.includes('periodont') ||
      lower.includes('bad breath') ||
      lower.includes('pyorrhea') ||
      text.includes('मसूड़े') ||
      text.includes('मसूड़ों') ||
      text.includes('खून आना') ||
      text.includes('पायरिया') ||
      text.includes('दुर्गंध') ||
      text.includes('सूजन')
    ) {
      if (isHindi) {
        return res.json({
          reply: `🛡️ **मसूड़ों का इलाज (Periodontal Care) एवं पायरिया केयर**:\n\nमसूड़ों से खून आना, सूजन या दुर्गंध मसूड़ों के संक्रमण के लक्षण हो सकते हैं:\n• **डीप स्केलिंग व रूट प्लानिंग**: मसूड़ों की लाइन के नीचे से हानिकारक बैक्टीरिया और प्लाक की सफाई\n• **मसूड़ों की मजबूती**: दांतों को ढीला होने से बचाने और मसूड़ों को स्वस्थ रखने के उन्नत उपचार\n• **सांस की ताजगी**: बैक्टीरियल इन्फेक्शन को खत्म कर ताजी सांस रीस्टोर करना`,
          suggestions: [
            '📅 मसूड़ों की जांच बुक करें',
            '💰 परामर्श शुल्क',
            '⏰ क्लिनिक का समय',
            '📍 क्लिनिक का पता'
          ]
        });
      }
      return res.json({
        reply: `🛡️ **Gum Disease Treatment & Periodontal Therapy**:\n\nHealthy gums provide the critical foundation for your teeth:\n• **Bleeding Gum Therapy**: Target underlying bacterial inflammation to stop redness and bleeding.\n• **Deep Root Planing & Ultrasonic Debridement**: Cleans subgingival pockets to prevent bone loss and loose teeth.\n• **Oral Hygiene Coaching**: Customized home-care regimens to maintain healthy pink gums.`,
        suggestions: [
          '📅 Book Gum Health Check',
          '💰 Consultation Fees',
          '⏰ Clinic OPD Timings',
          '📍 Clinic Address'
        ]
      });
    }

    // 10. FAQ: Pediatric / Kids Dentistry
    if (
      lower.includes('pediatric') ||
      lower.includes('child') ||
      lower.includes('kids') ||
      lower.includes('baby tooth') ||
      lower.includes('milk tooth') ||
      text.includes('बच्चों') ||
      text.includes('बच्चे') ||
      text.includes('दूध के दांत')
    ) {
      if (isHindi) {
        return res.json({
          reply: `👶 **बच्चों के दांतों की देखभाल (Pediatric Dentistry)**:\n\n**${clinicName}** में बच्चों के लिए सौम्य और भय-मुक्त माहौल में विशेष डेंटल केयर उपलब्ध है:\n• **कैविटी प्रिवेंशन व फ्लोराइड**: दूध के दांतों को सड़न से बचाने के लिए फ्लोराइड कोटिंग व पिट-फिशर सीलेंट्स\n• **दूध के दांतों का इलाज**: सौम्य फिलिंग और पल्प थेरेपी ताकि स्थायी दांत सही ढंग से निकलें\n• **मित्रवत माहौल**: बच्चों में शुरू से अच्छी ओरल हाइजीन आदतें विकसित करना`,
          suggestions: [
            '📅 बाल दंत चिकित्सा बुक करें',
            '💰 परामर्श शुल्क',
            '⏰ क्लिनिक का समय',
            '📍 क्लिनिक का पता'
          ]
        });
      }
      return res.json({
        reply: `👶 **Pediatric & Children's Dentistry**:\n\nGentle, fear-free dental visits for infants, children, and teenagers at **${clinicName}**:\n• **Cavity Prevention & Sealants**: Protective fissure sealants and topical fluoride applications.\n• **Gentle Restorations**: Preserving primary milk teeth for healthy permanent tooth alignment.\n• **Warm, Friendly Environment**: Positive, stress-free appointments to build lifelong dental confidence.`,
        suggestions: [
          '📅 Book Pediatric Visit',
          '💰 Consultation Fees',
          '⏰ Clinic Working Hours',
          '📍 Clinic Location'
        ]
      });
    }

    // 11. FAQ: Follow-up Visit Policy & Consultation Fees
    if (
      lower.includes('follow up') ||
      lower.includes('follow-up') ||
      lower.includes('followup') ||
      lower.includes('repeat visit') ||
      lower.includes('validity') ||
      text.includes('फॉलो-अप') ||
      text.includes('फॉलोअप') ||
      text.includes('दोबारा') ||
      text.includes('पर्चा') ||
      text.includes('वैधता')
    ) {
      if (isHindi) {
        return res.json({
          reply: `📋 **फॉलो-अप विज़िट नीति (Follow-up Policy)**:\n\n**${clinicName}** में फॉलो-अप नियम निम्नलिखित हैं:\n• **प्रथम / नया परामर्श शुल्क**: ${genFee}\n• **फॉलो-अप शुल्क**: **${followFee}**\n• **टेली-परामर्श (ऑनलाइन)**: ${teleFee}\n\n*नोट: क्लिनिक में ज़ीरो-वेटिंग सुनिश्चित करने के लिए ऑनलाइन स्लॉट पहले से बुक करने की सलाह दी जाती है।*`,
          suggestions: [
            '📅 फॉलो-अप स्लॉट बुक करें',
            '💰 फीस का विवरण',
            '⏰ क्लिनिक का समय',
            '📍 क्लिनिक का पता'
          ]
        });
      }
      return res.json({
        reply: `📋 **Follow-up Visit Policy & Consultation Rates**:\n\nHere are the details for follow-up visits at **${clinicName}**:\n• **New Consultation / Comprehensive Visit**: ${genFee} (Includes full intraoral examination).\n• **Follow-Up Visit**: **${followFee}**\n• **Online Video Consultation**: ${teleFee}.\n\n*Tip: Please book your follow-up slot online in advance for guaranteed zero-wait priority.*`,
        suggestions: [
          '📅 Book Follow-Up Slot',
          '💰 Fee Structure',
          '⏰ Clinic Working Hours',
          '📍 Clinic Location'
        ]
      });
    }

    // 12. General Consultation Fees & Payment FAQs
    if (
      lower.includes('fee') ||
      lower.includes('cost') ||
      lower.includes('price') ||
      lower.includes('charge') ||
      lower.includes('rate') ||
      lower.includes('payment') ||
      lower.includes('how much') ||
      text.includes('फीस') ||
      text.includes('शुल्क') ||
      text.includes('खर्च') ||
      text.includes('पैसे') ||
      text.includes('कितना')
    ) {
      if (isHindi) {
        return res.json({
          reply: `**${clinicName}** में परामर्श शुल्क का विवरण:\n\n• **प्रथम / सामान्य परामर्श**: ${genFee}\n• **फॉलो-अप परामर्श**: ${followFee}\n• **ऑनलाइन वीडियो परामर्श**: ${teleFee}\n• **वरिष्ठ नागरिक व छात्र**: ${seniorDisc}\n\n💳 हम UPI (Google Pay / PhonePe / Paytm), क्रेडिट व डेबिट कार्ड, नेट बैंकिंग और नकद भुगतान स्वीकार करते हैं। बीमा प्रतिपूर्ति (Insurance Reimbursement) हेतु विस्तृत जीएसटी रसीद दी जाती है।`,
          suggestions: [
            '📅 अपॉइंटमेंट बुक करें',
            '📋 फॉलो-अप नीति क्या है?',
            '⏰ क्लिनिक का समय',
            '📍 क्लिनिक का पता'
          ]
        });
      }
      return res.json({
        reply: `Here is the current consultation fee structure at **${clinicName}**:\n\n• **General Dental Consultation**: ${genFee}\n• **Follow-up Consultation**: ${followFee}\n• **Online Video Consultation**: ${teleFee}\n• **Senior Citizens & Students**: ${seniorDisc}\n\n💳 We accept UPI (Google Pay, PhonePe, Paytm), Credit/Debit Cards, Net Banking, and Cash. Itemized invoices are provided for dental insurance reimbursement.`,
        suggestions: [
          '📅 Book Consultation',
          '📋 Follow-up Visit Policy',
          '⏰ Clinic Working Hours',
          '📍 Clinic Directions'
        ]
      });
    }

    // 13. Timings & Working Hours FAQs
    if (
      lower.includes('time') ||
      lower.includes('timing') ||
      lower.includes('hour') ||
      lower.includes('open') ||
      lower.includes('close') ||
      lower.includes('sunday') ||
      lower.includes('saturday') ||
      lower.includes('when') ||
      text.includes('समय') ||
      text.includes('टाइम') ||
      text.includes('कब') ||
      text.includes('खुलता') ||
      text.includes('रविवार') ||
      text.includes('शनिवार')
    ) {
      if (isHindi) {
        return res.json({
          reply: `⏰ **${clinicName}** के परामर्श का समय:\n\n• **सोमवार से शनिवार**: ${weekday}\n• **रविवार**: ${sunday}\n\n✨ *क्लिनिक में ज़ीरो-वेटिंग सुनिश्चित करने के लिए पहले से ऑनलाइन अपॉइंटमेंट स्लॉट बुक करने की सलाह दी जाती है।*`,
          suggestions: [
            '📅 उपलब्ध स्लॉट बुक करें',
            '📍 स्थान और पार्किंग',
            '💰 परामर्श शुल्क',
            '👨‍⚕️ डॉक्टर प्रोफाइल'
          ]
        });
      }
      return res.json({
        reply: `⏰ **${clinicName}** is open during the following OPD hours:\n\n• **Monday – Saturday**: ${weekday}\n• **Sunday**: ${sunday}\n\n✨ *Walk-ins are accommodated, but pre-booked online appointments receive zero-wait priority.*`,
        suggestions: [
          '📅 Book Available Slot',
          '📍 Location & Parking',
          '💰 Consultation Fees',
          '👨‍⚕️ Doctor Profile'
        ]
      });
    }

    // 14. Location, Address, Parking & Directions
    if (
      lower.includes('location') ||
      lower.includes('address') ||
      lower.includes('where') ||
      lower.includes('direction') ||
      lower.includes('landmark') ||
      lower.includes('park') ||
      lower.includes('reach') ||
      lower.includes('map') ||
      text.includes('पता') ||
      text.includes('कहाँ') ||
      text.includes('स्थान') ||
      text.includes('रास्ता') ||
      text.includes('पार्किंग') ||
      text.includes('मैप')
    ) {
      if (isHindi) {
        return res.json({
          reply: `📍 **क्लिनिक का पता और दिशा-निर्देश**:\n\n**${clinicName}**\n${address}, ${city}\n\n• **पहचान स्थल (Landmark)**: ${landmark}\n• **पार्किंग व्यवस्था**: ${parking}\n• **रिसेप्शन डेस्क**: ${phone}\n• **हेल्पलाइन**: ${emgPhone}\n\nक्लिनिक में लिफ्ट और पार्किंग की पूरी सुविधा उपलब्ध है।`,
          suggestions: [
            '📅 अपॉइंटमेंट बुक करें',
            '⏰ क्लिनिक का समय',
            '💰 परामर्श शुल्क',
            `📞 कॉल करें: ${phone}`
          ]
        });
      }
      return res.json({
        reply: `📍 **Clinic Location & Directions**:\n\n**${clinicName}**\n${address}, ${city}\n\n• **Landmark**: ${landmark}\n• **Parking**: ${parking}\n• **Reception Desk**: ${phone}\n• **Helpline**: ${emgPhone}\n\nWe provide convenient patient parking and elevator access.`,
        suggestions: [
          '📅 Book Appointment',
          '⏰ Clinic Hours',
          '💰 Consultation Fee',
          `📞 Call Desk: ${phone}`
        ]
      });
    }

    // 15. Doctor Profile & Qualifications
    if (
      lower.includes('doctor') ||
      lower.includes('dentist') ||
      lower.includes('surgeon') ||
      lower.includes('implantologist') ||
      lower.includes('qualification') ||
      lower.includes('experience') ||
      lower.includes('specialist') ||
      lower.includes('who is') ||
      text.includes('डॉक्टर') ||
      text.includes('डेंटिस्ट') ||
      text.includes('अनुभव') ||
      text.includes('योग्यता')
    ) {
      if (isHindi) {
        return res.json({
          reply: `👨‍⚕️ **${doc?.name || doctorName} के बारे में**:\n\n• **योग्यता**: ${qual}\n• **अनुभव**: ${exp}\n• **रजिस्ट्रेशन**: ${doc?.regNumber || 'डेंटल काउंसिल पंजीकरण'}\n• **विशेषज्ञता**: ${specs}\n• **भाषाएं**: ${(doc?.languages || ['हिंदी', 'अंग्रेजी']).join(', ')}\n\n${doc?.bio || 'हम आधुनिक वैज्ञानिक तकनीकों और सौम्य व्यक्तिगत परामर्श पर ध्यान देते हैं।'}`,
          suggestions: [
            `📅 परामर्श बुक करें`,
            '💰 परामर्श शुल्क',
            '✨ उपलब्ध सेवाएं',
            '⏰ क्लिनिक का समय'
          ]
        });
      }
      return res.json({
        reply: `👨‍⚕️ **About ${doc?.name || doctorName}**\n\n• **Qualifications**: ${qual}\n• **Experience**: ${exp}\n• **Registration**: ${doc?.regNumber || 'Dental Council registration'}\n• **Specializations**: ${specs}\n• **Languages**: ${(doc?.languages || ['Hindi', 'English']).join(', ')}\n\n${doc?.bio || 'We focus on evidence-based dental care and gentle, personalized consultations.'}`,
        suggestions: [
          `📅 Book Dental Consultation`,
          '💰 Consultation Fees',
          '✨ Clinical Treatments',
          '⏰ OPD Timings'
        ]
      });
    }

    // 16. Insurance & Reimbursement Support
    if (
      lower.includes('insurance') ||
      lower.includes('mediclaim') ||
      lower.includes('tpa') ||
      lower.includes('claim') ||
      lower.includes('reimbursement') ||
      text.includes('बीमा') ||
      text.includes('इंश्योरेंस') ||
      text.includes('मेडिक्लेम') ||
      text.includes('क्लेम')
    ) {
      const insList = clinicData?.insurances ? clinicData.insurances.join(', ') : 'Star Health, HDFC ERGO, ICICI Lombard, Care Health, Medi Assist TPA';
      if (isHindi) {
        return res.json({
          reply: `🛡️ **स्वास्थ्य बीमा (Dental Insurance & Reimbursement Support)**:\n\nओपीडी और डेंटल प्रक्रियाओं के लिए हम सभी प्रमुख बीमा कंपनियों के लिए विस्तृत इनवॉइस प्रदान करते हैं:\n• ${insList}\n\nहम मेडिकल रीइंबर्समेंट के लिए आइटमयुक्त जीएसटी बिल और डॉक्टर का प्रिस्क्रिप्शन प्रमाण पत्र जारी करते हैं।`,
          suggestions: [
            '📅 अपॉइंटमेंट बुक करें',
            '💰 फीस विवरण',
            '⏰ क्लिनिक समय',
            '📍 स्थान'
          ]
        });
      }
      return res.json({
        reply: `🛡️ **Insurance & Reimbursement Documentation**:\n\nWe provide itemized GST dental invoices and treatment summary certificates for insurance reimbursements, supporting plans such as:\n• ${insList}\n\nOur front desk assists you with claim forms for smooth reimbursement processing.`,
        suggestions: [
          '📅 Book an Appointment',
          '💰 Fee Details',
          '⏰ Office Hours',
          '📍 Clinic Location'
        ]
      });
    }

    // 17. Default Greeting / Fallback
    if (isHindi) {
      return res.json({
        reply: `नमस्ते! 👋 मैं **मेडीबॉट (MediBot)** हूँ, **${clinicName}** का AI डेंटल सहायक।\n\nमैं आपकी इन विषयों में मदद कर सकता हूँ:\n• 📅 **अपॉइंटमेंट बुक करना**\n• 🦷 **दांत दर्द, कैविटी, रूट कैनाल (RCT) व फिलिंग**\n• ✨ **दांतों की सफाई (Scaling) और टीथ व्हाइटनिंग**\n• 🔩 **डेंटल इम्प्लांट, कैप (क्राउन) व नए दांत**\n• 😁 **ब्रेसेस एवं इनविजिबल अलाइनर्स**\n• 💰 **परामर्श शुल्क व समय की जानकारी**\n\nआज मैं आपकी क्या सहायता कर सकता हूँ?`,
        suggestions: [
          '📅 अपॉइंटमेंट बुक करें',
          '🦷 दांत दर्द / कैविटी',
          '✨ दांतों की सफाई',
          '🔩 डेंटल इम्प्लांट्स',
          '💰 परामर्श शुल्क (फीस)',
          '📍 क्लिनिक का पता'
        ]
      });
    }

    return res.json({
      reply: `Hello! 👋 I'm **MediBot**, your AI assistant for **${clinicName}**.\n\nI can assist you with:\n• 📅 **Booking a dental consultation**\n• 🦷 **Tooth pain, cavities, root canal (RCT) & fillings**\n• ✨ **Teeth cleaning (scaling) & laser whitening**\n• 🔩 **Dental implants, crowns & tooth replacement**\n• 😁 **Braces & invisible clear aligners**\n• 💰 **Consultation fees, OPD timings & location**\n\nHow can I help you today?`,
      suggestions: [
        '📅 Book Appointment',
        '🦷 Tooth Pain / RCT',
        '✨ Teeth Cleaning',
        '🔩 Dental Implants',
        '💰 Consultation Fees',
        '📍 Clinic Location'
      ]
    });
  } catch (error) {
    return next(error);
  }
});

// Admin Page Route
app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

// Convert known validation and authorization failures to safe API responses.
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  const status = error instanceof ValidationError ? 400 : (error.statusCode || 500);
  if (status >= 500) {
    console.error('Request failed:', error.message);
  }
  return res.status(status).json({
    error: status >= 500 ? 'Something went wrong. Please try again later.' : error.message
  });
});

// Default fallback to index.html
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Start Server
app.listen(PORT, () => {
  console.log(`====================================================`);
  console.log(`🦷 Your Dental Clinic SaaS Demo & MediBot running at: http://localhost:${PORT}`);
  console.log(`🔐 Admin Panel available at: http://localhost:${PORT}/admin`);
  if (env.databaseEnabled) {
    ping()
      .then(() => console.log('✅ PostgreSQL mode is active.'))
      .catch((error) => console.error(`❌ PostgreSQL is configured but unavailable: ${error.message}`));
  } else {
    console.warn('⚠️ DATABASE_URL is not set: JSON compatibility mode is active. It is for local/demo use only; production requires PostgreSQL.');
  }
  console.log(`====================================================`);
});

