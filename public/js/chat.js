/**
 * CHAT.JS - "Pill" AI Clinic Concierge Chatbot Client Logic
 */

const PillChat = {
  isOpen: false,
  history: [],
  bookingState: null, // Used for multi-step interactive in-chat booking
  clinicInfo: null,

  init() {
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
    const docName = this.clinicInfo?.doctor?.name || 'Dr. Aditi Sharma';
    const clinicName = this.clinicInfo?.clinic?.name || 'Wellness Family Clinic';
    
    const greeting = `Hello! 👋 I'm **Pill**, your AI concierge for **${clinicName}**.\n\nI can help you with:\n• 📅 **Booking an appointment** with ${docName}\n• 💰 **Consultation fees & discounts**\n• ⏰ **Clinic operating hours**\n• 📍 **Location, directions & parking**\n• 🛡️ **Health insurance coverage**\n\nHow may I assist you today?`;
    
    this.appendBotMessage(greeting, false, [
      '📅 Book Appointment',
      '💰 Consultation Fees',
      '⏰ Clinic Timings',
      '📍 Location & Directions',
      '👩‍⚕️ Doctor Profile'
    ]);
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
      lower.includes('i want to book an appointment')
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
          history: this.history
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
        this.appendBotMessage('Sorry, I encountered a brief issue connecting to the clinic desk. Please try asking again.');
      }
    } catch (err) {
      this.hideTyping();
      this.appendBotMessage('Network connection error. Please verify your internet or call our reception directly.');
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

    const docName = this.clinicInfo?.doctor?.name || 'Dr. Aditi Sharma';
    const msg = `Let's get your appointment scheduled with **${docName}**! 🗓️\n\n**Step 1 of 4**: Which day would you prefer to visit?\n• Reply **"Today"**, **"Tomorrow"**, or provide a specific date (e.g. **YYYY-MM-DD**).`;
    
    const today = new Date().toISOString().split('T')[0];
    const tomorrow = new Date(Date.now() + 86400000).toISOString().split('T')[0];

    this.appendBotMessage(msg, false, [
      `📅 Today (${today})`,
      `📅 Tomorrow (${tomorrow})`,
      '❌ Cancel Booking'
    ]);
  },

  async handleBookingStep(input) {
    const text = input.trim();
    const lower = text.toLowerCase();

    if (lower.includes('cancel')) {
      this.bookingState = null;
      this.appendBotMessage('Booking cancelled. How else can I assist you with the clinic?', false, [
        '📅 Book Appointment',
        '💰 Consultation Fees',
        '⏰ Timings'
      ]);
      return;
    }

    const state = this.bookingState;

    // Step 1: Parse Date
    if (state.step === 1) {
      if (lower.includes('today')) {
        state.data.date = new Date().toISOString().split('T')[0];
      } else if (lower.includes('tomorrow')) {
        state.data.date = new Date(Date.now() + 86400000).toISOString().split('T')[0];
      } else {
        // Simple date extraction or fallback to string
        const match = text.match(/\d{4}-\d{2}-\d{2}/) || text.match(/\d{1,2}\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)/i);
        state.data.date = match ? match[0] : new Date().toISOString().split('T')[0];
      }

      state.step = 2;
      const msg = `Great, scheduled for **${state.data.date}**.\n\n**Step 2 of 4**: Please select your preferred consultation time slot:`;
      this.appendBotMessage(msg, false, [
        '⏰ 10:00 AM',
        '⏰ 11:30 AM',
        '⏰ 12:30 PM',
        '⏰ 05:30 PM',
        '⏰ 06:30 PM',
        '⏰ 07:30 PM'
      ]);
      return;
    }

    // Step 2: Parse Time Slot
    if (state.step === 2) {
      const cleanSlot = text.replace(/[⏰📅]/g, '').trim();
      state.data.timeSlot = cleanSlot || '10:00 AM';

      state.step = 3;
      const msg = `Slot selected: **${state.data.timeSlot}**.\n\n**Step 3 of 4**: Please provide the **Patient's Full Name** and **Phone Number** (e.g. *Rahul Sharma, 9876543210*):`;
      this.appendBotMessage(msg, false, [
        '❌ Cancel Booking'
      ]);
      return;
    }

    // Step 3: Parse Patient Name & Phone
    if (state.step === 3) {
      // Split name and phone
      const parts = text.split(/,|\band\b|-/);
      let name = text;
      let phone = '+91 98765 00000';

      const phoneMatch = text.match(/(\+?\d[\d\s-]{8,14}\d)/);
      if (phoneMatch) {
        phone = phoneMatch[0].trim();
        name = text.replace(phoneMatch[0], '').replace(/[,]/g, '').trim();
      }

      state.data.patientName = name || 'Patient';
      state.data.phone = phone;

      state.step = 4;
      const msg = `Thank you, **${state.data.patientName}**!\n\n**Step 4 of 4**: What is the primary reason for your consultation? (e.g. *General checkup, Blood pressure review, Fever follow-up*)`;
      this.appendBotMessage(msg, false, [
        'Routine Health Checkup',
        'Blood Pressure / Sugar Check',
        'Viral / Flu Symptoms Follow-up'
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
          const confirmCard = `
            <div class="chat-confirmation-card">
              <div class="confirm-head">
                <i data-lucide="check-circle" class="text-teal"></i>
                <strong>Appointment Confirmed!</strong>
              </div>
              <div class="confirm-body">
                <div><span>Booking ID:</span> <strong>${apt.id}</strong></div>
                <div><span>Patient:</span> <strong>${apt.patientName}</strong></div>
                <div><span>Date & Time:</span> <strong>${apt.date} at ${apt.timeSlot}</strong></div>
                <div><span>Doctor:</span> <strong>${this.clinicInfo?.doctor?.name || 'Dr. Aditi Sharma'}</strong></div>
                <div><span>Consultation Fee:</span> <strong>${this.clinicInfo?.fees?.generalFormatted || '₹800'}</strong> (Pay at clinic)</div>
              </div>
              <div class="confirm-foot">
                <small>SMS confirmation will be sent to ${apt.phone}</small>
              </div>
            </div>
          `;

          this.appendBotHtmlMessage(confirmCard, [
            '📍 Clinic Directions',
            '⏰ Clinic Timings',
            '💰 Fee Breakdown',
            '📅 Book Another Slot'
          ]);

          this.bookingState = null;
        } else {
          this.appendBotMessage(`Could not finalize booking: ${data.error || 'Server error'}. Please try again or use the main booking form.`);
          this.bookingState = null;
        }
      } catch (err) {
        this.hideTyping();
        this.appendBotMessage('Failed to connect to the booking server. Please try using the main booking form on the landing page.');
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
    if (isGuardrail || action === 'offer_booking') {
      actionBtnHtml = `
        <div class="chat-action-strip mt-3">
          <button class="btn btn-primary btn-sm btn-block" onclick="PillChat.startInChatBooking()">
            <i data-lucide="calendar"></i> Book In-Person Appointment
          </button>
        </div>
      `;
    } else if (action === 'show_booking_modal') {
      actionBtnHtml = `
        <div class="chat-action-strip mt-3">
          <button class="btn btn-primary btn-sm btn-block" onclick="PillChat.startInChatBooking()">
            <i data-lucide="calendar-plus"></i> Select Date & Slot in Chat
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
