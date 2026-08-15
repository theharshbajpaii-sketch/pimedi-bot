/**
 * CHAT.JS - "Pill" AI Clinic Concierge Chatbot Client Logic (Bilingual: English & Hindi)
 */

const PillChat = {
  isOpen: false,
  currentLang: 'en', // 'en' | 'hi'
  history: [],
  bookingState: null, // Used for multi-step interactive in-chat booking
  clinicInfo: null,

  init() {
    // Restore user language preference from session
    this.currentLang = sessionStorage.getItem('pill_chat_lang') || 'en';
    this.updateLangToggleUI();
    this.fetchClinicInfo();
    this.renderInitialGreeting();
  },

  async fetchClinicInfo() {
    try {
      const res = await fetch('/api/clinic');
      if (res.ok) {
        this.clinicInfo = await res.json();
      }
    } catch (e) {
      console.warn('Failed to load clinic info for Pill bot:', e);
    }
  },

  // Set Language (English vs Hindi)
  setLanguage(lang) {
    if (this.currentLang === lang) return;
    this.currentLang = lang;
    sessionStorage.setItem('pill_chat_lang', lang);
    this.updateLangToggleUI();

    // If chat has only initial greeting (or empty), restart greeting in new language
    if (this.history.length === 0) {
      this.resetChat();
    } else {
      // Append a helpful system message informing of language change
      const notice = lang === 'hi' 
        ? '🇮🇳 भाषा बदलकर **हिंदी** कर दी गई है। अब आप हिंदी में पूछ सकते हैं।' 
        : '🌐 Language switched to **English**. You can now chat in English.';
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

    // Update Input Placeholder & Guardrail Banner
    const input = document.getElementById('chatInput');
    const guardrail = document.getElementById('chatGuardrailText');
    if (this.currentLang === 'hi') {
      if (input) input.placeholder = 'डॉक्टर, फीस, समय या अपॉइंटमेंट के बारे में पूछें...';
      if (guardrail) guardrail.textContent = 'प्रशासनिक AI सहायक • चिकित्सीय सलाह या दवाइयाँ नहीं देता';
    } else {
      if (input) input.placeholder = 'Ask Pill about fees, timings, or booking...';
      if (guardrail) guardrail.textContent = 'Administrative AI Assistant • Does not offer medical diagnosis';
    }
  },

  getDefaultSuggestions() {
    if (this.currentLang === 'hi') {
      return [
        '📅 अपॉइंटमेंट बुक करें',
        '💰 परामर्श शुल्क (फीस)',
        '⏰ क्लिनिक का समय',
        '📍 क्लिनिक का पता',
        '👩‍⚕️ डॉक्टर की जानकारी'
      ];
    }
    return [
      '📅 Book Appointment',
      '💰 Consultation Fees',
      '⏰ Clinic Timings',
      '📍 Location & Directions',
      '👩‍⚕️ Doctor Profile'
    ];
  },

  toggle() {
    const windowEl = document.getElementById('pillChatWindow');
    const unreadDot = document.querySelector('.unread-dot');
    
    this.isOpen = !this.isOpen;
    if (windowEl) {
      windowEl.classList.toggle('active', this.isOpen);
      if (this.isOpen) {
        if (unreadDot) unreadDot.style.display = 'none';
        const input = document.getElementById('chatInput');
        if (input) setTimeout(() => input.focus(), 300);
      }
    }
  },

  openWithPrompt(text) {
    if (!this.isOpen) this.toggle();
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
    const docName = this.clinicInfo?.doctor?.name || 'Dr. Sarah Mitchell, MD';
    const clinicName = this.clinicInfo?.clinic?.name || 'Maple Grove Family Medicine';
    
    if (this.currentLang === 'hi') {
      const greeting = `नमस्ते! 👋 मैं **पिल (Pill)** हूँ, **${clinicName}** का AI सहायक।\n\nमैं आपकी इन चीज़ों में मदद कर सकता हूँ:\n• 📅 ${docName} के साथ **अपॉइंटमेंट बुक करना**\n• 💰 **परामर्श शुल्क और छूट की जानकारी**\n• ⏰ **क्लिनिक का समय और दिन**\n• 📍 **स्थान, पता और पार्किंग**\n• 🛡️ **स्वीकृत स्वास्थ्य बीमा (इंश्योरेंस)**\n\nआज मैं आपकी क्या सहायता कर सकता हूँ?`;
      this.appendBotMessage(greeting, false, this.getDefaultSuggestions());
    } else {
      const greeting = `Hello! 👋 I'm **Pill**, your AI concierge for **${clinicName}**.\n\nI can help you with:\n• 📅 **Booking an appointment** with ${docName}\n• 💰 **Consultation fees & discounts**\n• ⏰ **Office operating hours**\n• 📍 **Location, directions & parking**\n• 🛡️ **Health insurance coverage**\n\nHow may I assist you today?`;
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

    // Clear input
    input.value = '';

    // Append user message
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
      text.includes('अपॉइंटमेंट बुक') ||
      text.includes('बुक स्लॉट') ||
      text.includes('डॉक्टर से मिलना') ||
      text.includes('दिखाना है')
    ) {
      this.startInChatBooking();
      return;
    }

    // Show Typing Indicator
    this.showTyping();

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          history: this.history,
          lang: this.currentLang
        })
      });

      const data = await res.json();
      this.hideTyping();

      if (res.ok) {
        this.appendBotMessage(data.reply, data.isMedicalGuardrail, data.suggestions, data.action);
        
        // Update history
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
        ? 'इंटरनेट कनेक्शन में त्रुटि। कृपया सीधे हमारे रिसेप्शन पर कॉल करें।' 
        : 'Network connection error. Please verify your internet or call our reception directly.';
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
        reason: 'Consultation'
      }
    };

    const docName = this.clinicInfo?.doctor?.name || 'Dr. Sarah Mitchell, MD';
    const today = new Date().toISOString().split('T')[0];
    const tomorrow = new Date(Date.now() + 86400000).toISOString().split('T')[0];

    if (this.currentLang === 'hi') {
      const msg = `आइए **${docName}** के साथ आपका अपॉइंटमेंट तय करें! 🗓️\n\n**चरण 1 (4 में से)**: आप किस दिन आना पसंद करेंगे?\n• **"आज"**, **"कल"**, या तारीख (उदा. **YYYY-MM-DD**) बताएं।`;
      this.appendBotMessage(msg, false, [
        `📅 आज (${today})`,
        `📅 कल (${tomorrow})`,
        '❌ बुकिंग रद्द करें'
      ]);
    } else {
      const msg = `Let's get your appointment scheduled with **${docName}**! 🗓️\n\n**Step 1 of 4**: Which day would you prefer to visit?\n• Reply **"Today"**, **"Tomorrow"**, or provide a specific date (e.g. **YYYY-MM-DD**).`;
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
        ? 'बुकिंग रद्द कर दी गई। मैं क्लिनिक के बारे में आपकी और क्या मदद कर सकता हूँ?' 
        : 'Booking cancelled. How else can I assist you with the clinic?';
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
        '⏰ 09:00 AM',
        '⏰ 10:30 AM',
        '⏰ 11:30 AM',
        '⏰ 01:30 PM',
        '⏰ 02:45 PM',
        '⏰ 04:00 PM'
      ]);
      return;
    }

    // Step 2: Parse Time Slot
    if (state.step === 2) {
      const cleanSlot = text.replace(/[⏰📅]/g, '').trim();
      state.data.timeSlot = cleanSlot || '09:00 AM';

      state.step = 3;
      const msg = isHi
        ? `समय चुना गया: **${state.data.timeSlot}**।\n\n**चरण 3 (4 में से)**: कृपया **मरीज का पूरा नाम** और **फोन नंबर** बताएं (उदा. *Emily Carter, +1 555 234 5678*):`
        : `Slot selected: **${state.data.timeSlot}**.\n\n**Step 3 of 4**: Please provide the **Patient's Full Name** and **Phone Number** (e.g. *Emily Carter, (555) 234-5678*):`;

      this.appendBotMessage(msg, false, [
        isHi ? '❌ बुकिंग रद्द करें' : '❌ Cancel Booking'
      ]);
      return;
    }

    // Step 3: Parse Patient Name & Phone
    if (state.step === 3) {
      const parts = text.split(/,|\band\b|-|और/);
      let name = text;
      let phone = '+1 (555) 000-0000';

      const phoneMatch = text.match(/(\+?\d[\d\s-()]{7,15}\d)/);
      if (phoneMatch) {
        phone = phoneMatch[0].trim();
        name = text.replace(phoneMatch[0], '').replace(/[,]/g, '').trim();
      }

      state.data.patientName = name || (isHi ? 'मरीज' : 'Patient');
      state.data.phone = phone;

      state.step = 4;
      const msg = isHi
        ? `धन्यवाद, **${state.data.patientName}** जी!\n\n**चरण 4 (4 में से)**: परामर्श का मुख्य कारण क्या है? (उदा. *नियमित स्वास्थ्य जांच, बीपी चेक, मौसमी लक्षण*)`
        : `Thank you, **${state.data.patientName}**!\n\n**Step 4 of 4**: What is the primary reason for your visit? (e.g. *Annual wellness exam, Blood pressure review, Seasonal viral symptoms*)`;

      this.appendBotMessage(msg, false, [
        isHi ? 'नियमित स्वास्थ्य जांच' : 'Annual Wellness Exam',
        isHi ? 'ब्लड प्रेशर / शुगर चेक' : 'Blood Pressure / Sugar Review',
        isHi ? 'वायरल / मौसमी लक्षण' : 'Acute Illness / Symptoms'
      ]);
      return;
    }

    // Step 4: Finalize & Book via API
    if (state.step === 4) {
      state.data.reason = text;
      state.data.source = 'Pill AI Chatbot';

      this.showTyping();

      try {
        const res = await fetch('/api/appointments', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(state.data)
        });

        const data = await res.json();
        this.hideTyping();

        if (res.ok && data.success) {
          const apt = data.appointment;
          const confirmTitle = isHi ? 'अपॉइंटमेंट सफलतापूर्वक बुक हुआ!' : 'Appointment Confirmed!';
          const feeText = this.clinicInfo?.fees?.generalFormatted || '$95';
          const payClinicText = isHi ? '(क्लिनिक पर भुगतान / को-पे)' : '(Pay at clinic / Co-pay)';
          const smsText = isHi 
            ? `पुष्टिकरण SMS ${apt.phone} पर भेज दिया गया है` 
            : `Confirmation text & email sent to ${apt.phone}`;

          const confirmCard = `
            <div class="chat-confirmation-card">
              <div class="confirm-head">
                <i data-lucide="check-circle" class="text-teal"></i>
                <strong>${confirmTitle}</strong>
              </div>
              <div class="confirm-body">
                <div><span>${isHi ? 'बुकिंग ID:' : 'Booking ID:'}</span> <strong class="text-cyan">${apt.id}</strong></div>
                <div><span>${isHi ? 'मरीज का नाम:' : 'Patient:'}</span> <strong>${apt.patientName}</strong></div>
                <div><span>${isHi ? 'तारीख व समय:' : 'Date & Time:'}</span> <strong>${apt.date} at ${apt.timeSlot}</strong></div>
                <div><span>${isHi ? 'डॉक्टर:' : 'Provider:'}</span> <strong>${this.clinicInfo?.doctor?.name || 'Dr. Sarah Mitchell, MD'}</strong></div>
                <div><span>${isHi ? 'अनुमानित शुल्क:' : 'Visit Fee:'}</span> <strong>${feeText}</strong> ${payClinicText}</div>
              </div>
              <div class="confirm-foot">
                <small>${smsText}</small>
              </div>
            </div>
          `;

          const followUpChips = isHi ? [
            '📍 क्लिनिक का पता और दिशा',
            '⏰ क्लिनिक का समय',
            '💰 फीस का विवरण',
            '📅 दूसरा स्लॉट बुक करें'
          ] : [
            '📍 Clinic Directions',
            '⏰ Clinic Timings',
            '💰 Fee Breakdown',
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
    const bookBtnLabel = isHi ? '📅 डॉक्टर के साथ अपॉइंटमेंट बुक करें' : '📅 Book In-Person Appointment';
    const slotBtnLabel = isHi ? '📅 चैट में तारीख व समय चुनें' : '📅 Select Date & Slot in Chat';

    if (isGuardrail || action === 'offer_booking') {
      actionBtnHtml = `
        <div class="chat-action-strip mt-3">
          <button class="btn btn-primary btn-sm btn-block" onclick="PillChat.startInChatBooking()">
            <i data-lucide="calendar"></i> ${bookBtnLabel}
          </button>
        </div>
      `;
    } else if (action === 'show_booking_modal') {
      actionBtnHtml = `
        <div class="chat-action-strip mt-3">
          <button class="btn btn-primary btn-sm btn-block" onclick="PillChat.startInChatBooking()">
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
      <button type="button" class="chip-btn" onclick="PillChat.sendSuggestion('${this.escapeHtml(s)}')">${s}</button>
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

document.addEventListener('DOMContentLoaded', () => {
  PillChat.init();
});
