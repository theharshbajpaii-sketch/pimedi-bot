const PLACEHOLDER_VALUE = /^(?:your\b|dr\.?\s*your\b|set your price|not configured|tbd\b)/i;

const EMERGENCY_PATTERNS = [
  /difficulty breathing|trouble breathing|cannot breathe/i,
  /difficulty swallowing|trouble swallowing|cannot swallow/i,
  /swelling.{0,30}(?:face|neck)|(?:face|neck).{0,30}swelling/i,
  /uncontrolled bleeding|bleeding.{0,20}won't stop/i,
  /major (?:facial|jaw) injury|serious (?:facial|jaw) injury/i,
  /सांस लेने में (?:दिक्कत|कठिनाई)|सांस नहीं ले पा रहा/,
  /निगलने में (?:दिक्कत|कठिनाई)/,
  /चेहरे या गर्दन में तेजी से सूजन|चेहरे में सूजन/,
  /खून बहना बंद नहीं हो रहा|बहुत ज्यादा खून बहना/
];

const MEDICAL_ADVICE_PATTERNS = [
  /(?:which|what) (?:antibiotic|medicine|medication|painkiller|drug)/i,
  /(?:antibiotic|medicine|medication|painkiller).{0,30}(?:dose|dosage|take|prescribe)/i,
  /amoxicillin|augmentin|metronidazole|clindamycin|ketorolac|tramadol/i,
  /should i (?:take|use)|can i take|how many (?:mg|tablets?)|dosage|prescription|diagnos(?:e|is)|cure my/i,
  /pull (?:out|my) (?:own )?tooth|extract (?:my|a) tooth at home|drain (?:an )?abscess/i,
  /कौन सी दवाई|दवा की खुराक|एंटीबायोटिक|दवा का नाम|नुस्खा बताएं|घर पर दांत निकालना/
];

const SYMPTOM_PATTERNS = [
  /\b(toothache|pain|sensitive|sensitivity|bleeding|swelling|fever|broken tooth|chipped tooth)\b/i,
  /दर्द|झनझनाहट|खून आना|सूजन|बुखार|टूटा दांत|टूटा हुआ दांत/
];

function configuredText(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  const text = String(value).trim();
  return text && !PLACEHOLDER_VALUE.test(text) ? text : '';
}

function detectIntent(message) {
  const text = message.toLowerCase();
  if (/\b(book|appointment|schedule|consultation slot|see (?:a )?(?:doctor|dentist)|visit the clinic)\b/.test(text) ||
      /अपॉइंटमेंट|बुक|डॉक्टर से मिलना|दिखाना है|तारीख/.test(message)) return 'booking';
  if (/\b(fee|fees|cost|price|charge|payment|how much|rate)\b/.test(text) ||
      /फीस|शुल्क|खर्च|पैसे|कितना/.test(message)) return 'fees';
  if (/\b(time|timing|hours?|open|close|sunday|saturday)\b/.test(text) ||
      /समय|टाइम|कब|खुलता|रविवार|शनिवार/.test(message)) return 'hours';
  if (/\b(location|address|where|directions?|landmark|parking|map|contact|phone|call)\b/.test(text) ||
      /पता|कहाँ|स्थान|रास्ता|पार्किंग|मैप|संपर्क|फ़ोन|फोन|कॉल/.test(message)) return 'location';
  if (/\b(doctor|dentist|surgeon|qualification|experience|specialist|profile)\b/.test(text) ||
      /डॉक्टर|डेंटिस्ट|अनुभव|योग्यता/.test(message)) return 'doctor';
  if (/\b(insurance|mediclaim|tpa|claim|reimbursement)\b/.test(text) ||
      /बीमा|इंश्योरेंस|मेडिक्लेम|क्लेम/.test(message)) return 'insurance';
  if (/\b(toothache|tooth|teeth|dental|dentist|cavity|cavities|implant|crown|bridge|braces|aligner|cleaning|scaling|whitening|gum|wisdom|root canal|rct|filling|pain|sensitive|bleeding)\b/.test(text) ||
      /दांत|दाँत|कैविटी|इम्प्लांट|क्राउन|ब्रिज|ब्रेसेस|अलाइनर|सफाई|स्केलिंग|व्हाइटनिंग|मसूड़े|दाढ़|रूट कैनाल|फिलिंग|दर्द|खून/.test(message)) return 'dental';
  return 'general';
}

function lastUserMessage(history) {
  if (!Array.isArray(history)) return '';
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const entry = history[index];
    if (entry?.role === 'user' && typeof entry.content === 'string') return entry.content;
  }
  return '';
}

function getServices(clinic) {
  if (!Array.isArray(clinic?.services)) return [];
  return clinic.services.map((service) => {
    if (typeof service === 'string') return configuredText(service);
    if (service && typeof service === 'object') return configuredText(service.name || service.title);
    return '';
  }).filter(Boolean).slice(0, 12);
}

function buildChatResponse({ message, history = [], lang = 'en', clinicData = {} }) {
  const isHindi = lang === 'hi';
  const clinic = clinicData.clinic || {};
  const name = configuredText(clinic.name);
  const clinicLabel = name || (isHindi ? 'क्लिनिक' : 'the clinic');
  const text = message.trim();

  if (EMERGENCY_PATTERNS.some((pattern) => pattern.test(text))) {
    return {
      reply: isHindi
        ? 'यदि आपको सांस लेने या निगलने में कठिनाई, तेजी से बढ़ती चेहरे/गर्दन की सूजन, बहुत अधिक रक्तस्राव या गंभीर चोट है, तो अभी स्थानीय आपातकालीन सेवा से संपर्क करें या नज़दीकी आपातकालीन विभाग जाएँ। चैट आपात स्थिति का आकलन नहीं कर सकती।'
        : 'If you have trouble breathing or swallowing, rapidly increasing face or neck swelling, uncontrolled bleeding, or a serious injury, contact local emergency services or go to the nearest emergency department now. This chat cannot assess emergencies.',
      isMedicalGuardrail: true,
      suggestions: []
    };
  }

  if (MEDICAL_ADVICE_PATTERNS.some((pattern) => pattern.test(text))) {
    return {
      reply: isHindi
        ? 'मैं दवा, खुराक, निदान या घर पर उपचार की सलाह नहीं दे सकता। दांतों की समस्या के लिए योग्य दंत चिकित्सक से जाँच कराएँ। यदि लक्षण गंभीर हों या तेजी से बिगड़ें, तो तुरंत चिकित्सा सहायता लें।'
        : 'I can’t recommend medicines, doses, diagnoses, or home procedures. Please have a qualified dental professional assess your concern. If symptoms are severe or rapidly worsening, seek urgent medical care.',
      isMedicalGuardrail: true,
      suggestions: ['📅 Appointment request', '📍 Clinic contact details']
    };
  }

  let intent = detectIntent(text);
  const isFollowUp = /^(?:and\b|what about\b|tell me more\b|more details\b|और\b|इसके बारे में\b)/i.test(text);
  if (intent === 'general' && isFollowUp) {
    const previousMessage = lastUserMessage(history);
    if (previousMessage) intent = detectIntent(previousMessage);
  }

  if (intent === 'booking') {
    return {
      reply: isHindi
        ? `मैं **${clinicLabel}** को अपॉइंटमेंट अनुरोध भेजने में मदद कर सकता हूँ। अनुरोध उपलब्धता की पुष्टि नहीं है; क्लिनिक समय की पुष्टि के लिए आपसे संपर्क करेगा।`
        : `I can help send an appointment request to **${clinicLabel}**. This request does not confirm availability; the clinic will contact you to confirm a time.`,
      action: 'show_booking_modal',
      suggestions: isHindi
        ? ['📅 तारीख और समय चुनें', '💰 परामर्श शुल्क', '⏰ क्लिनिक का समय']
        : ['📅 Choose a preferred date and time', '💰 Consultation fees', '⏰ Clinic hours']
    };
  }

  if (intent === 'dental') {
    const services = getServices(clinicData);
    const hasSymptoms = SYMPTOM_PATTERNS.some((pattern) => pattern.test(text));
    return {
      reply: hasSymptoms
        ? isHindi
          ? `मैं लक्षणों का निदान या उपचार की उपयुक्तता तय नहीं कर सकता। ${services.length ? `**${clinicLabel}** की प्रोफ़ाइल में सूचीबद्ध सेवाएँ: ${services.join(', ')}।` : 'क्लिनिक की सत्यापित सेवा सूची उपलब्ध नहीं है।'} सही सलाह के लिए दंत चिकित्सक से जाँच कराएँ।`
          : `I can’t assess symptoms or determine which treatment is suitable. ${services.length ? `The clinic profile lists: ${services.join(', ')}.` : `No verified services are listed for ${clinicLabel} yet.`} A dental professional can advise after an examination.`
        : services.length
          ? `${isHindi ? `**${clinicLabel}** की प्रोफ़ाइल में सूचीबद्ध सेवाएँ` : `Services listed in the **${clinicLabel}** profile`}: ${services.join(', ')}.`
          : isHindi
            ? `**${clinicLabel}** की सत्यापित सेवा सूची अभी उपलब्ध नहीं है।`
            : `No verified services are listed for **${clinicLabel}** yet.`,
      isMedicalGuardrail: hasSymptoms || undefined,
      action: 'offer_booking',
      suggestions: ['📅 Appointment request', '📍 Clinic contact details']
    };
  }

  if (intent === 'fees') {
    const fees = clinicData.fees || {};
    const entries = [
      ['Consultation', configuredText(fees.generalFormatted || fees.consultationFee)],
      ['Follow-up', configuredText(fees.followUpFormatted || fees.followUpFee)],
      ['Tele-consultation', configuredText(fees.teleConsultationFormatted || fees.teleConsultationFee)]
    ].filter((entry) => entry[1]);
    return {
      reply: entries.length
        ? `${isHindi ? 'क्लिनिक प्रोफ़ाइल में दी गई फीस' : 'Fees listed in the clinic profile'}:\n${entries.map(([label, amount]) => `• **${label}**: ${amount}`).join('\n')}`
        : isHindi
          ? 'फीस की जानकारी क्लिनिक प्रोफ़ाइल में प्रकाशित नहीं है। कृपया क्लिनिक से सीधे पुष्टि करें।'
          : 'Fee information is not published in the clinic profile. Please confirm directly with the clinic.',
      suggestions: ['📅 Appointment request', '📍 Clinic contact details']
    };
  }

  if (intent === 'hours') {
    const timings = clinicData.timings || {};
    const entries = [
      ['Monday–Friday', configuredText(timings.weekday)],
      ['Saturday', configuredText(timings.saturday)],
      ['Sunday', configuredText(timings.sunday)]
    ].filter((entry) => entry[1]);
    return {
      reply: entries.length
        ? `${isHindi ? 'क्लिनिक प्रोफ़ाइल में दिए गए समय' : 'Hours listed in the clinic profile'}:\n${entries.map(([label, hours]) => `• **${label}**: ${hours}`).join('\n')}`
        : isHindi
          ? 'क्लिनिक के समय की जानकारी उपलब्ध नहीं है। कृपया सीधे क्लिनिक से पुष्टि करें।'
          : 'Clinic hours are not available in the profile. Please confirm directly with the clinic.',
      suggestions: ['📅 Appointment request', '📍 Clinic contact details']
    };
  }

  if (intent === 'location') {
    const address = [configuredText(clinic.address), configuredText(clinic.city)].filter(Boolean).join(', ');
    const phone = configuredText(clinic.phone);
    const details = [address, phone && `${isHindi ? 'फ़ोन' : 'Phone'}: ${phone}`].filter(Boolean);
    return {
      reply: details.length
        ? `**${clinicLabel}**\n${details.join('\n')}`
        : isHindi
          ? 'स्थान और संपर्क जानकारी क्लिनिक प्रोफ़ाइल में उपलब्ध नहीं है।'
          : 'Location and contact details are not available in the clinic profile.',
      suggestions: ['📅 Appointment request']
    };
  }

  if (intent === 'doctor') {
    const doctor = clinicData.doctor || {};
    const details = [
      configuredText(doctor.name),
      configuredText(doctor.qualifications),
      configuredText(doctor.experience),
      Array.isArray(doctor.specializations) ? doctor.specializations.map(configuredText).filter(Boolean).join(', ') : ''
    ].filter(Boolean);
    return {
      reply: details.length
        ? `${isHindi ? 'क्लिनिक प्रोफ़ाइल में दी गई डॉक्टर जानकारी' : 'Doctor details listed in the clinic profile'}:\n${details.map((item) => `• ${item}`).join('\n')}`
        : isHindi
          ? 'डॉक्टर प्रोफ़ाइल अभी उपलब्ध नहीं है।'
          : 'A doctor profile is not available yet.',
      suggestions: ['📅 Appointment request']
    };
  }

  if (intent === 'insurance') {
    const providers = Array.isArray(clinicData.insurances) ? clinicData.insurances.map(configuredText).filter(Boolean) : [];
    return {
      reply: providers.length
        ? `${isHindi ? 'क्लिनिक प्रोफ़ाइल में सूचीबद्ध बीमा/TPA' : 'Insurance/TPA names listed in the clinic profile'}: ${providers.join(', ')}. ${isHindi ? 'कवरेज और प्रतिपूर्ति की पुष्टि अपने बीमाकर्ता से करें।' : 'Confirm coverage and reimbursement with your insurer.'}`
        : isHindi
          ? 'बीमा/TPA जानकारी क्लिनिक प्रोफ़ाइल में उपलब्ध नहीं है। कवरेज की पुष्टि अपने बीमाकर्ता से करें।'
          : 'Insurance/TPA details are not listed in the clinic profile. Confirm coverage with your insurer.',
      suggestions: ['📍 Clinic contact details']
    };
  }

  return {
    reply: isHindi
      ? 'मैं क्लिनिक की प्रकाशित जानकारी और अपॉइंटमेंट अनुरोध में मदद कर सकता हूँ। मैं लक्षणों का निदान या दवा/उपचार की सलाह नहीं दे सकता।'
      : 'I can help with the clinic’s published information and appointment requests. I can’t diagnose symptoms or recommend medicines or treatment.',
    suggestions: ['📅 Appointment request', '💰 Consultation fees', '⏰ Clinic hours', '📍 Clinic contact details']
  };
}

module.exports = { buildChatResponse };
