/**
 * APP.JS - Public Landing Page Logic & Live Data Binding
 */

const App = {
  clinicData: null,

  async init() {
    this.initRoleSelection();
    await this.fetchClinicData();
    this.initSlotPicker();
    this.initDateConstraint();
    this.initMobileMenu();
    this.initTimezoneDetection();
  },

  // Role Selection Popup (Patient vs Clinic Owner / Doctor)
  initRoleSelection() {
    const roleModal = document.getElementById('roleSelectionModal');
    if (!roleModal) return;

    const savedRole = sessionStorage.getItem('pill_user_role');
    if (!savedRole) {
      roleModal.classList.add('active');
      document.body.classList.add('role-modal-open');
    } else {
      roleModal.classList.remove('active');
      document.body.classList.remove('role-modal-open');
    }
  },

  selectUserRole(role) {
    sessionStorage.setItem('pill_user_role', role);
    const roleModal = document.getElementById('roleSelectionModal');
    
    if (role === 'admin') {
      window.location.href = '/admin';
    } else {
      if (roleModal) {
        roleModal.classList.remove('active');
        document.body.classList.remove('role-modal-open');
      }
    }
  },

  // Fetch clinic configuration from backend
  async fetchClinicData() {
    try {
      const response = await fetch('/api/clinic');
      if (!response.ok) throw new Error('Failed to fetch clinic info');
      this.clinicData = await response.json();
      this.bindDataToDOM(this.clinicData);
    } catch (err) {
      console.error('Error loading clinic data:', err);
    }
  },

  // Bind dynamic fields across the DOM
  bindDataToDOM(data) {
    if (!data) return;

    const bindElements = document.querySelectorAll('[data-bind]');
    bindElements.forEach(el => {
      const path = el.getAttribute('data-bind').split('.');
      let val = data;
      for (const key of path) {
        if (val && val[key] !== undefined) {
          val = val[key];
        } else {
          val = null;
          break;
        }
      }

      if (val !== null && val !== undefined) {
        if (Array.isArray(val)) {
          el.textContent = val.join(', ');
        } else {
          el.textContent = val;
        }

        // Special handling for href links if binding phone/email
        if (el.id === 'bannerPhoneLink' || el.tagName === 'A') {
          if (path.includes('phone')) {
            el.setAttribute('href', `tel:${val.replace(/\s+/g, '')}`);
          } else if (path.includes('email')) {
            el.setAttribute('href', `mailto:${val}`);
          }
        }
      }
    });

    // Render Specializations if present
    if (data.doctor && data.doctor.specializations && document.getElementById('specializationsList')) {
      const listEl = document.getElementById('specializationsList');
      listEl.innerHTML = data.doctor.specializations.map(spec => `
        <div class="spec-pill"><i data-lucide="check-circle-2"></i> ${spec}</div>
      `).join('');
    }

    // Render Insurances if present
    if (data.insurances && document.getElementById('insuranceTags')) {
      const insEl = document.getElementById('insuranceTags');
      insEl.innerHTML = data.insurances.map(ins => `
        <span class="ins-badge">${ins}</span>
      `).join('');
    }

    // Refresh Lucide icons after dynamic HTML injection
    if (window.lucide) {
      lucide.createIcons();
    }
  },

  // Initialize interactive time slot chips
  initSlotPicker() {
    const chips = document.querySelectorAll('.slot-chip');
    const inputSlot = document.getElementById('timeSlot');

    chips.forEach(chip => {
      chip.addEventListener('click', () => {
        chips.forEach(c => c.classList.remove('selected'));
        chip.classList.add('selected');
        if (inputSlot) {
          inputSlot.value = chip.getAttribute('data-slot');
        }
      });
    });
  },

  // Set minimum booking date to today
  initDateConstraint() {
    const dateInput = document.getElementById('date');
    if (dateInput) {
      const today = new Date().toISOString().split('T')[0];
      dateInput.min = today;
      dateInput.value = today;
    }
  },

  // Mobile menu hamburger toggle
  initMobileMenu() {
    const btn = document.getElementById('mobileMenuBtn');
    const nav = document.getElementById('navMenu');
    const backdrop = document.getElementById('mobileNavBackdrop');

    if (btn && nav) {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const isOpen = nav.classList.toggle('active');
        if (backdrop) backdrop.classList.toggle('active', isOpen);
        document.body.classList.toggle('mobile-menu-open', isOpen);
      });

      // Close menu when clicking backdrop
      if (backdrop) {
        backdrop.addEventListener('click', () => {
          this.closeMobileMenu();
        });
      }

      // Close menu when clicking links
      nav.querySelectorAll('a').forEach(link => {
        link.addEventListener('click', () => {
          this.closeMobileMenu();
        });
      });

      // Close on escape key
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          this.closeMobileMenu();
        }
      });
    }
  },

  closeMobileMenu() {
    const nav = document.getElementById('navMenu');
    const backdrop = document.getElementById('mobileNavBackdrop');
    if (nav) nav.classList.remove('active');
    if (backdrop) backdrop.classList.remove('active');
    document.body.classList.remove('mobile-menu-open');
  },

  // Handle appointment form submission
  async handleBookingSubmit(event) {
    event.preventDefault();
    const form = event.target;
    const submitBtn = document.getElementById('submitBookingBtn');
    const alertBox = document.getElementById('bookingAlert');

    const formData = {
      patientName: form.patientName.value,
      phone: form.phone.value,
      email: form.email.value,
      date: form.date.value,
      timeSlot: form.timeSlot.value,
      reason: form.reason.value,
      source: 'Landing Page Form'
    };

    submitBtn.disabled = true;
    submitBtn.innerHTML = `<span class="spinner-mini"></span> Confirming Slot...`;

    try {
      const res = await fetch('/api/appointments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formData)
      });

      const data = await res.json();

      if (res.ok && data.success) {
        // Show success modal
        const modal = document.getElementById('bookingSuccessModal');
        document.getElementById('modalBookingId').textContent = data.appointment.id;
        document.getElementById('modalPatientName').textContent = data.appointment.patientName;
        document.getElementById('modalDateTime').textContent = `${data.appointment.date} at ${data.appointment.timeSlot}`;
        modal.showModal();

        form.reset();
        this.initDateConstraint();
        this.initSlotPicker();

        if (alertBox) {
          alertBox.className = 'booking-alert-msg success';
          alertBox.textContent = 'Appointment confirmed successfully!';
          setTimeout(() => alertBox.classList.add('hidden'), 5000);
        }
      } else {
        throw new Error(data.error || 'Could not process booking.');
      }
    } catch (err) {
      if (alertBox) {
        alertBox.className = 'booking-alert-msg error';
        alertBox.textContent = err.message;
        alertBox.classList.remove('hidden');
      }
    } finally {
      submitBtn.disabled = false;
      submitBtn.innerHTML = `<i data-lucide="check-circle"></i> <span>Confirm Appointment</span>`;
      if (window.lucide) lucide.createIcons();
    }
  },

  // Timezone Detection & Live Office Hours Status Comparison
  async initTimezoneDetection() {
    const badgeContainer = document.getElementById('clinicLiveStatusBadge');
    if (!badgeContainer) return;

    const clinicTz = this.clinicData?.timings?.timezone || 'America/New_York';

    let visitorTz = null;

    // 1. Fetch visitor timezone from ipapi.co (with 3s abort timeout)
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 3000);
      const response = await fetch('https://ipapi.co/json/', { signal: controller.signal });
      clearTimeout(timeoutId);
      if (response.ok) {
        const ipData = await response.json();
        if (ipData && ipData.timezone) {
          visitorTz = ipData.timezone;
        }
      }
    } catch (err) {
      // If ipapi is blocked by adblockers, timed out, or network error — fail gracefully
    }

    // 2. Fallback to client browser timezone if ipapi is unavailable
    if (!visitorTz) {
      try {
        visitorTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      } catch (e) {
        visitorTz = null;
      }
    }

    // If still no timezone, fail gracefully without showing badge
    if (!visitorTz) return;

    this.renderLiveStatusBadge(badgeContainer, clinicTz, visitorTz);
  },

  renderLiveStatusBadge(container, clinicTz, visitorTz) {
    try {
      const now = new Date();

      // Format current time in clinic timezone
      const clinicFormatter = new Intl.DateTimeFormat('en-US', {
        timeZone: clinicTz,
        weekday: 'short',
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: 'numeric',
        hour12: false
      });

      const parts = clinicFormatter.formatToParts(now);
      const map = {};
      parts.forEach(p => map[p.type] = p.value);

      const day = map.weekday; // 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'
      const hour = parseInt(map.hour, 10);
      const minute = parseInt(map.minute, 10);
      const timeNum = hour + (minute / 60);

      let isOpen = false;
      let diffMinutes = 0;
      let nextActionLabel = '';

      const isWeekday = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].includes(day);

      if (isWeekday) {
        if (timeNum >= 8.0 && timeNum < 17.0) {
          isOpen = true;
          diffMinutes = Math.round((17.0 - timeNum) * 60);
          nextActionLabel = 'Closes at 5:00 PM EDT';
        } else if (timeNum < 8.0) {
          isOpen = false;
          diffMinutes = Math.round((8.0 - timeNum) * 60);
          nextActionLabel = 'Opens today at 8:00 AM EDT';
        } else {
          isOpen = false;
          if (day === 'Fri') {
            diffMinutes = Math.round(((24.0 - timeNum) + 9.0) * 60);
            nextActionLabel = 'Opens Sat at 9:00 AM EDT';
          } else {
            diffMinutes = Math.round(((24.0 - timeNum) + 8.0) * 60);
            nextActionLabel = 'Opens tomorrow at 8:00 AM EDT';
          }
        }
      } else if (day === 'Sat') {
        if (timeNum >= 9.0 && timeNum < 13.0) {
          isOpen = true;
          diffMinutes = Math.round((13.0 - timeNum) * 60);
          nextActionLabel = 'Closes at 1:00 PM EDT';
        } else if (timeNum < 9.0) {
          isOpen = false;
          diffMinutes = Math.round((9.0 - timeNum) * 60);
          nextActionLabel = 'Opens today at 9:00 AM EDT';
        } else {
          isOpen = false;
          diffMinutes = Math.round(((24.0 - timeNum) + 24.0 + 8.0) * 60);
          nextActionLabel = 'Opens Mon at 8:00 AM EDT';
        }
      } else if (day === 'Sun') {
        isOpen = false;
        diffMinutes = Math.round(((24.0 - timeNum) + 8.0) * 60);
        nextActionLabel = 'Opens Mon at 8:00 AM EDT';
      }

      // Compute target Date in visitor's local timezone
      const targetDate = new Date(now.getTime() + diffMinutes * 60 * 1000);

      // Check if visitor is in same timezone as clinic
      const isSameTimezone = (visitorTz === clinicTz || (clinicTz.includes('New_York') && visitorTz.includes('New_York')));

      const visitorFormatter = new Intl.DateTimeFormat('en-US', {
        timeZone: visitorTz,
        weekday: 'short',
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
        timeZoneName: 'short'
      });

      const visitorLocalTimeStr = visitorFormatter.format(targetDate);

      let html = '';
      if (isOpen) {
        html = `
          <div class="live-status-pill open">
            <span class="live-pulse-dot"></span>
            <span class="live-status-text">Open now</span>
            <span class="live-status-sub">• ${nextActionLabel}</span>
          </div>
        `;
        if (!isSameTimezone) {
          html += `
            <div class="live-tz-note">
              <i data-lucide="globe" class="icon-xs"></i>
              <span>Your local time: <strong>${visitorLocalTimeStr}</strong></span>
            </div>
          `;
        }
      } else {
        html = `
          <div class="live-status-pill closed">
            <span class="live-status-dot-closed"></span>
            <span class="live-status-text">Closed — ${nextActionLabel.toLowerCase()}</span>
          </div>
        `;
        if (!isSameTimezone) {
          html += `
            <div class="live-tz-note">
              <i data-lucide="globe" class="icon-xs"></i>
              <span>In your local time: <strong>${visitorLocalTimeStr}</strong></span>
            </div>
          `;
        }
      }

      container.innerHTML = html;
      container.style.display = 'flex';

      if (window.lucide) {
        lucide.createIcons();
      }
    } catch (e) {
      console.warn('Could not compute clinic live status badge:', e);
      container.style.display = 'none';
    }
  }
};

document.addEventListener('DOMContentLoaded', () => {
  App.init();
});
