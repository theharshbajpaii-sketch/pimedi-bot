const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const DATA_DIR = path.join(__dirname, 'data');
const CLINIC_FILE = path.join(DATA_DIR, 'clinic.json');
const APPOINTMENTS_FILE = path.join(DATA_DIR, 'appointments.json');

// Ensure data files exist
function ensureDataFiles() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}
ensureDataFiles();

// Helper to read clinic data
function getClinicData() {
  try {
    const raw = fs.readFileSync(CLINIC_FILE, 'utf8');
    return JSON.parse(raw);
  } catch (err) {
    console.error('Error reading clinic.json:', err);
    return null;
  }
}

// Helper to save clinic data
function saveClinicData(data) {
  try {
    fs.writeFileSync(CLINIC_FILE, JSON.stringify(data, null, 2), 'utf8');
    return true;
  } catch (err) {
    console.error('Error saving clinic.json:', err);
    return false;
  }
}

// Helper to read appointments
function getAppointments() {
  try {
    if (!fs.existsSync(APPOINTMENTS_FILE)) {
      fs.writeFileSync(APPOINTMENTS_FILE, '[]', 'utf8');
      return [];
    }
    const raw = fs.readFileSync(APPOINTMENTS_FILE, 'utf8');
    return JSON.parse(raw);
  } catch (err) {
    console.error('Error reading appointments.json:', err);
    return [];
  }
}

// Helper to save appointments
function saveAppointments(appointments) {
  try {
    fs.writeFileSync(APPOINTMENTS_FILE, JSON.stringify(appointments, null, 2), 'utf8');
    return true;
  } catch (err) {
    console.error('Error saving appointments.json:', err);
    return false;
  }
}

// ==========================================
// PUBLIC & ADMIN API ROUTES
// ==========================================

// 1. Get Clinic Details (Sanitized for public)
app.get('/api/clinic', (req, res) => {
  const data = getClinicData();
  if (!data) {
    return res.status(500).json({ error: 'Failed to load clinic data' });
  }
  // Clone and strip password for public API
  const publicData = JSON.parse(JSON.stringify(data));
  if (publicData.clinic) {
    delete publicData.clinic.adminPassword;
  }
  res.json(publicData);
});

// 2. Admin Login
app.post('/api/admin/login', (req, res) => {
  const { password } = req.body;
  const data = getClinicData();
  const validPassword = data?.clinic?.adminPassword || 'admin123';

  if (password === validPassword) {
    // Return a session token for demo auth
    const token = 'pill-admin-token-' + Buffer.from(Date.now().toString()).toString('base64');
    return res.json({ success: true, token, clinic: data.clinic });
  } else {
    return res.status(401).json({ success: false, error: 'Invalid admin password' });
  }
});

// 3. Update Clinic Configuration (Admin)
app.post('/api/clinic', (req, res) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer pill-admin-token-')) {
    return res.status(401).json({ error: 'Unauthorized. Admin credentials required.' });
  }

  const newConfig = req.body;
  const currentData = getClinicData();

  // Preserve existing password if not updated
  const updatedData = {
    ...currentData,
    clinic: {
      ...currentData.clinic,
      ...newConfig.clinic,
      adminPassword: newConfig.clinic?.adminPassword || currentData.clinic.adminPassword
    },
    doctor: {
      ...currentData.doctor,
      ...newConfig.doctor
    },
    fees: {
      ...currentData.fees,
      ...newConfig.fees
    },
    timings: {
      ...currentData.timings,
      ...newConfig.timings
    }
  };

  const saved = saveClinicData(updatedData);
  if (saved) {
    const responseData = JSON.parse(JSON.stringify(updatedData));
    delete responseData.clinic.adminPassword;
    res.json({ success: true, message: 'Clinic configuration updated successfully!', data: responseData });
  } else {
    res.status(500).json({ error: 'Failed to write clinic configuration' });
  }
});

// 4. Get Appointments (Admin)
app.get('/api/appointments', (req, res) => {
  const appointments = getAppointments();
  res.json(appointments);
});

// 5. Book an Appointment (Public or Bot)
app.post('/api/appointments', (req, res) => {
  const { patientName, phone, email, date, timeSlot, reason, source } = req.body;

  if (!patientName || !phone || !date || !timeSlot) {
    return res.status(400).json({ error: 'Missing required booking details (name, phone, date, slot).' });
  }

  const appointments = getAppointments();
  const newAppointment = {
    id: `APT-${Math.floor(1000 + Math.random() * 9000)}`,
    patientName: patientName.trim(),
    phone: phone.trim(),
    email: email ? email.trim() : '',
    date,
    timeSlot,
    reason: reason ? reason.trim() : 'Dermatology Consultation',
    source: source || 'Web Form',
    status: 'Confirmed',
    createdAt: new Date().toISOString()
  };

  appointments.unshift(newAppointment);
  saveAppointments(appointments);

  res.status(201).json({
    success: true,
    message: 'Appointment booked successfully!',
    appointment: newAppointment
  });
});

// 6. Update Appointment Status
app.patch('/api/appointments/:id', (req, res) => {
  const { id } = req.params;
  const { status, notes } = req.body;

  const appointments = getAppointments();
  const index = appointments.findIndex(a => a.id === id);

  if (index === -1) {
    return res.status(404).json({ error: 'Appointment not found' });
  }

  if (status) appointments[index].status = status;
  if (notes !== undefined) appointments[index].notes = notes;

  saveAppointments(appointments);
  res.json({ success: true, appointment: appointments[index] });
});

// ==========================================
// PILL AI CHATBOT ENGINE & GUARDRAIL API
// ==========================================

// Medical symptom & prescription medication keywords for strict guardrail (English & Hindi)
const DIRECT_MEDICAL_ADVICE_KEYWORDS = [
  // Prescriptions, steroidal / oral drug dosage queries
  'isotretinoin', 'tretinoin', 'accutane', 'minoxidil dose', 'finasteride', 'spironolactone',
  'betamethasone', 'clobetasol', 'hydrocortisone', 'steroid cream', 'steroid ointment',
  'antibiotic dosage', 'prescribe cream', 'which cream to apply', 'which medicine to take',
  'how many mg', 'dose for', 'diagnose me', 'cure my disease', 'can i take',
  // Specific severe clinical symptom queries asking for diagnosis
  'pus coming out', 'bleeding mole', 'black mole growing', 'severe chemical burn', 'skin peeling off',
  // Hindi terms asking for medicine / dosage
  'दवा की खुराक', 'कौन सी क्रीम लगाऊं', 'कौन सी दवाई खाऊं', 'स्टेरॉयड', 'दवा का नाम', 'नुस्खा बताएं'
];

function containsDirectPrescriptionOrDiagnosisRequest(text) {
  const lower = text.toLowerCase();
  return DIRECT_MEDICAL_ADVICE_KEYWORDS.some(kw => lower.includes(kw) || text.includes(kw));
}

app.post('/api/chat', (req, res) => {
  const { message, history, lang = 'en' } = req.body;
  if (!message) {
    return res.status(400).json({ error: 'Message text is required' });
  }

  const isHindi = (lang === 'hi');
  const clinicData = getClinicData();
  const text = message.trim();
  const lower = text.toLowerCase();

  const doctorName = clinicData?.doctor?.name || 'Dr. Ananya Rastogi, MD (Dermatology)';
  const clinicName = clinicData?.clinic?.name || 'Aura Skin, Hair & Laser Clinic';
  const phone = clinicData?.clinic?.phone || '+91 522 409 8765';
  const emgPhone = clinicData?.clinic?.emergencyPhone || '+91 98390 12345';
  const address = clinicData?.clinic?.address || '2nd Floor, Rohit Bhawan, Sapru Marg, Hazratganj';
  const landmark = clinicData?.clinic?.landmark || 'Opposite Sahara Ganj Mall, Near Hazratganj Metro Station';
  const parking = clinicData?.clinic?.parking || 'Dedicated basement parking with valet assistance and elevator access';
  const city = clinicData?.clinic?.city || 'Lucknow, Uttar Pradesh 226001';
  const weekday = clinicData?.timings?.weekday || 'Mon – Sat: 10:00 AM – 1:30 PM & 5:00 PM – 8:30 PM';
  const saturday = clinicData?.timings?.saturday || 'Saturday: 10:00 AM – 1:30 PM & 5:00 PM – 8:30 PM';
  const sunday = clinicData?.timings?.sunday || 'Sunday: 10:30 AM – 1:30 PM (Prior Appointment Only)';
  const genFee = clinicData?.fees?.generalFormatted || '₹700';
  const followFee = clinicData?.fees?.followUpFormatted || '₹400 (within 10 days)';
  const teleFee = clinicData?.fees?.teleConsultationFormatted || '₹600';
  const seniorDisc = clinicData?.fees?.seniorDiscount || '10% Concession for Senior Citizens (60+) & Students';
  const doc = clinicData?.doctor;
  const qual = doc?.qualifications || 'MBBS, MD (Dermatology, Venereology & Leprosy - DVL)';
  const exp = doc?.experience || '12+ Years Clinical Practice';
  const specs = doc?.specializations ? doc.specializations.slice(0, 4).join(', ') : 'Acne, Hair Fall & PRP, Skin Allergies, Lasers';

  // 1. Direct Booking Request Handling
  if (
    lower.includes('book') ||
    lower.includes('appointment') ||
    lower.includes('schedule') ||
    lower.includes('consultation slot') ||
    lower.includes('see doctor') ||
    lower.includes('want to visit') ||
    text.includes('अपॉइंटमेंट') ||
    text.includes('बुक') ||
    text.includes('मिलना है') ||
    text.includes('दिखाना है') ||
    text.includes('तारीख')
  ) {
    if (isHindi) {
      return res.json({
        reply: `मुझे **${clinicName}**, हज़रतगंज (लखनऊ) में **${doctorName}** के साथ आपका परामर्श (अपॉइंटमेंट) तय करने में बेहद खुशी होगी! 🗓️\n\nआप यहीं चैट में या नीचे बटन दबाकर अपनी पसंदीदा तारीख और समय चुन सकते हैं:`,
        action: 'show_booking_modal',
        suggestions: [
          '📅 तारीख और समय चुनें',
          '💰 परामर्श शुल्क (फीस)',
          '⏰ क्लिनिक का समय',
          '📍 क्लिनिक का पता (लखनऊ)'
        ]
      });
    }
    return res.json({
      reply: `I would be glad to help you schedule a consultation with **${doctorName}** at **${clinicName}**, Hazratganj, Lucknow! 🗓️\n\nYou can select your preferred date and time slot directly in chat or below:`,
      action: 'show_booking_modal',
      suggestions: [
        '📅 Pick Date & Time Slot',
        '💰 Consultation Fees',
        '⏰ Clinic Working Hours',
        '📍 Clinic Address (Lucknow)'
      ]
    });
  }

  // 2. Strict Medical Guardrail Check (Direct Prescription / Drug Dosage Requests)
  if (containsDirectPrescriptionOrDiagnosisRequest(text)) {
    if (isHindi) {
      return res.json({
        reply: `⚠️ **चिकित्सीय सुरक्षा सूचना (Medical Safety Guardrail)**\n\nमैं **पिल (Pill)** हूँ, क्लिनिक का प्रशासनिक AI सहायक।\n\nसुरक्षा नियमों के तहत, मैं **दवाइयों की खुराक (Dosage), स्टेरॉयड क्रीम का प्रिस्क्रिप्शन, या स्वयं-चिकित्सा (Self-medication) की सलाह देने के लिए अधिकृत नहीं हूँ**। त्वचा और बालों की समस्या के लिए बिना डॉक्टर की सलाह के दवा लेना हानिकारक हो सकता है।\n\nसटीक डायग्नोसिस और सही ट्रीटमेंट प्लान के लिए कृपया **${doctorName}** से **${clinicName}** (हज़रतगंज, लखनऊ) में व्यक्तिगत परामर्श लें।`,
        isMedicalGuardrail: true,
        action: 'offer_booking',
        suggestions: [
          `📅 ${doctorName} से परामर्श बुक करें`,
          '💰 परामर्श शुल्क (₹700)',
          `📞 क्लिनिक हेल्पलाइन: ${emgPhone}`,
          '📍 क्लिनिक का पता'
        ]
      });
    }
    return res.json({
      reply: `⚠️ **Medical Safety Notice (Guardrail Active)**\n\nI am **Pill**, the clinic's administrative AI assistant.\n\nAs an automated concierge, I am **strictly programmed not to prescribe medications, suggest steroid/drug dosages, or give diagnostic medical advice**. Using dermatological medications without proper evaluation can lead to adverse skin reactions.\n\nFor an accurate physical examination and a personalized prescription plan, please schedule a consultation with **${doctorName}** at **${clinicName}** (Hazratganj, Lucknow).`,
      isMedicalGuardrail: true,
      action: 'offer_booking',
      suggestions: [
        `📅 Book Visit with ${doctorName}`,
        '💰 Consultation Fees (₹700)',
        `📞 Call Helpline: ${emgPhone}`,
        '📍 View Lucknow Clinic Location'
      ]
    });
  }

  // 3. FAQ: Acne, Pimples, Blackheads & Acne Scars
  if (
    lower.includes('acne') ||
    lower.includes('pimple') ||
    lower.includes('scar') ||
    lower.includes('blackhead') ||
    lower.includes('whitehead') ||
    lower.includes('cystic') ||
    lower.includes('breakout') ||
    text.includes('मुँहासे') ||
    text.includes('मुहासे') ||
    text.includes('पिंपल') ||
    text.includes('पिम्पल') ||
    text.includes('फुंसी') ||
    text.includes('दाग') ||
    text.includes('गड्ढे')
  ) {
    if (isHindi) {
      return res.json({
        reply: `✨ **मुँहासे (Acne) और पिंपल के दाग-धब्बों का उपचार**:\n\n**${clinicName}** में हम मुँहासों के हर चरण (Grade I–IV) के लिए वैज्ञानिक व सुरक्षित उपचार प्रदान करते हैं:\n• **सक्रिय मुँहासे (Active Acne)**: सैलिसिलिक / ग्लाइकोलिक केमिकल पील्स और कस्टमाइज्ड टॉपिकल रेजिमेन\n• **मुँहासों के गड्ढे व निशान (Acne Scars)**: फ्रैक्शनल लेज़र (Fractional CO2 Resurfacing), सबसिशन और माइक्रोनीडलिंग\n• **कॉमेडोन व ब्लैकहेड्स**: सुरक्षित क्लिनिकल एक्सट्रैक्शन और ऑयल-कंट्रोल स्किनकेयर प्लान\n\nडॉ. अनन्या रस्तोगी त्वचा के प्रकार का विश्लेषण करके स्थायी समाधान प्रदान करती हैं।`,
        suggestions: [
          '📅 मुँहासे के लिए अपॉइंटमेंट बुक करें',
          '💰 परामर्श शुल्क (फीस)',
          '⏰ क्लिनिक का समय',
          '📍 क्लिनिक का पता'
        ]
      });
    }
    return res.json({
      reply: `✨ **Acne, Pimple & Acne Scar Treatments**:\n\nAt **${clinicName}**, we provide personalized, evidence-based treatments tailored to your acne severity (Grades I–IV):\n• **Active Acne & Breakouts**: Customized Salicylic / Glycolic chemical peels, oil-regulation protocols, and barrier repair.\n• **Acne Scars & Texture Revision**: Fractional laser skin resurfacing, subcision, and microneedling to smooth pitted scars.\n• **Comedones & Hyperpigmentation**: Professional extractions and targeted brightening agents for post-acne dark spots.\n\n**${doctorName}** will evaluate your skin type and design a comprehensive treatment roadmap.`,
      suggestions: [
        '📅 Book Acne Consultation',
        '💰 Consultation Fees (₹700)',
        '⏰ Clinic OPD Timings',
        '📍 Clinic Address in Lucknow'
      ]
    });
  }

  // 4. FAQ: Hair Fall, Hair Loss, Dandruff & PRP / GFC Therapy
  if (
    !lower.includes('laser') &&
    !lower.includes('removal') &&
    !lower.includes('reduction') &&
    !text.includes('लेज़र') &&
    !text.includes('लेजर') &&
    (
      lower.includes('hairfall') ||
      lower.includes('hair fall') ||
      lower.includes('hair loss') ||
      lower.includes('bald') ||
      lower.includes('alopecia') ||
      lower.includes('dandruff') ||
      lower.includes('prp') ||
      lower.includes('gfc') ||
      lower.includes('thinning') ||
      lower.includes('scalp') ||
      (lower.includes('hair') && !lower.includes('removal') && !lower.includes('reduction')) ||
      text.includes('बाल') ||
      text.includes('झड़ना') ||
      text.includes('गिरना') ||
      text.includes('डैंड्रफ') ||
      text.includes('रूसी') ||
      text.includes('गंजापन') ||
      text.includes('पीआरपी') ||
      text.includes('हेयर फॉल')
    )
  ) {
    if (isHindi) {
      return res.json({
        reply: `💇 **बाल झड़ने (Hair Fall) और डैंड्रफ का क्लिनिकल इलाज**:\n\n**${clinicName}** में बालों के पुनर्विकास और मजबूती के लिए आधुनिक उपचार उपलब्ध हैं:\n• **डिजिटल स्कैल्प डर्मोस्कोपी**: बालों की जड़ों, रोमछिद्रों और स्कैल्प स्वास्थ्य की सूक्ष्म जांच\n• **PRP / GFC थेरेपी**: ऑटोलॉगस प्लेटलेट-रिच प्लाज्मा और ग्रोथ फैक्टर कॉन्संट्रेट से बालों का प्राकृतिक पुनर्विकास\n• **एंटी-डैंड्रफ व सेबोरेहिक केयर**: जिद्दी रूसी और स्कैल्प खुजली का मेडिकल समाधान\n• **मेडिकल हेयर रीग्रोथ**: एंड्रोजेनेटिक एलोपेसिया और मौसमी हेयर फॉल के लिए विशेष प्रोटोकॉल`,
        suggestions: [
          '📅 हेयर फॉल चेकअप बुक करें',
          '💰 परामर्श शुल्क (फीस)',
          '⏰ क्लिनिक का समय',
          '👩‍⚕️ डॉ. अनन्या रस्तोगी का प्रोफाइल'
        ]
      });
    }
    return res.json({
      reply: `💇 **Hair Fall, Dandruff & Advanced PRP / GFC Restoration**:\n\nAt **${clinicName}**, we provide root-cause trichology solutions for healthy hair regrowth:\n• **Digital Scalp Dermoscopy**: High-resolution scalp & follicle analysis to detect thinning early.\n• **PRP & GFC Therapies**: Advanced autologous Platelet-Rich Plasma and Growth Factor Concentrate for stimulating dormant hair roots.\n• **Clinical Anti-Dandruff Regimens**: Targeted medical shampoos and therapeutic scalp peels for stubborn flaking and seborrhea.\n• **Medical Regrowth Protocols**: FDA-approved therapies for telogen effluvium, postpartum hair fall, and androgenetic alopecia.`,
      suggestions: [
        '📅 Book Hair Fall Consultation',
        '💰 Consultation Fees (₹700)',
        '⏰ Clinic Working Hours',
        '👩‍⚕️ Doctor Profile'
      ]
    });
  }

  // 5. FAQ: Skin Allergies, Rashes, Itching, Eczema, Psoriasis & Urticaria
  if (
    lower.includes('allergy') ||
    lower.includes('allergic') ||
    lower.includes('rash') ||
    lower.includes('itch') ||
    lower.includes('itching') ||
    lower.includes('eczema') ||
    lower.includes('hives') ||
    lower.includes('urticaria') ||
    lower.includes('psoriasis') ||
    lower.includes('fungal') ||
    lower.includes('ringworm') ||
    lower.includes('redness') ||
    text.includes('एलर्जी') ||
    text.includes('खुजली') ||
    text.includes('रैश') ||
    text.includes('दाने') ||
    text.includes('चकत्ते') ||
    text.includes('एक्जिमा') ||
    text.includes('पित्ती') ||
    text.includes('सोरायसिस') ||
    text.includes('फंगल') ||
    text.includes('दाद')
  ) {
    if (isHindi) {
      return res.json({
        reply: `🛡️ **त्वचा की एलर्जी, खुजली और रैश परामर्श**:\n\n**${clinicName}** में एलर्जी और इन्फ्लेमेटरी त्वचा रोगों का सटीक डायग्नोसिस व उपचार किया जाता है:\n• **पित्ती / अर्टिकेरिया (Urticaria)**: अचानक होने वाले लाल चकत्तों और तीव्र खुजली का त्वरित प्रबंधन\n• **एक्जिमा और डर्मेटाइटिस**: ड्राई स्किन, कटने-फटने और एलर्जी के लिए स्किन बैरियर रिपेयर थेरेपी\n• **सोरायसिस और फंगल इन्फेक्शन**: दाद, कैंडिडा और सोरायसिस के लिए उन्नत एंटीफंगल व इम्यूनोमॉड्यूलेटर प्रोटोकॉल\n• **एलर्जेन पहचान परामर्श**: कॉस्मेटिक्स, धूल व मौसमी कारकों से त्वचा की सुरक्षा हेतु गाइडेंस`,
        suggestions: [
          '📅 एलर्जी परामर्श बुक करें',
          '💰 परामर्श शुल्क (फीस)',
          '⏰ क्लिनिक का समय',
          '📍 क्लिनिक का पता (लखनऊ)'
        ]
      });
    }
    return res.json({
      reply: `🛡️ **Skin Allergy, Rash & Eczema Consultation**:\n\nAt **${clinicName}**, we specialize in identifying triggers and providing long-term relief for chronic and acute skin reactions:\n• **Urticaria (Hives) & Acute Flare-ups**: Prompt non-sedating relief for swelling, redness, and sudden wheals.\n• **Eczema & Contact Dermatitis**: Ceramide-based lipid barrier repair and gentle anti-inflammatory management.\n• **Fungal Infections & Psoriasis**: Targeted medical therapy for ringworm, candidiasis, scaling, and plaque psoriasis.\n• **Hypoallergenic Skincare Guidance**: Identifying irritants in soaps, detergents, cosmetics, and seasonal environmental triggers.`,
      suggestions: [
        '📅 Book Skin Allergy Visit',
        '💰 Consultation Fees (₹700)',
        '⏰ Clinic Working Hours',
        '📍 Clinic Address'
      ]
    });
  }

  // 6. FAQ: Laser Treatments, Laser Hair Reduction, Toning, Carbon Peel & Pigmentation
  if (
    lower.includes('laser') ||
    lower.includes('hair removal') ||
    lower.includes('hair reduction') ||
    lower.includes('carbon peel') ||
    lower.includes('hollywood peel') ||
    lower.includes('tattoo') ||
    lower.includes('pigment') ||
    lower.includes('melasma') ||
    lower.includes('dark spot') ||
    lower.includes('freckle') ||
    text.includes('लेज़र') ||
    text.includes('लेजर') ||
    text.includes('अनचाहे बाल') ||
    text.includes('हेयर रिडक्शन') ||
    text.includes('टैटू') ||
    text.includes('कार्बन') ||
    text.includes('झाइयां') ||
    text.includes('पिग्मेंटेशन')
  ) {
    if (isHindi) {
      return res.json({
        reply: `✨ **US-FDA अप्रूव्ड लेज़र ट्रीटमेंट एवं स्किन टोनिंग**:\n\n**${clinicName}** में भारतीय त्वचा के लिए विशेष रूप से कैलिब्रेटेड उन्नत लेज़र तकनीक उपलब्ध है:\n• **लेज़र हेयर रिडक्शन**: अनचाहे चेहरे व शरीर के बालों से मुक्ति हेतु दर्द-रहित ट्रिपल वेवलेंथ डायोड लेज़र\n• **Q-स्विच्ड लेज़र (Nd:YAG)**: जिद्दी झाइयां (Melasma), डार्क स्पॉट्स और पिग्मेंटेशन हटाने के लिए\n• **हॉलीवुड कार्बन लेज़र पील**: पोर्स को टाइट करने, ऑयल कंट्रोल और इंस्टेंट ग्लो के लिए\n• **टैटू व बर्थमार्क रिमूवल**: बिना निशान छोड़े लेज़र द्वारा सुरक्षित टैटू हटाना`,
        suggestions: [
          '📅 लेज़र परामर्श बुक करें',
          '💰 परामर्श शुल्क (फीस)',
          '⏰ क्लिनिक का समय',
          '📍 क्लिनिक का पता (लखनऊ)'
        ]
      });
    }
    return res.json({
      reply: `✨ **US-FDA Approved Medical Laser Procedures**:\n\nAt **${clinicName}**, we utilize cutting-edge, cooling-assisted laser systems calibrated safely for Indian skin tones (Fitzpatrick III–V):\n• **Laser Hair Reduction**: Painless, long-lasting reduction of unwanted facial and body hair with triple-wavelength diode technology.\n• **Q-Switched Nd:YAG Laser**: Deep pigmentation removal for melasma, freckles, tanning, and birthmarks.\n• **Hollywood Carbon Laser Peel**: Instant pore refinement, sebum reduction, and luminous skin glow.\n• **Tattoo Removal**: Safe multi-session laser fading with minimal downtime.`,
      suggestions: [
        '📅 Book Laser Consultation',
        '💰 Consultation Fees (₹700)',
        '⏰ Clinic Working Hours',
        '📍 Clinic Address in Lucknow'
      ]
    });
  }

  // 7. FAQ: Follow-up Visit Policy & Consultation Fees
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
    text.includes('वैधता') ||
    text.includes('पुराना')
  ) {
    if (isHindi) {
      return res.json({
        reply: `📋 **फॉलो-अप विज़िट नीति (Follow-up Policy)**:\n\n**${clinicName}** में फॉलो-अप नियम निम्नलिखित हैं:\n• **प्रथम / नया परामर्श शुल्क**: ${genFee} (संपूर्ण त्वचा व बाल परीक्षण सहित)\n• **फॉलो-अप शुल्क**: **${followFee}** (प्रथम परामर्श के **10 दिनों के भीतर**)\n• **10 दिनों के बाद**: नियमित सामान्य परामर्श शुल्क लागू होगा\n• **टेली-परामर्श (ऑनलाइन)**: ${teleFee}\n\n*नोट: फॉलो-अप के लिए भी ऑनलाइन स्लॉट बुक करना अनिवार्य है ताकि आपको क्लिनिक में इंतज़ार न करना पड़े।*`,
        suggestions: [
          '📅 फॉलो-अप स्लॉट बुक करें',
          '💰 सभी फीस का विवरण',
          '⏰ क्लिनिक का समय',
          '📍 क्लिनिक का पता'
        ]
      });
    }
    return res.json({
      reply: `📋 **Follow-up Visit Policy & Consultation Rates**:\n\nHere are the details for follow-up visits at **${clinicName}**:\n• **New Consultation / Comprehensive Visit**: ${genFee} (Includes full dermatological examination).\n• **Follow-Up Visit**: **${followFee}** (Applicable within **10 days** of your previous consultation).\n• **After 10 Days**: Standard consultation rate (${genFee}) applies.\n• **Tele-Dermatology (Virtual Visit)**: ${teleFee}.\n\n*Tip: Please book your follow-up slot online in advance for guaranteed zero-wait priority.*`,
      suggestions: [
        '📅 Book Follow-Up Slot',
        '💰 Full Fee Structure',
        '⏰ Clinic Working Hours',
        '📍 Clinic Address in Lucknow'
      ]
    });
  }

  // 8. General Consultation Fees & Payment FAQs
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
        reply: `**${clinicName}** (हज़रतगंज, लखनऊ) में परामर्श शुल्क का विवरण:\n\n• **प्रथम / सामान्य परामर्श**: ${genFee}\n• **फॉलो-अप परामर्श (10 दिनों के भीतर)**: ${followFee}\n• **ऑनलाइन वीडियो परामर्श (टेली-कंसल्टेशन)**: ${teleFee}\n• **वरिष्ठ नागरिक (60+ वर्ष) व छात्र**: ${seniorDisc}\n\n💳 हम UPI (Google Pay / PhonePe / Paytm), क्रेडिट व डेबिट कार्ड, नेट बैंकिंग और नकद भुगतान स्वीकार करते हैं। बीमा प्रतिपूर्ति (Insurance Reimbursement) हेतु विस्तृत जीएसटी रसीद दी जाती है।`,
        suggestions: [
          '📅 अपॉइंटमेंट बुक करें',
          '📋 फॉलो-अप नीति क्या है?',
          '⏰ क्लिनिक का समय',
          '📍 क्लिनिक का पता'
        ]
      });
    }
    return res.json({
      reply: `Here is the current consultation fee structure at **${clinicName}**, Lucknow:\n\n• **First-time / General Visit**: ${genFee}\n• **Follow-up Consultation (within 10 days)**: ${followFee}\n• **Tele-Dermatology Virtual Visit**: ${teleFee}\n• **Senior Citizens (60+) & Students**: ${seniorDisc}\n\n💳 We accept UPI (Google Pay, PhonePe, Paytm), Credit/Debit Cards, Net Banking, and Cash. Itemized GST invoices are provided for TPA and health insurance reimbursement claims.`,
      suggestions: [
        '📅 Book Consultation',
        '📋 Follow-up Visit Policy',
        '⏰ Clinic Working Hours',
        '📍 Clinic Directions'
      ]
    });
  }

  // 9. Timings & Working Hours FAQs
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
          '📍 स्थान और पार्किंग (हज़रतगंज)',
          '💰 परामर्श शुल्क (₹700)',
          '👩‍⚕️ डॉ. अनन्या रस्तोगी का प्रोफाइल'
        ]
      });
    }
    return res.json({
      reply: `⏰ **${clinicName}** is open during the following OPD hours:\n\n• **Monday – Saturday**: ${weekday}\n• **Sunday**: ${sunday}\n\n✨ *Walk-ins are accommodated, but pre-booked online appointments receive zero-wait priority.*`,
      suggestions: [
        '📅 Book Available Slot',
        '📍 Location & Valet Parking',
        '💰 Consultation Fees (₹700)',
        '👩‍⚕️ Doctor Profile'
      ]
    });
  }

  // 10. Location, Address, Parking & Directions (Lucknow)
  if (
    lower.includes('location') ||
    lower.includes('address') ||
    lower.includes('where') ||
    lower.includes('direction') ||
    lower.includes('landmark') ||
    lower.includes('park') ||
    lower.includes('reach') ||
    lower.includes('map') ||
    lower.includes('lucknow') ||
    lower.includes('hazratganj') ||
    text.includes('पता') ||
    text.includes('कहाँ') ||
    text.includes('स्थान') ||
    text.includes('रास्ता') ||
    text.includes('पार्किंग') ||
    text.includes('मैप') ||
    text.includes('हजरतगंज') ||
    text.includes('लखनऊ')
  ) {
    if (isHindi) {
      return res.json({
        reply: `📍 **क्लिनिक का पता और दिशा-निर्देश (हज़रतगंज, लखनऊ)**:\n\n**${clinicName}**\n${address}, ${city}\n\n• **पहचान स्थल (Landmark)**: ${landmark}\n• **पार्किंग व्यवस्था**: ${parking}\n• **रिसेप्शन डेस्क**: ${phone}\n• **हेल्पलाइन**: ${emgPhone}\n\nक्लिनिक हज़रतगंज मेट्रो स्टेशन से केवल 5 मिनट की दूरी पर स्थित है और बिल्डिंग में लिफ्ट की पूरी सुविधा है।`,
        suggestions: [
          '📅 अपॉइंटमेंट बुक करें',
          '⏰ क्लिनिक का समय',
          '💰 परामर्श शुल्क',
          `📞 कॉल करें: ${phone}`
        ]
      });
    }
    return res.json({
      reply: `📍 **Clinic Location & Directions**:\n\n**${clinicName}**\n${address}, ${city}\n\n• **Landmark**: ${landmark}\n• **Parking**: ${parking}\n• **Reception Desk**: ${phone}\n• **Helpline**: ${emgPhone}\n\nWe are conveniently located just 5 minutes from Hazratganj Metro Station with dedicated basement parking and elevator access.`,
      suggestions: [
        '📅 Book Appointment',
        '⏰ Clinic Hours',
        '💰 Consultation Fee',
        `📞 Call Desk: ${phone}`
      ]
    });
  }

  // 11. Doctor Profile & Qualifications
  if (
    lower.includes('doctor') ||
    lower.includes('dermatologist') ||
    lower.includes('ananya') ||
    lower.includes('rastogi') ||
    lower.includes('qualification') ||
    lower.includes('experience') ||
    lower.includes('specialist') ||
    lower.includes('who is') ||
    text.includes('डॉक्टर') ||
    text.includes('डर्मेटोलॉजिस्ट') ||
    text.includes('अनन्या') ||
    text.includes('रस्तोगी') ||
    text.includes('अनुभव') ||
    text.includes('योग्यता')
  ) {
    if (isHindi) {
      return res.json({
        reply: `👩‍⚕️ **${doc?.name || doctorName} के बारे में**:\n\n• **योग्यता**: ${qual}\n• **अनुभव**: ${exp}\n• **मेडिकल काउंसिल रजिस्ट्रेशन**: ${doc?.regNumber || 'उत्तर प्रदेश मेडिकल काउंसिल पंजीकरण'}\n• **विशेषज्ञता**: ${specs}\n• **भाषाएं**: ${(doc?.languages || ['हिंदी', 'अंग्रेजी']).join(', ')}\n\n${doc?.bio || 'हम आधुनिक वैज्ञानिक तकनीकों और सहृदय व्यक्तिगत परामर्श पर ध्यान देते हैं।'}`,
        suggestions: [
          `📅 डॉ. अनन्या से परामर्श बुक करें`,
          '💰 परामर्श शुल्क (₹700)',
          '✨ उपलब्ध सेवाएं',
          '⏰ क्लिनिक का समय'
        ]
      });
    }
    return res.json({
      reply: `👩‍⚕️ **About ${doc?.name || doctorName}**\n\n• **Qualifications**: ${qual}\n• **Experience**: ${exp}\n• **Registration**: ${doc?.regNumber || 'Uttar Pradesh Medical Council registration'}\n• **Specializations**: ${specs}\n• **Languages**: ${(doc?.languages || ['Hindi', 'English']).join(', ')}\n\n${doc?.bio || 'We focus on evidence-based skin care and empathetic, personalized consultations.'}`,
      suggestions: [
        `📅 Book Visit with Dr. Ananya`,
        '💰 Consultation Fees',
        '✨ Clinical Treatments',
        '⏰ OPD Timings'
      ]
    });
  }

  // 12. Insurance & Reimbursement Support
  if (
    lower.includes('insurance') ||
    lower.includes('mediclaim') ||
    lower.includes('tpa') ||
    lower.includes('star health') ||
    lower.includes('hdfc') ||
    lower.includes('icici') ||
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
        reply: `🛡️ **स्वास्थ्य बीमा (Health Insurance & TPA Support)**:\n\nओपीडी और डर्मेटोलॉजिकल प्रक्रियाओं के लिए हम सभी प्रमुख बीमा कंपनियों के लिए विस्तृत इनवॉइस प्रदान करते हैं:\n• ${insList}\n\nहम मेडिकल रीइंबर्समेंट के लिए आइटमयुक्त बिल और डॉक्टर का प्रिस्क्रिप्शन प्रमाण पत्र जारी करते हैं।`,
        suggestions: [
          '📅 अपॉइंटमेंट बुक करें',
          '💰 फीस विवरण',
          '⏰ क्लिनिक समय',
          '📍 स्थान'
        ]
      });
    }
    return res.json({
      reply: `🛡️ **Insurance & Reimbursement Documentation**:\n\nWe provide complete diagnostic reports and itemized GST medical invoices for OPD insurance reimbursements, supporting plans such as:\n• ${insList}\n\nOur front desk assists you with claim forms and physician prescription summaries for smooth reimbursement processing.`,
      suggestions: [
        '📅 Book an Appointment',
        '💰 Fee Details',
        '⏰ Office Hours',
        '📍 Location in Lucknow'
      ]
    });
  }

  // 13. Default Greeting / Fallback
  if (isHindi) {
    return res.json({
      reply: `नमस्ते! 👋 मैं **पिल (Pill)** हूँ, **${clinicName}** (हज़रतगंज, लखनऊ) का AI सहायक।\n\nमैं आपकी इन विषयों में मदद कर सकता हूँ:\n• 📅 **${doctorName}** के साथ **अपॉइंटमेंट बुक करना**\n• ✨ **मुँहासे, पिंपल, बाल झड़ना (PRP) व एलर्जी का इलाज**\n• ⚡ **लेज़र हेयर रिडक्शन व स्किन टोनिंग की जानकारी**\n• 💰 **परामर्श शुल्क (₹700) व फॉलो-अप नीति (₹400)**\n• ⏰ **क्लिनिक का समय और पता (हज़रतगंज, लखनऊ)**\n\nआज मैं आपकी क्या सहायता कर सकता हूँ?`,
      suggestions: [
        '📅 अपॉइंटमेंट बुक करें',
        '✨ मुँहासे का इलाज',
        '💇 बाल झड़ने / PRP की जानकारी',
        '💰 परामर्श शुल्क (फीस)',
        '📍 क्लिनिक का पता (लखनऊ)'
      ]
    });
  }

  return res.json({
    reply: `Hello! 👋 I'm **Pill**, your AI concierge for **${clinicName}** in Hazratganj, Lucknow.\n\nI can assist you with:\n• 📅 **Booking an appointment** with ${doctorName}\n• ✨ **Acne, scar reduction, hair fall (PRP) & skin allergies**\n• ⚡ **US-FDA Laser treatments & chemical peels**\n• 💰 **Consultation fees (₹700) & follow-up policy (₹400)**\n• ⏰ **OPD timings, location & valet parking**\n\nHow can I help you today?`,
    suggestions: [
      '📅 Book Appointment',
      '✨ Acne Treatments',
      '💇 Hair Fall & PRP Info',
      '💰 Consultation Fees',
      '📍 Clinic Location (Lucknow)'
    ]
  });
});

// Admin Page Route
app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

// Default fallback to index.html
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Start Server
app.listen(PORT, () => {
  console.log(`====================================================`);
  console.log(`🏥 Aura Skin Clinic & Pill Bot running at: http://localhost:${PORT}`);
  console.log(`🔐 Admin Panel available at: http://localhost:${PORT}/admin`);
  console.log(`====================================================`);
});
