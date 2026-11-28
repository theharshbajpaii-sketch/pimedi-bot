/**
 * ADMIN.JS - Clinic Owner Dashboard Logic & Data Management
 */

const Admin = {
  token: null,
  user: null,
  clinicData: null,
  appointments: [],
  filteredAppointments: [],
  onboardingSubmissions: [],
  filteredOnboardingSubmissions: [],
  activeOnboardingSubmission: null,
  clinicImageQueues: { doctorPhoto: [], heroPhoto: [], gallery: [] },
  clinicImageUploadActive: false,

  async init() {
    this.bindClinicImageControls();
    this.token = sessionStorage.getItem('pill_access_token');
    const restored = await this.restoreSession();
    if (restored) this.showDashboard();
    else this.showLogin();
  },

  async restoreSession() {
    if (this.token) {
      try {
        const response = await fetch('/api/auth/me', {
          headers: { Authorization: `Bearer ${this.token}` },
          credentials: 'same-origin'
        });
        if (response.ok) {
          const data = await response.json();
          this.user = data.user;
          return true;
        }
      } catch (error) {
        console.error('Unable to validate the saved admin session:', error);
      }
      sessionStorage.removeItem('pill_access_token');
      this.token = null;
    }
    return this.refreshSession();
  },

  async refreshSession() {
    try {
      const response = await fetch('/api/auth/refresh', {
        method: 'POST',
        credentials: 'same-origin'
      });
      if (!response.ok) return false;
      const data = await response.json();
      this.token = data.accessToken;
      this.user = data.user;
      sessionStorage.setItem('pill_access_token', this.token);
      return true;
    } catch (_) {
      return false;
    }
  },

  async apiFetch(url, options = {}, retryAfterRefresh = true) {
    const headers = new Headers(options.headers || {});
    if (this.token) headers.set('Authorization', `Bearer ${this.token}`);
    const response = await fetch(url, { ...options, headers, credentials: 'same-origin' });
    if (response.status === 401 && retryAfterRefresh && await this.refreshSession()) {
      return this.apiFetch(url, options, false);
    }
    return response;
  },

  showLogin() {
    document.getElementById('loginScreen').classList.remove('hidden');
    document.getElementById('dashboardScreen').classList.add('hidden');
  },

  showDashboard() {
    document.getElementById('loginScreen').classList.add('hidden');
    document.getElementById('dashboardScreen').classList.remove('hidden');
    this.loadClinicConfig();
    this.loadAppointments();
    const canReviewOnboarding = ['platform_admin', 'clinic_owner', 'staff'].includes(this.user?.role);
    const onboardingNav = document.getElementById('onboardingTabNav');
    if (onboardingNav) onboardingNav.classList.toggle('hidden', !canReviewOnboarding);
    if (canReviewOnboarding) this.loadOnboardingSubmissions();
    const identity = document.getElementById('adminIdentity');
    if (identity && this.user) identity.textContent = `${this.user.name} • ${this.user.role.replace('_', ' ')}`;
  },

  // Handle Admin Authentication
  async handleLogin(event) {
    event.preventDefault();
    const emailInput = document.getElementById('adminEmail');
    const passwordInput = document.getElementById('adminPassword');
    const alertBox = document.getElementById('loginAlert');
    const submitBtn = document.getElementById('loginBtn');

    submitBtn.disabled = true;
    submitBtn.innerHTML = `<span class="spinner-mini"></span> Verifying...`;

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ email: emailInput.value.trim(), password: passwordInput.value })
      });

      const data = await res.json();
      if (res.ok && data.success) {
        this.token = data.accessToken;
        this.user = data.user;
        sessionStorage.setItem('pill_access_token', this.token);
        this.showDashboard();
        if (alertBox) alertBox.classList.add('hidden');
      } else {
        throw new Error(data.error || 'Invalid password.');
      }
    } catch (err) {
      if (alertBox) {
        alertBox.className = 'booking-alert-msg error';
        alertBox.textContent = err.message;
        alertBox.classList.remove('hidden');
      }
    } finally {
      submitBtn.disabled = false;
      submitBtn.innerHTML = `<i data-lucide="log-in"></i> <span>Authenticate & Enter Dashboard</span>`;
      if (window.lucide) lucide.createIcons();
    }
  },

  async logout() {
    try {
      await this.apiFetch('/api/auth/logout', { method: 'POST' }, false);
    } catch (_) {
      // Clear client state even if the network is unavailable.
    }
    sessionStorage.removeItem('pill_access_token');
    this.token = null;
    this.user = null;
    this.showLogin();
  },

  // Switch Dashboard Tabs
  switchTab(tabId, btn) {
    document.querySelectorAll('.admin-tab-content').forEach(tab => tab.classList.add('hidden'));
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));

    const targetTab = document.getElementById(tabId);
    if (targetTab) targetTab.classList.remove('hidden');
    if (btn) btn.classList.add('active');
  },

  // Load Clinic Configuration
  async loadClinicConfig() {
    try {
      const res = await this.apiFetch('/api/admin/clinic');
      if (!res.ok) throw new Error('Failed to load clinic settings');
      this.clinicData = await res.json();

      this.populateConfigForm(this.clinicData);
      this.updateMetricTiles(this.clinicData);
      this.renderClinicImages(this.clinicData);
      document.getElementById('configAlert')?.classList.add('hidden');
    } catch (err) {
      console.error('Error loading configuration:', err);
      const alertBox = document.getElementById('configAlert');
      if (alertBox) {
        alertBox.className = 'booking-alert-msg error';
        alertBox.textContent = 'Unable to load clinic settings. Please retry or sign in again.';
        alertBox.classList.remove('hidden');
      }
    }
  },

  // Populate form with current values
  populateConfigForm(data) {
    if (!data) return;

    // Clinic Identity
    document.getElementById('cfg_clinic_name').value = data.clinic?.name || '';
    document.getElementById('cfg_clinic_tagline').value = data.clinic?.tagline || '';
    document.getElementById('cfg_clinic_desc').value = data.clinic?.shortDescription || '';
    document.getElementById('cfg_clinic_phone').value = data.clinic?.phone || '';
    document.getElementById('cfg_clinic_emg').value = data.clinic?.emergencyPhone || '';
    document.getElementById('cfg_clinic_email').value = data.clinic?.email || '';

    // Doctor Profile
    document.getElementById('cfg_doc_name').value = data.doctor?.name || '';
    document.getElementById('cfg_doc_qual').value = data.doctor?.qualifications || '';
    document.getElementById('cfg_doc_exp').value = data.doctor?.experience || '';
    document.getElementById('cfg_doc_role').value = data.doctor?.role || '';
    document.getElementById('cfg_doc_bio').value = data.doctor?.bio || '';
    document.getElementById('cfg_doc_specs').value = data.doctor?.specializations ? data.doctor.specializations.join(', ') : '';
    document.getElementById('cfg_doc_langs').value = data.doctor?.languages ? data.doctor.languages.join(', ') : '';

    // Fees & Timings
    const generalFee = data.fees?.generalFormatted || '';
    document.getElementById('cfg_fee_general').value = /^set your price$/i.test(generalFee.trim()) ? '' : generalFee;
    document.getElementById('cfg_fee_followup').value = data.fees?.followUpFormatted || '';
    document.getElementById('cfg_fee_tele').value = data.fees?.teleConsultationFormatted || '';
    document.getElementById('cfg_fee_senior').value = data.fees?.seniorDiscount || '';
    document.getElementById('cfg_timing_weekday').value = data.timings?.weekday || '';
    document.getElementById('cfg_timing_sat').value = data.timings?.saturday || '';
    document.getElementById('cfg_timing_sun').value = data.timings?.sunday || '';

    // Location
    document.getElementById('cfg_loc_address').value = data.clinic?.address || '';
    document.getElementById('cfg_loc_city').value = data.clinic?.city || '';
    document.getElementById('cfg_loc_landmark').value = data.clinic?.landmark || '';
    document.getElementById('cfg_loc_parking').value = data.clinic?.parking || '';
  },

  bindClinicImageControls() {
    document.addEventListener('click', (event) => {
      const button = event.target.closest('[data-image-action]');
      if (!button) return;
      const { imageAction, imageKey, assetId, pendingIndex } = button.dataset;
      if (imageAction === 'upload') this.uploadClinicImageQueue(imageKey);
      if (imageAction === 'cancel') this.cancelClinicImageQueue(imageKey);
      if (imageAction === 'remove') this.removeClinicImage(imageKey);
      if (imageAction === 'remove-gallery') this.removeClinicImage('gallery', assetId);
      if (imageAction === 'replace-gallery') {
        const input = document.querySelector(`.gallery-replace-input[data-asset-id="${CSS.escape(assetId)}"]`);
        input?.click();
      }
      if (imageAction === 'remove-pending') this.removePendingClinicImage(imageKey, Number(pendingIndex));
    });

    document.addEventListener('change', (event) => {
      const input = event.target;
      if (input.matches('.clinic-image-input')) {
        this.queueClinicImageFiles(input.dataset.imageKey, input.files);
        input.value = '';
      } else if (input.matches('.gallery-replace-input')) {
        this.queueClinicImageFiles('gallery', input.files, input.dataset.assetId);
        input.value = '';
      }
    });

    document.querySelectorAll('[data-image-drop]').forEach((dropzone) => {
      dropzone.addEventListener('dragover', (event) => {
        event.preventDefault();
        dropzone.classList.add('is-dragging');
      });
      dropzone.addEventListener('dragleave', () => dropzone.classList.remove('is-dragging'));
      dropzone.addEventListener('drop', (event) => {
        event.preventDefault();
        dropzone.classList.remove('is-dragging');
        this.queueClinicImageFiles(dropzone.dataset.imageDrop, event.dataTransfer?.files);
      });
    });
  },

  queueClinicImageFiles(key, fileList, replaceAssetId) {
    const files = Array.from(fileList || []);
    if (!files.length || !this.clinicImageQueues[key]) return;

    const maxBytes = this.clinicData?.imageLimits?.maxFileSizeBytes || 5 * 1024 * 1024;
    const supportedTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
    const unsupported = files.find((file) => !supportedTypes.has(file.type));
    if (unsupported) {
      this.setClinicImageStatus(key, `${unsupported.name}: choose a JPG, PNG, or WebP image.`, 'error');
      return;
    }
    const oversized = files.find((file) => file.size > maxBytes);
    if (oversized) {
      this.setClinicImageStatus(key, `${oversized.name}: image exceeds the ${Math.floor(maxBytes / (1024 * 1024))} MB limit.`, 'error');
      return;
    }

    if (key !== 'gallery' && files.length > 1) {
      this.setClinicImageStatus(key, 'Choose one image for this photo area.', 'error');
      return;
    }

    let queue = this.clinicImageQueues[key];
    if (key === 'gallery' && !replaceAssetId) {
      const currentCount = this.clinicData?.images?.gallery?.length || 0;
      const queuedAdds = queue.filter((item) => !item.replaceAssetId).length;
      const limit = this.clinicData?.imageLimits?.gallery || 8;
      if (currentCount + queuedAdds + files.length > limit) {
        this.setClinicImageStatus(key, `The gallery limit is ${limit} images. Remove an image or select fewer files.`, 'error');
        return;
      }
    }

    if (replaceAssetId || key !== 'gallery') {
      this.cancelClinicImageQueue(key, false);
      queue = this.clinicImageQueues[key];
    }
    for (const file of files) {
      queue.push({
        file,
        previewUrl: URL.createObjectURL(file),
        replaceAssetId: replaceAssetId || null
      });
    }
    this.setClinicImageStatus(key, 'Preview only — the published image will change after upload succeeds.', '');
    this.renderClinicImageQueue(key);
  },

  renderClinicImages(data) {
    const images = data?.images || {};
    this.setClinicImagePreview('doctorPhoto', images.doctorPhoto);
    this.setClinicImagePreview('heroPhoto', images.heroPhoto);

    const name = data?.doctor?.name || 'Doctor name not configured';
    const designation = data?.doctor?.role || data?.doctor?.qualifications || 'Designation not configured';
    const identity = document.getElementById('doctorPhotoIdentity');
    if (identity) identity.textContent = `${name} · ${designation}`;

    const galleryGrid = document.getElementById('clinicGalleryGrid');
    if (galleryGrid) {
      galleryGrid.replaceChildren();
      const gallery = Array.isArray(images.gallery) ? images.gallery : [];
      if (!gallery.length) {
        const empty = document.createElement('p');
        empty.className = 'clinic-gallery-empty';
        empty.textContent = 'No clinic gallery images uploaded yet.';
        galleryGrid.append(empty);
      } else {
        gallery.forEach((image, index) => {
          const card = document.createElement('article');
          card.className = 'clinic-gallery-item';
          const img = document.createElement('img');
          img.src = image.url;
          img.alt = `Clinic gallery photo ${index + 1}`;
          img.addEventListener('error', () => {
            img.hidden = true;
            card.classList.add('image-missing');
          }, { once: true });

          const actions = document.createElement('div');
          actions.className = 'clinic-gallery-item-actions';
          actions.innerHTML = `
            <button type="button" class="btn btn-secondary btn-sm" data-image-action="replace-gallery" data-asset-id="${this.escapeHtml(image.assetId)}">Replace</button>
            <button type="button" class="btn btn-secondary btn-sm" data-image-action="remove-gallery" data-asset-id="${this.escapeHtml(image.assetId)}">Remove</button>
            <input class="gallery-replace-input" data-asset-id="${this.escapeHtml(image.assetId)}" type="file" accept="image/jpeg,image/png,image/webp" aria-label="Replace gallery image ${index + 1}" hidden>
          `;
          card.append(img, actions);
          galleryGrid.append(card);
        });
      }
    }

    const galleryLimit = data?.imageLimits?.gallery || 8;
    const galleryCount = Array.isArray(images.gallery) ? images.gallery.length : 0;
    const galleryLimitText = document.getElementById('clinicGalleryLimit');
    if (galleryLimitText) galleryLimitText.textContent = `${galleryCount} of ${galleryLimit} gallery images used.`;
    const galleryFormatHelp = document.getElementById('clinicGalleryFormatHelp');
    if (galleryFormatHelp) galleryFormatHelp.textContent = `JPG, PNG, or WebP · up to ${galleryLimit} images`;
    const galleryInput = document.getElementById('clinicGalleryInput');
    if (galleryInput) galleryInput.disabled = galleryCount >= galleryLimit;
    const maxSize = document.getElementById('clinicImageMaxSize');
    if (maxSize) maxSize.textContent = `${Math.floor((data?.imageLimits?.maxFileSizeBytes || 5 * 1024 * 1024) / (1024 * 1024))} MB`;

    for (const key of ['doctorPhoto', 'heroPhoto', 'gallery']) this.renderClinicImageQueue(key);
    if (window.lucide) lucide.createIcons();
  },

  setClinicImagePreview(key, image) {
    const prefix = key === 'doctorPhoto' ? 'doctorPhoto' : 'heroPhoto';
    const img = document.getElementById(`${prefix}CurrentImg`);
    const placeholder = document.getElementById(`${prefix}Placeholder`);
    const pending = document.getElementById(`${prefix}PendingImg`);
    if (!img || !placeholder || !pending) return;

    img.onerror = () => {
      img.hidden = true;
      placeholder.hidden = false;
    };
    if (image?.url) {
      img.src = image.url;
      img.hidden = false;
      placeholder.hidden = true;
    } else {
      img.removeAttribute('src');
      img.hidden = true;
      placeholder.hidden = false;
    }
  },

  renderClinicImageQueue(key) {
    const queue = this.clinicImageQueues[key] || [];
    const ids = key === 'doctorPhoto'
      ? { pending: 'doctorPhotoPendingImg', upload: 'doctorPhotoUpload', cancel: 'doctorPhotoCancel', remove: 'doctorPhotoRemove', progress: 'doctorPhotoProgress', status: 'doctorPhotoStatus' }
      : key === 'heroPhoto'
        ? { pending: 'heroPhotoPendingImg', upload: 'heroPhotoUpload', cancel: 'heroPhotoCancel', remove: 'heroPhotoRemove', progress: 'heroPhotoProgress', status: 'heroPhotoStatus' }
        : { upload: 'clinicGalleryUpload', cancel: 'clinicGalleryCancel', progress: 'clinicGalleryProgress', status: 'clinicGalleryStatus' };

    const card = document.querySelector(`[data-image-card="${key}"]`);
    if (key !== 'gallery') {
      const current = document.getElementById(`${key}CurrentImg`);
      const placeholder = document.getElementById(`${key}Placeholder`);
      const pending = document.getElementById(ids.pending);
      if (queue.length) {
        current.hidden = true;
        placeholder.hidden = true;
        pending.src = queue[0].previewUrl;
        pending.hidden = false;
      } else {
        pending.hidden = true;
        this.setClinicImagePreview(key, this.clinicData?.images?.[key]);
      }
      const removeButton = card?.querySelector('[data-image-action="remove"]');
      if (removeButton) removeButton.hidden = !this.clinicData?.images?.[key];
    } else {
      const pendingGrid = document.getElementById('clinicGalleryPendingGrid');
      if (pendingGrid) {
        pendingGrid.replaceChildren();
        pendingGrid.hidden = !queue.length;
        queue.forEach((item, index) => {
          const pendingCard = document.createElement('div');
          pendingCard.className = 'clinic-gallery-pending-item';
          const img = document.createElement('img');
          img.src = item.previewUrl;
          img.alt = 'Selected clinic photo preview';
          const label = document.createElement('span');
          label.textContent = item.replaceAssetId ? 'Replacement preview' : item.file.name;
          const remove = document.createElement('button');
          remove.type = 'button';
          remove.className = 'btn btn-secondary btn-sm';
          remove.dataset.imageAction = 'remove-pending';
          remove.dataset.imageKey = key;
          remove.dataset.pendingIndex = String(index);
          remove.textContent = 'Remove preview';
          pendingCard.append(img, label, remove);
          pendingGrid.append(pendingCard);
        });
      }
      const removeButton = card?.querySelector('[data-image-action="remove"]');
      if (removeButton) removeButton.hidden = true;
    }

    const uploadButton = card?.querySelector('[data-image-action="upload"]');
    const cancelButton = card?.querySelector('[data-image-action="cancel"]');
    if (uploadButton) {
      uploadButton.disabled = !queue.length || this.clinicImageUploadActive;
      uploadButton.hidden = !queue.length;
    }
    if (cancelButton) cancelButton.hidden = !queue.length || this.clinicImageUploadActive;
    const progress = document.getElementById(ids.progress);
    if (progress && !this.clinicImageUploadActive) {
      progress.value = 0;
      progress.hidden = true;
    }
    if (ids.status && !document.getElementById(ids.status)?.textContent) {
      this.setClinicImageStatus(key, '', '');
    }
  },

  setClinicImageStatus(key, message, state) {
    const statusId = key === 'doctorPhoto' ? 'doctorPhotoStatus' : key === 'heroPhoto' ? 'heroPhotoStatus' : 'clinicGalleryStatus';
    const status = document.getElementById(statusId);
    if (!status) return;
    status.textContent = message;
    status.className = `clinic-image-status${state ? ` is-${state}` : ''}`;
  },

  cancelClinicImageQueue(key, clearStatus = true) {
    for (const item of this.clinicImageQueues[key] || []) URL.revokeObjectURL(item.previewUrl);
    this.clinicImageQueues[key] = [];
    if (clearStatus) this.setClinicImageStatus(key, '', '');
    this.renderClinicImageQueue(key);
  },

  removePendingClinicImage(key, index) {
    const item = this.clinicImageQueues[key]?.[index];
    if (!item) return;
    URL.revokeObjectURL(item.previewUrl);
    this.clinicImageQueues[key].splice(index, 1);
    this.renderClinicImageQueue(key);
  },

  async uploadClinicImageQueue(key) {
    const queue = this.clinicImageQueues[key];
    if (!queue?.length || this.clinicImageUploadActive) return;
    this.clinicImageUploadActive = true;
    this.renderClinicImageQueue(key);
    let uploaded = 0;

    while (queue.length) {
      const item = queue[0];
      this.setClinicImageStatus(key, `Uploading ${item.file.name}…`, '');
      try {
        const result = await this.sendClinicImage(key, item);
        this.clinicData.images = result.images;
        this.clinicData.imageLimits = result.imageLimits || this.clinicData.imageLimits;
        URL.revokeObjectURL(item.previewUrl);
        queue.shift();
        uploaded += 1;
        this.renderClinicImages(this.clinicData);
      } catch (error) {
        this.setClinicImageStatus(key, error.message || 'Image upload failed. Please try again.', 'error');
        break;
      }
    }

    this.clinicImageUploadActive = false;
    this.renderClinicImages(this.clinicData);
    if (!queue.length && uploaded) {
      this.setClinicImageStatus(key, `${uploaded} image${uploaded === 1 ? '' : 's'} saved and published successfully.`, 'success');
    }
  },

  sendClinicImage(key, item, retry = true) {
    const routeKind = key === 'doctorPhoto' ? 'doctor-photo' : key === 'heroPhoto' ? 'hero-photo' : 'gallery';
    const clinicId = this.user?.clinicId;
    const url = `/api/admin/clinic/images/${routeKind}${clinicId ? `?clinicId=${encodeURIComponent(clinicId)}` : ''}`;
    const formData = new FormData();
    if (item.replaceAssetId) formData.append('replaceAssetId', item.replaceAssetId);
    formData.append('image', item.file);

    return new Promise((resolve, reject) => {
      const request = new XMLHttpRequest();
      request.open('POST', url);
      request.withCredentials = true;
      if (this.token) request.setRequestHeader('Authorization', `Bearer ${this.token}`);

      request.upload.addEventListener('progress', (event) => {
        if (!event.lengthComputable) return;
        const progressId = key === 'doctorPhoto' ? 'doctorPhotoProgress' : key === 'heroPhoto' ? 'heroPhotoProgress' : 'clinicGalleryProgress';
        const progress = document.getElementById(progressId);
        if (progress) {
          progress.hidden = false;
          progress.value = Math.round((event.loaded / event.total) * 100);
        }
      });
      request.addEventListener('load', async () => {
        let response;
        try {
          response = JSON.parse(request.responseText);
        } catch (_) {
          response = {};
        }
        if (request.status === 401 && retry && await this.refreshSession()) {
          this.sendClinicImage(key, item, false).then(resolve, reject);
          return;
        }
        if (request.status < 200 || request.status >= 300 || !response.success) {
          reject(new Error(response.error || 'Image upload failed. Please try again.'));
          return;
        }
        resolve(response);
      });
      request.addEventListener('error', () => reject(new Error('Network error while uploading the image.')));
      request.addEventListener('abort', () => reject(new Error('Image upload was cancelled.')));
      request.send(formData);
    });
  },

  async removeClinicImage(key, assetId) {
    const image = key === 'gallery'
      ? this.clinicData?.images?.gallery?.find((entry) => entry.assetId === assetId)
      : this.clinicData?.images?.[key];
    if (!image) return;
    if (!window.confirm('Remove this published clinic image?')) return;

    const routeKind = key === 'doctorPhoto' ? 'doctor-photo' : key === 'heroPhoto' ? 'hero-photo' : 'gallery';
    const clinicId = this.user?.clinicId;
    const suffix = clinicId ? `?clinicId=${encodeURIComponent(clinicId)}` : '';
    try {
      const response = await this.apiFetch(`/api/admin/clinic/images/${routeKind}/${encodeURIComponent(image.assetId)}${suffix}`, {
        method: 'DELETE'
      });
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.error || 'Unable to remove the image.');
      this.clinicData.images = data.images;
      this.renderClinicImages(this.clinicData);
      this.setClinicImageStatus(key, 'Image removed from the public profile.', 'success');
    } catch (error) {
      this.setClinicImageStatus(key, error.message || 'Unable to remove the image.', 'error');
    }
  },

  updateMetricTiles(data) {
    const doctorName = String(data?.doctor?.name || '').trim();
    const isDoctorPlaceholder = /^dr\.?\s*your name$/i.test(doctorName);
    document.getElementById('statDoctorName').textContent = doctorName && !isDoctorPlaceholder ? doctorName : 'Not configured';

    const generalFee = String(data?.fees?.generalFormatted || '').trim();
    const isFeePlaceholder = /^set your price$/i.test(generalFee);
    document.getElementById('statConsultFee').textContent = generalFee && !isFeePlaceholder
      ? generalFee.split('/')[0].trim()
      : 'Not configured';
  },

  // Save updated clinic settings
  async saveClinicConfig(event) {
    event.preventDefault();
    const alertBox = document.getElementById('configAlert');
    const saveBtn = document.getElementById('saveConfigBtn');

    // Build payload
    const specsRaw = document.getElementById('cfg_doc_specs').value;
    const langsRaw = document.getElementById('cfg_doc_langs').value;

    const payload = {
      clinic: {
        name: document.getElementById('cfg_clinic_name').value.trim(),
        tagline: document.getElementById('cfg_clinic_tagline').value.trim(),
        shortDescription: document.getElementById('cfg_clinic_desc').value.trim(),
        phone: document.getElementById('cfg_clinic_phone').value.trim(),
        emergencyPhone: document.getElementById('cfg_clinic_emg').value.trim(),
        email: document.getElementById('cfg_clinic_email').value.trim(),
        address: document.getElementById('cfg_loc_address').value.trim(),
        city: document.getElementById('cfg_loc_city').value.trim(),
        landmark: document.getElementById('cfg_loc_landmark').value.trim(),
        parking: document.getElementById('cfg_loc_parking').value.trim()
      },
      doctor: {
        name: document.getElementById('cfg_doc_name').value.trim(),
        qualifications: document.getElementById('cfg_doc_qual').value.trim(),
        experience: document.getElementById('cfg_doc_exp').value.trim(),
        role: document.getElementById('cfg_doc_role').value.trim(),
        bio: document.getElementById('cfg_doc_bio').value.trim(),
        specializations: specsRaw.split(',').map(s => s.trim()).filter(Boolean),
        languages: langsRaw.split(',').map(s => s.trim()).filter(Boolean)
      },
      fees: {
        generalFormatted: document.getElementById('cfg_fee_general').value.trim(),
        followUpFormatted: document.getElementById('cfg_fee_followup').value.trim(),
        teleConsultationFormatted: document.getElementById('cfg_fee_tele').value.trim(),
        seniorDiscount: document.getElementById('cfg_fee_senior').value.trim()
      },
      timings: {
        weekday: document.getElementById('cfg_timing_weekday').value.trim(),
        saturday: document.getElementById('cfg_timing_sat').value.trim(),
        sunday: document.getElementById('cfg_timing_sun').value.trim()
      }
    };

    saveBtn.disabled = true;
    saveBtn.innerHTML = `<span class="spinner-mini"></span> Saving securely...`;

    try {
      const res = await this.apiFetch('/api/admin/clinic', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      });

      const data = await res.json();
      if (res.ok && data.success) {
        this.clinicData = data.data;
        this.updateMetricTiles(this.clinicData);
        this.renderClinicImages(this.clinicData);
        if (alertBox) {
          alertBox.className = 'booking-alert-msg success';
          alertBox.textContent = 'Configuration saved and synced to live website successfully!';
          alertBox.classList.remove('hidden');
          setTimeout(() => alertBox.classList.add('hidden'), 5000);
        }
      } else {
        throw new Error(data.error || 'Failed to update clinic configuration.');
      }
    } catch (err) {
      if (alertBox) {
        alertBox.className = 'booking-alert-msg error';
        alertBox.textContent = err.message;
        alertBox.classList.remove('hidden');
      }
    } finally {
      saveBtn.disabled = false;
      saveBtn.innerHTML = `<i data-lucide="save"></i> <span>Save & Sync Configuration</span>`;
      if (window.lucide) lucide.createIcons();
    }
  },

  // ==========================================
  // APPOINTMENTS MANAGEMENT
  // ==========================================
  async loadAppointments() {
    try {
      const res = await this.apiFetch('/api/admin/appointments');
      if (!res.ok) throw new Error('Failed to fetch appointments');
      this.appointments = await res.json();
      this.filteredAppointments = [...this.appointments];
      
      document.getElementById('statBookingsCount').textContent = this.appointments.length;
      document.getElementById('tabAptBadge').textContent = this.appointments.length;

      this.renderAppointmentsTable();
    } catch (err) {
      console.error('Error loading appointments:', err);
      const tbody = document.getElementById('appointmentsTableBody');
      if (tbody) {
        tbody.innerHTML = `
          <tr>
            <td colspan="8" class="text-center text-muted" style="padding: 2.5rem;">
              Unable to load appointments. Please use Refresh to try again.
            </td>
          </tr>
        `;
      }
    }
  },

  filterAppointments() {
    const search = (document.getElementById('aptSearchInput')?.value || '').toLowerCase();
    const statusFilter = document.getElementById('aptStatusFilter')?.value || 'ALL';

    this.filteredAppointments = this.appointments.filter(apt => {
      const matchesSearch =
        String(apt.patientName || '').toLowerCase().includes(search) ||
        String(apt.phone || '').toLowerCase().includes(search) ||
        String(apt.reason || '').toLowerCase().includes(search) ||
        String(apt.id || '').toLowerCase().includes(search);

      const matchesStatus = statusFilter === 'ALL' || apt.status === statusFilter;

      return matchesSearch && matchesStatus;
    });

    this.renderAppointmentsTable();
  },

  renderAppointmentsTable() {
    const tbody = document.getElementById('appointmentsTableBody');
    if (!tbody) return;

    if (this.filteredAppointments.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="8" class="text-center text-muted" style="padding: 2.5rem;">
            <i data-lucide="inbox" class="icon-lg mb-2"></i>
            <p>No matching appointment records found.</p>
          </td>
        </tr>
      `;
      if (window.lucide) lucide.createIcons();
      return;
    }

    tbody.innerHTML = this.filteredAppointments.map(apt => {
      const status = String(apt.status || 'Confirmed');
      const statusClass = this.statusClass(status);
      return `
        <tr>
          <td><strong class="text-cyan">${this.escapeHtml(apt.id)}</strong></td>
          <td><strong>${this.escapeHtml(apt.patientName)}</strong></td>
          <td>
            <div>${this.escapeHtml(apt.phone)}</div>
            ${apt.email ? `<small class="text-muted">${this.escapeHtml(apt.email)}</small>` : ''}
          </td>
          <td>
            <div><i data-lucide="calendar" class="icon-xs text-teal"></i> ${this.escapeHtml(apt.date)}</div>
            <small class="text-muted"><i data-lucide="clock" class="icon-xs"></i> ${this.escapeHtml(apt.timeSlot)}</small>
          </td>
          <td><span title="${this.escapeHtml(apt.reason)}">${this.escapeHtml(apt.reason || 'General Consultation')}</span></td>
          <td><span class="source-tag"><i data-lucide="bot" class="icon-xs"></i> ${this.escapeHtml(apt.source || 'Web')}</span></td>
          <td>
            <span class="status-tag ${statusClass}">
              ${this.escapeHtml(status)}
            </span>
          </td>
          <td>
            <select class="glass-select font-sm" data-appointment-id="${this.escapeHtml(apt.id)}" aria-label="Update appointment status">
              <option value="Confirmed" ${status === 'Confirmed' ? 'selected' : ''}>Confirmed</option>
              <option value="Pending" ${status === 'Pending' ? 'selected' : ''}>Pending</option>
              <option value="Completed" ${status === 'Completed' ? 'selected' : ''}>Completed</option>
              <option value="Cancelled" ${status === 'Cancelled' ? 'selected' : ''}>Cancelled</option>
            </select>
          </td>
        </tr>
      `;
    }).join('');

    tbody.querySelectorAll('select[data-appointment-id]').forEach((select) => {
      select.addEventListener('change', () => this.updateAppointmentStatus(select.dataset.appointmentId, select.value));
    });
    if (window.lucide) lucide.createIcons();
  },

  async updateAppointmentStatus(id, newStatus) {
    try {
      const res = await this.apiFetch(`/api/admin/appointments/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: newStatus })
      });

      if (res.ok) {
        const apt = this.appointments.find(a => a.id === id);
        if (apt) apt.status = newStatus;
        this.filterAppointments();
      } else {
        const data = await res.json();
        throw new Error(data.error || 'Failed to update appointment status.');
      }
    } catch (err) {
      alert(err.message);
    }
  },

  exportAppointmentsCSV() {
    if (this.appointments.length === 0) {
      alert('No appointments to export');
      return;
    }

    const headers = ['Booking ID', 'Patient Name', 'Phone', 'Email', 'Date', 'Time Slot', 'Reason', 'Source', 'Status', 'Created At'];
    const rows = this.appointments.map((appointment) => [
      appointment.id,
      appointment.patientName,
      appointment.phone,
      appointment.email,
      appointment.date,
      appointment.timeSlot,
      appointment.reason,
      appointment.source,
      appointment.status,
      appointment.createdAt
    ]);
    const csvCell = (value) => {
      let text = String(value ?? '');
      if (/^[\s]*[=+\-@]/.test(text)) text = `'${text}`;
      return `"${text.replace(/"/g, '""')}"`;
    };
    const csvContent = [headers, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
    const encodedUri = URL.createObjectURL(new Blob([csvContent], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `clinic_appointments_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(encodedUri);
  },

  // ==========================================
  // ONBOARDING SUBMISSIONS MANAGEMENT
  // ==========================================
  async loadOnboardingSubmissions() {
    try {
      const res = await this.apiFetch('/api/admin/onboarding');
      if (!res.ok) throw new Error('Failed to fetch onboarding submissions');
      this.onboardingSubmissions = await res.json();
      this.filteredOnboardingSubmissions = [...this.onboardingSubmissions];

      const pendingCount = this.onboardingSubmissions.filter(s => s.status === 'submitted' || s.status === 'under_review').length;
      const badge = document.getElementById('tabOnbBadge');
      if (badge) badge.textContent = pendingCount;

      this.renderOnboardingTable();
    } catch (err) {
      console.error('Error loading onboarding submissions:', err);
      const tbody = document.getElementById('onboardingTableBody');
      if (tbody) {
        tbody.innerHTML = `
          <tr>
            <td colspan="7" class="text-center text-muted" style="padding: 2.5rem;">
              Unable to load onboarding requests. Please use Refresh to try again.
            </td>
          </tr>
        `;
      }
    }
  },

  filterOnboardingSubmissions() {
    const search = (document.getElementById('onbSearchInput')?.value || '').toLowerCase();
    const statusFilter = document.getElementById('onbStatusFilter')?.value || 'ALL';

    this.filteredOnboardingSubmissions = this.onboardingSubmissions.filter(sub => {
      const matchesSearch =
        (sub.clinicName && sub.clinicName.toLowerCase().includes(search)) ||
        (sub.referenceId && sub.referenceId.toLowerCase().includes(search)) ||
        (sub.email && sub.email.toLowerCase().includes(search)) ||
        (sub.phone && sub.phone.toLowerCase().includes(search));

      const matchesStatus = statusFilter === 'ALL' || (sub.status && sub.status.toLowerCase() === statusFilter.toLowerCase());

      return matchesSearch && matchesStatus;
    });

    this.renderOnboardingTable();
  },

  renderOnboardingTable() {
    const tbody = document.getElementById('onboardingTableBody');
    if (!tbody) return;

    if (this.filteredOnboardingSubmissions.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="7" class="text-center text-muted" style="padding: 2.5rem;">
            <i data-lucide="clipboard-x" class="icon-lg mb-2"></i>
            <p>No matching clinic onboarding submissions found.</p>
          </td>
        </tr>
      `;
      if (window.lucide) lucide.createIcons();
      return;
    }

    tbody.innerHTML = this.filteredOnboardingSubmissions.map(sub => {
      const status = String(sub.status || 'submitted');
      const statusClass = this.statusClass(status);
      const idOrRef = String(sub.id || sub.referenceId || '');
      const docsCount = Array.isArray(sub.doctors) ? sub.doctors.length : 0;
      const svcsCount = Array.isArray(sub.services) ? sub.services.length : 0;
      const submittedDate = sub.submittedAt ? new Date(sub.submittedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : 'Recent';

      return `
        <tr>
          <td><strong class="text-cyan">${this.escapeHtml(sub.referenceId)}</strong></td>
          <td>
            <strong>${this.escapeHtml(sub.clinicName)}</strong>
            ${sub.clinicInfo?.city ? `<br><small class="text-muted"><i data-lucide="map-pin" class="icon-xs"></i> ${this.escapeHtml(sub.clinicInfo.city)}</small>` : ''}
          </td>
          <td>
            <div>${this.escapeHtml(sub.phone || '')}</div>
            <small class="text-muted">${this.escapeHtml(sub.email || '')}</small>
          </td>
          <td>
            <span class="source-tag">${docsCount} Doctor${docsCount === 1 ? '' : 's'}</span>
            <span class="source-tag">${svcsCount} Service${svcsCount === 1 ? '' : 's'}</span>
          </td>
          <td><span class="font-sm text-muted">${submittedDate}</span></td>
          <td>
            <span class="status-tag ${statusClass}">
              ${this.escapeHtml(this.formatStatus(status))}
            </span>
          </td>
          <td>
            <div style="display: flex; gap: 0.5rem; align-items: center;">
              <button class="btn btn-secondary btn-sm" data-onboarding-id="${this.escapeHtml(idOrRef)}">
                <i data-lucide="eye" class="icon-xs"></i> View
              </button>
              <select class="glass-select font-sm" data-onboarding-status-id="${this.escapeHtml(idOrRef)}" style="width: auto; padding: 0.35rem 0.5rem;" aria-label="Update onboarding status">
                <option value="submitted" ${status === 'submitted' ? 'selected' : ''}>Submitted</option>
                <option value="under_review" ${status === 'under_review' ? 'selected' : ''}>Under Review</option>
                <option value="in_progress" ${status === 'in_progress' ? 'selected' : ''}>In Progress</option>
                <option value="awaiting_information" ${status === 'awaiting_information' ? 'selected' : ''}>Awaiting Info</option>
                <option value="ready_for_deployment" ${status === 'ready_for_deployment' ? 'selected' : ''}>Ready for Deploy</option>
                <option value="completed" ${status === 'completed' ? 'selected' : ''}>Completed</option>
                <option value="draft" ${status === 'draft' ? 'selected' : ''}>Draft</option>
              </select>
            </div>
          </td>
        </tr>
      `;
    }).join('');

    tbody.querySelectorAll('button[data-onboarding-id]').forEach((button) => {
      button.addEventListener('click', () => this.openOnboardingModal(button.dataset.onboardingId));
    });
    tbody.querySelectorAll('select[data-onboarding-status-id]').forEach((select) => {
      select.addEventListener('change', () => this.updateOnboardingStatus(select.dataset.onboardingStatusId, select.value));
    });
    if (window.lucide) lucide.createIcons();
  },

  async openOnboardingModal(idOrRef) {
    try {
      const res = await this.apiFetch(`/api/admin/onboarding/${encodeURIComponent(idOrRef)}`);
      if (!res.ok) throw new Error('Failed to fetch onboarding submission details');
      const sub = await res.json();
      this.activeOnboardingSubmission = sub;

      document.getElementById('modalRefId').textContent = sub.referenceId;
      document.getElementById('modalClinicTitle').textContent = sub.clinicName;
      document.getElementById('modalStatusTag').textContent = this.formatStatus(sub.status);
      document.getElementById('modalStatusTag').className = `status-tag ${this.statusClass(sub.status || 'submitted')}`;
      document.getElementById('modalSubmitDate').textContent = `Submitted on ${new Date(sub.submittedAt || sub.createdAt).toLocaleString('en-US')}`;
      document.getElementById('modalStatusSelect').value = sub.status || 'submitted';

      this.renderOnboardingReviewDetails(sub);

      document.getElementById('onboardingReviewModal').classList.remove('hidden');
      if (window.lucide) lucide.createIcons();
    } catch (err) {
      alert(err.message);
    }
  },

  closeOnboardingModal() {
    document.getElementById('onboardingReviewModal').classList.add('hidden');
    this.activeOnboardingSubmission = null;
  },

  renderOnboardingReviewDetails(sub) {
    const container = document.getElementById('modalReviewContent');
    if (!container) return;

    const doctors = Array.isArray(sub.doctors) ? sub.doctors : [];
    const services = Array.isArray(sub.services) ? sub.services : [];
    const files = Array.isArray(sub.files) ? sub.files : [];
    const preferredMethods = Array.isArray(sub.paymentSettings?.preferredMethods)
      ? sub.paymentSettings.preferredMethods.map((method) => this.escapeHtml(method)).join(', ')
      : '';
    const existingWebsiteUrl = SafeRender.safeHttpUrl(sub.websiteLaunch?.existingWebsiteUrl);
    const primaryColor = this.safeColor(sub.branding?.primaryColor, '#147d83');
    const secondaryColor = this.safeColor(sub.branding?.secondaryColor, '#0b5d63');

    const doctorsHtml = doctors.map((doc, idx) => `
      <div class="glass-card" style="padding: 1rem; margin-bottom: 0.75rem; background: rgba(2, 6, 23, 0.4);">
        <h4 style="margin: 0 0 0.5rem; color: #a5f3fc;"><i data-lucide="user"></i> Doctor #${idx + 1}: ${this.escapeHtml(doc.fullName)}</h4>
        <div style="font-size: 0.875rem; line-height: 1.6; color: #cbd5e1;">
          <div><strong>Qualifications:</strong> ${this.escapeHtml(doc.qualification)}</div>
          <div><strong>Specialization:</strong> ${this.escapeHtml(doc.specialization)}</div>
          ${doc.registrationNumber ? `<div><strong>Reg Number:</strong> ${this.escapeHtml(doc.registrationNumber)}</div>` : ''}
          <div><strong>Experience:</strong> ${this.escapeHtml(doc.yearsOfExperience)} | <strong>Fee:</strong> ₹${this.escapeHtml(doc.consultationFee)}</div>
          <div><strong>Languages:</strong> ${this.escapeHtml(Array.isArray(doc.languages) ? doc.languages.join(', ') : doc.languages)}</div>
          ${doc.bio ? `<div style="margin-top: 0.25rem;"><strong>Bio:</strong> ${this.escapeHtml(doc.bio)}</div>` : ''}
          ${doc.photoFileId ? `<div style="margin-top: 0.5rem;"><button type="button" class="btn btn-secondary btn-sm" data-private-file-id="${this.escapeHtml(doc.photoFileId)}"><i data-lucide="image" class="icon-xs"></i> View Doctor Photo</button></div>` : ''}
        </div>
      </div>
    `).join('') || '<p class="text-muted">No doctors listed.</p>';

    const servicesHtml = services.map((svc, idx) => `
      <div class="glass-card" style="padding: 0.85rem; margin-bottom: 0.5rem; background: rgba(2, 6, 23, 0.4);">
        <div style="display: flex; justify-content: space-between; align-items: center;">
          <strong style="color: #fff;">${idx + 1}. ${this.escapeHtml(svc.name)}</strong>
          <span style="color: #34d399; font-weight: 600;">₹${this.escapeHtml(svc.fee || 'Custom')} (${this.escapeHtml(svc.duration || '30 mins')})</span>
        </div>
        ${svc.description ? `<p style="font-size: 0.825rem; color: #94a3b8; margin: 0.25rem 0 0;">${this.escapeHtml(svc.description)}</p>` : ''}
      </div>
    `).join('') || '<p class="text-muted">No services configured.</p>';

    const timingsObj = sub.timings?.schedule || {};
    const daysArr = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
    const timingsRows = daysArr.map(d => {
      const dayData = timingsObj[d] || {};
      const dayName = d.charAt(0).toUpperCase() + d.slice(1);
      return `
        <tr>
          <td style="padding: 0.4rem 0.75rem; font-weight: 600;">${dayName}</td>
          <td style="padding: 0.4rem 0.75rem;"><span class="status-tag ${dayData.open ? 'confirmed' : 'cancelled'}">${dayData.open ? 'Open' : 'Closed'}</span></td>
          <td style="padding: 0.4rem 0.75rem;">${dayData.open ? this.escapeHtml(dayData.hours || '10:00 AM – 08:00 PM') : 'Closed'}</td>
          <td style="padding: 0.4rem 0.75rem; color: #94a3b8;">${dayData.breakHours ? this.escapeHtml(dayData.breakHours) : '—'}</td>
        </tr>
      `;
    }).join('');

    const filesHtml = files.map(f => `
      <div style="display: inline-flex; align-items: center; gap: 0.5rem; background: rgba(255, 255, 255, 0.05); border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 6px; padding: 0.4rem 0.75rem; font-size: 0.8rem;">
        <i data-lucide="paperclip" class="icon-xs text-teal"></i>
        <span>${this.escapeHtml(f.originalName)} (${Math.round(f.size / 1024)} KB)</span>
        <button type="button" class="btn btn-glass-sm" style="padding: 0.2rem 0.5rem;" data-private-file-id="${this.escapeHtml(f.fileId)}">View</button>
      </div>
    `).join('') || '<span class="text-muted">No files uploaded.</span>';

    container.innerHTML = `
      <div class="config-grid" style="grid-template-columns: 1fr 1fr; gap: 1rem;">
        <!-- STEP 1 & 2: Clinic & Launch -->
        <div class="glass-card config-card" style="padding: 1.25rem;">
          <h4 style="margin: 0 0 0.75rem; color: #a5f3fc;"><i data-lucide="building-2"></i> Clinic &amp; Launch Details</h4>
          <div style="font-size: 0.875rem; line-height: 1.6;">
            <div><strong>Address:</strong> ${this.escapeHtml(sub.clinicInfo?.completeAddress || '')}</div>
            <div><strong>City &amp; PIN:</strong> ${this.escapeHtml(sub.clinicInfo?.city || '')} - ${this.escapeHtml(sub.clinicInfo?.pinCode || '')}</div>
            <div><strong>Phone:</strong> ${this.escapeHtml(sub.clinicInfo?.clinicPhone || '')} | <strong>WhatsApp:</strong> ${this.escapeHtml(sub.clinicInfo?.whatsappNumber || 'N/A')}</div>
            <div><strong>Official Email:</strong> ${this.escapeHtml(sub.clinicInfo?.officialEmail || '')}</div>
            <div><strong>Launch Option:</strong> ${this.escapeHtml(sub.websiteLaunch?.launchOption || '')}</div>
            ${existingWebsiteUrl ? `<div><strong>Existing Website:</strong> <a href="${this.escapeHtml(existingWebsiteUrl)}" target="_blank" rel="noopener noreferrer" class="link-styled">${this.escapeHtml(sub.websiteLaunch.existingWebsiteUrl)}</a></div>` : ''}
            ${sub.websiteLaunch?.preferredDomain ? `<div><strong>Preferred Domain:</strong> ${this.escapeHtml(sub.websiteLaunch.preferredDomain)}</div>` : ''}
          </div>
        </div>

        <!-- STEP 7, 8, 13: Payment, Notifications & Billing -->
        <div class="glass-card config-card" style="padding: 1.25rem;">
          <h4 style="margin: 0 0 0.75rem; color: #a5f3fc;"><i data-lucide="credit-card"></i> Payment &amp; Billing</h4>
          <div style="font-size: 0.875rem; line-height: 1.6;">
            <div><strong>Razorpay Account:</strong> ${this.escapeHtml(sub.paymentSettings?.hasRazorpay || 'No')} (${this.escapeHtml(sub.paymentSettings?.kycStatus || 'Not specified')})</div>
            <div><strong>Accepted Modes:</strong> ${preferredMethods}</div>
            <div><strong>Legal Name:</strong> ${this.escapeHtml(sub.billing?.legalName || '')}</div>
            <div><strong>Billing Email:</strong> ${this.escapeHtml(sub.billing?.billingEmail || '')}</div>
            <div><strong>GSTIN:</strong> ${this.escapeHtml(sub.billing?.gstin || 'Unregistered / None')}</div>
            <div><strong>Billing Address:</strong> ${this.escapeHtml(sub.billing?.billingAddress || '')}</div>
          </div>
        </div>

      </div>

      <!-- STEP 3: Doctors -->
      <div class="glass-card config-card mt-3" style="padding: 1.25rem;">
        <h4 style="margin: 0 0 0.75rem; color: #a5f3fc;"><i data-lucide="stethoscope"></i> Doctors (${doctors.length})</h4>
        ${doctorsHtml}
      </div>

      <!-- STEP 4 & 5: Services & Timings -->
      <div class="config-grid mt-3" style="grid-template-columns: 1fr 1fr; gap: 1rem;">
        <div class="glass-card config-card" style="padding: 1.25rem;">
          <h4 style="margin: 0 0 0.75rem; color: #a5f3fc;"><i data-lucide="sparkles"></i> Dental Services (${services.length})</h4>
          <div style="max-height: 280px; overflow-y: auto;">
            ${servicesHtml}
          </div>
        </div>

        <div class="glass-card config-card" style="padding: 1.25rem;">
          <h4 style="margin: 0 0 0.75rem; color: #a5f3fc;"><i data-lucide="clock"></i> Weekly Schedule &amp; Slots</h4>
          <div style="font-size: 0.85rem; margin-bottom: 0.5rem;"><strong>Slot Duration:</strong> ${this.escapeHtml(sub.timings?.slotDuration || '30 mins')} | <strong>Capacity:</strong> ${this.escapeHtml(sub.timings?.maxAppointmentsPerSlot || '1 patient')}</div>
          <table class="glass-table font-sm" style="width: 100%;">
            <tbody>${timingsRows}</tbody>
          </table>
        </div>
      </div>

      <!-- STEP 6, 9, 11: Rules, AI Knowledge & Branding -->
      <div class="glass-card config-card mt-3" style="padding: 1.25rem;">
        <h4 style="margin: 0 0 0.75rem; color: #a5f3fc;"><i data-lucide="bot"></i> MediBot Knowledge &amp; Branding</h4>
        <div style="font-size: 0.875rem; line-height: 1.6;">
          <div><strong>Online Booking:</strong> ${sub.appointmentSettings?.onlineBooking ? 'Enabled' : 'Disabled'} | <strong>Online Payment:</strong> ${sub.appointmentSettings?.onlinePaymentRequired ? 'Required' : 'Not Required'}</div>
          <div><strong>Confirmation:</strong> ${this.escapeHtml(sub.appointmentSettings?.confirmationType || 'Automatic')}</div>
          <div><strong>Design Preference:</strong> ${this.escapeHtml(sub.branding?.designPreference || 'Modern')} (Colors: <span style="display: inline-block; width: 12px; height: 12px; background: ${primaryColor}; border-radius: 2px;"></span> ${primaryColor}, <span style="display: inline-block; width: 12px; height: 12px; background: ${secondaryColor}; border-radius: 2px;"></span> ${secondaryColor})</div>
          ${sub.knowledgeBase?.customInfo ? `<div style="margin-top: 0.5rem;"><strong>Custom Dental Knowledge:</strong><br><em style="color: #94a3b8;">${this.escapeHtml(sub.knowledgeBase.customInfo)}</em></div>` : ''}
          ${sub.additionalReqs?.notes ? `<div style="margin-top: 0.5rem;"><strong>Additional Notes / Features:</strong><br><em style="color: #94a3b8;">${this.escapeHtml(sub.additionalReqs.notes)}</em></div>` : ''}
        </div>
      </div>

      <!-- Attached Private Files -->
      <div class="glass-card config-card mt-3" style="padding: 1.25rem;">
        <h4 style="margin: 0 0 0.75rem; color: #a5f3fc;"><i data-lucide="paperclip"></i> Uploaded Private Files (${files.length})</h4>
        <div style="display: flex; flex-wrap: wrap; gap: 0.5rem;">
          ${filesHtml}
        </div>
      </div>

      <!-- Admin Internal Notes Area -->
      <div class="form-group mt-3" style="margin-bottom: 0;">
        <label for="modalAdminNotes" class="form-label">Admin Review Notes &amp; Deployment Checklist</label>
        <textarea id="modalAdminNotes" class="glass-textarea" rows="2" placeholder="Internal onboarding review notes (e.g. Domain bought, Razorpay webhook linked, DNS mapped)...">${this.escapeHtml(sub.adminNotes || '')}</textarea>
      </div>
    `;
    container.querySelectorAll('[data-private-file-id]').forEach((button) => {
      button.addEventListener('click', () => this.viewPrivateFile(button.dataset.privateFileId));
    });
  },

  async updateOnboardingStatus(idOrRef, newStatus) {
    try {
      const res = await this.apiFetch(`/api/admin/onboarding/${encodeURIComponent(idOrRef)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: newStatus })
      });

      if (res.ok) {
        const sub = this.onboardingSubmissions.find(s => s.id === idOrRef || s.referenceId === idOrRef);
        if (sub) sub.status = newStatus;
        this.filterOnboardingSubmissions();
      } else {
        const data = await res.json();
        alert(data.error || 'Failed to update status');
      }
    } catch (err) {
      alert(err.message);
    }
  },

  async saveModalOnboardingStatus() {
    if (!this.activeOnboardingSubmission) return;
    const newStatus = document.getElementById('modalStatusSelect').value;
    const adminNotes = document.getElementById('modalAdminNotes').value;
    const idOrRef = this.activeOnboardingSubmission.id || this.activeOnboardingSubmission.referenceId;

    try {
      const res = await this.apiFetch(`/api/admin/onboarding/${encodeURIComponent(idOrRef)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: newStatus, adminNotes })
      });

      const data = await res.json();
      if (res.ok && data.success) {
        this.activeOnboardingSubmission.status = newStatus;
        this.activeOnboardingSubmission.adminNotes = adminNotes;
        this.loadOnboardingSubmissions();
        this.closeOnboardingModal();
        alert('Onboarding status and notes saved successfully!');
      } else {
        throw new Error(data.error || 'Failed to save notes');
      }
    } catch (err) {
      alert(err.message);
    }
  },

  async applyModalOnboardingToClinic() {
    if (!this.activeOnboardingSubmission) return;
    if (!confirm(`Apply this onboarding submission (${this.activeOnboardingSubmission.clinicName}) to your active clinic settings? This will update clinic details, lead dentist, timings, and fees.`)) return;

    const idOrRef = this.activeOnboardingSubmission.id || this.activeOnboardingSubmission.referenceId;
    try {
      const res = await this.apiFetch(`/api/admin/onboarding/${encodeURIComponent(idOrRef)}/apply`, {
        method: 'POST'
      });

      const data = await res.json();
      if (res.ok && data.success) {
        alert('Configuration synced to active clinic successfully!');
        this.loadClinicConfig();
        this.loadOnboardingSubmissions();
        this.closeOnboardingModal();
      } else {
        throw new Error(data.error || 'Failed to apply configuration');
      }
    } catch (err) {
      alert(err.message);
    }
  },

  async viewPrivateFile(fileId) {
    try {
      const res = await this.apiFetch(`/api/admin/onboarding/files/${encodeURIComponent(fileId)}`);
      if (!res.ok) throw new Error('Failed to load private file');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
      alert(`Could not open file: ${err.message}`);
    }
  },

  formatStatus(status) {
    if (!status) return 'Submitted';
    return String(status).split('_').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
  },

  statusClass(status) {
    const normalized = String(status || '').toLowerCase().replace(/[\s-]+/g, '_');
    const allowed = new Set([
      'confirmed', 'pending', 'completed', 'cancelled', 'rescheduled', 'no_show',
      'submitted', 'under_review', 'in_progress', 'awaiting_information',
      'ready_for_deployment', 'draft'
    ]);
    return allowed.has(normalized) ? normalized : 'pending';
  },

  safeColor(value, fallback) {
    const color = String(value || '');
    return /^#[0-9a-f]{6}$/i.test(color) ? color : fallback;
  },

  // ==========================================
  // SIMULATOR CONSOLE
  // ==========================================
  async handleSimSend(event) {
    event.preventDefault();
    const input = document.getElementById('simChatInput');
    const text = input.value.trim();
    if (!text) return;

    input.value = '';
    const box = document.getElementById('simChatBox');

    // Append user query
    const userBubble = document.createElement('div');
    userBubble.className = 'chat-bubble user';
    userBubble.innerHTML = `
      <div class="bubble-avatar"><i data-lucide="user" class="icon-xs"></i></div>
      <div class="bubble-content">${this.escapeHtml(text)}</div>
    `;
    box.appendChild(userBubble);
    box.scrollTop = box.scrollHeight;

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          clinicSlug: this.clinicData?.clinic?.slug || undefined
        })
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'The assistant could not respond. Please try again.');
      const botBubble = document.createElement('div');
      botBubble.className = `chat-bubble bot ${data.isMedicalGuardrail ? 'bubble-guardrail' : ''}`;
      
      const formatted = SafeRender.formatMarkdown(data.reply || '');

      botBubble.innerHTML = `
        <div class="bubble-avatar"><i data-lucide="bot" class="icon-xs"></i></div>
        <div class="bubble-content">
          ${formatted}
          ${data.isMedicalGuardrail ? '<br><span class="status-tag cancelled mt-2">Guardrail Triggered</span>' : ''}
        </div>
      `;
      box.appendChild(botBubble);
      box.scrollTop = box.scrollHeight;
    } catch (e) {
      const botBubble = document.createElement('div');
      botBubble.className = 'chat-bubble bot bubble-guardrail';
      botBubble.innerHTML = `
        <div class="bubble-avatar"><i data-lucide="bot" class="icon-xs"></i></div>
        <div class="bubble-content">The assistant could not respond. Please try again.</div>
      `;
      box.appendChild(botBubble);
      box.scrollTop = box.scrollHeight;
      console.error('Simulator request failed:', e);
    }

    if (window.lucide) lucide.createIcons();
  },

  clearSimChat() {
    const box = document.getElementById('simChatBox');
    if (box) {
      box.innerHTML = `
        <div class="chat-bubble bot">
          <div class="bubble-avatar"><i data-lucide="bot" class="icon-xs"></i></div>
          <div class="bubble-content">Simulator cleared. Ask any test query.</div>
        </div>
      `;
      if (window.lucide) lucide.createIcons();
    }
  },

  escapeHtml(str) {
    return SafeRender.escapeHtml(str);
  }
};

document.addEventListener('DOMContentLoaded', () => {
  Admin.init();
});
