/**
 * CHAT.JS - "MediBot" AI Dental Care Assistant Client Logic (Bilingual: English & Hindi)
 * Generic Dental Clinic SaaS Product Presentation
 */

const MediBotChat = {
  isOpen: false,
  currentLang: 'en', // 'en' | 'hi'
  history: [],
  greetingRendered: false,
  bookingState: null, // Used for multi-step interactive in-chat booking
  clinicInfo: null,
  clinicSlug: null,

  init() {
    this.clinicSlug = this.resolveClinicSlug();
    this.currentLang = sessionStorage.getItem('medibot_chat_lang') || 'en';
    this.updateLangToggleUI();
    this.fetchClinicInfo(true);
    this.renderInitialGreeting();
    this.initKeyboardListeners();
    window.addEventListener('focus', () => this.fetchClinicInfo(true));
  },

  resolveClinicSlug() {
    const querySlug = new URLSearchParams(window.location.search).get('clinic');
    const pathMatch = window.location.pathname.match(/^\/clinic\/([a-z0-9-]+)\/?$/i);
    return querySlug || pathMatch?.[1]?.toLowerCase() || null;
  },

  getLocalDateString(date = new Date()) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  },

  getLocalTomorrowDateString() {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    return this.getLocalDateString(tomorrow);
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
        if (refreshGreeting && this.history.length === 0 && !this.bookingState) this.renderInitialGreeting(true);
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
        ? '🇮🇳 भाषा **हिंदी** में बदल दी गई है। मैं क्लिनिक की प्रकाशित जानकारी और अपॉइंटमेंट अनुरोध में मदद कर सकता हूँ।'
        : '🌐 Language switched to **English**. I can help with published clinic information and appointment requests.';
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
      if (input) input.placeholder = 'क्लिनिक की जानकारी या अपॉइंटमेंट अनुरोध के बारे में पूछें...';
      if (guardrail) guardrail.textContent = 'क्लिनिक जानकारी और अपॉइंटमेंट • चिकित्सीय सलाह नहीं';
    } else {
      if (input) input.placeholder = 'Ask about clinic information or appointment requests...';
      if (guardrail) guardrail.textContent = 'Clinic information and appointment requests • Not medical advice';
    }
  },

  getDefaultSuggestions() {
    if (this.currentLang === 'hi') {
      return [
        '📅 अपॉइंटमेंट बुक करें',
        '💰 परामर्श शुल्क (फीस)',
        '⏰ क्लिनिक का समय',
        '📍 क्लिनिक संपर्क जानकारी'
      ];
    }
    return [
      '📅 Book Appointment',
      '💰 Consultation Fees',
      '⏰ Clinic Hours',
      '📍 Clinic Contact Details'
    ];
  },

  open() {
    const backdrop = document.getElementById('chatModalBackdrop');
    const modal = document.getElementById('medibotLargeModal');
    const unreadDot = document.querySelector('.unread-dot');
    
    this.isOpen = true;
    // Save scroll position before locking body (iOS scroll-lock pattern)
    this._savedScrollY = window.scrollY;
    if (backdrop) backdrop.classList.add('active');
    if (modal) modal.classList.add('active');
    document.body.classList.add('chat-modal-open');
    document.body.style.top = `-${this._savedScrollY}px`;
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
    // Restore scroll position after removing body lock
    document.body.style.top = '';
    window.scrollTo(0, this._savedScrollY || 0);
    if (typeof App !== 'undefined') App.updateChatLauncherVisibility();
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
    this.greetingRendered = false;
    this.bookingState = null;
    const container = document.getElementById('chatMessages');
    if (container) container.replaceChildren();
    this.renderInitialGreeting();
  },

  renderInitialGreeting(replaceExisting = false) {
    if (this.greetingRendered && !replaceExisting) return;
    if (replaceExisting) document.getElementById('chatMessages')?.replaceChildren();
    this.greetingRendered = true;
    const rawClinicName = this.clinicInfo?.clinic?.name;
    const clinicName = typeof rawClinicName === 'string' && !/^your\b/i.test(rawClinicName.trim())
      ? rawClinicName.trim()
      : (this.currentLang === 'hi' ? 'क्लिनिक' : 'the clinic');

    if (this.currentLang === 'hi') {
      const greeting = `नमस्ते! 👋 मैं **MediBot** हूँ, **${clinicName}** का क्लिनिक सहायक।\n\nमैं क्लिनिक की प्रकाशित जानकारी और अपॉइंटमेंट अनुरोध में मदद कर सकता हूँ। मैं लक्षणों का निदान या दवा/उपचार की सलाह नहीं दे सकता।`;
      this.appendBotMessage(greeting, false, this.getDefaultSuggestions(), null, false);
    } else {
      const greeting = `Hello! 👋 I'm **MediBot**, the clinic assistant for **${clinicName}**.\n\nI can help with published clinic information and appointment requests. I can’t diagnose symptoms or recommend medicines or treatment.`;
      this.appendBotMessage(greeting, false, this.getDefaultSuggestions(), null, false);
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
      lower.includes('preferred date and time') ||
      lower.includes('pick date and time') ||
      text.includes('अपॉइंटमेंट बुक') ||
      text.includes('बुक स्लॉट') ||
      text.includes('तारीख और समय चुनें') ||
      text.includes('डॉक्टर से मिलना') ||
      text.includes('दिखाना है')
    ) {
      this.startInChatBooking();
      return;
    }

    const conversationHistory = this.history.slice(-12);
    this.recordHistory('user', text);
    this.showTyping();

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          history: conversationHistory,
          lang: this.currentLang,
          clinicSlug: this.clinicSlug || undefined
        })
      });

      const data = await res.json();
      this.hideTyping();

      if (res.ok) {
        this.appendBotMessage(data.reply, data.isMedicalGuardrail, data.suggestions, data.action);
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
    this.history = [];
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

    const today = this.getLocalDateString();
    const tomorrow = this.getLocalTomorrowDateString();

    if (this.currentLang === 'hi') {
      const msg = `आइए अपॉइंटमेंट अनुरोध शुरू करें! 🗓️\n\n**चरण 1 (4 में से)**: आप किस दिन आना पसंद करेंगे?\n• **"आज"**, **"कल"**, या कोई विशेष तारीख (उदा. **${today}**) बताएं।`;
      this.appendBotMessage(msg, false, [
        `📅 आज (${today})`,
        `📅 कल (${tomorrow})`,
        '❌ बुकिंग रद्द करें'
      ]);
    } else {
      const msg = `Let's start an appointment request! 🗓️\n\n**Step 1 of 4**: Which day would you prefer to visit?\n• Reply **"Today"**, **"Tomorrow"**, or enter a specific date (e.g. **${today}**).`;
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
        const match = text.match(/^\d{4}-\d{2}-\d{2}$/);
        const parsedDate = match ? new Date(`${match[0]}T00:00:00.000Z`) : null;
        if (!match || Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== match[0]) {
          const prompt = isHi
            ? 'कृपया तारीख **YYYY-MM-DD** प्रारूप में दर्ज करें, या **आज** / **कल** चुनें।'
            : 'Please enter a valid date in **YYYY-MM-DD** format, or choose **Today** or **Tomorrow**.';
          this.appendBotMessage(prompt, false, [
            `📅 ${isHi ? 'आज' : 'Today'} (${this.getLocalDateString()})`,
            `📅 ${isHi ? 'कल' : 'Tomorrow'} (${this.getLocalTomorrowDateString()})`,
            isHi ? '❌ बुकिंग रद्द करें' : '❌ Cancel Booking'
          ]);
          return;
        }
        state.data.date = match[0];
      }

      state.step = 2;
      const msg = isHi
        ? `पसंदीदा तारीख नोट की गई: **${state.data.date}**।\n\n**चरण 2 (4 में से)**: कृपया अपनी पसंद का समय चुनें:`
        : `Thanks, I noted **${state.data.date}** as your preferred date.\n\n**Step 2 of 4**: Please select your preferred consultation time:`;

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
        ? `पसंदीदा समय नोट किया गया: **${state.data.timeSlot}**।\n\n**चरण 3 (4 में से)**: कृपया **मरीज का पूरा नाम** और **फोन नंबर** बताएं।`
        : `Thanks, I noted **${state.data.timeSlot}** as your preferred time.\n\n**Step 3 of 4**: Please provide the **patient's full name** and **phone number**.`;

      this.appendBotMessage(msg, false, [
        isHi ? '❌ बुकिंग रद्द करें' : '❌ Cancel Booking'
      ]);
      return;
    }

    // Step 3: Parse Patient Name & Phone
    if (state.step === 3) {
      const phoneMatch = text.match(/\+?\d[\d\s()-]{6,30}/);
      const phone = phoneMatch ? phoneMatch[0].trim() : '';
      const phoneDigits = phone.replace(/\D/g, '');
      const name = phoneMatch
        ? `${text.slice(0, phoneMatch.index)} ${text.slice(phoneMatch.index + phoneMatch[0].length)}`.replace(/^[\s,;-]+|[\s,;-]+$/g, '').trim()
        : '';
      if (phoneDigits.length < 7 || phoneDigits.length > 32 || !name || name.length > 160) {
        const prompt = isHi
          ? 'कृपया अपना पूरा नाम और वैध फोन नंबर दोनों दें, उदाहरण: *Alex Sample, +1 555 010 1234*।'
          : 'Please provide both your full name and a valid phone number, for example: *Alex Sample, +1 555 010 1234*.';
        this.appendBotMessage(prompt);
        return;
      }

      state.data.patientName = name;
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
          const confirmTitle = isHi ? 'अनुरोध प्राप्त हुआ' : 'Request received';
          const confirmationText = isHi
            ? 'आपका अनुरोध क्लिनिक को भेज दिया गया है। क्लिनिक उपलब्धता की पुष्टि के लिए आपसे संपर्क करेगा।'
            : 'Your request was sent to the clinic. The clinic will contact you to confirm availability.';

          const confirmCard = `
            <div class="chat-confirmation-card">
              <div class="confirm-head">
                <i data-lucide="check-circle" class="text-teal"></i>
                <strong>${confirmTitle}</strong>
              </div>
              <div class="confirm-body">
                <div><span>${isHi ? 'अनुरोध ID:' : 'Request ID:'}</span> <strong class="text-cyan">${SafeRender.escapeHtml(apt.id)}</strong></div>
                <div><span>${isHi ? 'मरीज:' : 'Patient:'}</span> <strong>${SafeRender.escapeHtml(apt.patientName)}</strong></div>
                <div><span>${isHi ? 'पसंदीदा तारीख व समय:' : 'Requested date & time:'}</span> <strong>${SafeRender.escapeHtml(apt.date)} at ${SafeRender.escapeHtml(apt.timeSlot)}</strong></div>
                <div><span>${isHi ? 'क्लिनिक:' : 'Clinic:'}</span> <strong>${SafeRender.escapeHtml(this.clinicInfo?.clinic?.name || 'Your Dental Clinic')}</strong></div>
              </div>
              <div class="confirm-foot">
                <small>${confirmationText}</small>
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

  appendBotMessage(text, isGuardrail = false, suggestions = [], action = null, recordHistory = true) {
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
    if (recordHistory && !this.bookingState) this.recordHistory('bot', text);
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
    this.recordHistory('bot', 'Appointment request submitted. Availability is pending clinic confirmation.');
    this.updateSuggestions(suggestions);
    this.scrollToBottom();
    if (window.lucide) lucide.createIcons();
  },

  updateSuggestions(suggestions) {
    const carousel = document.getElementById('chatSuggestions');
    if (!carousel) return;
    carousel.replaceChildren();
    if (!Array.isArray(suggestions)) return;
    suggestions.forEach((suggestion) => {
      const label = String(suggestion);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'chip-btn';
      button.textContent = label;
      button.addEventListener('click', () => this.sendSuggestion(label));
      carousel.appendChild(button);
    });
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

  recordHistory(role, content) {
    this.history.push({ role, content: String(content).slice(0, 1000) });
    if (this.history.length > 20) this.history.splice(0, this.history.length - 20);
  },

  scrollToBottom() {
    const container = document.getElementById('chatMessages');
    if (container) {
      container.scrollTop = container.scrollHeight;
    }
  },

  formatMarkdown(text) {
    return SafeRender.formatMarkdown(text);
  },

  escapeHtml(str) {
    return SafeRender.escapeHtml(str);
  }
};

// Backwards compatibility alias
const PillChat = MediBotChat;

document.addEventListener('DOMContentLoaded', () => {
  MediBotChat.init();
});
