/**
 * APP.JS - Public Landing Page Logic & Live Data Binding
 */

const App = {
  clinicData: null,

  async init() {
    await this.fetchClinicData();
    this.initSlotPicker();
    this.initDateConstraint();
    this.initMobileMenu();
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
    if (btn && nav) {
      btn.addEventListener('click', () => {
        nav.classList.toggle('active');
      });

      // Close menu when clicking links
      nav.querySelectorAll('a').forEach(link => {
        link.addEventListener('click', () => {
          nav.classList.remove('active');
        });
      });
    }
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
  }
};

document.addEventListener('DOMContentLoaded', () => {
  App.init();
});
