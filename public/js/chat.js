/**
 * CHAT.JS - "MediBot" AI Dental Care Assistant Client Logic (Bilingual: English & Hindi)
 * Generic Dental Clinic SaaS Product Presentation
 */

const MediBotChat = {
  isOpen: false,
  currentLang: 'en', // 'en' | 'hi'
  history: [],
  bookingState: null, // Used for multi-step interactive in-chat booking
  clinicInfo: null,
  clinicSlug: null,

  init() {
    this.clinicSlug = this.resolveClinicSlug();
    this.currentLang = sessionStorage.getItem('medibot_chat_lang') || 'en';
    this.updateLangToggleUI();
    this.fetchClinicInfo();
    this.renderInitialGreeting();
    this.initKeyboardListeners();
    window.addEventListener('focus', () => this.fetchClinicInfo(true));
  },

  resolveClinicSlug() {
    const querySlug = new URLSearchParams(window.location.search).get('clinic');
    const pathMatch = window.location.pathname.match(/^\/clinic\/([a-z0-9-]+)\/?$/i);
    return querySlug || pathMatch?.[1]?.toLowerCase() || null;
  },

  initKeyboardListeners() {
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.isOpen) {
        this.close();
      }
    });
  },

  async fetchClinicInfo(refreshGreeting = false) {
    try {
      const clinicQuery = this.clinicSlug ? `&clinicSlug=${encodeURIComponent(this.clinicSlug)}` : '';
      const res = await fetch(`/api/clinic?_=${Date.now()}${clinicQuery}`, { cache: 'no-store' });
      if (res.ok) {
        this.clinicInfo = await res.json();
        this.updateLangToggleUI();
        if (refreshGreeting && this.history.length === 0) this.renderInitialGreeting();
      }
    } catch (e) {
      console.warn('Failed to load clinic info for MediBot:', e);
    }
  },

  // Set Language (English vs Hindi)
  setLanguage(lang) {
    if (this.currentLang === lang) return;
    this.currentLang = lang;
    sessionStorage.setItem('medibot_chat_lang', lang);
    this.updateLangToggleUI();

    // If chat has only initial greeting (or empty), restart greeting in new language
    if (this.history.length === 0) {
      this.resetChat();
    } else {
      const notice = lang === 'hi' 
        ? '🇮🇳 भाषा बदलकर **हिंदी** कर दी गई है। अब आप दांत दर्द, दांतों की सफाई, रूट कैनाल, इम्प्लांट, ब्रेसेस और फीस के बारे में हिंदी में पूछ सकते हैं।' 
        : '🌐 Language switched to **English**. You can now ask about tooth pain, teeth cleaning, root canals, implants, braces, and booking in English.';
      this.appendBotMessage(notice, false, this.getDefaultSuggestions());
    }
  },

  updateLangToggleUI() {
    const btns = document.querySelectorAll('.lang-btn');
    btns.forEach(btn => {
      if (btn.getAttribute('data-lang') === this.currentLang) {
        btn.classList.add('active');
      } else {
        btn.classList.remove('active');
      }
    });

    const input = document.getElementById('chatInput');
    const guardrail = document.getElementById('chatGuardrailText');
    if (this.currentLang === 'hi') {
      if (input) input.placeholder = 'दांत दर्द, सफाई, रूट कैनाल, इम्प्लांट, ब्रेसेस या अपॉइंटमेंट के बारे में पूछें...';
      if (guardrail) guardrail.textContent = 'प्रशासनिक AI सहायक • चिकित्सीय सलाह या प्रिस्क्रिप्शन नहीं देता';
    } else {
      if (input) input.placeholder = 'Ask MediBot about tooth pain, cleaning, implants, braces, or booking...';
      if (guardrail) guardrail.textContent = 'Administrative AI Assistant • Does not offer definitive medical diagnosis';
    }
  },

  getDefaultSuggestions() {
    if (this.currentLang === 'hi') {
      return [
        '📅 अपॉइंटमेंट बुक करें',
        '🦷 दांत दर्द / कैविटी',
        '✨ दांतों की सफाई',
        '🔩 डेंटल इम्प्लांट्स',
        '😁 ब्रेसेस व अलाइनर्स',
        '💰 परामर्श शुल्क (फीस)',
        '📍 क्लिनिक का पता'
      ];
    }
    return [
      '📅 Book Appointment',
      '🦷 Tooth Pain / RCT',
      '✨ Teeth Cleaning',
      '🔩 Dental Implants',
      '😁 Braces & Aligners',
      '💰 Consultation Fees',
      '📍 Clinic Location'
    ];
  },

  open() {
    const backdrop = document.getElementById('chatModalBackdrop');
    const modal = document.getElementById('medibotLargeModal');
    const unreadDot = document.querySelector('.unread-dot');
    
    this.isOpen = true;
    if (backdrop) backdrop.classList.add('active');
    if (modal) modal.classList.add('active');
    document.body.classList.add('chat-modal-open');
    if (unreadDot) unreadDot.style.display = 'none';

    const input = document.getElementById('chatInput');
    if (input) setTimeout(() => input.focus(), 300);
    this.scrollToBottom();

    if (window.lucide) lucide.createIcons();
  },

  close() {
    const backdrop = document.getElementById('chatModalBackdrop');
    const modal = document.getElementById('medibotLargeModal');
    
    this.isOpen = false;
    if (backdrop) backdrop.classList.remove('active');
    if (modal) modal.classList.remove('active');
    document.body.classList.remove('chat-modal-open');
  },

  toggle() {
    if (this.isOpen) {
      this.close();
    } else {
      this.open();
    }
  },

  handleBackdropClick(event) {
    if (event.target === document.getElementById('chatModalBackdrop')) {
      this.close();
    }
  },

  openWithPrompt(text) {
    if (!this.isOpen) this.open();
    const input = document.getElementById('chatInput');
    if (input) {
      input.value = text;
      this.handleSend(new Event('submit'));
    }
  },

  resetChat() {
    this.history = [];
    this.bookingState = null;
    const container = document.getElementById('chatMessages');
    if (container) container.innerHTML = '';
    this.renderInitialGreeting();
  },

  renderInitialGreeting() {
    const clinicName = this.clinicInfo?.clinic?.name || 'Your Dental Clinic';
    const city = this.clinicInfo?.clinic?.city || 'Your City, India';
    
    if (this.currentLang === 'hi') {
      const greeting = `नमस्ते! 👋 मैं **मेडीबॉट (MediBot)** हूँ, **${clinicName}** (${city}) का AI डेंटल सहायक।\n\nमैं आपकी इन विषयों में मदद कर सकता हूँ:\n• 📅 **डेंटल परामर्श (अपॉइंटमेंट) बुक करना**\n• 🦷 **दांत दर्द, कैविटी, रूट कैनाल (RCT) व फिलिंग**\n• ✨ **दांतों की सफाई (Scaling) और टीथ व्हाइटनिंग**\n• 🔩 **डेंटल इम्प्लांट, कैप (क्राउन) व नए दांत**\n• 😁 **ब्रेसेस एवं इनविजिबल अलाइनर्स**\n• 💰 **परामर्श शुल्क व समय की जानकारी**\n\nआज मैं आपकी क्या सहायता कर सकता हूँ?`;
      this.appendBotMessage(greeting, false, this.getDefaultSuggestions());
    } else {
      const greeting = `Hello! 👋 I'm **MediBot**, your AI dental care assistant for **${clinicName}** (${city}).\n\nI can assist you with:\n• 📅 **Booking a dental consultation**\n• 🦷 **Tooth pain, cavities, root canal (RCT) & fillings**\n• ✨ **Teeth cleaning (scaling) & laser whitening**\n• 🔩 **Dental implants, crowns & missing teeth replacement**\n• 😁 **Braces & invisible clear aligners**\n• 💰 **Consultation fees & OPD timings**\n\nHow may I help you today?`;
      this.appendBotMessage(greeting, false, this.getDefaultSuggestions());
    }
  },

  sendSuggestion(text) {
    const input = document.getElementById('chatInput');
    if (input) {
      input.value = text;
      this.handleSend(new Event('submit'));
    }
  },

  async handleSend(event) {
    if (event) event.preventDefault();
    const input = document.getElementById('chatInput');
    const text = input.value.trim();
    if (!text) return;

    input.value = '';
    this.appendUserMessage(text);

    // Check if in-chat booking conversation state is active
    if (this.bookingState) {
      this.handleBookingStep(text);
      return;
    }

    // Check if user is starting booking
    const lower = text.toLowerCase();
    if (
      lower.startsWith('📅 book') || 
      lower === 'book appointment' || 
      lower === 'book slot' ||
      lower.includes('i want to book an appointment') ||
      lower.includes('schedule a consultation') ||
      text.includes('अपॉइंटमेंट बुक') ||
      text.includes('बुक स्लॉट') ||
      text.includes('डॉक्टर से मिलना') ||
      text.includes('दिखाना है')
    ) {
      this.startInChatBooking();
      return;
    }

    this.showTyping();

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          history: this.history,
          lang: this.currentLang,
          clinicSlug: this.clinicSlug || undefined
        })
      });

      const data = await res.json();
      this.hideTyping();

      if (res.ok) {
        this.appendBotMessage(data.reply, data.isMedicalGuardrail, data.suggestions, data.action);
        this.history.push({ role: 'user', content: text });
        this.history.push({ role: 'bot', content: data.reply });
      } else {
        const errMsg = this.currentLang === 'hi' 
          ? 'क्षमा करें, क्लिनिक डेस्क से कनेक्ट करने में समस्या आई। कृपया पुनः प्रयास करें।' 
          : 'Sorry, I encountered a brief issue connecting to the clinic desk. Please try asking again.';
        this.appendBotMessage(errMsg);
      }
    } catch (err) {
      this.hideTyping();
      const netMsg = this.currentLang === 'hi' 
        ? 'इंटरनेट कनेक्शन में त्रुटि। कृपया पुनः प्रयास करें।' 
        : 'Network connection error. Please check your internet connection or try again.';
      this.appendBotMessage(netMsg);
    }
  },

  // ==========================================
  // IN-CHAT CONVERSATIONAL BOOKING FLOW
  // ==========================================
  startInChatBooking() {
    this.bookingState = {
      step: 1,
      data: {
        date: '',
        timeSlot: '',
        patientName: '',
        phone: '',
        reason: 'Dental Consultation'
      }
    };

    const today = new Date().toISOString().split('T')[0];
    const tomorrow = new Date(Date.now() + 86400000).toISOString().split('T')[0];

    if (this.currentLang === 'hi') {
      const msg = `आइए आपके डेंटल परामर्श (अपॉइंटमेंट) को शेड्यूल करें! 🗓️\n\n**चरण 1 (4 में से)**: आप किस दिन आना पसंद करेंगे?\n• **"आज"**, **"कल"**, या कोई विशेष तारीख (उदा. **${today}**) बताएं।`;
      this.appendBotMessage(msg, false, [
        `📅 आज (${today})`,
        `📅 कल (${tomorrow})`,
        '❌ बुकिंग रद्द करें'
      ]);
    } else {
      const msg = `Let's schedule your dental consultation! 🗓️\n\n**Step 1 of 4**: Which day would you prefer to visit?\n• Reply **"Today"**, **"Tomorrow"**, or enter a specific date (e.g. **${today}**).`;
      this.appendBotMessage(msg, false, [
        `📅 Today (${today})`,
        `📅 Tomorrow (${tomorrow})`,
        '❌ Cancel Booking'
      ]);
    }
  },

  async handleBookingStep(input) {
    const text = input.trim();
    const lower = text.toLowerCase();
    const isHi = (this.currentLang === 'hi');

    if (lower.includes('cancel') || text.includes('रद्द') || text.includes('बंद')) {
      this.bookingState = null;
      const cancelMsg = isHi 
        ? 'बुकिंग रद्द कर दी गई। मैं क्लिनिक के बारे में आपकी और क्या सहायता कर सकता हूँ?' 
        : 'Booking cancelled. How else can I assist you regarding our dental services?';
      this.appendBotMessage(cancelMsg, false, this.getDefaultSuggestions());
      return;
    }

    const state = this.bookingState;

    // Step 1: Parse Date
    if (state.step === 1) {
      if (lower.includes('today') || text.includes('आज')) {
        state.data.date = new Date().toISOString().split('T')[0];
      } else if (lower.includes('tomorrow') || text.includes('कल')) {
        state.data.date = new Date(Date.now() + 86400000).toISOString().split('T')[0];
      } else {
        const match = text.match(/\d{4}-\d{2}-\d{2}/) || text.match(/\d{1,2}\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)/i);
        state.data.date = match ? match[0] : new Date().toISOString().split('T')[0];
      }

      state.step = 2;
      const msg = isHi
        ? `तारीख चुनी गई: **${state.data.date}**।\n\n**चरण 2 (4 में से)**: कृपया अपनी पसंद का समय (स्लॉट) चुनें:`
        : `Great, scheduled for **${state.data.date}**.\n\n**Step 2 of 4**: Please select your preferred consultation time slot:`;

      this.appendBotMessage(msg, false, [
        '⏰ 10:00 AM',
        '⏰ 11:30 AM',
        '⏰ 12:45 PM',
        '⏰ 05:00 PM',
        '⏰ 06:15 PM',
        '⏰ 07:30 PM'
      ]);
      return;
    }

    // Step 2: Parse Time Slot
    if (state.step === 2) {
      const cleanSlot = text.replace(/[⏰📅]/g, '').trim();
      state.data.timeSlot = cleanSlot || '10:00 AM';

      state.step = 3;
      const msg = isHi
        ? `समय चुना गया: **${state.data.timeSlot}**।\n\n**चरण 3 (4 में से)**: कृपया **मरीज का पूरा नाम** और **फोन नंबर** बताएं (उदा. *Demo Patient, +91 XXXXX XXXXX*):`
        : `Slot selected: **${state.data.timeSlot}**.\n\n**Step 3 of 4**: Please provide the **Patient's Name** and **Phone Number** (e.g. *Demo Patient, +91 XXXXX XXXXX*):`;

      this.appendBotMessage(msg, false, [
        isHi ? '❌ बुकिंग रद्द करें' : '❌ Cancel Booking'
      ]);
      return;
    }

    // Step 3: Parse Patient Name & Phone
    if (state.step === 3) {
      const parts = text.split(/,|\band\b|-|और/);
      let name = text;
      let phone = '+91 XXXXX XXXXX';

      const phoneMatch = text.match(/(\+?\d[\d\s-()]{7,15}\d)/);
      if (phoneMatch) {
        phone = phoneMatch[0].trim();
        name = text.replace(phoneMatch[0], '').replace(/[,]/g, '').trim();
      }

      state.data.patientName = name || (isHi ? 'डेमो मरीज' : 'Demo Patient');
      state.data.phone = phone;

      state.step = 4;
      const msg = isHi
        ? `धन्यवाद, **${state.data.patientName}**!\n\n**चरण 4 (4 में से)**: परामर्श का मुख्य विषय क्या है?`
        : `Thank you, **${state.data.patientName}**!\n\n**Step 4 of 4**: What is the primary concern for your dental visit?`;

      this.appendBotMessage(msg, false, [
        isHi ? '🦷 दांत दर्द / रूट कैनाल' : '🦷 Tooth Pain / Root Canal',
        isHi ? '✨ दांतों की सफाई व पॉलिश' : '✨ Teeth Cleaning & Polish',
        isHi ? '🔩 डेंटल इम्प्लांट्स' : '🔩 Dental Implants',
        isHi ? '😁 ब्रेसेस व अलाइनर्स' : '😁 Braces & Aligners'
      ]);
      return;
    }

    // Step 4: Finalize & Book via API
    if (state.step === 4) {
      state.data.reason = text;
      state.data.source = 'MediBot AI Assistant';

      this.showTyping();

      try {
        const res = await fetch('/api/appointments', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...state.data, clinicSlug: this.clinicSlug || undefined })
        });

        const data = await res.json();
        this.hideTyping();

        if (res.ok && data.success) {
          const apt = data.appointment;
          const confirmTitle = isHi ? 'अपॉइंटमेंट सफलतापूर्वक बुक हुआ!' : 'Appointment Confirmed!';
          const feeText = this.clinicInfo?.fees?.generalFormatted || 'Set Your Price';
          const payClinicText = isHi ? '(क्लिनिक पर भुगतान)' : '(Pay at clinic)';
          const smsText = isHi 
            ? `पुष्टिकरण SMS & WhatsApp संदेश मरीज के नंबर पर भेज दिया गया है` 
            : `Confirmation text & WhatsApp reminder sent to registered number`;

          const confirmCard = `
            <div class="chat-confirmation-card">
              <div class="confirm-head">
                <i data-lucide="check-circle" class="text-teal"></i>
                <strong>${confirmTitle}</strong>
              </div>
              <div class="confirm-body">
                <div><span>${isHi ? 'बुकिंग ID:' : 'Booking ID:'}</span> <strong class="text-cyan">${apt.id}</strong></div>
                <div><span>${isHi ? 'मरीज:' : 'Patient:'}</span> <strong>${apt.patientName}</strong></div>
                <div><span>${isHi ? 'तारीख व समय:' : 'Date & Time:'}</span> <strong>${apt.date} at ${apt.timeSlot}</strong></div>
                <div><span>${isHi ? 'क्लिनिक:' : 'Clinic:'}</span> <strong>${this.clinicInfo?.clinic?.name || 'Your Dental Clinic'}</strong></div>
                <div><span>${isHi ? 'परामर्श शुल्क:' : 'Consultation Fee:'}</span> <strong>${feeText}</strong> ${payClinicText}</div>
              </div>
              <div class="confirm-foot">
                <small>${smsText}</small>
              </div>
            </div>
          `;

          const followUpChips = isHi ? [
            '📍 क्लिनिक का पता',
            '⏰ क्लिनिक का समय',
            '💰 फीस व फॉलो-अप नीति',
            '📅 दूसरा स्लॉट बुक करें'
          ] : [
            '📍 Clinic Directions',
            '⏰ OPD Timings',
            '💰 Fee Structure',
            '📅 Book Another Slot'
          ];

          this.appendBotHtmlMessage(confirmCard, followUpChips);
          this.bookingState = null;
        } else {
          const failMsg = isHi
            ? `बुकिंग पूरी नहीं हो सकी: ${data.error || 'सर्वर त्रुटि'}। कृपया पुनः प्रयास करें।`
            : `Could not finalize booking: ${data.error || 'Server error'}. Please try again or use the main booking form.`;
          this.appendBotMessage(failMsg);
          this.bookingState = null;
        }
      } catch (err) {
        this.hideTyping();
        const failConn = isHi
          ? 'सर्वर से कनेक्ट करने में विफल। कृपया मुख्य फॉर्म से बुक करें।'
          : 'Failed to connect to the booking server. Please try using the main booking form on the landing page.';
        this.appendBotMessage(failConn);
        this.bookingState = null;
      }
    }
  },

  // ==========================================
  // DOM RENDERING HELPERS
  // ==========================================
  appendUserMessage(text) {
    const container = document.getElementById('chatMessages');
    if (!container) return;

    const bubble = document.createElement('div');
    bubble.className = 'chat-bubble user';
    bubble.innerHTML = `
      <div class="bubble-avatar"><i data-lucide="user" class="icon-xs"></i></div>
      <div class="bubble-content">${this.escapeHtml(text)}</div>
    `;
    container.appendChild(bubble);
    this.scrollToBottom();
    if (window.lucide) lucide.createIcons();
  },

  appendBotMessage(text, isGuardrail = false, suggestions = [], action = null) {
    const container = document.getElementById('chatMessages');
    if (!container) return;

    const formattedText = this.formatMarkdown(text);
    const bubble = document.createElement('div');
    bubble.className = `chat-bubble bot ${isGuardrail ? 'bubble-guardrail' : ''}`;
    
    let actionBtnHtml = '';
    const isHi = (this.currentLang === 'hi');
    const bookBtnLabel = isHi ? '📅 डेंटल अपॉइंटमेंट बुक करें' : '📅 Book Dental Consultation';
    const slotBtnLabel = isHi ? '📅 चैट में तारीख व समय चुनें' : '📅 Select Date & Slot in Chat';

    if (isGuardrail || action === 'offer_booking') {
      actionBtnHtml = `
        <div class="chat-action-strip mt-3">
          <button class="btn btn-primary btn-sm btn-block" onclick="MediBotChat.startInChatBooking()">
            <i data-lucide="calendar"></i> ${bookBtnLabel}
          </button>
        </div>
      `;
    } else if (action === 'show_booking_modal') {
      actionBtnHtml = `
        <div class="chat-action-strip mt-3">
          <button class="btn btn-primary btn-sm btn-block" onclick="MediBotChat.startInChatBooking()">
            <i data-lucide="calendar-plus"></i> ${slotBtnLabel}
          </button>
        </div>
      `;
    }

    bubble.innerHTML = `
      <div class="bubble-avatar"><i data-lucide="bot" class="icon-xs"></i></div>
      <div class="bubble-content">
        ${formattedText}
        ${actionBtnHtml}
      </div>
    `;
    container.appendChild(bubble);
    this.updateSuggestions(suggestions);
    this.scrollToBottom();
    if (window.lucide) lucide.createIcons();
  },

  appendBotHtmlMessage(htmlContent, suggestions = []) {
    const container = document.getElementById('chatMessages');
    if (!container) return;

    const bubble = document.createElement('div');
    bubble.className = 'chat-bubble bot';
    bubble.innerHTML = `
      <div class="bubble-avatar"><i data-lucide="bot" class="icon-xs"></i></div>
      <div class="bubble-content">${htmlContent}</div>
    `;
    container.appendChild(bubble);
    this.updateSuggestions(suggestions);
    this.scrollToBottom();
    if (window.lucide) lucide.createIcons();
  },

  updateSuggestions(suggestions) {
    const carousel = document.getElementById('chatSuggestions');
    if (!carousel || !suggestions || suggestions.length === 0) return;

    carousel.innerHTML = suggestions.map(s => `
      <button type="button" class="chip-btn" onclick="MediBotChat.sendSuggestion('${this.escapeHtml(s)}')">${s}</button>
    `).join('');
  },

  showTyping() {
    const container = document.getElementById('chatMessages');
    if (!container) return;
    this.hideTyping();

    const indicator = document.createElement('div');
    indicator.id = 'chatTypingIndicator';
    indicator.className = 'chat-bubble bot';
    indicator.innerHTML = `
      <div class="bubble-avatar"><i data-lucide="bot" class="icon-xs"></i></div>
      <div class="typing-indicator">
        <span class="typing-dot"></span>
        <span class="typing-dot"></span>
        <span class="typing-dot"></span>
      </div>
    `;
    container.appendChild(indicator);
    this.scrollToBottom();
    if (window.lucide) lucide.createIcons();
  },

  hideTyping() {
    const el = document.getElementById('chatTypingIndicator');
    if (el) el.remove();
  },

  scrollToBottom() {
    const container = document.getElementById('chatMessages');
    if (container) {
      container.scrollTop = container.scrollHeight;
    }
  },

  formatMarkdown(text) {
    if (!text) return '';
    return text
      .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
      .replace(/\*(.*?)\*/g, '<em>$1</em>')
      .replace(/• (.*?)(?=\n|$)/g, '<li>$1</li>')
      .replace(/\n\n/g, '<br><br>')
      .replace(/\n/g, '<br>');
  },

  escapeHtml(str) {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }
};

// Backwards compatibility alias
const PillChat = MediBotChat;

document.addEventListener('DOMContentLoaded', () => {
  MediBotChat.init();
});
