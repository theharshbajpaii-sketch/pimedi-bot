/**
 * ADMIN.JS - Clinic Owner Dashboard Logic & Data Management
 */

const Admin = {
  token: null,
  user: null,
  clinicData: null,
  appointments: [],
  filteredAppointments: [],

  async init() {
    this.token = sessionStorage.getItem('pill_access_token');
    const restored = await this.restoreSession();
    if (restored) this.showDashboard();
    else this.showLogin();
  },

  async restoreSession() {
    if (this.token) {
      const response = await fetch('/api/auth/me', {
        headers: { Authorization: `Bearer ${this.token}` },
        credentials: 'same-origin'
      });
      if (response.ok) {
        const data = await response.json();
        this.user = data.user;
        return true;
      }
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
    } catch (err) {
      console.error('Error loading configuration:', err);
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
    document.getElementById('cfg_fee_general').value = data.fees?.generalFormatted || '₹700';
    document.getElementById('cfg_fee_followup').value = data.fees?.followUpFormatted || '₹400';
    document.getElementById('cfg_fee_tele').value = data.fees?.teleConsultationFormatted || '₹600';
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

  updateMetricTiles(data) {
    if (data?.doctor?.name) {
      document.getElementById('statDoctorName').textContent = data.doctor.name;
    }
    if (data?.fees?.generalFormatted) {
      document.getElementById('statConsultFee').textContent = data.fees.generalFormatted.split('/')[0].trim();
    }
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
    }
  },

  filterAppointments() {
    const search = (document.getElementById('aptSearchInput').value || '').toLowerCase();
    const statusFilter = document.getElementById('aptStatusFilter').value;

    this.filteredAppointments = this.appointments.filter(apt => {
      const matchesSearch = 
        apt.patientName.toLowerCase().includes(search) || 
        apt.phone.toLowerCase().includes(search) ||
        (apt.reason && apt.reason.toLowerCase().includes(search)) ||
        apt.id.toLowerCase().includes(search);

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
      const statusClass = (apt.status || 'confirmed').toLowerCase();
      return `
        <tr>
          <td><strong class="text-cyan">${apt.id}</strong></td>
          <td><strong>${this.escapeHtml(apt.patientName)}</strong></td>
          <td>
            <div>${this.escapeHtml(apt.phone)}</div>
            ${apt.email ? `<small class="text-muted">${this.escapeHtml(apt.email)}</small>` : ''}
          </td>
          <td>
            <div><i data-lucide="calendar" class="icon-xs text-teal"></i> ${apt.date}</div>
            <small class="text-muted"><i data-lucide="clock" class="icon-xs"></i> ${apt.timeSlot}</small>
          </td>
          <td><span title="${this.escapeHtml(apt.reason)}">${this.escapeHtml(apt.reason || 'General Consultation')}</span></td>
          <td><span class="source-tag"><i data-lucide="bot" class="icon-xs"></i> ${apt.source || 'Web'}</span></td>
          <td>
            <span class="status-tag ${statusClass}">
              ${apt.status || 'Confirmed'}
            </span>
          </td>
          <td>
            <select class="glass-select font-sm" onchange="Admin.updateAppointmentStatus('${apt.id}', this.value)">
              <option value="Confirmed" ${apt.status === 'Confirmed' ? 'selected' : ''}>Confirmed</option>
              <option value="Pending" ${apt.status === 'Pending' ? 'selected' : ''}>Pending</option>
              <option value="Completed" ${apt.status === 'Completed' ? 'selected' : ''}>Completed</option>
              <option value="Cancelled" ${apt.status === 'Cancelled' ? 'selected' : ''}>Cancelled</option>
            </select>
          </td>
        </tr>
      `;
    }).join('');

    if (window.lucide) lucide.createIcons();
  },

  async updateAppointmentStatus(id, newStatus) {
    try {
      const res = await this.apiFetch(`/api/admin/appointments/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: newStatus })
      });

      if (res.ok) {
        const apt = this.appointments.find(a => a.id === id);
        if (apt) apt.status = newStatus;
        this.filterAppointments();
      }
    } catch (err) {
      console.error('Failed to update status:', err);
    }
  },

  exportAppointmentsCSV() {
    if (this.appointments.length === 0) {
      alert('No appointments to export');
      return;
    }

    const headers = ['Booking ID', 'Patient Name', 'Phone', 'Email', 'Date', 'Time Slot', 'Reason', 'Source', 'Status', 'Created At'];
    const rows = this.appointments.map(a => [
      a.id,
      `"${a.patientName}"`,
      `"${a.phone}"`,
      `"${a.email || ''}"`,
      a.date,
      a.timeSlot,
      `"${(a.reason || '').replace(/"/g, '""')}"`,
      a.source,
      a.status,
      a.createdAt
    ]);

    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `clinic_appointments_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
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
        body: JSON.stringify({ message: text })
      });

      const data = await res.json();
      const botBubble = document.createElement('div');
      botBubble.className = `chat-bubble bot ${data.isMedicalGuardrail ? 'bubble-guardrail' : ''}`;
      
      const formatted = (data.reply || '')
        .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
        .replace(/\n/g, '<br>');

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
      console.error('Sim error:', e);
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
    if (!str) return '';
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }
};

document.addEventListener('DOMContentLoaded', () => {
  Admin.init();
});
