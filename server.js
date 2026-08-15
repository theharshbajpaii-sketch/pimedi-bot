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
    reason: reason ? reason.trim() : 'General Consultation',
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

// Medical symptom detection list for strict guardrail (English & Hindi)
const SYMPTOM_KEYWORDS = [
  // English
  'symptom', 'pain', 'fever', 'cough', 'cold', 'headache', 'stomach', 'ache', 'vomit',
  'nausea', 'rash', 'dizzy', 'dizziness', 'chest pain', 'infected', 'infection', 'throat',
  'medicine', 'medication', 'drug', 'antibiotic', 'paracetamol', 'ibuprofen', 'tablet',
  'syrup', 'dosage', 'dose', 'prescribe', 'prescription', 'diagnose', 'diagnosis',
  'blood pressure', 'high bp', 'sugar level', 'diabetes', 'vomiting', 'diarrhea',
  'breath', 'shortness of breath', 'allergy', 'allergic', 'swelling', 'bleed', 'injury',
  'wound', 'migraine', 'flu', 'covid', 'stomachache', 'back pain', 'joint pain',
  // Hindi (Devanagari)
  'बुखार', 'दर्द', 'सिरदर्द', 'खांसी', 'जुकाम', 'उल्टी', 'दस्त', 'चक्कर', 'सीने में दर्द',
  'गले में खराश', 'दवा', 'दवाई', 'गोली', 'एंटीबायोटिक', 'इलाज', 'बीमारी', 'बीपी', 'शुगर',
  'डायबिटीज', 'पेट दर्द', 'जोड़ों का दर्द', 'सांस फूलना', 'एलर्जी', 'चोट', 'जख्म', 'माइग्रेन',
  'दवाइयां', 'खुराक', 'नुस्खा', 'तबीयत खराब', 'बीमार',
  // Hindi (Phonetic / Hinglish terms)
  'bukhar', 'sirdard', 'khasi', 'jukam', 'pet dard', 'dawa', 'dawakhana', 'tabiyat', 'bimar'
];

function containsSymptomOrMedicalAdviceRequest(text) {
  const lower = text.toLowerCase();
  return SYMPTOM_KEYWORDS.some(kw => lower.includes(kw) || text.includes(kw));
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

  const doctorName = clinicData?.doctor?.name || 'Dr. Sarah Mitchell, MD';
  const clinicName = clinicData?.clinic?.name || 'Maple Grove Family Medicine';
  const phone = clinicData?.clinic?.phone || '+1 (555) 382-9100';
  const address = clinicData?.clinic?.address || '482 Maple Grove Drive, Suite 200';
  const landmark = clinicData?.clinic?.landmark || 'Next to Springfield Community Park';
  const parking = clinicData?.clinic?.parking || 'Dedicated patient parking lot with ADA ramp';
  const city = clinicData?.clinic?.city || 'Springfield, OH 45501';
  const weekday = clinicData?.timings?.weekday || 'Mon – Fri: 8:00 AM – 5:00 PM';
  const saturday = clinicData?.timings?.saturday || 'Saturday: 9:00 AM – 1:00 PM';
  const sunday = clinicData?.timings?.sunday || 'Sunday: Closed (On-Call Provider Available)';
  const genFee = clinicData?.fees?.generalFormatted || '$95';
  const followFee = clinicData?.fees?.followUpFormatted || '$65 (within 14 days)';
  const teleFee = clinicData?.fees?.teleConsultationFormatted || '$85';
  const seniorDisc = clinicData?.fees?.seniorDiscount || '15% Self-Pay & Senior Discount (65+)';
  const doc = clinicData?.doctor;
  const qual = doc?.qualifications || 'MD, Board-Certified Family Physician';
  const exp = doc?.experience || '14+ Years Clinical Practice';
  const specs = doc?.specializations ? doc.specializations.slice(0, 4).join(', ') : 'Annual Wellness Visits, Diabetes, Hypertension, Preventive Health';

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
        reply: `मुझे **${clinicName}** में **${doctorName}** के साथ आपका अपॉइंटमेंट तय करने में बेहद खुशी होगी! 🗓️\n\nआप यहीं अपनी पसंद की तारीख और समय चुन सकते हैं:`,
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
      reply: `I would be delighted to help you schedule an appointment with **${doctorName}** at **${clinicName}**! 🗓️\n\nYou can pick your preferred date and time slot right here, or click below:`,
      action: 'show_booking_modal',
      suggestions: [
        '📅 Pick Date & Time Slot',
        '💰 Consultation Fees',
        '⏰ Clinic Working Hours',
        '📍 Clinic Address'
      ]
    });
  }

  // 2. Strict Medical Guardrail Check (Symptoms / Diagnosis / Medication)
  if (containsSymptomOrMedicalAdviceRequest(text)) {
    if (isHindi) {
      return res.json({
        reply: `⚠️ **चिकित्सीय सुरक्षा सूचना**\n\nमैं **पिल (Pill)** हूँ, क्लिनिक का डिजिटल सहायक। प्रशासनिक AI होने के नाते, मैं **चिकित्सीय सलाह, बीमारी का निदान (डायग्नोसिस), या दवाइयाँ बताने के लिए अधिकृत नहीं हूँ**।\n\nआपकी सेहत हमारे लिए सर्वोपरि है। सटीक जांच और सही परामर्श के लिए कृपया **${clinicName}** में **${doctorName}** से व्यक्तिगत रूप से परामर्श लें।\n\nक्या आप अभी डॉक्टर से मिलने का समय (अपॉइंटमेंट) बुक करना चाहते हैं?`,
        isMedicalGuardrail: true,
        action: 'offer_booking',
        suggestions: [
          `📅 ${doctorName} से परामर्श बुक करें`,
          '⏰ आज के उपलब्ध स्लॉट देखें',
          `📞 क्लिनिक को कॉल करें: ${phone}`,
          '📍 क्लिनिक का पता और दिशा'
        ]
      });
    }
    return res.json({
      reply: `⚠️ **Medical Safety Notice**\n\nI am **Pill**, the clinic's digital assistant. As an administrative AI, I am **strictly programmed not to give medical advice, diagnose illnesses, or suggest medications**.\n\nYour health is our top priority. For accurate diagnosis and personalized medical care, please have **${doctorName}** evaluate you in person at **${clinicName}**.\n\nWould you like me to book a consultation for you right now?`,
      isMedicalGuardrail: true,
      action: 'offer_booking',
      suggestions: [
        `📅 Book Visit with ${doctorName}`,
        '⏰ Check Today\'s Available Slots',
        `📞 Call Clinic: ${phone}`,
        '📍 View Location & Directions'
      ]
    });
  }

  // 3. Consultation Fees & Payment FAQs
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
        reply: `**${clinicName}** में परामर्श शुल्क (फीस) का विवरण:\n\n• **पहली बार / सामान्य परामर्श**: ${genFee}\n• **फॉलो-अप परामर्श (7 दिनों के भीतर)**: ${followFee}\n• **टेली-परामर्श (ऑनलाइन)**: ${teleFee}\n• **वरिष्ठ नागरिक (60+ वर्ष)**: ${seniorDisc}\n\n💳 हम UPI (GPay/PhonePe), क्रेडिट/डेबिट कार्ड और नकद भुगतान स्वीकार करते हैं। इंश्योरेंस क्लेम हेतु रसीद प्रदान की जाती है।`,
        suggestions: [
          '📅 अपॉइंटमेंट बुक करें',
          '💳 क्या इंश्योरेंस मान्य है?',
          '⏰ क्लिनिक का समय',
          '📍 क्लिनिक का पता'
        ]
      });
    }
    return res.json({
      reply: `Here is the current consultation fee structure at **${clinicName}**:\n\n• **First-time / General Visit**: ${genFee}\n• **Follow-up Consultation**: ${followFee}\n• **Tele-Consultation**: ${teleFee}\n• **Senior Citizens (60+)**: ${seniorDisc}\n\n💳 We accept UPI (GPay/PhonePe), Credit/Debit Cards, and Cash. Itemized receipts are provided for insurance claims.`,
      suggestions: [
        '📅 Book Consultation',
        '💳 Insurance Accepted?',
        '⏰ Clinic Working Hours',
        '📍 Clinic Directions'
      ]
    });
  }

  // 4. Timings & Working Hours FAQs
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
        reply: `**${clinicName}** के खुलने का समय:\n\n• **सोमवार से शुक्रवार**: ${weekday}\n• **शनिवार**: ${saturday}\n• **रविवार**: ${sunday}\n\n✨ *बिना अपॉइंटमेंट के भी आ सकते हैं, लेकिन पहले से बुक किए गए मरीजों को प्राथमिकता दी जाती है।*`,
        suggestions: [
          '📅 उपलब्ध स्लॉट बुक करें',
          '📍 स्थान और पार्किंग',
          '💰 परामर्श शुल्क',
          '👩‍⚕️ डॉक्टर की जानकारी'
        ]
      });
    }
    return res.json({
      reply: `**${clinicName}** is open during the following hours:\n\n• **Weekdays**: ${weekday}\n• **Saturdays**: ${saturday}\n• **Sundays**: ${sunday}\n\n✨ *Walk-ins are accommodated, but pre-booked appointments have priority with zero waiting time.*`,
      suggestions: [
        '📅 Book Next Available Slot',
        '📍 Clinic Location & Parking',
        '💰 Consultation Fees',
        '👩‍⚕️ Doctor Profile'
      ]
    });
  }

  // 5. Location, Address, Parking & Directions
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
        reply: `📍 **क्लिनिक का पता और दिशा-निर्देश**:\n\n**${clinicName}**\n${address}, ${city}\n\n• **पहचान स्थल (Landmark)**: ${landmark}\n• **पार्किंग**: ${parking}\n• **रिसेप्शन डेस्क**: ${phone}\n\nक्लिनिक मेट्रो और मुख्य सड़क से बहुत नज़दीक है और 4th फ्लोर तक लिफ्ट की सुविधा है।`,
        suggestions: [
          '📅 अपॉइंटमेंट बुक करें',
          '⏰ क्लिनिक का समय',
          '💰 परामर्श शुल्क',
          `📞 फोन करें: ${phone}`
        ]
      });
    }
    return res.json({
      reply: `📍 **Clinic Location & Directions**:\n\n**${clinicName}**\n${address}, ${city}\n\n• **Landmark**: ${landmark}\n• **Parking**: ${parking}\n• **Contact Desk**: ${phone}\n\nWe are conveniently accessible via metro and main road with easy elevator access to the 4th floor.`,
      suggestions: [
        '📅 Book Appointment',
        '⏰ Working Hours',
        '💰 Consultation Fee',
        `📞 Call: ${phone}`
      ]
    });
  }

  // 6. Doctor Profile & Specializations
  if (
    lower.includes('doctor') ||
    lower.includes('physician') ||
    lower.includes('aditi') ||
    lower.includes('sharma') ||
    lower.includes('qualification') ||
    lower.includes('experience') ||
    lower.includes('specialist') ||
    lower.includes('who is') ||
    text.includes('डॉक्टर') ||
    text.includes('अनुभव') ||
    text.includes('योग्यता')
  ) {
    if (isHindi) {
      return res.json({
        reply: `👩‍⚕️ **${doc?.name || doctorName} के बारे में**:\n\n• **योग्यता**: ${qual}\n• **अनुभव**: ${exp}\n• **विशेषज्ञता**: ${specs}\n• **भाषाएं**: अंग्रेजी, स्पैनिश\n\nडॉ. मिशेल अपने सहृदय व्यवहार, संपूर्ण स्वास्थ्य मूल्यांकन और प्रमाण-आधारित उपचार के लिए जानी जाती हैं।`,
        suggestions: [
          `📅 ${doc?.name || doctorName} से मिलें`,
          '💰 परामर्श शुल्क',
          '🏥 उपलब्ध सेवाएं',
          '⏰ समय'
        ]
      });
    }
    return res.json({
      reply: `👩‍⚕️ **About ${doc?.name || doctorName}**\n\n• **Qualifications**: ${qual}\n• **Experience**: ${exp}\n• **Specializations**: ${specs}\n• **Languages**: English, Spanish\n\nDr. Mitchell is known for her compassionate approach, thorough preventive care, and evidence-guided primary care practice.`,
      suggestions: [
        `📅 Book Visit with ${doc?.name || doctorName}`,
        '💰 Consultation Fees',
        '🏥 Clinical Services',
        '⏰ Timings'
      ]
    });
  }

  // 7. Insurance & Cashless PPO / Medicare
  if (
    lower.includes('insurance') ||
    lower.includes('mediclaim') ||
    lower.includes('medicare') ||
    lower.includes('blue cross') ||
    lower.includes('aetna') ||
    lower.includes('cigna') ||
    lower.includes('united') ||
    lower.includes('copay') ||
    lower.includes('ppo') ||
    lower.includes('claim') ||
    text.includes('बीमा') ||
    text.includes('इंश्योरेंस') ||
    text.includes('मेडिकेयर')
  ) {
    const insList = clinicData?.insurances ? clinicData.insurances.join(', ') : 'Blue Cross Blue Shield, Aetna, UnitedHealthcare, Cigna, Humana, Medicare';
    if (isHindi) {
      return res.json({
        reply: `🛡️ **स्वास्थ्य बीमा (हेल्थ इंश्योरेंस) और कवरेज**:\n\nहम अधिकांश प्रमुख बीमा योजनाओं को स्वीकार करते हैं जिनमें शामिल हैं:\n• ${insList}\n\nहम रीइंबर्समेंट और HSA/FSA के लिए आइटमयुक्त रसीदें भी प्रदान करते हैं।`,
        suggestions: [
          '📅 अपॉइंटमेंट बुक करें',
          '💰 फीस विवरण',
          '⏰ क्लिनिक समय',
          '📍 स्थान'
        ]
      });
    }
    return res.json({
      reply: `🛡️ **Insurance & Payment Options**:\n\nWe accept most major commercial health plans and Medicare, including:\n• ${insList}\n\nWe verify co-pays and deductibles prior to your visit and accept HSA/FSA debit cards. Detailed itemized receipts are provided for all visits.`,
      suggestions: [
        '📅 Book an Appointment',
        '💰 Fee Details',
        '⏰ Office Hours',
        '📍 Location'
      ]
    });
  }

  // 8. Default Greeting / Fallback
  if (isHindi) {
    return res.json({
      reply: `नमस्ते! 👋 मैं **पिल (Pill)** हूँ, **${clinicName}** का AI सहायक।\n\nमैं आपकी इन चीज़ों में मदद कर सकता हूँ:\n• 📅 ${doctorName} के साथ **अपॉइंटमेंट बुक करना**\n• 💰 **परामर्श शुल्क और छूट की जानकारी**\n• ⏰ **क्लिनिक का समय और दिन**\n• 📍 **स्थान, पता और पार्किंग**\n• 🛡️ **स्वीकृत स्वास्थ्य बीमा (इंश्योरेंस)**\n\nआज मैं आपकी क्या सहायता कर सकता हूँ?`,
      suggestions: [
        '📅 अपॉइंटमेंट बुक करें',
        '💰 परामर्श शुल्क',
        '⏰ क्लिनिक का समय',
        '📍 पता और दिशा',
        '👩‍⚕️ डॉक्टर की जानकारी'
      ]
    });
  }

  return res.json({
    reply: `Hello! 👋 I'm **Pill**, your AI concierge for **${clinicName}**.\n\nI can assist you with:\n• 📅 **Booking an appointment** with ${doctorName}\n• 💰 **Consultation fees & payment info**\n• ⏰ **Clinic timings & available days**\n• 📍 **Location, parking & directions**\n• 🛡️ **Accepted health insurances**\n\nHow can I help you today?`,
    suggestions: [
      '📅 Book Appointment',
      '💰 Consultation Fees',
      '⏰ Clinic Timings',
      '📍 Location & Directions',
      '👩‍⚕️ Doctor Profile'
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
  console.log(`🏥 Medical Clinic & Pill Bot running at: http://localhost:${PORT}`);
  console.log(`🔐 Admin Panel available at: http://localhost:${PORT}/admin`);
  console.log(`====================================================`);
});
