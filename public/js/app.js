/**
 * APP.JS - Public Landing Page Logic & Live Data Binding
 * Tailored for Dental Clinic SaaS Product Demo
 */

const App = {
  clinicData: null,
  clinicSlug: null,

  async init() {
    this.clinicSlug = this.resolveClinicSlug();
    this.initRoleSelection();
    await this.fetchClinicData();
    window.addEventListener('focus', () => this.fetchClinicData());
    this.initSlotPicker();
    this.initDateConstraint();
    this.initMobileMenu();
    this.initChatLauncherVisibility();
    this.initTimezoneDetection();
  },

  resolveClinicSlug() {
    const querySlug = new URLSearchParams(window.location.search).get('clinic');
    const pathMatch = window.location.pathname.match(/^\/clinic\/([a-z0-9-]+)\/?$/i);
    return querySlug || pathMatch?.[1]?.toLowerCase() || null;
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
      const query = this.clinicSlug ? `?clinicSlug=${encodeURIComponent(this.clinicSlug)}` : '';
      const response = await fetch(`/api/clinic${query}`, { cache: 'no-store' });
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

    this.renderClinicImages(data);

    // Render Specializations if present
    if (data.doctor && data.doctor.specializations && document.getElementById('specializationsList')) {
      const listEl = document.getElementById('specializationsList');
      listEl.innerHTML = data.doctor.specializations.map(spec => `
        <div class="spec-pill"><i data-lucide="check-circle-2"></i> ${SafeRender.escapeHtml(spec)}</div>
      `).join('');
    }

    // Render Insurances if present
    if (data.insurances && document.getElementById('insuranceTags')) {
      const insEl = document.getElementById('insuranceTags');
      insEl.innerHTML = data.insurances.map(ins => `
        <span class="ins-badge">${SafeRender.escapeHtml(ins)}</span>
      `).join('');
    }

    // Refresh Lucide icons after dynamic HTML injection
    if (window.lucide) {
      lucide.createIcons();
    }
  },

  renderClinicImages(data) {
    const images = data?.images || {};
    const setPhoto = (imageId, fallbackId, image, alt) => {
      const img = document.getElementById(imageId);
      const fallback = document.getElementById(fallbackId);
      if (!img || !fallback) return;
      img.onerror = () => {
        img.hidden = true;
        fallback.hidden = false;
      };
      if (image?.url) {
        img.alt = alt;
        img.src = image.url;
        img.hidden = false;
        fallback.hidden = true;
      } else {
        img.removeAttribute('src');
        img.hidden = true;
        fallback.hidden = false;
      }
    };

    const doctorName = data?.doctor?.name || 'Doctor';
    setPhoto('doctorHeroPhoto', 'doctorHeroPhotoFallback', images.doctorPhoto, `${doctorName} profile photo`);
    setPhoto('doctorProfilePhoto', 'doctorProfilePhotoFallback', images.doctorPhoto, `${doctorName} profile photo`);
    setPhoto('clinicHeroPhoto', 'clinicHeroPhotoFallback', images.heroPhoto, 'Photo of the dental clinic');

    const galleryGrid = document.getElementById('clinicPublicGalleryGrid');
    if (!galleryGrid) return;
    galleryGrid.replaceChildren();
    const gallery = Array.isArray(images.gallery) ? images.gallery : [];
    if (!gallery.length) {
      const empty = document.createElement('p');
      empty.className = 'clinic-public-gallery-empty';
      empty.textContent = 'Clinic gallery photos have not been added yet.';
      galleryGrid.append(empty);
      return;
    }

    gallery.forEach((image, index) => {
      const figure = document.createElement('figure');
      figure.className = 'clinic-public-gallery-item';
      const img = document.createElement('img');
      img.src = image.url;
      img.alt = `Clinic gallery photo ${index + 1}`;
      img.loading = 'lazy';
      img.decoding = 'async';
      img.addEventListener('error', () => {
        figure.classList.add('image-missing');
        img.hidden = true;
      }, { once: true });
      figure.append(img);
      galleryGrid.append(figure);
    });
  },

  // Initialize interactive time slot chips
  initSlotPicker() {
    const chips = document.querySelectorAll('.slot-chip');
    const inputSlot = document.getElementById('timeSlot');
    chips.forEach(chip => chip.classList.remove('selected'));
    if (inputSlot) inputSlot.value = '';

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
      const today = this.getLocalDateString();
      dateInput.min = today;
      dateInput.value = '';
    }
  },

  getLocalDateString(date = new Date()) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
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

  initChatLauncherVisibility() {
    let updateFrame = null;
    const scheduleUpdate = () => {
      if (updateFrame !== null) return;
      updateFrame = requestAnimationFrame(() => {
        updateFrame = null;
        this.updateChatLauncherVisibility();
      });
    };

    window.addEventListener('scroll', scheduleUpdate, { passive: true });
    window.addEventListener('resize', scheduleUpdate);
    this.updateChatLauncherVisibility();
  },

  updateChatLauncherVisibility() {
    const wrapper = document.getElementById('medibotChatWrapper');
    if (!wrapper) return;
    const blockers = [document.getElementById('appointmentForm'), document.querySelector('footer')].filter(Boolean);
    const contentIsVisible = blockers.some((element) => {
      const bounds = element.getBoundingClientRect();
      return bounds.bottom > 0 && bounds.top < window.innerHeight;
    });
    wrapper.classList.toggle('is-obscured', contentIsVisible);
  },

  // Handle appointment form submission
  async handleBookingSubmit(event) {
    event.preventDefault();
    const form = event.target;
    const submitBtn = document.getElementById('submitBookingBtn');
    const alertBox = document.getElementById('bookingAlert');

    if (!form.timeSlot.value) {
      if (alertBox) {
        alertBox.className = 'booking-alert-msg error';
        alertBox.textContent = 'Please select a preferred time slot.';
        alertBox.classList.remove('hidden');
      }
      return;
    }

    const formData = {
      patientName: form.patientName.value,
      phone: form.phone.value,
      email: form.email.value,
      date: form.date.value,
      timeSlot: form.timeSlot.value,
      reason: form.reason.value,
      source: 'Landing Page Form',
      clinicSlug: this.clinicSlug || undefined
    };

    submitBtn.disabled = true;
    submitBtn.innerHTML = `<span class="spinner-mini"></span> Sending Request...`;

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
          alertBox.textContent = 'Your appointment request was sent. The clinic will contact you to confirm availability.';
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
      submitBtn.innerHTML = `<i data-lucide="check-circle"></i> <span>Send Appointment Request</span>`;
      if (window.lucide) lucide.createIcons();
    }
  },

  // Timezone Detection & Live OPD Hours Status Comparison
  initTimezoneDetection() {
    const badgeContainer = document.getElementById('clinicLiveStatusBadge');
    if (!badgeContainer) return;

    const clinicTz = this.clinicData?.timings?.timezone || 'Asia/Kolkata';
    let visitorTz;
    try {
      visitorTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch (error) {
      console.warn('Unable to detect the browser timezone:', error);
      return;
    }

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

      const isMonToSat = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].includes(day);

      if (isMonToSat) {
        // Morning shift: 10:00 AM (10.0) to 1:30 PM (13.5)
        // Evening shift: 5:00 PM (17.0) to 8:30 PM (20.5)
        if (timeNum >= 10.0 && timeNum < 13.5) {
          isOpen = true;
          diffMinutes = Math.round((13.5 - timeNum) * 60);
          nextActionLabel = 'Morning OPD closes at 1:30 PM IST (Evening OPD opens 5:00 PM)';
        } else if (timeNum >= 17.0 && timeNum < 20.5) {
          isOpen = true;
          diffMinutes = Math.round((20.5 - timeNum) * 60);
          nextActionLabel = 'Evening OPD closes at 8:30 PM IST';
        } else if (timeNum < 10.0) {
          isOpen = false;
          diffMinutes = Math.round((10.0 - timeNum) * 60);
          nextActionLabel = 'Opens today at 10:00 AM IST';
        } else if (timeNum >= 13.5 && timeNum < 17.0) {
          isOpen = false;
          diffMinutes = Math.round((17.0 - timeNum) * 60);
          nextActionLabel = 'Evening OPD opens today at 5:00 PM IST';
        } else {
          isOpen = false;
          if (day === 'Sat') {
            diffMinutes = Math.round(((24.0 - timeNum) + 10.5) * 60);
            nextActionLabel = 'Sunday OPD opens at 10:30 AM IST (Prior Booking)';
          } else {
            diffMinutes = Math.round(((24.0 - timeNum) + 10.0) * 60);
            nextActionLabel = 'Opens tomorrow at 10:00 AM IST';
          }
        }
      } else if (day === 'Sun') {
        // Sunday: 10:30 AM (10.5) to 1:30 PM (13.5)
        if (timeNum >= 10.5 && timeNum < 13.5) {
          isOpen = true;
          diffMinutes = Math.round((13.5 - timeNum) * 60);
          nextActionLabel = 'Sunday OPD closes at 1:30 PM IST';
        } else if (timeNum < 10.5) {
          isOpen = false;
          diffMinutes = Math.round((10.5 - timeNum) * 60);
          nextActionLabel = 'Sunday OPD opens at 10:30 AM IST';
        } else {
          isOpen = false;
          diffMinutes = Math.round(((24.0 - timeNum) + 10.0) * 60);
          nextActionLabel = 'Opens Monday at 10:00 AM IST';
        }
      }

      // Compute target Date in visitor's local timezone
      const targetDate = new Date(now.getTime() + diffMinutes * 60 * 1000);

      // Check if visitor is in same timezone as clinic
      const isSameTimezone = (visitorTz === clinicTz || (clinicTz.includes('Kolkata') && visitorTz.includes('Calcutta')));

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
            <span class="live-status-text">OPD Open now</span>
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
            <span class="live-status-text">OPD Closed — ${nextActionLabel.toLowerCase()}</span>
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
