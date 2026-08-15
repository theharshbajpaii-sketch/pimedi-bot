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

// Medical symptom detection list for strict guardrail
const SYMPTOM_KEYWORDS = [
  'symptom', 'pain', 'fever', 'cough', 'cold', 'headache', 'stomach', 'ache', 'vomit',
  'nausea', 'rash', 'dizzy', 'dizziness', 'chest pain', 'infected', 'infection', 'throat',
  'medicine', 'medication', 'drug', 'antibiotic', 'paracetamol', 'ibuprofen', 'tablet',
  'syrup', 'dosage', 'dose', 'prescribe', 'prescription', 'diagnose', 'diagnosis',
  'blood pressure', 'high bp', 'sugar level', 'diabetes', 'vomiting', 'diarrhea',
  'breath', 'shortness of breath', 'allergy', 'allergic', 'swelling', 'bleed', 'injury',
  'wound', 'migraine', 'flu', 'covid', 'stomachache', 'back pain', 'joint pain'
];

function containsSymptomOrMedicalAdviceRequest(text) {
  const lower = text.toLowerCase();
  // Check if any keyword appears as whole word or partial match
  return SYMPTOM_KEYWORDS.some(kw => lower.includes(kw));
}

app.post('/api/chat', (req, res) => {
  const { message, history, context } = req.body;
  if (!message) {
    return res.status(400).json({ error: 'Message text is required' });
  }

  const clinicData = getClinicData();
  const text = message.trim();
  const lower = text.toLowerCase();

  const doctorName = clinicData?.doctor?.name || 'Dr. Aditi Sharma';
  const clinicName = clinicData?.clinic?.name || 'Wellness Family Clinic';
  const feeInfo = clinicData?.fees?.generalFormatted || '₹800';
  const timingsInfo = clinicData?.timings?.weekday || 'Mon-Fri: 9:00 AM - 8:30 PM';
  const phone = clinicData?.clinic?.phone || '+91 98765 43210';
  const address = clinicData?.clinic?.address || 'Suite 402, Lotus Health Plaza';

  // 1. Direct Booking Request Handling
  if (
    lower.includes('book') ||
    lower.includes('appointment') ||
    lower.includes('schedule') ||
    lower.includes('consultation slot') ||
    lower.includes('see doctor') ||
    lower.includes('want to visit')
  ) {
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
    lower.includes('how much')
  ) {
    const genFee = clinicData?.fees?.generalFormatted || '₹800 / $60';
    const followFee = clinicData?.fees?.followUpFormatted || '₹400 (within 7 days)';
    const teleFee = clinicData?.fees?.teleConsultationFormatted || '₹700';
    const seniorDisc = clinicData?.fees?.seniorDiscount || '15% off for Senior Citizens (60+)';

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
    lower.includes('when')
  ) {
    const weekday = clinicData?.timings?.weekday || 'Mon - Fri: 09:00 AM – 01:30 PM & 05:00 PM – 08:30 PM';
    const saturday = clinicData?.timings?.saturday || 'Saturday: 09:30 AM – 02:30 PM';
    const sunday = clinicData?.timings?.sunday || 'Sunday: Closed (Emergency On-Call)';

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
    lower.includes('map')
  ) {
    const landmark = clinicData?.clinic?.landmark || 'Opposite Central Botanical Park';
    const parking = clinicData?.clinic?.parking || 'Free visitor & valet parking available';
    const city = clinicData?.clinic?.city || 'Metropolis, 110016';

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
    lower.includes('who is')
  ) {
    const doc = clinicData?.doctor;
    const qual = doc?.qualifications || 'MBBS, MD (General Medicine)';
    const exp = doc?.experience || '12+ Years Clinical Practice';
    const specs = doc?.specializations ? doc.specializations.slice(0, 4).join(', ') : 'Primary Care, Diabetes, Hypertension';

    return res.json({
      reply: `👩‍⚕️ **About ${doc?.name || doctorName}**\n\n• **Qualifications**: ${qual}\n• **Experience**: ${exp}\n• **Specializations**: ${specs}\n• **Languages**: English, Hindi\n\nDr. Sharma is known for her compassionate approach, thorough diagnostic evaluation, and evidence-guided treatments.`,
      suggestions: [
        `📅 Book Visit with ${doc?.name || doctorName}`,
        '💰 Consultation Fees',
        '🏥 Clinical Services',
        '⏰ Timings'
      ]
    });
  }

  // 7. Insurance & Cashless TPA
  if (
    lower.includes('insurance') ||
    lower.includes('mediclaim') ||
    lower.includes('cashless') ||
    lower.includes('claim') ||
    lower.includes('tpa') ||
    lower.includes('star health') ||
    lower.includes('hdfc')
  ) {
    const insList = clinicData?.insurances ? clinicData.insurances.join(', ') : 'Star Health, HDFC ERGO, ICICI Lombard, Care Health';
    return res.json({
      reply: `🛡️ **Insurance & Reimbursement**:\n\nWe accept all major health insurance policies including:\n• ${insList}\n\nWe provide stamped diagnostic prescriptions, itemized tax invoices, and doctor consultation receipts for smooth reimbursement claims.`,
      suggestions: [
        '📅 Book an Appointment',
        '💰 Fee Details',
        '⏰ Clinic Hours',
        '📍 Location'
      ]
    });
  }

  // 8. Services Offered
  if (
    lower.includes('service') ||
    lower.includes('treatment') ||
    lower.includes('checkup') ||
    lower.includes('test') ||
    lower.includes('diabetes') ||
    lower.includes('thyroid') ||
    lower.includes('vaccine') ||
    lower.includes('flu')
  ) {
    return res.json({
      reply: `🏥 **Our Core Clinical Services**:\n\n1. **Comprehensive Health Checkups** & Annual Screenings\n2. **Chronic Disease Management** (Diabetes, High BP, Thyroid)\n3. **Acute Care** for Fevers, Viral Infections & Stomach Upset\n4. **Geriatric & Family Wellness** (Elderly health & joint care)\n5. **Adult Vaccinations** (Flu shots, Hepatitis, Pneumonia)\n6. **Tele-Consultations** for lab report reviews and follow-ups`,
      suggestions: [
        '📅 Book Health Checkup',
        '💰 Consultation Fees',
        '👩‍⚕️ Doctor Profile',
        '⏰ Working Hours'
      ]
    });
  }

  // 9. Contact / Phone
  if (
    lower.includes('contact') ||
    lower.includes('phone') ||
    lower.includes('call') ||
    lower.includes('number') ||
    lower.includes('email')
  ) {
    const email = clinicData?.clinic?.email || 'care@wellnessfamilyclinic.demo';
    const emerg = clinicData?.clinic?.emergencyPhone || '+91 98765 43299';
    return res.json({
      reply: `📞 **Get in Touch with ${clinicName}**:\n\n• **Main Reception**: ${phone}\n• **Emergency Line**: ${emerg}\n• **Email**: ${email}\n• **Address**: ${address}\n\nOur team is available to assist you Monday through Saturday.`,
      suggestions: [
        '📅 Book an Appointment',
        '⏰ Timings',
        '📍 Directions',
        '💰 Fees'
      ]
    });
  }

  // 10. Default Friendly Welcome / Fallback
  return res.json({
    reply: `Hello! 👋 I'm **Pill**, your AI concierge for **${clinicName}**.\n\nI can assist you with:\n• 📅 **Booking an appointment** with ${doctorName}\n• 💰 **Consultation fees & payment info**\n• ⏰ **Clinic timings & available days**\n• 📍 **Location, parking & directions**\n• 🛡️ **Accepted health insurances**\n\nHow can I help you today?`,
    suggestions: [
      '📅 Book Appointment',
      '💰 Consultation Fees',
      '⏰ Clinic Timings',
      '📍 Location & Directions',
      `👩‍⚕️ Doctor Profile`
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
