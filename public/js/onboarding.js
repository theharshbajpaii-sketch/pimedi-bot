/**
 * ONBOARDING.JS - Client Clinic Onboarding Form Wizard Logic
 * Handles 14-step navigation, dynamic doctor/service repeaters,
 * weekly timings, secure private file uploads, inline validation,
 * and duplicate submission prevention.
 */

const OnboardingApp = {
  currentStep: 1,
  totalSteps: 14,
  isSubmitting: false,
  stepTitles: [
    'Clinic Information',
    'Website Launch',
    'Doctor Information',
    'Dental Services',
    'Clinic Timings',
    'Appointment Settings',
    'Payment Gateway',
    'Email & Notifications',
    'MediBot Knowledge',
    'Patient Booking Fields',
    'Branding & Design',
    'Domain & Technical Setup',
    'Billing Details',
    'Additional Requirements'
  ],
  doctorsList: [],
  servicesList: [],
  uploadedFiles: [],

  init() {
    this.renderBreadcrumbs();
    this.initWeeklyTimings();
    this.addDoctor(); // Add 1 initial blank doctor
    this.updateStepView();
    this.loadDraft();
  },

  renderBreadcrumbs() {
    const container = document.getElementById('stepBreadcrumbs');
    if (!container) return;
    container.innerHTML = this.stepTitles.map((title, idx) => {
      const stepNum = idx + 1;
      return `
        <button type="button" class="onb-crumb-item ${stepNum === 1 ? 'active' : ''}"
          id="crumb-${stepNum}" onclick="OnboardingApp.goToStep(${stepNum})">
          <span>${stepNum}.</span> ${title}
        </button>
      `;
    }).join('');
  },

  initWeeklyTimings() {
    const days = [
      { id: 'monday', label: 'Monday', open: true, openTime: '10:00 AM', closeTime: '08:00 PM', breakStart: '01:30 PM', breakEnd: '05:00 PM' },
      { id: 'tuesday', label: 'Tuesday', open: true, openTime: '10:00 AM', closeTime: '08:00 PM', breakStart: '01:30 PM', breakEnd: '05:00 PM' },
      { id: 'wednesday', label: 'Wednesday', open: true, openTime: '10:00 AM', closeTime: '08:00 PM', breakStart: '01:30 PM', breakEnd: '05:00 PM' },
      { id: 'thursday', label: 'Thursday', open: true, openTime: '10:00 AM', closeTime: '08:00 PM', breakStart: '01:30 PM', breakEnd: '05:00 PM' },
      { id: 'friday', label: 'Friday', open: true, openTime: '10:00 AM', closeTime: '08:00 PM', breakStart: '01:30 PM', breakEnd: '05:00 PM' },
      { id: 'saturday', label: 'Saturday', open: true, openTime: '10:00 AM', closeTime: '08:00 PM', breakStart: '01:30 PM', breakEnd: '05:00 PM' },
      { id: 'sunday', label: 'Sunday', open: false, openTime: '10:30 AM', closeTime: '01:30 PM', breakStart: '', breakEnd: '' }
    ];

    const container = document.getElementById('timingsGridContainer');
    if (!container) return;

    container.innerHTML = days.map(day => `
      <div class="onb-day-row" id="dayRow_${day.id}">
        <div class="onb-day-label">${day.label}</div>
        <div class="onb-switch-wrap">
          <label class="toggle-switch">
            <input type="checkbox" id="timing_open_${day.id}" ${day.open ? 'checked' : ''} onchange="OnboardingApp.toggleDayRow('${day.id}')">
            <span class="slider"></span>
          </label>
          <span id="timing_status_${day.id}" style="font-size: 0.8rem; font-weight: 600; color: ${day.open ? '#34d399' : '#94a3b8'};">
            ${day.open ? 'Open' : 'Closed'}
          </span>
        </div>
        <div>
          <input type="text" id="timing_hours_${day.id}" class="glass-input" value="${day.open ? `${day.openTime} – ${day.closeTime}` : 'Closed'}" placeholder="e.g. 10:00 AM – 08:00 PM" ${day.open ? '' : 'disabled'}>
        </div>
        <div>
          <input type="text" id="timing_break_${day.id}" class="glass-input" value="${day.breakStart ? `Break: ${day.breakStart} – ${day.breakEnd}` : ''}" placeholder="Break hours (optional)" ${day.open ? '' : 'disabled'}>
        </div>
      </div>
    `).join('');
  },

  toggleDayRow(dayId) {
    const isChecked = document.getElementById(`timing_open_${dayId}`).checked;
    const statusText = document.getElementById(`timing_status_${dayId}`);
    const hoursInput = document.getElementById(`timing_hours_${dayId}`);
    const breakInput = document.getElementById(`timing_break_${dayId}`);

    if (isChecked) {
      statusText.textContent = 'Open';
      statusText.style.color = '#34d399';
      hoursInput.disabled = false;
      hoursInput.value = (dayId === 'sunday') ? '10:30 AM – 01:30 PM' : '10:00 AM – 08:00 PM';
      breakInput.disabled = false;
    } else {
      statusText.textContent = 'Closed';
      statusText.style.color = '#94a3b8';
      hoursInput.disabled = true;
      hoursInput.value = 'Closed';
      breakInput.disabled = true;
      breakInput.value = '';
    }
  },

  applyMondayHoursToWeekdays() {
    const mondayOpen = document.getElementById('timing_open_monday').checked;
    const mondayHours = document.getElementById('timing_hours_monday').value;
    const mondayBreak = document.getElementById('timing_break_monday').value;

    const weekdays = ['tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
    weekdays.forEach(d => {
      document.getElementById(`timing_open_${d}`).checked = mondayOpen;
      this.toggleDayRow(d);
      document.getElementById(`timing_hours_${d}`).value = mondayHours;
      document.getElementById(`timing_break_${d}`).value = mondayBreak;
    });

    this.showBanner('Monday hours copied to Tuesday–Saturday!', 'success');
  },

  // ==========================================
  // DOCTORS REPEATER
  // ==========================================
  addDoctor(data = {}) {
    const index = this.doctorsList.length;
    const doctorId = `doc_${Date.now()}_${index}`;
    this.doctorsList.push({ id: doctorId });

    const container = document.getElementById('doctorsContainer');
    if (!container) return;

    const card = document.createElement('div');
    card.className = 'onb-repeater-card';
    card.id = `card_${doctorId}`;

    card.innerHTML = `
      <div class="onb-repeater-card-header">
        <h3 class="onb-repeater-card-title">
          <i data-lucide="user"></i> Doctor #${index + 1} Profile
        </h3>
        ${index > 0 ? `
          <button type="button" class="btn-remove-item" onclick="OnboardingApp.removeDoctor('${doctorId}')">
            <i data-lucide="trash-2" class="icon-xs"></i> Remove Doctor
          </button>
        ` : '<span style="font-size: 0.75rem; color: #a5f3fc; font-weight: 600;">Lead Practitioner</span>'}
      </div>

      <div class="form-row">
        <div class="form-group">
          <label class="form-label">Doctor Full Name <span class="req-star">*</span></label>
          <input type="text" id="${doctorId}_name" class="glass-input" placeholder="e.g. Dr. Your Name" value="${this.escapeHtml(data.name || '')}" required>
        </div>
        <div class="form-group">
          <label class="form-label">Degrees &amp; Qualifications <span class="req-star">*</span></label>
          <input type="text" id="${doctorId}_qual" class="glass-input" placeholder="e.g. BDS, MDS (Oral Surgery / Implantology)" value="${this.escapeHtml(data.qual || '')}" required>
        </div>
      </div>

      <div class="form-row-3">
        <div class="form-group">
          <label class="form-label">Clinical Specialization <span class="req-star">*</span></label>
          <input type="text" id="${doctorId}_spec" class="glass-input" placeholder="e.g. Senior Dental Surgeon & Implantologist" value="${this.escapeHtml(data.spec || '')}" required>
        </div>
        <div class="form-group">
          <label class="form-label">Registration Number (Optional)</label>
          <input type="text" id="${doctorId}_reg" class="glass-input" placeholder="e.g. Dental Council Reg. #XXXXX" value="${this.escapeHtml(data.reg || '')}">
        </div>
        <div class="form-group">
          <label class="form-label">Years of Experience <span class="req-star">*</span></label>
          <input type="text" id="${doctorId}_exp" class="glass-input" placeholder="e.g. 10+ Years" value="${this.escapeHtml(data.exp || '')}" required>
        </div>
      </div>

      <div class="form-row">
        <div class="form-group">
          <label class="form-label">Consultation Fee (₹) <span class="req-star">*</span></label>
          <input type="text" id="${doctorId}_fee" class="glass-input" placeholder="e.g. 500" value="${this.escapeHtml(data.fee || '')}" required>
        </div>
        <div class="form-group">
          <label class="form-label">Languages Spoken <span class="req-star">*</span></label>
          <input type="text" id="${doctorId}_langs" class="glass-input" placeholder="e.g. English, Hindi" value="${this.escapeHtml(data.langs || 'English, Hindi')}" required>
        </div>
      </div>

      <div class="form-group">
        <label class="form-label">Professional Bio &amp; Philosophy</label>
        <textarea id="${doctorId}_bio" class="glass-textarea" rows="2" placeholder="Brief biographical introduction...">${this.escapeHtml(data.bio || '')}</textarea>
      </div>

      <div class="form-group" style="margin-bottom: 0;">
        <label class="form-label">Doctor Profile Photo</label>
        <div class="onb-dropzone" style="padding: 1.25rem;" onclick="document.getElementById('${doctorId}_photoInput').click()">
          <input type="file" id="${doctorId}_photoInput" class="hidden" accept="image/png,image/jpeg,image/webp" onchange="OnboardingApp.handleFileUpload(this, 'doctor_photo', '${doctorId}')">
          <div class="onb-dropzone-icon" style="width: 36px; height: 36px; margin-bottom: 0.5rem;"><i data-lucide="camera" class="icon-xs"></i></div>
          <p class="onb-dropzone-title" style="font-size: 0.85rem;">Click to upload doctor headshot</p>
          <div id="${doctorId}_photoPreviewWrap" class="onb-file-preview-wrap"></div>
        </div>
      </div>
    `;

    container.appendChild(card);
    if (window.lucide) lucide.createIcons();
  },

  removeDoctor(doctorId) {
    this.doctorsList = this.doctorsList.filter(d => d.id !== doctorId);
    const card = document.getElementById(`card_${doctorId}`);
    if (card) card.remove();
  },

  // ==========================================
  // SERVICES REPEATER
  // ==========================================
  addService(data = {}) {
    const index = this.servicesList.length;
    const serviceId = `svc_${Date.now()}_${index}`;
    this.servicesList.push({ id: serviceId });

    const container = document.getElementById('servicesContainer');
    if (!container) return;

    const card = document.createElement('div');
    card.className = 'onb-repeater-card';
    card.id = `card_${serviceId}`;

    card.innerHTML = `
      <div class="onb-repeater-card-header">
        <h3 class="onb-repeater-card-title">
          <i data-lucide="sparkles"></i> Service #${index + 1}
        </h3>
        <button type="button" class="btn-remove-item" onclick="OnboardingApp.removeService('${serviceId}')">
          <i data-lucide="trash-2" class="icon-xs"></i> Remove Service
        </button>
      </div>

      <div class="form-row">
        <div class="form-group">
          <label class="form-label">Service Name <span class="req-star">*</span></label>
          <input type="text" id="${serviceId}_name" class="glass-input" placeholder="e.g. Dental Cleaning" value="${this.escapeHtml(data.name || '')}" required>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label class="form-label">Approximate Fee (₹)</label>
            <input type="text" id="${serviceId}_fee" class="glass-input" placeholder="e.g. 1200" value="${this.escapeHtml(data.fee || '')}">
          </div>
          <div class="form-group">
            <label class="form-label">Approximate Duration</label>
            <input type="text" id="${serviceId}_duration" class="glass-input" placeholder="e.g. 30 mins" value="${this.escapeHtml(data.duration || '30 mins')}">
          </div>
        </div>
      </div>

      <div class="form-group" style="margin-bottom: 0;">
        <label class="form-label">Service Description</label>
        <textarea id="${serviceId}_desc" class="glass-textarea" rows="2" placeholder="Brief summary of what this dental procedure entails...">${this.escapeHtml(data.desc || '')}</textarea>
      </div>
    `;

    container.appendChild(card);
    if (window.lucide) lucide.createIcons();
  },

  addServiceFromTemplate(name, desc, fee, duration) {
    this.addService({ name, desc, fee, duration });
    this.showBanner(`Added template service: ${name}`, 'success');
  },

  removeService(serviceId) {
    this.servicesList = this.servicesList.filter(s => s.id !== serviceId);
    const card = document.getElementById(`card_${serviceId}`);
    if (card) card.remove();
  },

  // ==========================================
  // LAUNCH STRATEGY HANDLERS
  // ==========================================
  handleLaunchOptionSelect(opt, cardEl) {
    document.querySelectorAll('input[name="launchOption"]').forEach(r => {
      r.closest('.onb-option-card').classList.remove('selected');
    });
    if (cardEl) cardEl.classList.add('selected');

    document.getElementById('launchOpt1Fields').classList.toggle('hidden', opt !== 'integrate_existing');
    document.getElementById('launchOpt2Fields').classList.toggle('hidden', opt !== 'new_domain');
    document.getElementById('launchOpt3Fields').classList.toggle('hidden', opt !== 'need_help');
  },

  selectRadioCard(cardEl) {
    const radio = cardEl.querySelector('input[type="radio"]');
    if (!radio) return;
    const groupName = radio.name;
    document.querySelectorAll(`input[name="${groupName}"]`).forEach(r => {
      r.closest('.onb-option-card').classList.remove('selected');
    });
    cardEl.classList.add('selected');
    radio.checked = true;
  },

  // ==========================================
  // SECURE FILE UPLOADS
  // ==========================================
  async handleFileUpload(inputEl, category, extraId = null) {
    const files = Array.from(inputEl.files);
    if (!files.length) return;

    for (const file of files) {
      if (file.size > 5 * 1024 * 1024) {
        this.showBanner(`File "${file.name}" exceeds maximum allowed 5MB limit.`, 'error');
        continue;
      }

      const formData = new FormData();
      formData.append('file', file);

      try {
        const res = await fetch('/api/onboarding/upload', {
          method: 'POST',
          body: formData
        });

        const data = await res.json();
        if (res.ok && data.success) {
          const fileMeta = {
            ...data.file,
            category,
            extraId
          };
          this.uploadedFiles.push(fileMeta);
          this.renderFilePreview(fileMeta);
          this.showBanner(`File uploaded securely: ${file.name}`, 'success');
        } else {
          throw new Error(data.error || 'Upload failed');
        }
      } catch (err) {
        this.showBanner(err.message, 'error');
      }
    }
  },

  renderFilePreview(fileMeta) {
    let wrapId = 'logoPreviewWrap';
    if (fileMeta.category === 'clinic_photo') wrapId = 'clinicPhotosPreviewWrap';
    else if (fileMeta.category === 'doctor_photo') wrapId = `${fileMeta.extraId}_photoPreviewWrap`;

    const wrap = document.getElementById(wrapId);
    if (!wrap) return;

    const tag = document.createElement('div');
    tag.className = 'onb-file-tag';
    tag.id = `preview_${fileMeta.fileId}`;
    tag.innerHTML = `
      <i data-lucide="file-check" class="icon-xs"></i>
      <span>${this.escapeHtml(fileMeta.originalName)} (${Math.round(fileMeta.size / 1024)} KB)</span>
      <button type="button" class="remove-file-btn" aria-label="Remove uploaded file">&times;</button>
    `;
    tag.querySelector('.remove-file-btn').addEventListener('click', () => this.removeUploadedFile(fileMeta.fileId));
    wrap.appendChild(tag);
    if (window.lucide) lucide.createIcons();
  },

  removeUploadedFile(fileId) {
    this.uploadedFiles = this.uploadedFiles.filter(f => f.fileId !== fileId);
    const el = document.getElementById(`preview_${fileId}`);
    if (el) el.remove();
  },

  // ==========================================
  // STEP WIZARD NAVIGATION & VALIDATION
  // ==========================================
  goToStep(stepNum) {
    if (stepNum > this.currentStep) {
      if (!this.validateStep(this.currentStep)) return;
    }
    this.currentStep = stepNum;
    this.updateStepView();
  },

  nextStep() {
    if (!this.validateStep(this.currentStep)) return;
    if (this.currentStep < this.totalSteps) {
      this.currentStep++;
      this.updateStepView();
      window.scrollTo({ top: 120, behavior: 'smooth' });
    }
  },

  prevStep() {
    if (this.currentStep > 1) {
      this.currentStep--;
      this.updateStepView();
      window.scrollTo({ top: 120, behavior: 'smooth' });
    }
  },

  updateStepView() {
    document.querySelectorAll('.onb-step-pane').forEach(p => {
      const stepVal = parseInt(p.getAttribute('data-step'), 10);
      p.classList.toggle('active', stepVal === this.currentStep);
    });

    const stepTitle = this.stepTitles[this.currentStep - 1];
    document.getElementById('stepTagBadge').textContent = `Step ${this.currentStep} of ${this.totalSteps}`;
    document.getElementById('stepTitleSummary').textContent = stepTitle;

    const pct = Math.round((this.currentStep / this.totalSteps) * 100);
    document.getElementById('stepPercentText').textContent = `${pct}% Completed`;
    document.getElementById('progressBarFill').style.width = `${pct}%`;

    // Breadcrumbs status
    for (let i = 1; i <= this.totalSteps; i++) {
      const crumb = document.getElementById(`crumb-${i}`);
      if (crumb) {
        crumb.classList.toggle('active', i === this.currentStep);
        crumb.classList.toggle('completed', i < this.currentStep);
      }
    }

    // Buttons
    const prevBtn = document.getElementById('btnPrevStep');
    const nextBtn = document.getElementById('btnNextStep');
    const submitBtn = document.getElementById('btnSubmitForm');

    prevBtn.style.visibility = (this.currentStep === 1) ? 'hidden' : 'visible';
    if (this.currentStep === this.totalSteps) {
      nextBtn.classList.add('hidden');
      submitBtn.classList.remove('hidden');
    } else {
      nextBtn.classList.remove('hidden');
      submitBtn.classList.add('hidden');
    }

    this.saveDraft();
    if (window.lucide) lucide.createIcons();
  },

  validateStep(stepNum) {
    this.hideBanner();

    if (stepNum === 1) {
      const name = document.getElementById('clinicName').value.trim();
      const addr = document.getElementById('completeAddress').value.trim();
      const city = document.getElementById('city').value.trim();
      const pin = document.getElementById('pinCode').value.trim();
      const phone = document.getElementById('clinicPhone').value.trim();
      const email = document.getElementById('officialEmail').value.trim();

      if (!name) return this.showBanner('Please enter your Clinic Name.', 'error');
      if (!addr) return this.showBanner('Please provide your complete clinic address.', 'error');
      if (!city) return this.showBanner('Please enter your clinic city.', 'error');
      if (!pin) return this.showBanner('Please enter your PIN Code.', 'error');
      if (!phone) return this.showBanner('Please enter your reception phone number.', 'error');
      if (!email || !email.includes('@')) return this.showBanner('Please provide a valid official email address.', 'error');
    }

    if (stepNum === 3) {
      if (this.doctorsList.length === 0) {
        return this.showBanner('Please add at least one doctor profile.', 'error');
      }
      for (let i = 0; i < this.doctorsList.length; i++) {
        const docId = this.doctorsList[i].id;
        const name = document.getElementById(`${docId}_name`)?.value.trim();
        const qual = document.getElementById(`${docId}_qual`)?.value.trim();
        const spec = document.getElementById(`${docId}_spec`)?.value.trim();
        const exp = document.getElementById(`${docId}_exp`)?.value.trim();
        const fee = document.getElementById(`${docId}_fee`)?.value.trim();

        if (!name) return this.showBanner(`Doctor #${i + 1}: Name is required.`, 'error');
        if (!qual) return this.showBanner(`Doctor #${i + 1}: Degrees & qualifications are required.`, 'error');
        if (!spec) return this.showBanner(`Doctor #${i + 1}: Specialization is required.`, 'error');
        if (!exp) return this.showBanner(`Doctor #${i + 1}: Years of experience is required.`, 'error');
        if (!fee) return this.showBanner(`Doctor #${i + 1}: Consultation fee is required.`, 'error');
      }
    }

    if (stepNum === 13) {
      const legalName = document.getElementById('billingLegalName').value.trim();
      const billingAddress = document.getElementById('billingAddress').value.trim();
      const billingEmail = document.getElementById('billingEmail').value.trim();

      if (!legalName) return this.showBanner('Please enter legal business name for billing.', 'error');
      if (!billingAddress) return this.showBanner('Please enter registered billing address.', 'error');
      if (!billingEmail || !billingEmail.includes('@')) return this.showBanner('Please provide a valid billing email address.', 'error');
    }

    return true;
  },

  // ==========================================
  // SUBMISSION LOGIC & DUPLICATE PREVENTION
  // ==========================================
  async handleSubmit(event) {
    event.preventDefault();
    if (this.isSubmitting) return;

    for (let s = 1; s <= this.totalSteps; s++) {
      if (!this.validateStep(s)) {
        this.goToStep(s);
        return;
      }
    }

    const payload = this.collectFormData();
    const submitBtn = document.getElementById('btnSubmitForm');
    this.isSubmitting = true;
    submitBtn.disabled = true;
    submitBtn.innerHTML = `<span class="spinner-mini"></span> Submitting Onboarding Securely...`;

    try {
      const res = await fetch('/api/onboarding', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      });

      const data = await res.json();
      if (res.ok && data.success) {
        this.showSuccessScreen(data);
        sessionStorage.removeItem('medibot_onboarding_draft');
      } else {
        throw new Error(data.error || 'Failed to submit onboarding form.');
      }
    } catch (err) {
      this.showBanner(err.message, 'error');
      submitBtn.disabled = false;
      submitBtn.innerHTML = `<i data-lucide="send"></i> <span>Submit Clinic Onboarding</span>`;
      if (window.lucide) lucide.createIcons();
      this.isSubmitting = false;
    }
  },

  collectFormData() {
    // 1. Clinic Info
    const clinicInfo = {
      clinicName: document.getElementById('clinicName').value.trim(),
      completeAddress: document.getElementById('completeAddress').value.trim(),
      city: document.getElementById('city').value.trim(),
      pinCode: document.getElementById('pinCode').value.trim(),
      clinicPhone: document.getElementById('clinicPhone').value.trim(),
      whatsappNumber: document.getElementById('whatsappNumber').value.trim(),
      officialEmail: document.getElementById('officialEmail').value.trim(),
      googleMapsUrl: document.getElementById('googleMapsUrl').value.trim(),
      existingWebsite: document.getElementById('existingWebsite').value.trim(),
      socialLinks: document.getElementById('socialLinks').value.trim()
    };

    // 2. Launch Strategy
    const launchOpt = document.querySelector('input[name="launchOption"]:checked')?.value || 'integrate_existing';
    const websiteLaunch = {
      launchOption: launchOpt,
      existingWebsiteUrl: document.getElementById('launchExistingWebsiteUrl')?.value.trim() || '',
      existingDomain: document.getElementById('launchExistingDomain')?.value.trim() || '',
      preferredDomain: document.getElementById('launchPreferredDomain')?.value.trim() || document.getElementById('launchHelpDomain')?.value.trim() || ''
    };

    // 3. Doctors
    const doctors = this.doctorsList.map(doc => {
      const docId = doc.id;
      const photoMeta = this.uploadedFiles.find(f => f.category === 'doctor_photo' && f.extraId === docId);
      return {
        fullName: document.getElementById(`${docId}_name`)?.value.trim() || '',
        qualification: document.getElementById(`${docId}_qual`)?.value.trim() || '',
        specialization: document.getElementById(`${docId}_spec`)?.value.trim() || '',
        registrationNumber: document.getElementById(`${docId}_reg`)?.value.trim() || '',
        yearsOfExperience: document.getElementById(`${docId}_exp`)?.value.trim() || '',
        consultationFee: document.getElementById(`${docId}_fee`)?.value.trim() || '',
        languages: document.getElementById(`${docId}_langs`)?.value.trim() || 'English, Hindi',
        bio: document.getElementById(`${docId}_bio`)?.value.trim() || '',
        photoFileId: photoMeta?.fileId || null
      };
    });

    // 4. Services
    const services = this.servicesList.map(svc => {
      const svcId = svc.id;
      return {
        name: document.getElementById(`${svcId}_name`)?.value.trim() || '',
        description: document.getElementById(`${svcId}_desc`)?.value.trim() || '',
        fee: document.getElementById(`${svcId}_fee`)?.value.trim() || '',
        duration: document.getElementById(`${svcId}_duration`)?.value.trim() || ''
      };
    }).filter(s => s.name);

    // 5. Timings
    const days = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
    const schedule = {};
    days.forEach(d => {
      const isOpen = document.getElementById(`timing_open_${d}`)?.checked || false;
      const hoursVal = document.getElementById(`timing_hours_${d}`)?.value.trim() || '';
      const breakVal = document.getElementById(`timing_break_${d}`)?.value.trim() || '';
      schedule[d] = {
        open: isOpen,
        hours: hoursVal,
        breakHours: breakVal
      };
    });
    const timings = {
      schedule,
      slotDuration: document.getElementById('slotDuration')?.value || '30 minutes',
      maxAppointmentsPerSlot: document.getElementById('maxAppointmentsPerSlot')?.value || '1'
    };

    // 6. Appointment Settings
    const appointmentSettings = {
      onlineBooking: document.getElementById('aptOnlineBooking')?.value === 'yes',
      onlinePaymentRequired: document.getElementById('aptPaymentRequired')?.value === 'yes',
      walkInsAllowed: document.getElementById('aptWalkIns')?.value === 'allowed',
      confirmationType: document.getElementById('aptConfirmationType')?.value || 'automatic',
      cancellationAllowed: document.getElementById('aptCancellationAllowed')?.value === 'yes',
      cancellationPolicy: document.getElementById('aptCancellationPolicy')?.value.trim() || '',
      reschedulingAllowed: document.getElementById('aptReschedulingAllowed')?.value === 'yes',
      reschedulingPolicy: document.getElementById('aptReschedulingPolicy')?.value.trim() || ''
    };

    // 7. Payment Settings
    const preferredMethods = [];
    if (document.getElementById('payModeUpi')?.checked) preferredMethods.push('UPI');
    if (document.getElementById('payModeCards')?.checked) preferredMethods.push('Cards');
    if (document.getElementById('payModeNetbanking')?.checked) preferredMethods.push('Net Banking');
    if (document.getElementById('payModeClinic')?.checked) preferredMethods.push('Pay at Clinic');

    const paymentSettings = {
      hasRazorpay: document.querySelector('input[name="hasRazorpay"]:checked')?.value || 'no',
      kycStatus: document.getElementById('razorpayKycStatus')?.value.trim() || '',
      preferredMethods
    };

    // 8. Notifications
    const notifications = {
      officialEmail: document.getElementById('notifEmail')?.value.trim() || clinicInfo.officialEmail,
      senderDisplayName: document.getElementById('notifSenderName')?.value.trim() || clinicInfo.clinicName,
      events: {
        appointmentConfirmation: Boolean(document.getElementById('notifEvtConfirm')?.checked),
        paymentConfirmation: Boolean(document.getElementById('notifEvtPayment')?.checked),
        cancellation: Boolean(document.getElementById('notifEvtCancel')?.checked),
        rescheduling: Boolean(document.getElementById('notifEvtReschedule')?.checked),
        reminder: Boolean(document.getElementById('notifEvtReminder')?.checked),
        followUp: Boolean(document.getElementById('notifEvtFollowup')?.checked)
      },
      whatsapp: {
        required: document.getElementById('notifWhatsAppReq')?.value === 'yes',
        provider: document.getElementById('notifWhatsAppProvider')?.value.trim() || ''
      },
      sms: {
        required: document.getElementById('notifSmsReq')?.value === 'yes'
      }
    };

    // 9. Knowledge Base
    const knowledgeBase = {
      clinicFaqs: {
        timings: document.getElementById('faqTimings')?.value.trim() || '',
        location: document.getElementById('faqLocation')?.value.trim() || '',
        emergency: document.getElementById('faqEmergency')?.value.trim() || '',
        insurance: document.getElementById('faqInsurance')?.value.trim() || '',
        payments: document.getElementById('faqPayments')?.value.trim() || ''
      },
      customInfo: document.getElementById('faqDentalNotes')?.value.trim() || ''
    };

    // 10. Booking Fields
    const requiredBookingFields = ['name', 'phone'];
    if (document.getElementById('bkFieldEmail')?.checked) requiredBookingFields.push('email');
    if (document.getElementById('bkFieldService')?.checked) requiredBookingFields.push('service');
    if (document.getElementById('bkFieldDate')?.checked) requiredBookingFields.push('date');
    if (document.getElementById('bkFieldTime')?.checked) requiredBookingFields.push('time');
    if (document.getElementById('bkFieldAge')?.checked) requiredBookingFields.push('age');
    if (document.getElementById('bkFieldGender')?.checked) requiredBookingFields.push('gender');
    if (document.getElementById('bkFieldComplaint')?.checked) requiredBookingFields.push('complaint');

    const bookingFields = {
      requiredFields: requiredBookingFields
    };

    // 11. Branding
    const logoFile = this.uploadedFiles.find(f => f.category === 'logo');
    const photoFiles = this.uploadedFiles.filter(f => f.category === 'clinic_photo').map(f => f.fileId);

    const branding = {
      logoFileId: logoFile?.fileId || null,
      photoFileIds: photoFiles,
      primaryColor: document.getElementById('primaryColor')?.value.trim() || '#06b6d4',
      secondaryColor: document.getElementById('secondaryColor')?.value.trim() || '#0d9488',
      designPreference: document.getElementById('designPreference')?.value || 'Modern',
      referenceWebsite: document.getElementById('referenceWebsite')?.value.trim() || ''
    };

    // 12. Technical Info
    const technicalInfo = {
      existingDomain: document.getElementById('techDomain')?.value.trim() || '',
      domainProvider: document.getElementById('techDomainProvider')?.value.trim() || '',
      existingHosting: document.getElementById('techHosting')?.value.trim() || '',
      websitePlatform: document.getElementById('techPlatform')?.value.trim() || '',
      technicalContact: {
        name: document.getElementById('techContactName')?.value.trim() || '',
        phone: document.getElementById('techContactPhone')?.value.trim() || '',
        email: document.getElementById('techContactEmail')?.value.trim() || ''
      }
    };

    // 13. Billing
    const billing = {
      legalName: document.getElementById('billingLegalName')?.value.trim() || '',
      billingAddress: document.getElementById('billingAddress')?.value.trim() || '',
      billingEmail: document.getElementById('billingEmail')?.value.trim() || '',
      gstin: document.getElementById('billingGstin')?.value.trim() || ''
    };

    // 14. Additional Reqs
    const additionalReqs = {
      notes: document.getElementById('addReqNotes')?.value.trim() || '',
      multipleStaffAccounts: document.getElementById('addReqStaff')?.value === 'yes',
      separateAdminAccount: document.getElementById('addReqAdmin')?.value === 'yes'
    };

    return {
      clinicName: clinicInfo.clinicName,
      email: clinicInfo.officialEmail,
      phone: clinicInfo.clinicPhone,
      clinicInfo,
      websiteLaunch,
      doctors,
      services,
      timings,
      appointmentSettings,
      paymentSettings,
      notifications,
      knowledgeBase,
      bookingFields,
      branding,
      technicalInfo,
      billing,
      additionalReqs,
      files: this.uploadedFiles
    };
  },

  showSuccessScreen(data) {
    document.getElementById('onbProgressCard').classList.add('hidden');
    document.getElementById('onbFormContainer').classList.add('hidden');
    const successScreen = document.getElementById('onbSuccessScreen');
    successScreen.classList.remove('hidden');

    document.getElementById('successRefId').textContent = data.referenceId || 'ONB-2026-XXXX';
    document.getElementById('successDateText').textContent = new Date(data.submittedAt || Date.now()).toLocaleString('en-US', {
      month: 'long',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });

    window.scrollTo({ top: 100, behavior: 'smooth' });
    if (window.lucide) lucide.createIcons();
  },

  copyReferenceId() {
    const ref = document.getElementById('successRefId').textContent;
    navigator.clipboard.writeText(ref).then(() => {
      const btnText = document.getElementById('copyBtnText');
      btnText.textContent = 'Copied!';
      setTimeout(() => { btnText.textContent = 'Copy'; }, 2500);
    });
  },

  showBanner(msg, type = 'error') {
    const banner = document.getElementById('wizardAlertBox');
    if (!banner) return false;
    banner.className = `onb-alert-banner ${type}`;
    banner.innerHTML = `<i data-lucide="${type === 'error' ? 'alert-circle' : 'check-circle'}" class="icon-xs"></i> <span>${this.escapeHtml(msg)}</span>`;
    banner.classList.remove('hidden');
    if (window.lucide) lucide.createIcons();
    return false;
  },

  hideBanner() {
    const banner = document.getElementById('wizardAlertBox');
    if (banner) banner.classList.add('hidden');
  },

  saveDraft() {
    try {
      const draft = {
        clinicName: document.getElementById('clinicName')?.value || '',
        city: document.getElementById('city')?.value || '',
        step: this.currentStep
      };
      sessionStorage.setItem('medibot_onboarding_draft', JSON.stringify(draft));
    } catch (_) {}
  },

  loadDraft() {
    try {
      const raw = sessionStorage.getItem('medibot_onboarding_draft');
      if (raw) {
        const draft = JSON.parse(raw);
        if (draft.clinicName && !document.getElementById('clinicName').value) {
          document.getElementById('clinicName').value = draft.clinicName;
        }
      }
    } catch (_) {}
  },

  escapeHtml(str) {
    return SafeRender.escapeHtml(str);
  }
};

document.addEventListener('DOMContentLoaded', () => {
  OnboardingApp.init();
});
