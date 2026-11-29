/* LUMOVIR CRM — frontend app. Plain JS, hash routing, all data via LumovirApi.
   Public site + staff app (owner / centre_admin / technician / customer_care)
   + customer portal. Every button calls a real contract endpoint. */
(function () {
  'use strict';
  var Api = window.LumovirApi;
  var appEl = document.getElementById('app');
  var modalRoot = document.getElementById('modal-root');
  var toastWrap = document.getElementById('toast-wrap');

  /* ---------------- helpers ---------------- */
  function esc(s) {
    if (s === null || s === undefined) return '';
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtDate(d) { if (!d) return '—'; var t = new Date(d); return isNaN(t) ? esc(d) : t.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }); }
  function fmtDateTime(d) { if (!d) return '—'; var t = new Date(d); return isNaN(t) ? esc(d) : t.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); }
  function inr(n) { if (n === null || n === undefined || n === '') return '—'; return '₹' + Number(n).toLocaleString('en-IN'); }
  function toast(msg, kind) {
    var t = document.createElement('div');
    t.className = 'toast' + (kind ? ' ' + kind : '');
    t.textContent = msg;
    toastWrap.appendChild(t);
    setTimeout(function () { t.remove(); }, 5000);
  }
  function errMsg(e) {
    if (e && e.extra && e.extra.existing_complaint_no) return e.detail + ' Existing complaint: ' + e.extra.existing_complaint_no + ' (' + (e.extra.status || e.extra.existing_status || '') + ').';
    return (e && e.detail) || (e && e.message) || 'Something went wrong.';
  }
  function showError(box, e) { if (box) { box.textContent = errMsg(e); box.style.display = 'block'; } }
  function loadingHtml(msg) { return '<div class="loading"><div class="spinner"></div>' + esc(msg || 'Loading…') + '</div>'; }
  function emptyHtml(icon, title, sub) {
    return '<div class="empty"><div class="big">' + icon + '</div><div class="strong">' + esc(title) + '</div><div>' + esc(sub || '') + '</div></div>';
  }
  function statusBadge(s) {
    var map = { active: 'green', registered: 'navy', centre_assigned: 'navy', technician_assigned: 'navy', in_progress: 'amber', service_completed: 'green', closed: 'green', reopened: 'amber', cancelled: 'red', expired: 'red', transferred: 'amber', pending: 'amber', approved: 'green', paid: 'green', rejected: 'red', requested: 'amber', dispatched: 'navy', received: 'green', issued: 'green', open: 'amber', resolved: 'green' };
    var label = String(s || '').replace(/_/g, ' ');
    return '<span class="badge ' + (map[s] || 'grey') + '">' + esc(label) + '</span>';
  }
  function stars(n) {
    n = Number(n) || 0;
    var out = '';
    for (var i = 1; i <= 5; i++) out += '<span style="color:' + (i <= n ? 'var(--amber)' : '#C4CEDB') + ';font-size:17px">★</span>';
    return out;
  }
  function mapLink(addr) {
    if (!addr) return '';
    return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(addr);
  }
  function fullAddress(r) {
    return [r.house, r.area, r.city, r.district, r.state, r.pin_code].filter(Boolean).join(', ');
  }
  // Inline field validation: returns true when valid, marks errors otherwise.
  function validateForm(form) {
    var ok = true;
    form.querySelectorAll('[required]').forEach(function (f) {
      var err = f.closest('.field') ? f.closest('.field').querySelector('.field-error') : null;
      var bad = false;
      if (f.type === 'file') bad = !f.files || f.files.length === 0;
      else if (f.type === 'checkbox') bad = !f.checked;
      else bad = !String(f.value || '').trim();
      if (f.type === 'tel' && f.value && !/^[6-9]\d{9}$/.test(f.value.replace(/\D/g, '').slice(-10))) bad = true;
      if (f.type === 'number' && f.min && f.value && Number(f.value) < Number(f.min)) bad = true;
      f.classList.toggle('invalid', bad);
      if (err) err.classList.toggle('show', bad);
      if (bad) ok = false;
    });
    form.querySelectorAll('input[type=tel]').forEach(function (f) {
      if (f.value && !/^[6-9]\d{9}$/.test(f.value.replace(/\D/g, '').slice(-10))) {
        f.classList.add('invalid');
        var err = f.closest('.field') ? f.closest('.field').querySelector('.field-error') : null;
        if (err) { err.textContent = 'Enter a valid 10-digit Indian mobile number.'; err.classList.add('show'); }
        ok = false;
      }
    });
    return ok;
  }
  function bindValidation(form) {
    form.addEventListener('input', function (e) {
      var f = e.target;
      if (f.classList.contains('invalid') && String(f.value || '').trim()) {
        f.classList.remove('invalid');
        var err = f.closest('.field') ? f.closest('.field').querySelector('.field-error') : null;
        if (err) err.classList.remove('show');
      }
    });
  }
  function fileNameBox(input) {
    var box = input.closest('.file-box');
    if (!box) return;
    var n = box.querySelector('.file-name');
    if (n) n.textContent = input.files && input.files[0] ? 'Selected: ' + input.files[0].name : '';
  }
  function setBusy(btn, busy, label) {
    if (!btn) return;
    btn.disabled = !!busy;
    if (busy) { btn.dataset.orig = btn.textContent; btn.textContent = 'Please wait…'; }
    else if (btn.dataset.orig) btn.textContent = btn.dataset.orig;
    if (label && !busy) btn.textContent = label;
  }

  /* ---------------- modal ---------------- */
  function openModal(title, bodyHtml, opts) {
    opts = opts || {};
    modalRoot.innerHTML =
      '<div class="modal-backdrop" id="modal-backdrop"><div class="modal' + (opts.wide ? ' wide' : '') + '" role="dialog" aria-modal="true">' +
      '<h2>' + esc(title) + '</h2><div class="modal-body">' + bodyHtml + '</div>' +
      '<div class="modal-actions"><button class="btn ghost" type="button" id="modal-close">Close</button></div></div></div>';
    document.getElementById('modal-close').addEventListener('click', closeModal);
    document.getElementById('modal-backdrop').addEventListener('click', function (e) { if (e.target.id === 'modal-backdrop') closeModal(); });
    return modalRoot.querySelector('.modal-body');
  }
  function closeModal() { modalRoot.innerHTML = ''; }
  function confirmModal(title, text, okLabel, onOk) {
    var body = openModal(title, '<p>' + esc(text) + '</p>');
    var actions = body.parentElement.querySelector('.modal-actions');
    var ok = document.createElement('button');
    ok.className = 'btn danger'; ok.type = 'button'; ok.textContent = okLabel || 'Confirm';
    ok.addEventListener('click', function () { closeModal(); onOk(); });
    actions.prepend(ok);
  }
  // Reason modal: compulsory reason field, then calls onOk(reason).
  function reasonModal(title, label, okLabel, onOk) {
    var body = openModal(title,
      '<form id="reason-form"><div class="field"><label for="reason-text">' + esc(label) + '</label>' +
      '<textarea id="reason-text" rows="3" required placeholder="Type the reason here"></textarea>' +
      '<div class="field-error">A reason is compulsory.</div></div></form>');
    var form = body.querySelector('#reason-form'); bindValidation(form);
    var actions = body.parentElement.querySelector('.modal-actions');
    var ok = document.createElement('button');
    ok.className = 'btn'; ok.type = 'button'; ok.textContent = okLabel || 'Submit';
    ok.addEventListener('click', function () {
      if (!validateForm(form)) return;
      var reason = document.getElementById('reason-text').value.trim();
      closeModal(); onOk(reason);
    });
    actions.prepend(ok);
  }

  /* ---------------- routing ---------------- */
  var PUBLIC_ROUTES = {
    '': renderHome, 'home': renderHome,
    'warranty': renderWarrantyRegister, 'complaint': renderComplaintRegister,
    'portal': renderPortalLogin, 'portal-home': renderPortalHome,
    'contact': renderContact, 'verify': renderVerify, 'track': renderTrack,
    'staff-login': renderStaffLogin
  };
  function currentHash() { return (location.hash || '#/').replace(/^#\/?/, ''); }
  function go(route) { location.hash = '#/' + route; }
  function route() {
    closeModal();
    var raw = currentHash().split('?')[0];
    var query = {};
    var q = currentHash().split('?')[1];
    if (q) { try { new URLSearchParams(q).forEach(function (v, k) { query[k] = v; }); } catch (e) {} }
    var parts = raw.split('/');
    var name = parts[0] || '';
    var arg = parts[1] ? decodeURIComponent(parts[1]) : null;
    if (name === 'app') { renderStaffApp(parts[1] || '', arg, query); return; }
    var fn = PUBLIC_ROUTES[name];
    if (fn) fn(arg); else renderHome();
    window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', route);

  function onUnauthorized() {
    toast('Your session has expired. Please log in again.', 'error');
    go('staff-login');
  }
  window.LumovirApp = { onUnauthorized: onUnauthorized, go: go };

  /* ---------------- public layout ---------------- */
  var NAV = [
    ['home', 'Home'], ['warranty', 'Register Warranty'], ['complaint', 'Raise a Complaint'],
    ['portal', 'Customer Portal'], ['verify', 'Verify Certificate'], ['track', 'Track Complaint'],
    ['contact', 'Contact Us']
  ];
  function pubLayout(active, inner) {
    var links = NAV.map(function (n) {
      return '<a href="#/' + n[0] + '" class="' + (active === n[0] ? 'active' : '') + '">' + n[1] + '</a>';
    }).join('');
    return '<header class="pub-header"><div class="pub-header-inner">' +
      '<a class="brand" href="#/home"><img src="assets/logo.svg" alt="LUMOVIR logo"><span>LUMOVIR<small>Warranty &amp; Service CRM</small></span></a>' +
      '<nav class="pub-nav">' + links + '<a href="#/staff-login" class="active">Staff Login</a></nav>' +
      '</div></header>' +
      '<main class="container">' + inner + '</main>' +
      '<footer class="pub-footer"><div class="pub-footer-inner">' +
      '<div><b>LUMOVIR</b><br>Ceiling fans &amp; home appliances.<br>Warranty &amp; service, made simple.</div>' +
      '<div><b>Customers</b><br><a href="#/warranty" style="color:#B9C6DA">Register warranty</a><br><a href="#/complaint" style="color:#B9C6DA">Raise a complaint</a><br><a href="#/portal" style="color:#B9C6DA">Customer portal</a></div>' +
      '<div><b>Help</b><br><a href="#/track" style="color:#B9C6DA">Track a complaint</a><br><a href="#/verify" style="color:#B9C6DA">Verify a certificate</a><br><a href="#/contact" style="color:#B9C6DA">Contact us</a></div>' +
      '</div></footer>';
  }

  /* ---------------- public: Home ---------------- */
  function renderHome() {
    appEl.innerHTML = pubLayout('home',
      '<section class="hero"><h1>Warranty &amp; service, made simple.</h1>' +
      '<p>Register your LUMOVIR product warranty in minutes, raise a service complaint, and track it step by step — from registration to Happy Code closure.</p>' +
      '<div class="hero-actions"><a class="btn" href="#/warranty">Register Warranty</a>' +
      '<a class="btn secondary" href="#/complaint">Raise a Complaint</a>' +
      '<a class="btn secondary" href="#/portal">Customer Portal</a></div></section>' +
      '<div class="grid cols-3">' +
      '<div class="feature-card"><div class="icon">🛡️</div><h3>Warranty registration</h3><p class="muted">Register with your serial number and get an instant digital warranty certificate with a QR code.</p><a href="#/warranty">Register now →</a></div>' +
      '<div class="feature-card"><div class="icon">🛠️</div><h3>Complaint registration</h3><p class="muted">Your serial number auto-fills the product and warranty details. A service centre is assigned automatically by PIN code.</p><a href="#/complaint">Raise a complaint →</a></div>' +
      '<div class="feature-card"><div class="icon">👤</div><h3>Customer portal</h3><p class="muted">Log in with your mobile and OTP to see warranties, certificates, complaint timelines and your Happy Code.</p><a href="#/portal">Open portal →</a></div>' +
      '</div>' +
      '<h2 class="mt-lg">How service works</h2>' +
      '<div class="steps">' +
      '<div class="step"><div class="num">1</div><b>Register</b><p class="muted small">Warranty registered with serial, dealer and 3 photos.</p></div>' +
      '<div class="step"><div class="num">2</div><b>Raise a complaint</b><p class="muted small">Serial auto-fills everything; centre assigned by PIN.</p></div>' +
      '<div class="step"><div class="num">3</div><b>Service visit</b><p class="muted small">Technician visits, repairs and files a service report.</p></div>' +
      '<div class="step"><div class="num">4</div><b>Happy Code</b><p class="muted small">You share the 6-digit code; the complaint closes.</p></div>' +
      '</div>' +
      '<div class="card mt-lg"><h2>Warranty at a glance</h2>' +
      '<div class="table-wrap"><table><thead><tr><th>Product</th><th>Warranty</th></tr></thead><tbody>' +
      '<tr><td>Ceiling Fan, Table Fan, Pedestal Fan, Wall Fan</td><td>2 years</td></tr>' +
      '<tr><td>Mixer — motor</td><td>5 years</td></tr>' +
      '<tr><td>Mixer — electrical parts</td><td>2 years</td></tr>' +
      '<tr><td>Induction cooktop</td><td>1 year</td></tr>' +
      '<tr><td>Immersion rod, Electric iron</td><td>2 years</td></tr>' +
      '</tbody></table></div>' +
      '<p class="muted small mt">Warranty runs from the purchase date, not the registration date. Service is free for in-warranty complaints; the service centre is paid by LUMOVIR, not by you.</p></div>' +
      '<div class="callout"><b>Need help?</b> Call our customer care team or message us on WhatsApp — see <a href="#/contact">Contact Us</a>. WhatsApp and SMS notifications are currently in demo mode: messages are logged in the system but not actually sent.</div>');
  }

  /* ---------------- public: Contact ---------------- */
  async function renderContact() {
    appEl.innerHTML = pubLayout('contact', '<h1>Contact Us</h1><div id="contact-body">' + loadingHtml() + '</div>');
    var body = document.getElementById('contact-body');
    try {
      var c = await Api.get('/api/v1/public/settings/contact');
      var wa = c.whatsapp_number || c.care_mobile || '';
      var waLink = wa ? 'https://wa.me/' + String(wa).replace(/\D/g, '') : '#';
      body.innerHTML =
        '<div class="grid cols-2"><div class="card"><h2>Customer Care</h2>' +
        '<dl class="kv"><dt>Care mobile</dt><dd><b>' + esc(c.care_mobile || '—') + '</b></dd>' +
        '<dt>WhatsApp</dt><dd>' + esc(c.whatsapp_number || '—') + '</dd>' +
        '<dt>Email</dt><dd>' + esc(c.email || '—') + '</dd>' +
        '<dt>Office address</dt><dd>' + esc(c.office_address || '—') + '</dd></dl>' +
        '<div class="hero-actions">' +
        (wa ? '<a class="btn" href="' + waLink + '" target="_blank" rel="noopener">WhatsApp Chat</a>' : '') +
        (c.care_mobile ? '<a class="btn secondary" href="tel:' + esc(String(c.care_mobile).replace(/\s/g, '')) + '">Call Now</a>' : '') +
        '</div>' +
        '<div class="demo-note"><b>Demo — not connected.</b> WhatsApp and SMS are not connected in this build, so the WhatsApp Chat and Call Now buttons open your own WhatsApp / phone app; no message is sent by LUMOVIR and no notification is actually delivered.</div>' +
        '</div>' +
        '<div class="card"><h2>Visit the office</h2><p class="muted">' + esc(c.office_address || 'LUMOVIR office address is available from customer care.') + '</p>' +
        (c.office_address ? '<p><a class="btn secondary" target="_blank" rel="noopener" href="' + mapLink(c.office_address) + '">Open in Google Maps →</a></p>' : '') +
        '<h3 class="mt">Before you call</h3><ul><li>Keep your product serial number ready (on the product label, e.g. LUM-PR-BCF-261116-0001).</li><li>Keep your complaint number ready if you already raised one (e.g. LUM-CMP-2027-00142).</li><li>For warranty registration, keep the product photo, serial-label photo and warranty card / dealer invoice photo ready.</li></ul></div></div>';
    } catch (e) {
      body.innerHTML = '<div class="alert-box error">' + esc(errMsg(e)) + '</div><p class="muted">Contact details could not be loaded from the server. Please try again later.</p>';
    }
  }

  /* ---------------- public: Certificate Verify ---------------- */
  function renderVerify() {
    appEl.innerHTML = pubLayout('verify',
      '<div class="container narrow" style="padding:0"><h1>Verify Warranty Certificate</h1>' +
      '<p class="muted">Enter the serial number and the mobile number used at registration to check a digital warranty certificate.</p>' +
      '<div class="card"><form id="verify-form">' +
      '<div class="field"><label for="v-serial">Serial number</label><input type="text" id="v-serial" required placeholder="LUM-PR-BCF-261116-0001"><div class="field-error">Serial number is required.</div></div>' +
      '<div class="field"><label for="v-mobile">Registered mobile</label><input type="tel" id="v-mobile" required maxlength="10" inputmode="numeric" placeholder="10-digit mobile"><div class="field-error">A valid 10-digit mobile number is required.</div></div>' +
      '<div class="alert-box error" id="v-error" style="display:none"></div>' +
      '<button class="btn block" type="submit">Verify Certificate</button></form>' +
      '<div id="v-result" class="mt"></div></div></div>');
    var form = document.getElementById('verify-form'); bindValidation(form);
    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      if (!validateForm(form)) return;
      var btn = form.querySelector('button[type=submit]');
      var err = document.getElementById('v-error'); err.style.display = 'none';
      var result = document.getElementById('v-result'); result.innerHTML = loadingHtml('Verifying…');
      setBusy(btn, true);
      try {
        var serial = document.getElementById('v-serial').value.trim().toUpperCase();
        var mobile = document.getElementById('v-mobile').value.trim();
        var d = await Api.get('/api/v1/public/warranty/verify', { serial: serial, mobile: mobile });
        var w = d.warranty || d;
        result.innerHTML = '<div class="alert-box success">Certificate verified — this warranty is genuine.</div>' +
          '<dl class="kv"><dt>Serial</dt><dd><b>' + esc(w.serial_no || serial) + '</b></dd>' +
          '<dt>Product</dt><dd>' + esc(w.product_name || w.model_name || '—') + (w.model_name ? ' — ' + esc(w.model_name) : '') + '</dd>' +
          '<dt>Customer</dt><dd>' + esc(w.customer_name || '—') + '</dd>' +
          '<dt>Purchase date</dt><dd>' + fmtDate(w.purchase_date) + '</dd>' +
          '<dt>Warranty valid till</dt><dd>' + fmtDate(w.expiry_date) + '</dd>' +
          '<dt>Status</dt><dd>' + statusBadge(w.status || 'active') + '</dd></dl>' +
          '<p class="mt"><a class="btn secondary" href="' + Api.base() + '/api/v1/public/warranty/certificate/' + encodeURIComponent(serial) + '.pdf" target="_blank" rel="noopener">Download Certificate PDF</a></p>';
      } catch (ex) { result.innerHTML = ''; showError(err, ex); }
      setBusy(btn, false);
    });
  }

  /* ---------------- public: Complaint Track ---------------- */
  function renderTrack() {
    appEl.innerHTML = pubLayout('track',
      '<div class="container narrow" style="padding:0"><h1>Track Your Complaint</h1>' +
      '<p class="muted">Enter your complaint number and registered mobile to see the live status and full timeline.</p>' +
      '<div class="card"><form id="track-form">' +
      '<div class="field"><label for="t-no">Complaint number</label><input type="text" id="t-no" required placeholder="LUM-CMP-2027-00142"><div class="field-error">Complaint number is required.</div></div>' +
      '<div class="field"><label for="t-mobile">Registered mobile</label><input type="tel" id="t-mobile" required maxlength="10" inputmode="numeric" placeholder="10-digit mobile"><div class="field-error">A valid 10-digit mobile number is required.</div></div>' +
      '<div class="alert-box error" id="t-error" style="display:none"></div>' +
      '<button class="btn block" type="submit">Track Complaint</button></form>' +
      '<div id="t-result" class="mt"></div></div></div>');
    var form = document.getElementById('track-form'); bindValidation(form);
    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      if (!validateForm(form)) return;
      var btn = form.querySelector('button[type=submit]');
      var err = document.getElementById('t-error'); err.style.display = 'none';
      var result = document.getElementById('t-result'); result.innerHTML = loadingHtml('Looking up your complaint…');
      setBusy(btn, true);
      try {
        var no = document.getElementById('t-no').value.trim().toUpperCase();
        var mobile = document.getElementById('t-mobile').value.trim();
        var d = await Api.get('/api/v1/public/complaint/track', { complaint_no: no, mobile: mobile });
        var c = d.complaint || d;
        result.innerHTML = '<div class="alert-box success">Complaint found.</div>' +
          '<dl class="kv"><dt>Complaint</dt><dd><b>' + esc(c.complaint_no || no) + '</b></dd>' +
          '<dt>Status</dt><dd>' + statusBadge(c.status) + '</dd>' +
          '<dt>Problem</dt><dd>' + esc(c.problem_text || (c.problem && c.problem.label) || '—') + '</dd>' +
          '<dt>Service centre</dt><dd>' + esc((c.centre && c.centre.name) || c.centre_name || 'Not assigned yet') + '</dd>' +
          '<dt>Technician</dt><dd>' + esc((c.technician && c.technician.name) || c.technician_name || 'Not assigned yet') + '</dd>' +
          '<dt>Registered on</dt><dd>' + fmtDateTime(c.created_at) + '</dd>' +
          '<dt>SLA deadline</dt><dd>' + fmtDateTime(c.sla_deadline) + '</dd></dl>' +
          timelineHtml(c.events || c.timeline || []) +
          '<p class="mt"><a class="btn secondary" href="#/portal">See full details in the Customer Portal →</a></p>';
      } catch (ex) { result.innerHTML = ''; showError(err, ex); }
      setBusy(btn, false);
    });
  }

  function timelineHtml(events) {
    var steps = ['Registered', 'Centre Assigned', 'Technician Assigned', 'In Progress', 'Service Completed', 'Closed'];
    var done = {};
    (events || []).forEach(function (ev) { done[(ev.step || ev.title || '').toLowerCase()] = ev; });
    var items = steps.map(function (s) {
      var ev = done[s.toLowerCase()];
      var cls = ev ? 'done' : '';
      return '<li class="' + cls + '"><div class="t-title">' + esc(s) + '</div>' +
        (ev ? '<div class="t-date">' + fmtDateTime(ev.created_at) + (ev.note ? ' — ' + esc(ev.note) : '') + '</div>' : '<div class="t-date">Pending</div>') + '</li>';
    }).join('');
    (events || []).forEach(function (ev) {
      var s = (ev.step || '').toLowerCase();
      if (s === 'reopened' || s === 'cancelled') {
        items += '<li class="current"><div class="t-title">' + esc(ev.step) + '</div><div class="t-date">' + fmtDateTime(ev.created_at) + (ev.note ? ' — ' + esc(ev.note) : '') + '</div></li>';
      }
    });
    return '<h3 class="mt">Timeline</h3><ul class="timeline">' + items + '</ul>';
  }

  /* ---------------- public: Warranty Registration ---------------- */
  function renderWarrantyRegister() {
    appEl.innerHTML = pubLayout('warranty',
      '<h1>Register Your Warranty</h1>' +
      '<p class="muted">Your warranty runs from the <b>purchase date</b>. You need the serial number, your details, the dealer, and 3 photos. Registration is instant — you get a digital certificate with a QR code.</p>' +
      '<div class="card"><form id="w-form" enctype="multipart/form-data">' +
      '<fieldset><legend>1 · Product — serial number</legend>' +
      '<div class="form-row"><div class="field"><label for="w-serial">Serial number</label>' +
      '<input type="text" id="w-serial" required placeholder="LUM-PR-BCF-261116-0001" style="text-transform:uppercase">' +
      '<div class="field-error">Serial number is required.</div></div>' +
      '<div class="field"><label>&nbsp;</label><button class="btn secondary block" type="button" id="w-check">Check Serial</button></div></div>' +
      '<div id="w-serial-info"></div></fieldset>' +
      '<fieldset><legend>2 · Your details</legend>' +
      '<div class="form-row"><div class="field"><label for="w-name">Full name</label><input type="text" id="w-name" required placeholder="e.g. Ramesh Patil"><div class="field-error">Your name is required.</div></div>' +
      '<div class="field"><label for="w-mobile">Mobile</label><input type="tel" id="w-mobile" required maxlength="10" inputmode="numeric" placeholder="10-digit mobile"><div class="field-error">A valid 10-digit mobile number is required.</div></div></div>' +
      '<div class="form-row"><div class="field"><label for="w-house">House / Building</label><input type="text" id="w-house" required placeholder="Flat / house no., building"><div class="field-error">House / building is required.</div></div>' +
      '<div class="field"><label for="w-area">Area / Locality</label><input type="text" id="w-area" required placeholder="Area, locality"><div class="field-error">Area is required.</div></div></div>' +
      '<div class="form-row cols-3"><div class="field"><label for="w-city">City / Taluka</label><input type="text" id="w-city" required><div class="field-error">City is required.</div></div>' +
      '<div class="field"><label for="w-district">District</label><input type="text" id="w-district" required><div class="field-error">District is required.</div></div>' +
      '<div class="field"><label for="w-pin">PIN code</label><input type="text" id="w-pin" required maxlength="6" inputmode="numeric" placeholder="6-digit PIN"><div class="field-error">A 6-digit PIN code is required.</div></div></div>' +
      '<div class="form-row"><div class="field"><label for="w-state">State</label><input type="text" id="w-state" required value="Maharashtra"><div class="field-error">State is required.</div></div>' +
      '<div class="field"><label for="w-purchase">Purchase date</label><input type="date" id="w-purchase" required><div class="field-error">Purchase date is required.</div></div></div>' +
      '<div class="field"><label for="w-invoice">Invoice number (optional)</label><input type="text" id="w-invoice" placeholder="As printed on your bill"></div></fieldset>' +
      '<fieldset><legend>3 · Dealer (mandatory)</legend>' +
      '<div class="field"><label for="w-dealer-search">Search dealer by name, shop or city</label>' +
      '<input type="text" id="w-dealer-search" placeholder="Type at least 2 letters, e.g. Patil" autocomplete="off">' +
      '<div id="w-dealer-results" class="mt"></div></div>' +
      '<div class="field"><label for="w-dealer-new">Or type a new dealer name (if not listed)</label><input type="text" id="w-dealer-new" placeholder="Dealer / shop name"></div>' +
      '<input type="hidden" id="w-dealer-id">' +
      '<div id="w-dealer-chosen" class="callout" style="display:none"></div></fieldset>' +
      '<fieldset><legend>4 · Documents — all 3 mandatory</legend>' +
      '<div class="field"><label>1 · Full product photo</label><div class="file-box"><input type="file" id="w-photo-product" accept="image/*" required><div class="file-name"></div></div><div class="field-error">Product photo is required.</div></div>' +
      '<div class="field"><label>2 · Serial-label photo</label><div class="file-box"><input type="file" id="w-photo-serial" accept="image/*" required><div class="file-name"></div></div><div class="field-error">Serial-label photo is required.</div></div>' +
      '<div class="field"><label>3 · Warranty card photo OR dealer-invoice photo</label><div class="file-box"><input type="file" id="w-photo-card" accept="image/*" required><div class="file-name"></div></div><div class="field-error">Warranty card / invoice photo is required.</div></div></fieldset>' +
      '<div class="alert-box error" id="w-error" style="display:none"></div>' +
      '<div class="alert-box success" id="w-success" style="display:none"></div>' +
      '<button class="btn block" type="submit">Register Warranty &amp; Get Certificate</button></form></div>');
    var form = document.getElementById('w-form'); bindValidation(form);
    ['w-photo-product', 'w-photo-serial', 'w-photo-card'].forEach(function (id) {
      document.getElementById(id).addEventListener('change', function () { fileNameBox(this); });
    });
    document.getElementById('w-check').addEventListener('click', async function () {
      var serial = document.getElementById('w-serial').value.trim().toUpperCase();
      var info = document.getElementById('w-serial-info');
      if (!serial) { info.innerHTML = '<div class="alert-box error">Enter the serial number first.</div>'; return; }
      info.innerHTML = loadingHtml('Checking serial…');
      try {
        var d = await Api.get('/api/v1/public/serial/check', { serial: serial });
        var s = d.serial || d;
        var ok = (s.status === 'active') && !s.registered && !s.warranty_registered;
        info.innerHTML = '<div class="alert-box ' + (ok ? 'success' : 'error') + '">' +
          '<b>' + esc(serial) + '</b> — ' + esc(s.product_name || s.model_name || '') + (s.model_name ? ' · ' + esc(s.model_name) : '') +
          '<br>Status: ' + esc(s.status || 'unknown') + (s.registered || s.warranty_registered ? ' · already registered — this serial cannot be registered again.' : ' · available for registration.') + '</div>';
      } catch (e) { info.innerHTML = '<div class="alert-box error">' + esc(errMsg(e)) + '</div>'; }
    });
    var searchTimer = null;
    document.getElementById('w-dealer-search').addEventListener('input', function () {
      var q = this.value.trim();
      clearTimeout(searchTimer);
      var box = document.getElementById('w-dealer-results');
      if (q.length < 2) { box.innerHTML = ''; return; }
      searchTimer = setTimeout(async function () {
        try {
          var d = await Api.get('/api/v1/public/dealers/search', { q: q });
          var list = Api.itemsOf(d).items;
          if (!list.length) { box.innerHTML = '<p class="muted small">No dealer found — type the dealer name in the “new dealer” box below.</p>'; return; }
          box.innerHTML = '<div class="table-wrap"><table><tbody>' + list.map(function (dl) {
            return '<tr><td><b>' + esc(dl.name) + '</b><div class="sub">' + esc(dl.shop_name || '') + ' · ' + esc(dl.city || '') + ', ' + esc(dl.district || '') + ' · ' + esc(dl.mobile || '') + '</div></td>' +
              '<td style="text-align:right"><button type="button" class="btn small" data-dealer-id="' + dl.id + '" data-dealer-name="' + esc(dl.name) + '">Select</button></td></tr>';
          }).join('') + '</tbody></table></div>';
          box.querySelectorAll('[data-dealer-id]').forEach(function (b) {
            b.addEventListener('click', function () {
              document.getElementById('w-dealer-id').value = b.getAttribute('data-dealer-id');
              document.getElementById('w-dealer-new').value = '';
              var chosen = document.getElementById('w-dealer-chosen');
              chosen.style.display = 'block';
              chosen.innerHTML = 'Dealer selected: <b>' + esc(b.getAttribute('data-dealer-name')) + '</b>';
            });
          });
        } catch (e) { box.innerHTML = '<p class="muted small">Dealer search failed: ' + esc(errMsg(e)) + '</p>'; }
      }, 300);
    });
    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      var err = document.getElementById('w-error'); err.style.display = 'none';
      var okBox = document.getElementById('w-success'); okBox.style.display = 'none';
      if (!validateForm(form)) { err.textContent = 'Please fix the highlighted fields.'; err.style.display = 'block'; return; }
      if (!document.getElementById('w-dealer-id').value && !document.getElementById('w-dealer-new').value.trim()) {
        err.textContent = 'Please select a dealer or type a new dealer name.'; err.style.display = 'block'; return;
      }
      var btn = form.querySelector('button[type=submit]'); setBusy(btn, true);
      try {
        var fd = new FormData();
        fd.append('serial_no', document.getElementById('w-serial').value.trim().toUpperCase());
        fd.append('customer_name', document.getElementById('w-name').value.trim());
        fd.append('mobile', document.getElementById('w-mobile').value.trim());
        fd.append('house', document.getElementById('w-house').value.trim());
        fd.append('area', document.getElementById('w-area').value.trim());
        fd.append('city', document.getElementById('w-city').value.trim());
        fd.append('district', document.getElementById('w-district').value.trim());
        fd.append('state', document.getElementById('w-state').value.trim());
        fd.append('pin_code', document.getElementById('w-pin').value.trim());
        fd.append('purchase_date', document.getElementById('w-purchase').value);
        fd.append('invoice_no', document.getElementById('w-invoice').value.trim());
        if (document.getElementById('w-dealer-id').value) fd.append('dealer_id', document.getElementById('w-dealer-id').value);
        if (document.getElementById('w-dealer-new').value.trim()) fd.append('dealer_name', document.getElementById('w-dealer-new').value.trim());
        fd.append('photo_product', document.getElementById('w-photo-product').files[0]);
        fd.append('photo_serial', document.getElementById('w-photo-serial').files[0]);
        fd.append('photo_card', document.getElementById('w-photo-card').files[0]);
        var d = await Api.post('/api/v1/public/warranty/register', fd);
        var w = d.warranty || d;
        var serial = document.getElementById('w-serial').value.trim().toUpperCase();
        okBox.style.display = 'block';
        okBox.innerHTML = '<b>Warranty registered.</b> Serial <b>' + esc(serial) + '</b>' +
          (w.expiry_date ? ' — valid till <b>' + fmtDate(w.expiry_date) + '</b>.' : '.') +
          ' <a href="' + Api.base() + '/api/v1/public/warranty/certificate/' + encodeURIComponent(serial) + '.pdf" target="_blank" rel="noopener">Download your certificate PDF →</a>';
        window.scrollTo(0, 0);
      } catch (ex) { showError(err, ex); }
      setBusy(btn, false);
    });
  }

  /* ---------------- public: Complaint Registration ---------------- */
  function renderComplaintRegister() {
    appEl.innerHTML = pubLayout('complaint',
      '<h1>Raise a Complaint</h1>' +
      '<p class="muted">Enter your serial number — the product and warranty are filled in automatically. A complaint can only be raised while the warranty is active, and only one open complaint is allowed per serial.</p>' +
      '<div class="card"><form id="c-form">' +
      '<fieldset><legend>1 · Serial number</legend>' +
      '<div class="form-row"><div class="field"><label for="c-serial">Serial number</label>' +
      '<input type="text" id="c-serial" required placeholder="LUM-PR-BCF-261116-0001" style="text-transform:uppercase"><div class="field-error">Serial number is required.</div></div>' +
      '<div class="field"><label>&nbsp;</label><button class="btn secondary block" type="button" id="c-check">Check Serial &amp; Warranty</button></div></div>' +
      '<div id="c-serial-info"></div></fieldset>' +
      '<fieldset><legend>2 · Your details &amp; address</legend>' +
      '<div class="form-row"><div class="field"><label for="c-name">Full name</label><input type="text" id="c-name" required><div class="field-error">Your name is required.</div></div>' +
      '<div class="field"><label for="c-mobile">Mobile</label><input type="tel" id="c-mobile" required maxlength="10" inputmode="numeric" placeholder="10-digit mobile"><div class="field-error">A valid 10-digit mobile number is required.</div></div></div>' +
      '<div class="form-row"><div class="field"><label for="c-house">House / Building</label><input type="text" id="c-house" required><div class="field-error">House / building is required.</div></div>' +
      '<div class="field"><label for="c-area">Area / Locality</label><input type="text" id="c-area" required><div class="field-error">Area is required.</div></div></div>' +
      '<div class="form-row cols-3"><div class="field"><label for="c-city">City / Taluka</label><input type="text" id="c-city" required><div class="field-error">City is required.</div></div>' +
      '<div class="field"><label for="c-district">District</label><input type="text" id="c-district" required><div class="field-error">District is required.</div></div>' +
      '<div class="field"><label for="c-pin">PIN code</label><input type="text" id="c-pin" required maxlength="6" inputmode="numeric"><div class="field-error">A 6-digit PIN code is required.</div></div></div>' +
      '<div class="field"><label for="c-state">State</label><input type="text" id="c-state" required value="Maharashtra"><div class="field-error">State is required.</div></div></fieldset>' +
      '<fieldset><legend>3 · Problem</legend>' +
      '<div class="field"><label for="c-problem">What is wrong?</label><select id="c-problem" required><option value="">— Select the problem —</option></select><div class="field-error">Please select the problem.</div></div>' +
      '<div class="field"><label for="c-problem-text">Describe the problem (optional)</label><textarea id="c-problem-text" rows="3" placeholder="e.g. Fan makes a humming noise and runs very slow"></textarea></div>' +
      '<div class="field"><label for="c-via">How are you registering?</label><select id="c-via"><option value="website">Website</option><option value="phone">Phone (customer care)</option><option value="whatsapp">WhatsApp</option></select></div></fieldset>' +
      '<div class="alert-box error" id="c-error" style="display:none"></div>' +
      '<div class="alert-box success" id="c-success" style="display:none"></div>' +
      '<button class="btn block" type="submit">Raise Complaint</button></form></div>');
    var form = document.getElementById('c-form'); bindValidation(form);
    var serialState = { product_id: null, warranty_id: null, ok: false };
    async function loadProblems(productId) {
      var sel = document.getElementById('c-problem');
      sel.innerHTML = '<option value="">— Loading problems… —</option>';
      try {
        var d = await Api.get('/api/v1/public/problems', productId ? { product_id: productId } : {});
        var list = Api.itemsOf(d).items;
        sel.innerHTML = '<option value="">— Select the problem —</option>' + list.map(function (p) {
          return '<option value="' + p.id + '">' + esc(p.label) + '</option>';
        }).join('');
        if (!list.length) sel.innerHTML = '<option value="">— No problems listed for this product —</option>';
      } catch (e) { sel.innerHTML = '<option value="">— Could not load problems —</option>'; }
    }
    loadProblems(null);
    document.getElementById('c-check').addEventListener('click', async function () {
      var serial = document.getElementById('c-serial').value.trim().toUpperCase();
      var info = document.getElementById('c-serial-info');
      if (!serial) { info.innerHTML = '<div class="alert-box error">Enter the serial number first.</div>'; return; }
      info.innerHTML = loadingHtml('Checking serial and warranty…');
      try {
        var d = await Api.get('/api/v1/public/serial/check', { serial: serial });
        var s = d.serial || d;
        var w = d.warranty || s.warranty || null;
        serialState.product_id = s.product_id || (w && w.product_id) || null;
        serialState.warranty_id = w ? (w.id || null) : null;
        var active = w && (w.status === 'active');
        serialState.ok = !!active;
        var html = '<div class="alert-box ' + (active ? 'success' : 'error') + '"><b>' + esc(serial) + '</b> — ' +
          esc(s.product_name || s.model_name || '') + (s.model_name ? ' · ' + esc(s.model_name) : '') + '<br>';
        if (w) {
          html += 'Warranty: ' + esc(w.status || '') + ' · valid till ' + fmtDate(w.expiry_date) + '.';
          if (w.customer_name) {
            document.getElementById('c-name').value = w.customer_name;
            document.getElementById('c-mobile').value = w.mobile || w.customer_mobile || '';
            if (w.house) document.getElementById('c-house').value = w.house;
            if (w.area) document.getElementById('c-area').value = w.area;
            if (w.city) document.getElementById('c-city').value = w.city;
            if (w.district) document.getElementById('c-district').value = w.district;
            if (w.pin_code) document.getElementById('c-pin').value = w.pin_code;
            if (w.state) document.getElementById('c-state').value = w.state;
            html += '<br>Details auto-filled from your warranty registration.';
          }
        } else {
          html += 'No active warranty found for this serial. A complaint can only be raised while the warranty is active — please <a href="#/warranty">register the warranty</a> first.';
        }
        html += '</div>';
        info.innerHTML = html;
        loadProblems(serialState.product_id);
      } catch (e) { info.innerHTML = '<div class="alert-box error">' + esc(errMsg(e)) + '</div>'; }
    });
    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      var err = document.getElementById('c-error'); err.style.display = 'none';
      var okBox = document.getElementById('c-success'); okBox.style.display = 'none';
      if (!validateForm(form)) { err.textContent = 'Please fix the highlighted fields.'; err.style.display = 'block'; return; }
      var btn = form.querySelector('button[type=submit]'); setBusy(btn, true);
      try {
        var body = {
          serial_no: document.getElementById('c-serial').value.trim().toUpperCase(),
          customer_name: document.getElementById('c-name').value.trim(),
          mobile: document.getElementById('c-mobile').value.trim(),
          house: document.getElementById('c-house').value.trim(),
          area: document.getElementById('c-area').value.trim(),
          city: document.getElementById('c-city').value.trim(),
          district: document.getElementById('c-district').value.trim(),
          state: document.getElementById('c-state').value.trim(),
          pin_code: document.getElementById('c-pin').value.trim(),
          problem_id: document.getElementById('c-problem').value || null,
          problem_text: document.getElementById('c-problem-text').value.trim(),
          created_via: document.getElementById('c-via').value
        };
        if (serialState.warranty_id) body.warranty_id = serialState.warranty_id;
        var d = await Api.post('/api/v1/public/complaint/register', body);
        var c = d.complaint || d;
        okBox.style.display = 'block';
        okBox.innerHTML = '<b>Complaint registered.</b> Your complaint number is <b>' + esc(c.complaint_no || d.complaint_no || '') + '</b>. ' +
          'Keep it safe — you need it to track the complaint. ' +
          (c.centre_name || (c.centre && c.centre.name) ? 'Assigned centre: <b>' + esc(c.centre_name || c.centre.name) + '</b>.' : 'No centre is mapped to your PIN yet — the Owner will assign one.') +
          ' <a href="#/track">Track it here →</a>';
        window.scrollTo(0, 0);
      } catch (ex) { showError(err, ex); }
      setBusy(btn, false);
    });
  }

  /* ---------------- staff login ---------------- */
  var DEMO_STAFF = [
    ['Owner', 'owner@lumovir.demo', 'Demo@1234'],
    ['Centre Admin — Ahilyanagar', 'centre.ahilyanagar@lumovir.demo', 'Demo@1234'],
    ['Centre Admin — Pune', 'centre.pune@lumovir.demo', 'Demo@1234'],
    ['Technician — Suresh Jadhav', 'tech.suresh@lumovir.demo', 'Demo@1234'],
    ['Customer Care', 'care@lumovir.demo', 'Demo@1234']
  ];
  function demoTableHtml() {
    return '<div class="table-wrap"><table class="demo-table"><thead><tr><th>Role</th><th>Login (email or name)</th><th>Password</th></tr></thead><tbody>' +
      DEMO_STAFF.map(function (r) { return '<tr><td>' + esc(r[0]) + '</td><td>' + esc(r[1]) + '</td><td>' + esc(r[2]) + '</td></tr>'; }).join('') +
      '</tbody></table></div>' +
      '<p class="small muted mt">Demo accounts — change all passwords before production. The Owner account also needs a TOTP code from an authenticator app using the seeded provisioning secret (see the project README). In demo mode the OTP is shown on screen because no SMS is sent.</p>';
  }
  function renderStaffLogin() {
    appEl.innerHTML = pubLayout('staff-login',
      '<div class="login-wrap"><h1>Staff Login</h1>' +
      '<div class="demo-banner">DEMO MODE — demo accounts below. No real SMS is sent; OTP codes are shown on screen.</div>' +
      '<div class="card"><div id="staff-step-1">' +
      '<form id="staff-login-form"><div class="field"><label for="s-role">Your role</label>' +
      '<select id="s-role" required><option value="owner">Owner / Super Admin</option><option value="centre_admin">Service Centre Admin</option><option value="technician">Technician</option><option value="customer_care">Customer Care Team</option></select></div>' +
      '<div class="field"><label for="s-id">Email or name (User ID)</label><input type="text" id="s-id" required placeholder="e.g. owner@lumovir.demo" autocomplete="username"><div class="field-error">Enter your email or name.</div></div>' +
      '<div class="field"><label for="s-pass">Password</label><input type="password" id="s-pass" required autocomplete="current-password" placeholder="Your password"><div class="field-error">Enter your password.</div></div>' +
      '<div class="alert-box error" id="s-error" style="display:none"></div>' +
      '<button class="btn block" type="submit">Send OTP &amp; Continue</button></form></div>' +
      '<div id="staff-step-2" style="display:none">' +
      '<form id="staff-otp-form"><p class="muted">An OTP was generated for this login. In demo mode it is shown below because no SMS is sent.</p>' +
      '<div class="demo-otp" id="staff-demo-otp" style="display:none"><div class="small muted">DEMO OTP — shown here because SMS is not connected</div><div class="code" id="staff-demo-otp-code"></div></div>' +
      '<div class="field"><label for="s-otp">6-digit OTP</label><input type="text" id="s-otp" required maxlength="6" inputmode="numeric" placeholder="Enter the 6-digit OTP"><div class="field-error">Enter the 6-digit OTP.</div></div>' +
      '<div class="field" id="s-totp-field" style="display:none"><label for="s-totp">Owner 2FA — TOTP code (authenticator app)</label><input type="text" id="s-totp" maxlength="6" inputmode="numeric" placeholder="6-digit code from your authenticator app"><div class="field-error">Enter the TOTP code.</div><div class="field-hint">Owner accounts need a second code from an authenticator app using the seeded TOTP secret (see README). This is demo 2FA.</div></div>' +
      '<div class="alert-box error" id="s-otp-error" style="display:none"></div>' +
      '<button class="btn block" type="submit">Verify &amp; Log In</button>' +
      '<button class="btn ghost block mt" type="button" id="s-back">← Back to password step</button></form></div>' +
      '</div>' +
      '<div class="card"><h2>Demo credentials</h2>' + demoTableHtml() + '</div></div>');
    var loginForm = document.getElementById('staff-login-form'); bindValidation(loginForm);
    var identifier = '', role = 'owner';
    loginForm.addEventListener('submit', async function (e) {
      e.preventDefault();
      if (!validateForm(loginForm)) return;
      var err = document.getElementById('s-error'); err.style.display = 'none';
      var btn = loginForm.querySelector('button[type=submit]'); setBusy(btn, true);
      identifier = document.getElementById('s-id').value.trim();
      role = document.getElementById('s-role').value;
      try {
        var d = await Api.post('/api/v1/auth/staff/login', { identifier: identifier, password: document.getElementById('s-pass').value });
        document.getElementById('staff-step-1').style.display = 'none';
        document.getElementById('staff-step-2').style.display = 'block';
        if (d.demo_otp) {
          document.getElementById('staff-demo-otp').style.display = 'block';
          document.getElementById('staff-demo-otp-code').textContent = d.demo_otp;
        }
        if (role === 'owner') document.getElementById('s-totp-field').style.display = 'block';
        toast('OTP generated. Demo OTP is shown on screen — no SMS was sent.', 'success');
      } catch (ex) { showError(err, ex); }
      setBusy(btn, false);
    });
    document.getElementById('s-back').addEventListener('click', function () {
      document.getElementById('staff-step-2').style.display = 'none';
      document.getElementById('staff-step-1').style.display = 'block';
    });
    var otpForm = document.getElementById('staff-otp-form'); bindValidation(otpForm);
    otpForm.addEventListener('submit', async function (e) {
      e.preventDefault();
      if (!validateForm(otpForm)) return;
      var err = document.getElementById('s-otp-error'); err.style.display = 'none';
      var btn = otpForm.querySelector('button[type=submit]'); setBusy(btn, true);
      try {
        var body = { identifier: identifier, otp: document.getElementById('s-otp').value.trim() };
        if (role === 'owner') {
          var totp = document.getElementById('s-totp').value.trim();
          if (!totp) { err.textContent = 'Owner login needs the TOTP code from your authenticator app.'; err.style.display = 'block'; setBusy(btn, false); return; }
          body.totp_code = totp;
        }
        var d = await Api.post('/api/v1/auth/staff/verify-otp', body);
        Api.setSession(d.access_token, d.user);
        toast('Welcome, ' + (d.user && d.user.name ? d.user.name : '') + '.', 'success');
        go('app/dashboard');
      } catch (ex) { showError(err, ex); }
      setBusy(btn, false);
    });
  }

  /* ---------------- customer portal: login ---------------- */
  function renderPortalLogin() {
    var user = Api.getUser();
    if (user && user.role === 'customer') { renderPortalHome(); return; }
    appEl.innerHTML = pubLayout('portal',
      '<div class="login-wrap"><h1>Customer Portal</h1>' +
      '<p class="muted">Log in with the mobile number you used for warranty registration. You can see your warranties, certificates, complaint timelines and Happy Codes. You cannot edit anything after submitting.</p>' +
      '<div class="card"><div id="p-step-1"><form id="portal-otp-request">' +
      '<div class="field"><label for="p-mobile">Mobile number</label><input type="tel" id="p-mobile" required maxlength="10" inputmode="numeric" placeholder="10-digit mobile, e.g. 9876500010"><div class="field-error">A valid 10-digit mobile number is required.</div></div>' +
      '<div class="alert-box error" id="p-error" style="display:none"></div>' +
      '<button class="btn block" type="submit">Send OTP</button></form></div>' +
      '<div id="p-step-2" style="display:none"><form id="portal-otp-verify">' +
      '<div class="demo-otp" id="p-demo-otp" style="display:none"><div class="small muted">DEMO OTP — shown here because SMS is not connected</div><div class="code" id="p-demo-otp-code"></div></div>' +
      '<div class="field"><label for="p-otp">6-digit OTP</label><input type="text" id="p-otp" required maxlength="6" inputmode="numeric" placeholder="Enter the 6-digit OTP"><div class="field-error">Enter the 6-digit OTP.</div></div>' +
      '<div class="alert-box error" id="p-otp-error" style="display:none"></div>' +
      '<button class="btn block" type="submit">Verify &amp; Open Portal</button></form></div></div>' +
      '<div class="card"><h2>Demo customer</h2><p>Mobile <b>9876500010</b> (Ramesh Patil, Ahilyanagar) — the OTP is shown on screen in demo mode because no SMS gateway is connected.</p></div></div>');
    var reqForm = document.getElementById('portal-otp-request'); bindValidation(reqForm);
    var mobile = '';
    reqForm.addEventListener('submit', async function (e) {
      e.preventDefault();
      if (!validateForm(reqForm)) return;
      var err = document.getElementById('p-error'); err.style.display = 'none';
      var btn = reqForm.querySelector('button[type=submit]'); setBusy(btn, true);
      mobile = document.getElementById('p-mobile').value.trim();
      try {
        var d = await Api.post('/api/v1/auth/customer/request-otp', { mobile: mobile });
        document.getElementById('p-step-1').style.display = 'none';
        document.getElementById('p-step-2').style.display = 'block';
        if (d.demo_otp) {
          document.getElementById('p-demo-otp').style.display = 'block';
          document.getElementById('p-demo-otp-code').textContent = d.demo_otp;
        }
      } catch (ex) { showError(err, ex); }
      setBusy(btn, false);
    });
    var verForm = document.getElementById('portal-otp-verify'); bindValidation(verForm);
    verForm.addEventListener('submit', async function (e) {
      e.preventDefault();
      if (!validateForm(verForm)) return;
      var err = document.getElementById('p-otp-error'); err.style.display = 'none';
      var btn = verForm.querySelector('button[type=submit]'); setBusy(btn, true);
      try {
        var d = await Api.post('/api/v1/auth/customer/verify-otp', { mobile: mobile, otp: document.getElementById('p-otp').value.trim() });
        Api.setSession(d.access_token, d.user || { role: 'customer', mobile: mobile, name: 'Customer' });
        toast('Welcome to your portal.', 'success');
        renderPortalHome();
      } catch (ex) { showError(err, ex); }
      setBusy(btn, false);
    });
  }

  async function renderPortalHome() {
    var user = Api.getUser();
    if (!user || user.role !== 'customer') { renderPortalLogin(); return; }
    var mobile = user.mobile || '';
    appEl.innerHTML = pubLayout('portal',
      '<div class="demo-banner">Customer Portal — logged in as ' + esc(mobile) + ' · <a href="#" id="portal-logout">Log out</a></div>' +
      '<h1>My Warranties &amp; Complaints</h1>' +
      '<div class="tabs"><button class="active" data-tab="warranties">My Warranties</button><button data-tab="complaints">My Complaints</button></div>' +
      '<div id="portal-body">' + loadingHtml() + '</div>');
    document.getElementById('portal-logout').addEventListener('click', async function (e) {
      e.preventDefault();
      try { await Api.post('/api/v1/auth/logout', {}); } catch (ex) {}
      Api.clearSession(); go('portal');
    });
    var body = document.getElementById('portal-body');
    async function loadWarranties() {
      body.innerHTML = loadingHtml('Loading your warranties…');
      try {
        var d = await Api.get('/api/v1/portal/warranties');
        var list = Api.itemsOf(d).items;
        if (!list.length) { body.innerHTML = emptyHtml('🛡️', 'No warranties yet', 'Register a warranty to see it here.'); return; }
        body.innerHTML = list.map(function (w) {
          var serial = w.serial_no || (w.serial && w.serial.serial_no) || '';
          return '<div class="card"><h3>' + esc(w.product_name || w.model_name || 'Product') + (w.model_name ? ' — ' + esc(w.model_name) : '') + '</h3>' +
            '<dl class="kv"><dt>Serial</dt><dd><b>' + esc(serial) + '</b></dd>' +
            '<dt>Purchase date</dt><dd>' + fmtDate(w.purchase_date) + '</dd>' +
            '<dt>Warranty valid till</dt><dd>' + fmtDate(w.expiry_date) + '</dd>' +
            (w.motor_expiry_date ? '<dt>Motor warranty till</dt><dd>' + fmtDate(w.motor_expiry_date) + '</dd>' : '') +
            (w.electrical_expiry_date ? '<dt>Electrical warranty till</dt><dd>' + fmtDate(w.electrical_expiry_date) + '</dd>' : '') +
            '<dt>Status</dt><dd>' + statusBadge(w.status) + '</dd></dl>' +
            (serial ? '<p class="mt"><a class="btn secondary small" href="' + Api.base() + '/api/v1/portal/certificate/' + encodeURIComponent(serial) + '.pdf" target="_blank" rel="noopener">Download Certificate PDF</a> ' +
            '<a class="btn ghost small" href="#/verify">Verify certificate →</a></p>' : '') + '</div>';
        }).join('');
      } catch (e) { body.innerHTML = '<div class="alert-box error">' + esc(errMsg(e)) + '</div>'; }
    }
    async function loadComplaints() {
      body.innerHTML = loadingHtml('Loading your complaints…');
      try {
        var d = await Api.get('/api/v1/portal/complaints');
        var list = Api.itemsOf(d).items;
        if (!list.length) { body.innerHTML = emptyHtml('🛠️', 'No complaints yet', 'Raise a complaint to track it here.'); return; }
        body.innerHTML = list.map(function (c) {
          return '<div class="card"><h3>' + esc(c.complaint_no) + ' ' + statusBadge(c.status) + '</h3>' +
            '<p class="muted">' + esc(c.problem_text || (c.problem && c.problem.label) || '') + ' · Registered ' + fmtDateTime(c.created_at) + '</p>' +
            '<dl class="kv"><dt>Service centre</dt><dd>' + esc((c.centre && c.centre.name) || c.centre_name || 'Not assigned yet') + '</dd>' +
            '<dt>Technician</dt><dd>' + esc((c.technician && c.technician.name) || c.technician_name || 'Not assigned yet') + '</dd>' +
            '<dt>SLA deadline</dt><dd>' + fmtDateTime(c.sla_deadline) + '</dd></dl>' +
            '<div class="mt"><button class="btn secondary small" data-detail="' + c.id + '">View timeline &amp; Happy Code</button></div>' +
            '<div class="portal-detail" id="pd-' + c.id + '"></div></div>';
        }).join('');
        body.querySelectorAll('[data-detail]').forEach(function (b) {
          b.addEventListener('click', async function () { await loadComplaintDetail(b.getAttribute('data-detail')); });
        });
      } catch (e) { body.innerHTML = '<div class="alert-box error">' + esc(errMsg(e)) + '</div>'; }
    }
    async function loadComplaintDetail(id) {
      var box = document.getElementById('pd-' + id);
      if (!box) return;
      box.innerHTML = loadingHtml('Loading details…');
      try {
        var c = await Api.get('/api/v1/portal/complaints/' + id);
        var html = timelineHtml(c.events || c.timeline || []);
        if (c.status === 'service_completed') {
          try {
            var hc = await Api.get('/api/v1/portal/happy-code/' + id);
            var code = hc.happy_code || hc.code || '';
            html += '<div class="demo-otp"><div class="small muted">YOUR HAPPY CODE — Demo: shown here because SMS is not connected. Read this code to the technician to close the complaint.</div><div class="code">' + esc(code) + '</div></div>';
          } catch (e) { html += '<div class="alert-box error">' + esc(errMsg(e)) + '</div>'; }
        }
        html += '<h3 class="mt">Rate this service</h3><p class="muted small">Your rating feeds the service centre\u2019s monthly rating. (Feedback is normally collected on WhatsApp; WhatsApp is not connected in this build, so the portal form is the fallback.)</p>' +
          '<form class="feedback-form" data-complaint="' + id + '"><div class="star-row" role="radiogroup" aria-label="Star rating">' +
          [1, 2, 3, 4, 5].map(function (n) { return '<button type="button" data-star="' + n + '" aria-label="' + n + ' star' + (n > 1 ? 's' : '') + '">★</button>'; }).join('') + '</div>' +
          '<div class="field mt"><label>Comment (optional)</label><textarea rows="2" class="fb-comment" placeholder="How was the service?"></textarea></div>' +
          '<input type="hidden" class="fb-stars" value="0">' +
          '<button class="btn small" type="submit">Submit Feedback</button> <span class="fb-msg small"></span></form>';
        box.innerHTML = html;
        var form = box.querySelector('.feedback-form');
        var starsInput = form.querySelector('.fb-stars');
        form.querySelectorAll('[data-star]').forEach(function (s) {
          s.addEventListener('click', function () {
            var n = Number(s.getAttribute('data-star'));
            starsInput.value = n;
            form.querySelectorAll('[data-star]').forEach(function (x) { x.classList.toggle('lit', Number(x.getAttribute('data-star')) <= n); });
          });
        });
        form.addEventListener('submit', async function (e) {
          e.preventDefault();
          var msg = form.querySelector('.fb-msg');
          if (!Number(starsInput.value)) { msg.textContent = 'Please pick 1–5 stars.'; msg.style.color = 'var(--red)'; return; }
          try {
            await Api.post('/api/v1/portal/feedback', { complaint_id: id, stars: Number(starsInput.value), comment: form.querySelector('.fb-comment').value.trim() });
            msg.textContent = 'Thank you — your feedback was recorded.'; msg.style.color = 'var(--green)';
            toast('Feedback submitted.', 'success');
          } catch (ex) { msg.textContent = errMsg(ex); msg.style.color = 'var(--red)'; }
        });
      } catch (e) { box.innerHTML = '<div class="alert-box error">' + esc(errMsg(e)) + '</div>'; }
    }
    document.querySelectorAll('.tabs button').forEach(function (b) {
      b.addEventListener('click', function () {
        document.querySelectorAll('.tabs button').forEach(function (x) { x.classList.remove('active'); });
        b.classList.add('active');
        if (b.getAttribute('data-tab') === 'complaints') loadComplaints(); else loadWarranties();
      });
    });
    loadWarranties();
  }

  /* ================= STAFF APP ================= */
  function requireStaff() {
    var u = Api.getUser();
    if (!u || !Api.getToken() || u.role === 'customer') { go('staff-login'); return null; }
    return u;
  }
  function staffNav(role) {
    var sections = {
      owner: [
        ['Dashboard', [['dashboard', 'Dashboard'], ['alerts', 'Alerts'], ['notifications', 'Notifications Log']]],
        ['Manage', [['products', 'Products & Models'], ['serials', 'Serials & Batches'], ['users', 'Users'], ['centres', 'Service Centres'], ['pins', 'PIN Mappings'], ['dealers', 'Dealers'], ['warranties', 'Warranties']]],
        ['Service', [['complaints', 'Complaints'], ['replacements', 'Replacements'], ['stock', 'Stock & Challans'], ['payments', 'Payments']]],
        ['Insight', [['reports', 'Reports'], ['activity', 'Activity Log'], ['settings', 'Settings']]]
      ],
      centre_admin: [
        ['Centre', [['dashboard', 'Dashboard'], ['complaints', 'My Complaints'], ['technicians', 'My Technicians']]],
        ['Stock & Money', [['stock', 'Stock, Requests & Returns'], ['replacements', 'Replacement Requests'], ['payments', 'My Payments & Statement']]]
      ],
      technician: [['Jobs', [['dashboard', 'My Jobs']]]],
      customer_care: [['Care', [['dashboard', 'Customer Care Desk'], ['warranties', 'Manual Warranty Entry'], ['complaints', 'Manual Complaint Entry']]]]
    };
    var html = '';
    (sections[role] || sections.owner).forEach(function (sec) {
      html += '<div class="nav-section">' + esc(sec[0]) + '</div>';
      sec[1].forEach(function (it) { html += '<a href="#/app/' + it[0] + '" data-nav="' + it[0] + '">' + esc(it[1]) + '</a>'; });
    });
    return html;
  }
  function staffShell(user, active, inner) {
    return '<div class="staff"><aside class="sidebar">' +
      '<div class="brand"><img src="assets/logo.svg" alt="" style="width:34px;height:34px;border-radius:8px;vertical-align:middle;margin-right:8px"><span style="vertical-align:middle">LUMOVIR<small>Staff CRM</small></span></div>' +
      '<nav>' + staffNav(user.role) + '</nav>' +
      '<div class="user-box"><b>' + esc(user.name || user.email || '') + '</b>' + esc(user.role || '') +
      (user.centre_id ? ' · Centre ' + esc(user.centre_id) : '') + '<br><a href="#" id="staff-logout" style="color:#D7E2F2">Log out</a></div>' +
      '</aside><main class="main">' +
      '<div class="demo-banner">DEMO MODE — demo data. WhatsApp / SMS not connected; notifications are logged only. No real payment gateway.</div>' +
      '<div class="api-strip"><span>API:</span><code>' + esc(Api.base()) + '</code><span class="muted small">Change with ?api=&lt;url&gt; or localStorage lumovir_api_url (see js/config.js).</span></div>' +
      inner + '</main></div>';
  }
  function renderStaffApp(page, arg, query) {
    var user = requireStaff();
    if (!user) return;
    var role = user.role;
    // Role landing pages
    if (!page || page === 'dashboard') {
      if (role === 'owner') return ownerDashboard(user);
      if (role === 'centre_admin') return centreDashboard(user);
      if (role === 'technician') return techJobs(user);
      if (role === 'customer_care') return careDesk(user);
    }
    // Deep links: app/reports/<name> preselects that report; app/complaints?status=… prefilters.
    if (page === 'reports' && arg && role === 'owner') return ownerReports(user, arg, query);
    if (page === 'complaints' && role === 'owner') return ownerComplaints(user, arg, query);
    var map = {
      owner: { alerts: ownerAlerts, notifications: ownerNotifications, products: ownerProducts, serials: ownerSerials, users: ownerUsers, centres: ownerCentres, pins: ownerPins, dealers: ownerDealers, warranties: ownerWarranties, complaints: ownerComplaints, replacements: ownerReplacements, stock: ownerStock, payments: ownerPayments, reports: ownerReports, activity: ownerActivity, settings: ownerSettings },
      centre_admin: { complaints: centreComplaints, technicians: centreTechnicians, stock: centreStock, replacements: centreReplacements, payments: centrePayments },
      technician: { dashboard: techJobs },
      customer_care: { warranties: careWarranty, complaints: careComplaint }
    };
    var fn = (map[role] || {})[page];
    if (fn) return fn(user, arg);
    // Fallback: role dashboard
    if (role === 'owner') return ownerDashboard(user);
    if (role === 'centre_admin') return centreDashboard(user);
    if (role === 'technician') return techJobs(user);
    return careDesk(user);
  }
  function mountStaff(user, active, inner) {
    appEl.innerHTML = staffShell(user, active, inner);
    var lo = document.getElementById('staff-logout');
    if (lo) lo.addEventListener('click', async function (e) {
      e.preventDefault();
      try { await Api.post('/api/v1/auth/logout', {}); } catch (ex) {}
      Api.clearSession(); go('staff-login');
    });
    document.querySelectorAll('[data-nav]').forEach(function (a) {
      if (a.getAttribute('data-nav') === active) a.classList.add('active');
    });
    window.scrollTo(0, 0);
  }
  function tableHtml(cols, rows, rowFn) {
    if (!rows.length) return emptyHtml('📭', 'Nothing here yet', 'No records match the current filters.');
    return '<div class="table-wrap"><table><thead><tr>' + cols.map(function (c) { return '<th>' + esc(c) + '</th>'; }).join('') + '</tr></thead><tbody>' +
      rows.map(rowFn).join('') + '</tbody></table></div>';
  }
  function pagerHtml(total) { return total ? '<p class="muted small mt">' + total + ' record' + (total === 1 ? '' : 's') + '</p>' : ''; }

  /* ---------------- Owner dashboard ---------------- */
  async function ownerDashboard(user) {
    mountStaff(user, 'dashboard', '<div class="topbar"><h1>Owner Dashboard</h1><span class="spacer"></span><span class="badge navy">Owner / Super Admin</span></div><div id="od-body">' + loadingHtml('Loading dashboard…') + '</div>');
    var body = document.getElementById('od-body');
    try { await Api.post('/api/v1/admin/sla-check', {}); } catch (e) { /* SLA check is best-effort; dashboard still loads */ }
    try {
      var d = await Api.get('/api/v1/dashboard/owner');
      var c = d.counters || d;
      // Some counters are objects/arrays, not plain numbers — render a short
      // summary instead of "[object Object]".
      function statVal(v) {
        if (v == null) return '—';
        if (typeof v === 'number' || typeof v === 'string') return v;
        if (Array.isArray(v)) return v.length + ' centres';
        if (typeof v === 'object') {
          if (v.good != null) return 'Good ' + v.good + ' · Def ' + (v.defective || 0);
          if (v.pending != null) return 'Pending ' + v.pending + ' · Paid ' + v.paid;
          var sum = 0; Object.keys(v).forEach(function (k) { sum += Number(v[k]) || 0; });
          return sum;
        }
        return v;
      }
      function stat(key, label, target, hint) {
        return '<button class="stat" data-goto="' + target + '"><div class="label">' + esc(label) + '</div><div class="value">' + esc(statVal(c[key])) + '</div><div class="hint">' + esc(hint || 'View list →') + '</div></button>';
      }
      body.innerHTML =
        '<div class="toolbar"><div class="field"><label>Period</label><select id="od-period"><option value="today">Today</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option><option value="yearly">Yearly</option><option value="custom">Custom range</option></select></div>' +
        '<div class="field"><label>District</label><input type="text" id="od-district" placeholder="All districts"></div>' +
        '<div class="field"><label>Centre</label><select id="od-centre"><option value="">All centres</option></select></div>' +
        '<div class="field"><label>Product</label><select id="od-product"><option value="">All products</option></select></div>' +
        '<div class="field" id="od-custom" style="display:none"><label>Date range</label><div style="display:flex;gap:6px"><input type="date" id="od-from"><input type="date" id="od-to"></div></div>' +
        '<button class="btn" id="od-apply">Apply Filters</button></div>' +
        '<div class="stat-grid">' +
        stat('todays_warranty_registrations', 'Today\u2019s Warranty Registrations', 'warranties') +
        stat('new_complaints', 'New Complaints', 'complaints?status=registered') +
        stat('pending_complaints', 'Pending Complaints', 'complaints?status=pending') +
        stat('closed_complaints', 'Closed Complaints', 'complaints?status=closed') +
        stat('district_wise_complaints', 'District-wise Complaints', 'reports/district_wise') +
        stat('centre_performance', 'Centre Performance', 'reports/centre_performance') +
        stat('replacement_requests', 'Replacement Requests', 'replacements') +
        stat('warehouse_stock', 'Central Warehouse Stock', 'stock') +
        stat('centre_stock', 'Service Centre Stock', 'stock') +
        stat('centre_payments', 'Service Centre Payments', 'payments') +
        stat('customer_feedback', 'Customer Feedback', 'reports/customer_feedback') +
        stat('failed_notifications', 'Failed Notifications', 'notifications') +
        stat('unassigned_complaints', 'Unassigned Complaints', 'complaints/unassigned') +
        '</div>' +
        '<div class="panel-row"><div class="card"><h2>Alerts — newest first</h2><div id="od-alerts">' + loadingHtml() + '</div><p><a href="#/app/alerts">View full alert history →</a></p></div>' +
        '<div class="card"><h2>Centre performance — monthly rating</h2><div id="od-rating">' + loadingHtml() + '</div></div></div>';
      document.getElementById('od-period').addEventListener('change', function () {
        document.getElementById('od-custom').style.display = this.value === 'custom' ? 'block' : 'none';
      });
      try {
        var centres = Api.itemsOf(await Api.get('/api/v1/centres')).items;
        document.getElementById('od-centre').innerHTML = '<option value="">All centres</option>' + centres.map(function (x) { return '<option value="' + x.id + '">' + esc(x.name) + '</option>'; }).join('');
        var prods = Api.itemsOf(await Api.get('/api/v1/products')).items;
        document.getElementById('od-product').innerHTML = '<option value="">All products</option>' + prods.map(function (x) { return '<option value="' + x.id + '">' + esc(x.name) + '</option>'; }).join('');
      } catch (e) {}
      document.getElementById('od-apply').addEventListener('click', function () {
        var p = { period: document.getElementById('od-period').value, district: document.getElementById('od-district').value.trim(), centre_id: document.getElementById('od-centre').value, product_id: document.getElementById('od-product').value, date_from: document.getElementById('od-from').value, date_to: document.getElementById('od-to').value };
        go('app/complaints?' + new URLSearchParams(Object.fromEntries(Object.entries(p).filter(function (kv) { return kv[1]; }))).toString());
      });
      body.querySelectorAll('[data-goto]').forEach(function (b) {
        b.addEventListener('click', function () { go('app/' + b.getAttribute('data-goto')); });
      });
      // Alerts preview
      try {
        var al = Api.itemsOf(await Api.get('/api/v1/alerts', { page_size: 5 })).items;
        document.getElementById('od-alerts').innerHTML = al.length ? al.map(function (a) {
          return '<div class="alert-item ' + (a.is_read ? 'read' : 'unread') + '" data-alert="' + a.id + '"><span class="dot"></span><div><b>' + esc(a.title || a.type) + '</b><div class="small muted">' + esc(a.type) + ' · ' + fmtDateTime(a.created_at) + '</div></div></div>';
        }).join('') : emptyHtml('🔔', 'No alerts', 'All clear for now.');
        document.querySelectorAll('[data-alert]').forEach(function (el) {
          el.addEventListener('click', function () { go('app/alerts'); });
        });
      } catch (e) { document.getElementById('od-alerts').innerHTML = '<div class="alert-box error">' + esc(errMsg(e)) + '</div>'; }
      // Centre ratings preview
      try {
        var centres2 = Api.itemsOf(await Api.get('/api/v1/centres')).items;
        var month = new Date().toISOString().slice(0, 7);
        var rows = [];
        for (var i = 0; i < centres2.length; i++) {
          try { var r = await Api.get('/api/v1/reports/centre-rating', { centre_id: centres2[i].id, month: month }); rows.push({ centre: centres2[i].name, score: r.score != null ? r.score : r.total_score, grade: r.grade }); } catch (e) {}
        }
        document.getElementById('od-rating').innerHTML = rows.length ? tableHtml(['Centre', 'Score', 'Grade'], rows, function (r) {
          return '<tr><td>' + esc(r.centre) + '</td><td><b>' + esc(r.score != null ? r.score : '—') + '</b></td><td>' + (r.grade ? '<span class="badge ' + (r.grade === 'A' ? 'green' : r.grade === 'B' ? 'amber' : 'red') + '">Grade ' + esc(r.grade) + '</span>' : '—') + '</td></tr>';
        }) : emptyHtml('⭐', 'No ratings yet', 'Ratings are computed monthly per centre.');
      } catch (e) { document.getElementById('od-rating').innerHTML = '<div class="alert-box error">' + esc(errMsg(e)) + '</div>'; }
    } catch (e) {
      body.innerHTML = '<div class="alert-box error">' + esc(errMsg(e)) + '</div><p class="muted">The dashboard could not be loaded. Check that the backend is running at ' + esc(Api.base()) + '.</p>';
    }
  }

  /* ---------------- Owner: alerts & notifications ---------------- */
  async function ownerAlerts(user) {
    mountStaff(user, 'alerts', '<div class="topbar"><h1>Alerts</h1></div><div class="card"><div id="al-body">' + loadingHtml() + '</div></div>');
    var body = document.getElementById('al-body');
    async function load() {
      body.innerHTML = loadingHtml();
      try {
        var d = await Api.get('/api/v1/alerts');
        var list = Api.itemsOf(d).items;
        if (!list.length) { body.innerHTML = emptyHtml('🔔', 'No alerts', 'Alert history is preserved here when alerts occur.'); return; }
        body.innerHTML = list.map(function (a) {
          return '<div class="alert-item ' + (a.is_read ? 'read' : 'unread') + '"><span class="dot"></span><div style="flex:1"><b>' + esc(a.title || a.type) + '</b> <span class="badge grey">' + esc(a.type) + '</span><div class="small muted">' + fmtDateTime(a.created_at) + (a.related_type ? ' · ' + esc(a.related_type) + ' ' + esc(a.related_id || '') : '') + '</div></div>' +
            (a.is_read ? '<span class="badge green">Read</span>' : '<button class="btn small secondary" data-read="' + a.id + '">Mark read</button>') + '</div>';
        }).join('') + pagerHtml(Api.itemsOf(d).total);
        body.querySelectorAll('[data-read]').forEach(function (b) {
          b.addEventListener('click', async function () {
            try { await Api.post('/api/v1/alerts/' + b.getAttribute('data-read') + '/read', {}); toast('Alert marked as read.', 'success'); load(); }
            catch (e) { toast(errMsg(e), 'error'); }
          });
        });
      } catch (e) { body.innerHTML = '<div class="alert-box error">' + esc(errMsg(e)) + '</div>'; }
    }
    load();
  }
  async function ownerNotifications(user) {
    mountStaff(user, 'notifications', '<div class="topbar"><h1>Notifications Log</h1></div><div class="card"><p class="muted">Every notification attempt is logged here. <b>Demo — not connected:</b> WhatsApp and SMS are not connected in this build, so no message is actually sent.</p><div id="nt-body">' + loadingHtml() + '</div></div>');
    var body = document.getElementById('nt-body');
    try {
      var d = await Api.get('/api/v1/notifications/log');
      var list = Api.itemsOf(d).items;
      body.innerHTML = tableHtml(['When', 'Channel', 'To', 'Event', 'Message', 'Status'], list, function (n) {
        return '<tr><td class="nowrap">' + fmtDateTime(n.created_at) + '</td><td>' + esc(n.channel) + '</td><td>' + esc(n.recipient_mobile || '') + '</td><td>' + esc(n.event || '') + '</td><td>' + esc(n.message || '') + '</td><td>' + statusBadge(n.status === 'demo_not_connected' ? 'open' : n.status) + ' <span class="small muted">' + esc(n.status === 'demo_not_connected' ? 'Demo — not connected · No message sent' : n.status) + '</span></td></tr>';
      }) + pagerHtml(Api.itemsOf(d).total);
    } catch (e) { body.innerHTML = '<div class="alert-box error">' + esc(errMsg(e)) + '</div>'; }
  }

  /* ---------------- Owner: products & models ---------------- */
  async function ownerProducts(user) {
    mountStaff(user, 'products', '<div class="topbar"><h1>Products &amp; Models</h1><span class="spacer"></span><button class="btn" id="add-product">+ Add Product</button> <button class="btn secondary" id="add-model">+ Add Model</button></div><div class="card"><h2>Products (8 categories)</h2><div id="prod-body">' + loadingHtml() + '</div></div><div class="card"><h2>Models</h2><div class="toolbar"><div class="field"><label>Filter by product</label><select id="model-product"><option value="">All products</option></select></div></div><div id="model-body">' + loadingHtml() + '</div></div>');
    var prodBody = document.getElementById('prod-body'), modelBody = document.getElementById('model-body');
    async function loadProducts() {
      try {
        var list = Api.itemsOf(await Api.get('/api/v1/products')).items;
        document.getElementById('model-product').innerHTML = '<option value="">All products</option>' + list.map(function (p) { return '<option value="' + p.id + '">' + esc(p.name) + ' (' + esc(p.code) + ')</option>'; }).join('');
        prodBody.innerHTML = tableHtml(['Code', 'Name', 'Default warranty', 'Motor', 'Electrical', 'Status', ''], list, function (p) {
          return '<tr><td><b>' + esc(p.code) + '</b></td><td>' + esc(p.name) + '</td><td>' + esc(p.default_warranty_months) + ' months</td><td>' + esc(p.motor_warranty_months != null ? p.motor_warranty_months + ' months' : '—') + '</td><td>' + esc(p.electrical_warranty_months != null ? p.electrical_warranty_months + ' months' : '—') + '</td><td>' + statusBadge(p.active === false ? 'cancelled' : 'active') + '</td><td><button class="btn small secondary" data-edit-product="' + p.id + '">Edit</button></td></tr>';
        });
        prodBody.querySelectorAll('[data-edit-product]').forEach(function (b) { b.addEventListener('click', function () { productForm(b.getAttribute('data-edit-product')); }); });
      } catch (e) { prodBody.innerHTML = '<div class="alert-box error">' + esc(errMsg(e)) + '</div>'; }
    }
    async function loadModels(productId) {
      modelBody.innerHTML = loadingHtml();
      try {
        var list = Api.itemsOf(await Api.get('/api/v1/models', productId ? { product_id: productId } : {})).items;
        modelBody.innerHTML = tableHtml(['Code', 'Model', 'Product', 'Series', 'Size', 'Warranty', 'Status', ''], list, function (m) {
          return '<tr><td><b>' + esc(m.code) + '</b></td><td>' + esc(m.name) + '</td><td>' + esc(m.product_name || m.product_id || '') + '</td><td>' + esc(m.series || '') + '</td><td>' + esc((m.size || '') + (m.colour ? ' · ' + m.colour : '')) + '</td><td>' + esc(m.warranty_months) + ' mo' + (m.motor_warranty_months ? ' · motor ' + m.motor_warranty_months + ' mo' : '') + '</td><td>' + statusBadge(m.active === false ? 'cancelled' : 'active') + '</td><td><button class="btn small secondary" data-edit-model="' + m.id + '">Edit</button></td></tr>';
        });
        modelBody.querySelectorAll('[data-edit-model]').forEach(function (b) { b.addEventListener('click', function () { modelForm(b.getAttribute('data-edit-model')); }); });
      } catch (e) { modelBody.innerHTML = '<div class="alert-box error">' + esc(errMsg(e)) + '</div>'; }
    }
    document.getElementById('model-product').addEventListener('change', function () { loadModels(this.value || null); });
    function productForm(id) {
      var isNew = !id;
      var body = openModal(isNew ? 'Add Product' : 'Edit Product',
        '<form id="pf"><div class="field"><label>Code (e.g. CF)</label><input type="text" id="pf-code" required maxlength="10"></div>' +
        '<div class="field"><label>Name</label><input type="text" id="pf-name" required></div>' +
        '<div class="form-row cols-3"><div class="field"><label>Default warranty (months)</label><input type="number" id="pf-def" required min="1" value="24"></div>' +
        '<div class="field"><label>Motor warranty (months)</label><input type="number" id="pf-motor" min="0"></div>' +
        '<div class="field"><label>Electrical warranty (months)</label><input type="number" id="pf-elec" min="0"></div></div>' +
        '<div class="field"><label class="checkbox-row"><input type="checkbox" id="pf-active" checked> Active</label></div>' +
        '<div class="alert-box error" id="pf-err" style="display:none"></div></form>');
      var form = body.querySelector('#pf'); bindValidation(form);
      if (!isNew) Api.get('/api/v1/products').then(function (d) {
        var p = Api.itemsOf(d).items.find(function (x) { return String(x.id) === String(id); });
        if (p) { document.getElementById('pf-code').value = p.code || ''; document.getElementById('pf-name').value = p.name || ''; document.getElementById('pf-def').value = p.default_warranty_months || 24; document.getElementById('pf-motor').value = p.motor_warranty_months || ''; document.getElementById('pf-elec').value = p.electrical_warranty_months || ''; document.getElementById('pf-active').checked = p.active !== false; }
      });
      var actions = body.parentElement.querySelector('.modal-actions');
      var save = document.createElement('button'); save.className = 'btn'; save.type = 'button'; save.textContent = 'Save Product';
      save.addEventListener('click', async function () {
        if (!validateForm(form)) return;
        var payload = { code: document.getElementById('pf-code').value.trim().toUpperCase(), name: document.getElementById('pf-name').value.trim(), default_warranty_months: Number(document.getElementById('pf-def').value), motor_warranty_months: document.getElementById('pf-motor').value ? Number(document.getElementById('pf-motor').value) : null, electrical_warranty_months: document.getElementById('pf-elec').value ? Number(document.getElementById('pf-elec').value) : null, active: document.getElementById('pf-active').checked };
        try { if (isNew) await Api.post('/api/v1/products', payload); else await Api.put('/api/v1/products/' + id, payload); closeModal(); toast('Product saved.', 'success'); loadProducts(); }
        catch (e) { var er = document.getElementById('pf-err'); er.textContent = errMsg(e); er.style.display = 'block'; }
      });
      actions.prepend(save);
    }
    function modelForm(id) {
      var isNew = !id;
      var body = openModal(isNew ? 'Add Model' : 'Edit Model',
        '<form id="mf"><div class="field"><label>Product</label><select id="mf-product" required></select></div>' +
        '<div class="form-row"><div class="field"><label>Code (e.g. BCF)</label><input type="text" id="mf-code" required maxlength="10"></div>' +
        '<div class="field"><label>Series</label><select id="mf-series"><option value="PR">PRIME (PR)</option><option value="SG">SIGNATURE (SG)</option></select></div></div>' +
        '<div class="field"><label>Model name</label><input type="text" id="mf-name" required placeholder="e.g. Breeze Pro"></div>' +
        '<div class="form-row cols-3"><div class="field"><label>Size</label><input type="text" id="mf-size" placeholder="1200mm"></div>' +
        '<div class="field"><label>Colour</label><input type="text" id="mf-colour"></div>' +
        '<div class="field"><label>Warranty (months)</label><input type="number" id="mf-w" required min="1" value="24"></div></div>' +
        '<div class="form-row"><div class="field"><label>Motor warranty (months)</label><input type="number" id="mf-motor" min="0"></div>' +
        '<div class="field"><label>Electrical warranty (months)</label><input type="number" id="mf-elec" min="0"></div></div>' +
        '<div class="field"><label class="checkbox-row"><input type="checkbox" id="mf-active" checked> Active</label></div>' +
        '<div class="alert-box error" id="mf-err" style="display:none"></div></form>');
      var form = body.querySelector('#mf'); bindValidation(form);
      Api.get('/api/v1/products').then(function (d) {
        var list = Api.itemsOf(d).items;
        document.getElementById('mf-product').innerHTML = list.map(function (p) { return '<option value="' + p.id + '">' + esc(p.name) + '</option>'; }).join('');
      });
      if (!isNew) Api.get('/api/v1/models').then(function (d) {
        var m = Api.itemsOf(d).items.find(function (x) { return String(x.id) === String(id); });
        if (m) { document.getElementById('mf-code').value = m.code || ''; document.getElementById('mf-series').value = m.series || 'PR'; document.getElementById('mf-name').value = m.name || ''; document.getElementById('mf-size').value = m.size || ''; document.getElementById('mf-colour').value = m.colour || ''; document.getElementById('mf-w').value = m.warranty_months || 24; document.getElementById('mf-motor').value = m.motor_warranty_months || ''; document.getElementById('mf-elec').value = m.electrical_warranty_months || ''; document.getElementById('mf-active').checked = m.active !== false; setTimeout(function () { document.getElementById('mf-product').value = m.product_id; }, 100); }
      });
      var actions = body.parentElement.querySelector('.modal-actions');
      var save = document.createElement('button'); save.className = 'btn'; save.type = 'button'; save.textContent = 'Save Model';
      save.addEventListener('click', async function () {
        if (!validateForm(form)) return;
        var payload = { product_id: document.getElementById('mf-product').value, code: document.getElementById('mf-code').value.trim().toUpperCase(), series: document.getElementById('mf-series').value, name: document.getElementById('mf-name').value.trim(), size: document.getElementById('mf-size').value.trim(), colour: document.getElementById('mf-colour').value.trim(), warranty_months: Number(document.getElementById('mf-w').value), motor_warranty_months: document.getElementById('mf-motor').value ? Number(document.getElementById('mf-motor').value) : null, electrical_warranty_months: document.getElementById('mf-elec').value ? Number(document.getElementById('mf-elec').value) : null, active: document.getElementById('mf-active').checked };
        try { if (isNew) await Api.post('/api/v1/models', payload); else await Api.put('/api/v1/models/' + id, payload); closeModal(); toast('Model saved.', 'success'); loadModels(null); }
        catch (e) { var er = document.getElementById('mf-err'); er.textContent = errMsg(e); er.style.display = 'block'; }
      });
      actions.prepend(save);
    }
    document.getElementById('add-product').addEventListener('click', function () { productForm(null); });
    document.getElementById('add-model').addEventListener('click', function () { modelForm(null); });
    loadProducts(); loadModels(null);
  }

  /* ---------------- Owner: serials & batches ---------------- */
  async function ownerSerials(user) {
    mountStaff(user, 'serials', '<div class="topbar"><h1>Serials &amp; Batches</h1><span class="spacer"></span><button class="btn" id="gen-batch">+ Generate Batch</button></div>' +
      '<div class="card"><p class="muted">Serial format: <b>LUM-{PR|SG}-{MODEL_CODE}-{YYMMDD}-{SEQ:04d}</b> — sequence per model + series, never restarts. Cancel is Owner-only with a compulsory reason; a cancelled serial is never reused and cannot be cancelled if a warranty or complaint exists on it.</p>' +
      '<div class="toolbar"><div class="field"><label>Search serial / batch</label><input type="text" id="sr-q" placeholder="e.g. LUM-PR-BCF-261116-0001"></div>' +
      '<div class="field"><label>Status</label><select id="sr-status"><option value="">All</option><option value="active">Active</option><option value="registered">Registered</option><option value="cancelled">Cancelled</option></select></div>' +
      '<button class="btn secondary" id="sr-search">Search</button></div>' +
      '<div id="sr-batches">' + loadingHtml() + '</div></div>' +
      '<div class="card"><h2>Serials</h2><div id="sr-list">' + loadingHtml() + '</div></div>');
    var batchesEl = document.getElementById('sr-batches'), listEl = document.getElementById('sr-list');
    async function loadBatches() {
      try {
        var list = Api.itemsOf(await Api.get('/api/v1/serials/batches')).items;
        batchesEl.innerHTML = tableHtml(['Batch', 'Model', 'Series', 'Mfg date', 'Quantity', 'Active', 'Registered', 'Cancelled', ''], list, function (b) {
          return '<tr><td><b>' + esc(b.batch_no) + '</b></td><td>' + esc(b.model_name || b.model_code || b.model_id || '') + '</td><td>' + esc(b.series || '') + '</td><td>' + fmtDate(b.mfg_date) + '</td><td>' + esc(b.quantity) + '</td><td>' + esc(b.active_count != null ? b.active_count : '—') + '</td><td>' + esc(b.registered_count != null ? b.registered_count : '—') + '</td><td>' + esc(b.cancelled_count != null ? b.cancelled_count : '—') + '</td><td><button class="btn small secondary" data-batch="' + b.id + '">View serials</button> <button class="btn small ghost" data-export="' + b.id + '">Export Excel</button></td></tr>';
        });
        batchesEl.querySelectorAll('[data-batch]').forEach(function (btn) {
          btn.addEventListener('click', function () { loadSerials({ batch_id: btn.getAttribute('data-batch') }); });
        });
        batchesEl.querySelectorAll('[data-export]').forEach(function (btn) {
          btn.addEventListener('click', async function () {
            try { await Api.download('/api/v1/serials/export', { batch_id: btn.getAttribute('data-export') }, 'serials-batch-' + btn.getAttribute('data-export') + '.xlsx'); toast('Excel export downloaded.', 'success'); }
            catch (e) { toast(errMsg(e), 'error'); }
          });
        });
      } catch (e) { batchesEl.innerHTML = '<div class="alert-box error">' + esc(errMsg(e)) + '</div>'; }
    }
    async function loadSerials(params) {
      listEl.innerHTML = loadingHtml();
      try {
        var list = Api.itemsOf(await Api.get('/api/v1/serials', params || {})).items;
        listEl.innerHTML = tableHtml(['Serial', 'Model', 'Batch', 'Mfg date', 'Status', ''], list, function (s) {
          return '<tr><td><b>' + esc(s.serial_no) + '</b></td><td>' + esc(s.model_name || s.model_code || '') + '</td><td>' + esc(s.batch_no || s.batch_id || '') + '</td><td>' + fmtDate(s.mfg_date) + '</td><td>' + statusBadge(s.status) + (s.cancel_reason ? '<div class="sub">' + esc(s.cancel_reason) + '</div>' : '') + '</td><td>' + (s.status !== 'cancelled' ? '<button class="btn small danger" data-cancel="' + esc(s.serial_no) + '">Cancel serial</button>' : '') + '</td></tr>';
        });
        listEl.querySelectorAll('[data-cancel]').forEach(function (btn) {
          btn.addEventListener('click', function () {
            var serial = btn.getAttribute('data-cancel');
            reasonModal('Cancel Serial ' + serial, 'Reason for cancellation (compulsory — the serial can never be reused)', 'Cancel Serial', async function (reason) {
              try { await Api.post('/api/v1/serials/' + encodeURIComponent(serial) + '/cancel', { reason: reason }); toast('Serial ' + serial + ' cancelled.', 'success'); loadSerials(params || {}); loadBatches(); }
              catch (e) { toast(errMsg(e), 'error'); }
            });
          });
        });
      } catch (e) { listEl.innerHTML = '<div class="alert-box error">' + esc(errMsg(e)) + '</div>'; }
    }
    document.getElementById('sr-search').addEventListener('click', function () {
      loadSerials({ status: document.getElementById('sr-status').value || undefined, search: document.getElementById('sr-q').value.trim() || undefined });
    });
    document.getElementById('gen-batch').addEventListener('click', function () {
      var body = openModal('Generate Serial Batch',
        '<form id="gb"><div class="field"><label>Model</label><select id="gb-model" required></select></div>' +
        '<div class="form-row"><div class="field"><label>Series</label><select id="gb-series"><option value="PR">PRIME (PR)</option><option value="SG">SIGNATURE (SG)</option></select></div>' +
        '<div class="field"><label>Manufacturing date</label><input type="date" id="gb-mfg" required></div></div>' +
        '<div class="field"><label>Quantity (how many serials)</label><input type="number" id="gb-qty" required min="1" max="10000" value="100"><div class="field-error">Enter a quantity between 1 and 10,000.</div></div>' +
        '<div class="alert-box error" id="gb-err" style="display:none"></div></form>');
      var form = body.querySelector('#gb'); bindValidation(form);
      Api.get('/api/v1/models').then(function (d) {
        var list = Api.itemsOf(d).items;
        document.getElementById('gb-model').innerHTML = list.map(function (m) { return '<option value="' + m.id + '">' + esc(m.code) + ' — ' + esc(m.name) + ' (' + esc(m.series || '') + ')</option>'; }).join('');
      });
      var actions = body.parentElement.querySelector('.modal-actions');
      var save = document.createElement('button'); save.className = 'btn'; save.type = 'button'; save.textContent = 'Generate Serials';
      save.addEventListener('click', async function () {
        if (!validateForm(form)) return;
        try {
          var d = await Api.post('/api/v1/serials/generate', { model_id: document.getElementById('gb-model').value, series: document.getElementById('gb-series').value, mfg_date: document.getElementById('gb-mfg').value, quantity: Number(document.getElementById('gb-qty').value) });
          closeModal();
          var b = d.batch || d;
          toast('Batch ' + (b.batch_no || '') + ' generated (' + (b.quantity || document.getElementById('gb-qty').value) + ' serials).', 'success');
          loadBatches();
        } catch (e) { var er = document.getElementById('gb-err'); er.textContent = errMsg(e); er.style.display = 'block'; }
      });
      actions.prepend(save);
    });
    loadBatches(); loadSerials({});
  }

  /* ---------------- Owner: users ---------------- */
  async function ownerUsers(user) {
    mountStaff(user, 'users', '<div class="topbar"><h1>Users</h1><span class="spacer"></span><button class="btn" id="add-user">+ Create User</button></div><div class="card"><p class="muted">Owner can create, block, reactivate and reset passwords. Blocked users cannot log in. Every action is written to the Activity Log.</p><div id="users-body">' + loadingHtml() + '</div></div>');
    var body = document.getElementById('users-body');
    async function load() {
      body.innerHTML = loadingHtml();
      try {
        var list = Api.itemsOf(await Api.get('/api/v1/users')).items;
        body.innerHTML = tableHtml(['Name', 'Email', 'Mobile', 'Role', 'Centre', 'Status', 'Actions'], list, function (u) {
          return '<tr><td><b>' + esc(u.name) + '</b></td><td>' + esc(u.email || '') + '</td><td>' + esc(u.mobile || '') + '</td><td>' + esc(u.role) + '</td><td>' + esc(u.centre_name || u.centre_id || '—') + '</td><td>' + (u.is_blocked ? '<span class="badge red">Blocked</span>' : '<span class="badge green">Active</span>') + '</td><td class="nowrap">' +
            (u.is_blocked ? '<button class="btn small secondary" data-reactivate="' + u.id + '">Reactivate</button> ' : '<button class="btn small danger" data-block="' + u.id + '">Block</button> ') +
            '<button class="btn small ghost" data-reset="' + u.id + '">Reset password</button></td></tr>';
        });
        body.querySelectorAll('[data-block]').forEach(function (b) { b.addEventListener('click', async function () { try { await Api.post('/api/v1/users/' + b.getAttribute('data-block') + '/block', {}); toast('User blocked.', 'success'); load(); } catch (e) { toast(errMsg(e), 'error'); } }); });
        body.querySelectorAll('[data-reactivate]').forEach(function (b) { b.addEventListener('click', async function () { try { await Api.post('/api/v1/users/' + b.getAttribute('data-reactivate') + '/reactivate', {}); toast('User reactivated.', 'success'); load(); } catch (e) { toast(errMsg(e), 'error'); } }); });
        body.querySelectorAll('[data-reset]').forEach(function (b) {
          b.addEventListener('click', function () {
            var m = openModal('Reset Password', '<form id="rp"><div class="field"><label>New temporary password</label><input type="password" id="rp-pass" required minlength="8" placeholder="At least 8 characters"><div class="field-error">Enter a password of at least 8 characters.</div></div><div class="alert-box error" id="rp-err" style="display:none"></div></form>');
            var form = m.querySelector('#rp'); bindValidation(form);
            var actions = m.parentElement.querySelector('.modal-actions');
            var save = document.createElement('button'); save.className = 'btn'; save.type = 'button'; save.textContent = 'Reset Password';
            save.addEventListener('click', async function () {
              if (!validateForm(form)) return;
              try { await Api.post('/api/v1/users/' + b.getAttribute('data-reset') + '/reset-password', { new_password: document.getElementById('rp-pass').value }); closeModal(); toast('Password reset. Share the new password with the user securely.', 'success'); }
              catch (e) { var er = document.getElementById('rp-err'); er.textContent = errMsg(e); er.style.display = 'block'; }
            });
            actions.prepend(save);
          });
        });
      } catch (e) { body.innerHTML = '<div class="alert-box error">' + esc(errMsg(e)) + '</div>'; }
    }
    document.getElementById('add-user').addEventListener('click', function () {
      var m = openModal('Create User',
        '<form id="cu"><div class="field"><label>Full name</label><input type="text" id="cu-name" required></div>' +
        '<div class="field"><label>Email</label><input type="email" id="cu-email" required></div>' +
        '<div class="field"><label>Mobile</label><input type="tel" id="cu-mobile" required maxlength="10" inputmode="numeric"></div>' +
        '<div class="form-row"><div class="field"><label>Role</label><select id="cu-role"><option value="centre_admin">Service Centre Admin</option><option value="technician">Technician</option><option value="customer_care">Customer Care</option><option value="owner">Owner</option></select></div>' +
        '<div class="field"><label>Centre (for centre admin / technician)</label><select id="cu-centre"><option value="">— None —</option></select></div></div>' +
        '<div class="field"><label>Temporary password</label><input type="password" id="cu-pass" required minlength="8" placeholder="At least 8 characters"></div>' +
        '<div class="alert-box error" id="cu-err" style="display:none"></div></form>');
      var form = m.querySelector('#cu'); bindValidation(form);
      Api.get('/api/v1/centres').then(function (d) {
        document.getElementById('cu-centre').innerHTML = '<option value="">— None —</option>' + Api.itemsOf(d).items.map(function (c) { return '<option value="' + c.id + '">' + esc(c.name) + '</option>'; }).join('');
      });
      var actions = m.parentElement.querySelector('.modal-actions');
      var save = document.createElement('button'); save.className = 'btn'; save.type = 'button'; save.textContent = 'Create User';
      save.addEventListener('click', async function () {
        if (!validateForm(form)) return;
        var payload = { name: document.getElementById('cu-name').value.trim(), email: document.getElementById('cu-email').value.trim(), mobile: document.getElementById('cu-mobile').value.trim(), role: document.getElementById('cu-role').value, centre_id: document.getElementById('cu-centre').value || null, password: document.getElementById('cu-pass').value };
        try { await Api.post('/api/v1/users', payload); closeModal(); toast('User created.', 'success'); load(); }
        catch (e) { var er = document.getElementById('cu-err'); er.textContent = errMsg(e); er.style.display = 'block'; }
      });
      actions.prepend(save);
    });
    load();
  }

  /* ---------------- Owner: centres / PIN mappings / dealers ---------------- */
  async function ownerCentres(user) {
    mountStaff(user, 'centres', '<div class="topbar"><h1>Service Centres</h1><span class="spacer"></span><button class="btn" id="add-centre">+ Add Centre</button></div><div class="card"><div id="centres-body">' + loadingHtml() + '</div></div>');
    var body = document.getElementById('centres-body');
    async function load() {
      body.innerHTML = loadingHtml();
      try {
        var list = Api.itemsOf(await Api.get('/api/v1/centres')).items;
        body.innerHTML = tableHtml(['Name', 'City / District', 'PIN', 'Mobile', 'Email', 'Status', ''], list, function (c) {
          return '<tr><td><b>' + esc(c.name) + '</b><div class="sub">' + esc(c.address || '') + '</div></td><td>' + esc(c.city || '') + ' · ' + esc(c.district || '') + ', ' + esc(c.state || '') + '</td><td>' + esc(c.pin_code || '') + '</td><td>' + esc(c.mobile || '') + '</td><td>' + esc(c.email || '') + '</td><td>' + statusBadge(c.active === false ? 'cancelled' : 'active') + '</td><td><button class="btn small secondary" data-edit="' + c.id + '">Edit</button></td></tr>';
        });
        body.querySelectorAll('[data-edit]').forEach(function (b) { b.addEventListener('click', function () { centreForm(b.getAttribute('data-edit')); }); });
      } catch (e) { body.innerHTML = '<div class="alert-box error">' + esc(errMsg(e)) + '</div>'; }
    }
    function centreForm(id) {
      var isNew = !id;
      var m = openModal(isNew ? 'Add Service Centre' : 'Edit Service Centre',
        '<form id="cf"><div class="field"><label>Centre name</label><input type="text" id="cf-name" required></div>' +
        '<div class="form-row cols-3"><div class="field"><label>City</label><input type="text" id="cf-city" required></div><div class="field"><label>District</label><input type="text" id="cf-district" required></div><div class="field"><label>State</label><input type="text" id="cf-state" required value="Maharashtra"></div></div>' +
        '<div class="form-row"><div class="field"><label>PIN code</label><input type="text" id="cf-pin" required maxlength="6" inputmode="numeric"></div><div class="field"><label>Mobile</label><input type="tel" id="cf-mobile" required maxlength="10" inputmode="numeric"></div></div>' +
        '<div class="field"><label>Email</label><input type="email" id="cf-email"></div>' +
        '<div class="field"><label>Full address</label><textarea id="cf-addr" rows="2"></textarea></div>' +
        '<div class="field"><label class="checkbox-row"><input type="checkbox" id="cf-active" checked> Active</label></div>' +
        '<div class="alert-box error" id="cf-err" style="display:none"></div></form>');
      var form = m.querySelector('#cf'); bindValidation(form);
      if (!isNew) Api.get('/api/v1/centres').then(function (d) {
        var c = Api.itemsOf(d).items.find(function (x) { return String(x.id) === String(id); });
        if (c) { ['name', 'city', 'district', 'state', 'pin_code', 'mobile', 'email'].forEach(function (k) { var el = document.getElementById('cf-' + (k === 'pin_code' ? 'pin' : k)); if (el) el.value = c[k] || ''; }); document.getElementById('cf-addr').value = c.address || ''; document.getElementById('cf-active').checked = c.active !== false; }
      });
      var actions = m.parentElement.querySelector('.modal-actions');
      var save = document.createElement('button'); save.className = 'btn'; save.type = 'button'; save.textContent = 'Save Centre';
      save.addEventListener('click', async function () {
        if (!validateForm(form)) return;
        var payload = { name: document.getElementById('cf-name').value.trim(), city: document.getElementById('cf-city').value.trim(), district: document.getElementById('cf-district').value.trim(), state: document.getElementById('cf-state').value.trim(), pin_code: document.getElementById('cf-pin').value.trim(), mobile: document.getElementById('cf-mobile').value.trim(), email: document.getElementById('cf-email').value.trim(), address: document.getElementById('cf-addr').value.trim(), active: document.getElementById('cf-active').checked };
        try { if (isNew) await Api.post('/api/v1/centres', payload); else await Api.put('/api/v1/centres/' + id, payload); closeModal(); toast('Centre saved.', 'success'); load(); }
        catch (e) { var er = document.getElementById('cf-err'); er.textContent = errMsg(e); er.style.display = 'block'; }
      });
      actions.prepend(save);
    }
    document.getElementById('add-centre').addEventListener('click', function () { centreForm(null); });
    load();
  }
  async function ownerPins(user) {
    mountStaff(user, 'pins', '<div class="topbar"><h1>PIN Code Mappings</h1><span class="spacer"></span><button class="btn" id="add-pin">+ Add PIN Mapping</button></div><div class="card"><p class="muted">A PIN code decides which service centre a complaint goes to — and the distance band that sets the SLA (local 72h, outside / far 96h) and the payment rate (local ₹180, outside / far ₹300). An unmapped PIN leaves the complaint <b>Unassigned</b> on the Owner dashboard.</p><div id="pins-body">' + loadingHtml() + '</div></div>');
    var body = document.getElementById('pins-body');
    async function load() {
      body.innerHTML = loadingHtml();
      try {
        var list = Api.itemsOf(await Api.get('/api/v1/pin-mappings')).items;
        body.innerHTML = tableHtml(['PIN code', 'Service centre', 'Distance band', 'SLA', 'Status', 'Actions'], list, function (p) {
          return '<tr><td><b>' + esc(p.pin_code) + '</b></td><td>' + esc(p.centre_name || p.centre_id || '') + '</td><td>' + esc(p.distance_band) + '</td><td>' + (p.distance_band === 'local' ? '72 hours' : '96 hours') + '</td><td>' + statusBadge(p.active === false ? 'cancelled' : 'active') + '</td><td class="nowrap"><button class="btn small secondary" data-edit="' + p.id + '">Edit</button> <button class="btn small danger" data-del="' + p.id + '">Deactivate</button></td></tr>';
        });
        body.querySelectorAll('[data-edit]').forEach(function (b) { b.addEventListener('click', function () { pinForm(b.getAttribute('data-edit')); }); });
        body.querySelectorAll('[data-del]').forEach(function (b) {
          b.addEventListener('click', function () {
            confirmModal('Deactivate PIN Mapping', 'This deactivates the mapping only — the record stays in history. Complaints from this PIN will become Unassigned until a new mapping is added.', 'Deactivate', async function () {
              try { await Api.del('/api/v1/pin-mappings/' + b.getAttribute('data-del')); toast('PIN mapping deactivated.', 'success'); load(); }
              catch (e) { toast(errMsg(e), 'error'); }
            });
          });
        });
      } catch (e) { body.innerHTML = '<div class="alert-box error">' + esc(errMsg(e)) + '</div>'; }
    }
    function pinForm(id) {
      var isNew = !id;
      var m = openModal(isNew ? 'Add PIN Mapping' : 'Edit PIN Mapping',
        '<form id="pmf"><div class="field"><label>PIN code</label><input type="text" id="pmf-pin" required maxlength="6" inputmode="numeric"></div>' +
        '<div class="field"><label>Service centre</label><select id="pmf-centre" required></select></div>' +
        '<div class="field"><label>Distance band</label><select id="pmf-band"><option value="local">Local (0–25 km) — SLA 72h, ₹180</option><option value="outside">Outside city (25–120 km) — SLA 96h, ₹300</option><option value="far">Above 120 km — SLA 96h, ₹300</option></select></div>' +
        '<div class="field"><label class="checkbox-row"><input type="checkbox" id="pmf-active" checked> Active</label></div>' +
        '<div class="alert-box error" id="pmf-err" style="display:none"></div></form>');
      var form = m.querySelector('#pmf'); bindValidation(form);
      Api.get('/api/v1/centres').then(function (d) {
        document.getElementById('pmf-centre').innerHTML = Api.itemsOf(d).items.map(function (c) { return '<option value="' + c.id + '">' + esc(c.name) + ' (' + esc(c.pin_code || '') + ')</option>'; }).join('');
      });
      if (!isNew) Api.get('/api/v1/pin-mappings').then(function (d) {
        var p = Api.itemsOf(d).items.find(function (x) { return String(x.id) === String(id); });
        if (p) { document.getElementById('pmf-pin').value = p.pin_code || ''; document.getElementById('pmf-band').value = p.distance_band || 'local'; document.getElementById('pmf-active').checked = p.active !== false; setTimeout(function () { document.getElementById('pmf-centre').value = p.centre_id; }, 100); }
      });
      var actions = m.parentElement.querySelector('.modal-actions');
      var save = document.createElement('button'); save.className = 'btn'; save.type = 'button'; save.textContent = 'Save Mapping';
      save.addEventListener('click', async function () {
        if (!validateForm(form)) return;
        var payload = { pin_code: document.getElementById('pmf-pin').value.trim(), centre_id: document.getElementById('pmf-centre').value, distance_band: document.getElementById('pmf-band').value, active: document.getElementById('pmf-active').checked };
        try { if (isNew) await Api.post('/api/v1/pin-mappings', payload); else await Api.put('/api/v1/pin-mappings/' + id, payload); closeModal(); toast('PIN mapping saved.', 'success'); load(); }
        catch (e) { var er = document.getElementById('pmf-err'); er.textContent = errMsg(e); er.style.display = 'block'; }
      });
      actions.prepend(save);
    }
    document.getElementById('add-pin').addEventListener('click', function () { pinForm(null); });
    load();
  }
  async function ownerDealers(user) {
    mountStaff(user, 'dealers', '<div class="topbar"><h1>Dealers</h1><span class="spacer"></span><button class="btn" id="add-dealer">+ Add Dealer</button></div><div class="card"><p class="muted">Dealers have <b>no login</b> — these are records only. Duplicate check is by name + city.</p><div id="dealers-body">' + loadingHtml() + '</div></div>');
    var body = document.getElementById('dealers-body');
    async function load() {
      body.innerHTML = loadingHtml();
      try {
        var list = Api.itemsOf(await Api.get('/api/v1/dealers')).items;
        body.innerHTML = tableHtml(['Dealer', 'Shop', 'Mobile', 'City / District', 'PIN', ''], list, function (dl) {
          return '<tr><td><b>' + esc(dl.name) + '</b></td><td>' + esc(dl.shop_name || '') + '</td><td>' + esc(dl.mobile || '') + '</td><td>' + esc(dl.city || '') + ' · ' + esc(dl.district || '') + '</td><td>' + esc(dl.pin_code || '') + '</td><td><button class="btn small secondary" data-edit="' + dl.id + '">Edit</button></td></tr>';
        });
        body.querySelectorAll('[data-edit]').forEach(function (b) { b.addEventListener('click', function () { dealerForm(b.getAttribute('data-edit')); }); });
      } catch (e) { body.innerHTML = '<div class="alert-box error">' + esc(errMsg(e)) + '</div>'; }
    }
    function dealerForm(id) {
      var isNew = !id;
      var m = openModal(isNew ? 'Add Dealer' : 'Edit Dealer',
        '<form id="df"><div class="form-row"><div class="field"><label>Dealer name</label><input type="text" id="df-name" required></div><div class="field"><label>Shop name</label><input type="text" id="df-shop"></div></div>' +
        '<div class="form-row"><div class="field"><label>Mobile</label><input type="tel" id="df-mobile" required maxlength="10" inputmode="numeric"></div><div class="field"><label>PIN code</label><input type="text" id="df-pin" required maxlength="6" inputmode="numeric"></div></div>' +
        '<div class="form-row cols-3"><div class="field"><label>City / Taluka</label><input type="text" id="df-city" required></div><div class="field"><label>District</label><input type="text" id="df-district" required></div><div class="field"><label>State</label><input type="text" id="df-state" value="Maharashtra"></div></div>' +
        '<div class="field"><label>Full address</label><textarea id="df-addr" rows="2"></textarea></div>' +
        '<div class="alert-box error" id="df-err" style="display:none"></div></form>');
      var form = m.querySelector('#df'); bindValidation(form);
      if (!isNew) Api.get('/api/v1/dealers').then(function (d) {
        var dl = Api.itemsOf(d).items.find(function (x) { return String(x.id) === String(id); });
        if (dl) { document.getElementById('df-name').value = dl.name || ''; document.getElementById('df-shop').value = dl.shop_name || ''; document.getElementById('df-mobile').value = dl.mobile || ''; document.getElementById('df-pin').value = dl.pin_code || ''; document.getElementById('df-city').value = dl.city || ''; document.getElementById('df-district').value = dl.district || ''; document.getElementById('df-state').value = dl.state || 'Maharashtra'; document.getElementById('df-addr').value = dl.address || ''; }
      });
      var actions = m.parentElement.querySelector('.modal-actions');
      var save = document.createElement('button'); save.className = 'btn'; save.type = 'button'; save.textContent = 'Save Dealer';
      save.addEventListener('click', async function () {
        if (!validateForm(form)) return;
        var payload = { name: document.getElementById('df-name').value.trim(), shop_name: document.getElementById('df-shop').value.trim(), mobile: document.getElementById('df-mobile').value.trim(), pin_code: document.getElementById('df-pin').value.trim(), city: document.getElementById('df-city').value.trim(), district: document.getElementById('df-district').value.trim(), state: document.getElementById('df-state').value.trim(), address: document.getElementById('df-addr').value.trim() };
        try { if (isNew) await Api.post('/api/v1/dealers', payload); else await Api.put('/api/v1/dealers/' + id, payload); closeModal(); toast('Dealer saved.', 'success'); load(); }
        catch (e) { var er = document.getElementById('df-err'); er.textContent = errMsg(e); er.style.display = 'block'; }
      });
      actions.prepend(save);
    }
    document.getElementById('add-dealer').addEventListener('click', function () { dealerForm(null); });
    load();
  }

  /* ---------------- Owner: warranties ---------------- */
  async function ownerWarranties(user) {
    mountStaff(user, 'warranties', '<div class="topbar"><h1>Warranties</h1></div><div class="card">' +
      '<div class="toolbar"><div class="field"><label>Search (serial / customer / mobile)</label><input type="text" id="warr-q" placeholder="e.g. LUM-PR-BCF-261116-0001"></div>' +
      '<div class="field"><label>Status</label><select id="warr-status"><option value="">All</option><option value="active">Active</option><option value="expired">Expired</option><option value="transferred">Transferred</option></select></div>' +
      '<button class="btn" id="warr-search">Search</button></div>' +
      '<div id="warr-body">' + loadingHtml() + '</div></div>');
    var body = document.getElementById('warr-body');
    async function load(params) {
      body.innerHTML = loadingHtml();
      try {
        var d = await Api.get('/api/v1/warranties', params || {});
        var list = Api.itemsOf(d).items;
        body.innerHTML = tableHtml(['Serial', 'Customer', 'Product', 'Purchase', 'Valid till', 'Status', 'Actions'], list, function (w) {
          var serial = w.serial_no || (w.serial && w.serial.serial_no) || '';
          return '<tr><td><b>' + esc(serial) + '</b></td><td>' + esc(w.customer_name || '') + '<div class="sub">' + esc(w.mobile || w.customer_mobile || '') + '</div></td><td>' + esc(w.product_name || w.model_name || '') + '</td><td>' + fmtDate(w.purchase_date) + '</td><td>' + fmtDate(w.expiry_date) + '</td><td>' + statusBadge(w.status) + '</td><td class="nowrap">' +
            (serial ? '<a class="btn small secondary" target="_blank" rel="noopener" href="' + Api.base() + '/api/v1/public/warranty/certificate/' + encodeURIComponent(serial) + '.pdf">Certificate</a> ' : '') +
            '<button class="btn small ghost" data-transfer="' + w.id + '">Transfer</button></td></tr>';
        }) + pagerHtml(Api.itemsOf(d).total);
        body.querySelectorAll('[data-transfer]').forEach(function (b) {
          b.addEventListener('click', function () {
            var m = openModal('Transfer Warranty Ownership',
              '<p class="muted small">Owner only. The old record stays in history; the transfer reason and date are recorded.</p>' +
              '<form id="tf"><div class="field"><label>New customer name</label><input type="text" id="tf-name" required></div>' +
              '<div class="field"><label>New customer mobile</label><input type="tel" id="tf-mobile" required maxlength="10" inputmode="numeric"></div>' +
              '<div class="field"><label>Reason for transfer (compulsory)</label><textarea id="tf-reason" rows="2" required></textarea><div class="field-error">A reason is compulsory.</div></div>' +
              '<div class="alert-box error" id="tf-err" style="display:none"></div></form>');
            var form = m.querySelector('#tf'); bindValidation(form);
            var actions = m.parentElement.querySelector('.modal-actions');
            var save = document.createElement('button'); save.className = 'btn'; save.type = 'button'; save.textContent = 'Transfer Warranty';
            save.addEventListener('click', async function () {
              if (!validateForm(form)) return;
              try { await Api.post('/api/v1/warranties/' + b.getAttribute('data-transfer') + '/transfer', { new_customer_name: document.getElementById('tf-name').value.trim(), new_mobile: document.getElementById('tf-mobile').value.trim(), transfer_reason: document.getElementById('tf-reason').value.trim() }); closeModal(); toast('Warranty transferred.', 'success'); load({}); }
              catch (e) { var er = document.getElementById('tf-err'); er.textContent = errMsg(e); er.style.display = 'block'; }
            });
            actions.prepend(save);
          });
        });
      } catch (e) { body.innerHTML = '<div class="alert-box error">' + esc(errMsg(e)) + '</div>'; }
    }
    document.getElementById('warr-search').addEventListener('click', function () {
      load({ search: document.getElementById('warr-q').value.trim() || undefined, status: document.getElementById('warr-status').value || undefined });
    });
    load({});
  }

  /* ---------------- Complaints (owner + centre share the list/detail) ---------------- */
  function complaintFiltersHtml(prefix) {
    return '<div class="toolbar"><div class="field"><label>Status</label><select id="' + prefix + '-status"><option value="">All</option><option value="registered">Registered</option><option value="centre_assigned">Centre Assigned</option><option value="technician_assigned">Technician Assigned</option><option value="in_progress">In Progress</option><option value="service_completed">Service Completed</option><option value="closed">Closed</option><option value="reopened">Reopened</option><option value="cancelled">Cancelled</option></select></div>' +
      '<div class="field"><label>District</label><input type="text" id="' + prefix + '-district" placeholder="All districts"></div>' +
      '<div class="field"><label>Search (no. / serial / mobile)</label><input type="text" id="' + prefix + '-q" placeholder="LUM-CMP-…"></div>' +
      '<div class="field"><label>From</label><input type="date" id="' + prefix + '-from"></div>' +
      '<div class="field"><label>To</label><input type="date" id="' + prefix + '-to"></div>' +
      '<button class="btn" id="' + prefix + '-apply">Apply</button></div>';
  }
  function complaintRow(c, showCentre) {
    return '<tr><td><b>' + esc(c.complaint_no) + '</b><div class="sub">' + fmtDateTime(c.created_at) + '</div></td>' +
      '<td>' + esc(c.serial_no || (c.serial && c.serial.serial_no) || '') + '<div class="sub">' + esc(c.problem_text || (c.problem && c.problem.label) || '') + '</div></td>' +
      '<td>' + esc(c.customer_name || '') + '<div class="sub">' + esc(c.mobile || '') + ' · ' + esc(c.district || '') + '</div></td>' +
      (showCentre ? '<td>' + esc((c.centre && c.centre.name) || c.centre_name || '— Unassigned —') + '</td>' : '') +
      '<td>' + esc((c.technician && c.technician.name) || c.technician_name || '—') + '</td>' +
      '<td>' + statusBadge(c.status) + (c.sla_deadline ? '<div class="sub">SLA ' + fmtDateTime(c.sla_deadline) + '</div>' : '') + '</td>' +
      '<td><button class="btn small" data-open-complaint="' + c.id + '">Open</button></td></tr>';
  }
  async function loadComplaintList(body, endpoint, prefix, showCentre, onOpen) {
    body.innerHTML = loadingHtml();
    var params = {
      status: (document.getElementById(prefix + '-status') || {}).value || undefined,
      district: (document.getElementById(prefix + '-district') || {}).value.trim() || undefined,
      search: (document.getElementById(prefix + '-q') || {}).value.trim() || undefined,
      date_from: (document.getElementById(prefix + '-from') || {}).value || undefined,
      date_to: (document.getElementById(prefix + '-to') || {}).value || undefined
    };
    try {
      var d = await Api.get(endpoint, params);
      var list = Api.itemsOf(d).items;
      var cols = ['Complaint', 'Serial / Problem', 'Customer', showCentre ? 'Centre' : null, 'Technician', 'Status / SLA', ''].filter(Boolean);
      body.innerHTML = tableHtml(cols, list, function (c) { return complaintRow(c, showCentre); }) + pagerHtml(Api.itemsOf(d).total);
      body.querySelectorAll('[data-open-complaint]').forEach(function (b) {
        b.addEventListener('click', function () { onOpen(b.getAttribute('data-open-complaint')); });
      });
    } catch (e) { body.innerHTML = '<div class="alert-box error">' + esc(errMsg(e)) + '</div>'; }
  }
  // Full complaint detail modal: timeline, address, service report, parts,
  // Happy Code actions and owner actions — all real API calls.
  async function openComplaintDetail(id, role, refresh) {
    var body = openModal('Complaint Details', loadingHtml('Loading complaint…'), { wide: true });
    try {
      var c = await Api.get('/api/v1/complaints/' + id);
      var addr = fullAddress(c);
      var html =
        '<dl class="kv"><dt>Complaint</dt><dd><b>' + esc(c.complaint_no) + '</b> ' + statusBadge(c.status) + '</dd>' +
        '<dt>Serial</dt><dd>' + esc(c.serial_no || (c.serial && c.serial.serial_no) || '') + '</dd>' +
        '<dt>Customer</dt><dd>' + esc(c.customer_name || '') + ' · ' + esc(c.mobile || '') + '</dd>' +
        '<dt>Address</dt><dd>' + esc(addr) + (addr ? ' <a target="_blank" rel="noopener" href="' + mapLink(addr) + '">Map directions →</a>' : '') + '</dd>' +
        '<dt>Problem</dt><dd>' + esc(c.problem_text || (c.problem && c.problem.label) || '') + '</dd>' +
        '<dt>Centre</dt><dd>' + esc((c.centre && c.centre.name) || c.centre_name || 'Not assigned') + '</dd>' +
        '<dt>Technician</dt><dd>' + esc((c.technician && c.technician.name) || c.technician_name || 'Not assigned') + '</dd>' +
        '<dt>Registered</dt><dd>' + fmtDateTime(c.created_at) + ' via ' + esc(c.created_via || 'website') + '</dd>' +
        '<dt>SLA deadline</dt><dd>' + fmtDateTime(c.sla_deadline) + ' (' + esc(c.distance_band || '') + ')' + (c.delay_reason ? '<br>Delay reason: ' + esc(c.delay_reason) : '') + '</dd>' +
        (c.cancel_reason ? '<dt>Cancel reason</dt><dd>' + esc(c.cancel_reason) + '</dd>' : '') +
        (c.reopen_reason ? '<dt>Reopen reason</dt><dd>' + esc(c.reopen_reason) + '</dd>' : '') +
        (c.alternate_mobile ? '<dt>Alternate mobile</dt><dd>' + esc(c.alternate_mobile) + '</dd>' : '') + '</dl>' +
        timelineHtml(c.events || c.timeline || []);
      if (c.service_report) {
        var sr = c.service_report;
        html += '<h3 class="mt">Service report</h3><dl class="kv"><dt>Problem found</dt><dd>' + esc(sr.problem_found || '') + '</dd><dt>Work done</dt><dd>' + esc(sr.work_done || '') + '</dd><dt>Remarks</dt><dd>' + esc(sr.remarks || '') + '</dd><dt>Completed</dt><dd>' + fmtDateTime(sr.completion_datetime) + ' · by ' + esc(sr.entered_by || '') + ' (' + esc(sr.entered_by_role || '') + ')</dd></dl>';
      }
      if (c.part_usages && c.part_usages.length) {
        html += '<h3 class="mt">Parts used</h3>' + tableHtml(['Part', 'Qty', 'Used by', 'When'], c.part_usages, function (p) {
          return '<tr><td>' + esc(p.part_name || p.part_code || '') + '</td><td>' + esc(p.qty) + '</td><td>' + esc(p.used_by || '') + '</td><td>' + fmtDateTime(p.created_at) + '</td></tr>';
        });
      }
      body.innerHTML = html + '<div id="cd-actions" class="mt"></div><div id="cd-msg"></div>';
      var actions = document.getElementById('cd-actions');
      function msg(text, ok) { var m = document.getElementById('cd-msg'); if (m) m.innerHTML = '<div class="alert-box ' + (ok ? 'success' : 'error') + '">' + esc(text) + '</div>'; }
      function addBtn(label, cls, fn) {
        var b = document.createElement('button'); b.className = 'btn small ' + (cls || 'secondary'); b.type = 'button'; b.textContent = label;
        b.addEventListener('click', fn); actions.appendChild(b); actions.appendChild(document.createTextNode(' '));
      }
      // Assign / reassign technician (owner + centre)
      if (role === 'owner' || role === 'centre_admin') {
        addBtn('Assign Technician', '', async function () {
          var techs = Api.itemsOf(await Api.get(role === 'owner' ? '/api/v1/users' : '/api/v1/centre/technicians')).items
            .filter(function (t) { return t.role === 'technician' || role === 'centre_admin'; });
          var m = openModal('Assign Technician', '<form id="at"><div class="field"><label>Technician</label><select id="at-tech" required>' + techs.map(function (t) { return '<option value="' + t.id + '">' + esc(t.name) + ' (' + esc(t.mobile || '') + ')</option>'; }).join('') + '</select></div><div class="alert-box error" id="at-err" style="display:none"></div></form>');
          var acts = m.parentElement.querySelector('.modal-actions');
          var save = document.createElement('button'); save.className = 'btn'; save.type = 'button'; save.textContent = 'Assign';
          save.addEventListener('click', async function () {
            var ep = role === 'owner' ? '/api/v1/complaints/' + id + '/assign-technician' : '/api/v1/centre/complaints/' + id + '/assign-technician';
            try { await Api.post(ep, { technician_id: document.getElementById('at-tech').value }); closeModal(); toast('Technician assigned.', 'success'); if (refresh) refresh(); openComplaintDetail(id, role, refresh); }
            catch (e) { var er = document.getElementById('at-err'); er.textContent = errMsg(e); er.style.display = 'block'; }
          });
          acts.prepend(save);
        });
      }
      // Service report (centre; technician uses their own job screen)
      if (role === 'centre_admin' && c.status !== 'closed' && c.status !== 'cancelled') {
        addBtn('Submit Service Report', '', function () { serviceReportModal(id, 'centre', function () { if (refresh) refresh(); openComplaintDetail(id, role, refresh); }); });
        addBtn('Record Parts Used', 'secondary', function () { usePartsModal(id, 'centre', function () { if (refresh) refresh(); openComplaintDetail(id, role, refresh); }); });
        addBtn('Enter Happy Code', 'secondary', function () { happyCodeModal(id, function () { if (refresh) refresh(); openComplaintDetail(id, role, refresh); }); });
        addBtn('Set Alternate Mobile', 'ghost', function () { alternateMobileModal(id, function () { if (refresh) refresh(); openComplaintDetail(id, role, refresh); }); });
      }
      // Owner-only actions
      if (role === 'owner') {
        if (c.status !== 'closed' && c.status !== 'cancelled') {
          addBtn('Reassign Centre', 'secondary', function () {
            reasonModal('Reassign Complaint', 'Reason for reassignment (compulsory — the SLA timer does NOT reset)', 'Reassign', async function (reason) {
              try { await Api.post('/api/v1/complaints/' + id + '/reassign', { reason: reason }); toast('Complaint reassigned. SLA timer unchanged.', 'success'); if (refresh) refresh(); openComplaintDetail(id, role, refresh); }
              catch (e) { msg(errMsg(e)); }
            });
          });
          addBtn('Save Delay Reason', 'secondary', function () {
            reasonModal('Delay Reason', 'Why was service not completed by the SLA deadline?', 'Save Delay Reason', async function (reason) {
              try { await Api.post('/api/v1/complaints/' + id + '/delay-reason', { delay_reason: reason }); toast('Delay reason saved.', 'success'); if (refresh) refresh(); openComplaintDetail(id, role, refresh); }
              catch (e) { msg(errMsg(e)); }
            });
          });
          addBtn('Cancel Complaint', 'danger', function () {
            reasonModal('Cancel Complaint', 'Reason for cancellation (compulsory — the complaint ID and history stay)', 'Cancel Complaint', async function (reason) {
              try { await Api.post('/api/v1/complaints/' + id + '/cancel', { reason: reason }); toast('Complaint cancelled.', 'success'); if (refresh) refresh(); closeModal(); }
              catch (e) { msg(errMsg(e)); }
            });
          });
        }
        if (c.status === 'closed' || c.status === 'cancelled') {
          addBtn('Reopen Complaint', 'secondary', function () {
            reasonModal('Reopen Complaint', 'Reason for reopening (compulsory — same Complaint ID continues, no second payment)', 'Reopen Complaint', async function (reason) {
              try { await Api.post('/api/v1/complaints/' + id + '/reopen', { reason: reason }); toast('Complaint reopened.', 'success'); if (refresh) refresh(); openComplaintDetail(id, role, refresh); }
              catch (e) { msg(errMsg(e)); }
            });
          });
        }
        addBtn('Verify Happy Code', 'ghost', function () { happyCodeModal(id, function () { if (refresh) refresh(); openComplaintDetail(id, role, refresh); }); });
        addBtn('Reset Happy Code', 'ghost', async function () {
          try { await Api.post('/api/v1/complaints/' + id + '/happy-code/reset', {}); toast('Happy Code reset — a new code will be issued on completion.', 'success'); }
          catch (e) { msg(errMsg(e)); }
        });
        addBtn('Emergency Override', 'danger', function () {
          reasonModal('Emergency Happy Code Override', 'Reason for emergency override (compulsory — audit-logged)', 'Override & Close', async function (reason) {
            try { await Api.post('/api/v1/complaints/' + id + '/happy-code/override', { reason: reason }); toast('Complaint closed by owner override.', 'success'); if (refresh) refresh(); closeModal(); }
            catch (e) { msg(errMsg(e)); }
          });
        });
      }
    } catch (e) { body.innerHTML = '<div class="alert-box error">' + esc(errMsg(e)) + '</div>'; }
  }
  function serviceReportModal(complaintId, who, done) {
    var m = openModal('Service Report — compulsory before completion',
      '<form id="srp"><div class="field"><label>Problem found</label><textarea id="srp-problem" rows="2" required></textarea><div class="field-error">Problem found is required.</div></div>' +
      '<div class="field"><label>Work done</label><textarea id="srp-work" rows="2" required></textarea><div class="field-error">Work done is required.</div></div>' +
      '<div class="field"><label>Service remarks</label><textarea id="srp-remarks" rows="2"></textarea></div>' +
      '<div class="field"><label>Service completion date &amp; time</label><input type="datetime-local" id="srp-when" required><div class="field-error">Completion date &amp; time is required.</div></div>' +
      '<div class="alert-box error" id="srp-err" style="display:none"></div>' +
      '<p class="muted small">Submitting the report moves the complaint to Service Completed and generates the customer\u2019s Happy Code (never shown to the technician).</p></form>');
    var form = m.querySelector('#srp'); bindValidation(form);
    var actions = m.parentElement.querySelector('.modal-actions');
    var save = document.createElement('button'); save.className = 'btn'; save.type = 'button'; save.textContent = 'Submit Report & Finish Service';
    save.addEventListener('click', async function () {
      if (!validateForm(form)) return;
      var payload = { problem_found: document.getElementById('srp-problem').value.trim(), work_done: document.getElementById('srp-work').value.trim(), remarks: document.getElementById('srp-remarks').value.trim(), completion_datetime: document.getElementById('srp-when').value };
      var ep = who === 'technician' ? '/api/v1/technician/jobs/' + complaintId + '/service-report' : '/api/v1/centre/complaints/' + complaintId + '/service-report';
      try { await Api.post(ep, payload); closeModal(); toast('Service report submitted. Happy Code generated for the customer.', 'success'); if (done) done(); }
      catch (e) { var er = document.getElementById('srp-err'); er.textContent = errMsg(e); er.style.display = 'block'; }
    });
    actions.prepend(save);
  }
  function usePartsModal(complaintId, who, done) {
    var m = openModal('Record Parts Used',
      '<form id="up"><div class="field"><label>Part</label><select id="up-part" required></select></div>' +
      '<div class="field"><label>Quantity</label><input type="number" id="up-qty" required min="1" value="1"></div>' +
      '<div class="alert-box error" id="up-err" style="display:none"></div>' +
      '<p class="muted small">Usage auto-reduces your centre\u2019s Good stock. Insufficient stock is rejected by the server.</p></form>');
    var form = m.querySelector('#up'); bindValidation(form);
    Api.get('/api/v1/stock/centre/' + (Api.getUser().centre_id || '')).then(function (d) {
      var list = Api.itemsOf(d).items;
      document.getElementById('up-part').innerHTML = list.map(function (p) { return '<option value="' + (p.part_id || p.id) + '">' + esc(p.part_name || p.part_code || '') + ' — Good stock: ' + esc(p.good_qty != null ? p.good_qty : '—') + '</option>'; }).join('');
    }).catch(function () { document.getElementById('up-part').innerHTML = '<option value="">Could not load centre stock</option>'; });
    var actions = m.parentElement.querySelector('.modal-actions');
    var save = document.createElement('button'); save.className = 'btn'; save.type = 'button'; save.textContent = 'Record Usage';
    save.addEventListener('click', async function () {
      if (!validateForm(form)) return;
      var ep = who === 'technician' ? '/api/v1/technician/jobs/' + complaintId + '/use-parts' : '/api/v1/centre/complaints/' + complaintId + '/use-parts';
      try { await Api.post(ep, { part_id: document.getElementById('up-part').value, qty: Number(document.getElementById('up-qty').value) }); closeModal(); toast('Parts usage recorded; centre stock reduced.', 'success'); if (done) done(); }
      catch (e) { var er = document.getElementById('up-err'); er.textContent = errMsg(e); er.style.display = 'block'; }
    });
    actions.prepend(save);
  }
  function happyCodeModal(complaintId, done) {
    var m = openModal('Verify Happy Code',
      '<form id="hc"><p class="muted small">Ask the customer to read out the 6-digit Happy Code sent to their registered mobile. Correct code closes the complaint. After 3 wrong attempts the code is blocked for 30 minutes.</p>' +
      '<div class="field"><label>6-digit Happy Code</label><input type="text" id="hc-code" required maxlength="6" inputmode="numeric" placeholder="e.g. 482916"><div class="field-error">Enter the 6-digit code.</div></div>' +
      '<div class="alert-box error" id="hc-err" style="display:none"></div></form>');
    var form = m.querySelector('#hc'); bindValidation(form);
    var actions = m.parentElement.querySelector('.modal-actions');
    var save = document.createElement('button'); save.className = 'btn'; save.type = 'button'; save.textContent = 'Verify & Close Complaint';
    save.addEventListener('click', async function () {
      if (!validateForm(form)) return;
      try { await Api.post('/api/v1/complaints/' + complaintId + '/happy-code/verify', { happy_code: document.getElementById('hc-code').value.trim() }); closeModal(); toast('Happy Code verified — complaint closed.', 'success'); if (done) done(); }
      catch (e) { var er = document.getElementById('hc-err'); er.textContent = errMsg(e); er.style.display = 'block'; }
    });
    actions.prepend(save);
  }
  function alternateMobileModal(complaintId, done) {
    var m = openModal('Alternate Mobile for Happy Code',
      '<form id="am"><p class="muted small">If the customer\u2019s mobile is unavailable, the Happy Code can go to an alternate person\u2019s number for this complaint only. The original mobile never changes; the 3-attempt limit still applies.</p>' +
      '<div class="field"><label>Alternate mobile</label><input type="tel" id="am-mobile" required maxlength="10" inputmode="numeric" placeholder="10-digit mobile"><div class="field-error">A valid 10-digit mobile number is required.</div></div>' +
      '<div class="alert-box error" id="am-err" style="display:none"></div></form>');
    var form = m.querySelector('#am'); bindValidation(form);
    var actions = m.parentElement.querySelector('.modal-actions');
    var save = document.createElement('button'); save.className = 'btn'; save.type = 'button'; save.textContent = 'Save Alternate Mobile';
    save.addEventListener('click', async function () {
      if (!validateForm(form)) return;
      try { await Api.post('/api/v1/technician/jobs/' + complaintId + '/alternate-mobile', { alternate_mobile: document.getElementById('am-mobile').value.trim() }); closeModal(); toast('Alternate mobile saved for this complaint.', 'success'); if (done) done(); }
      catch (e) { var er = document.getElementById('am-err'); er.textContent = errMsg(e); er.style.display = 'block'; }
    });
    actions.prepend(save);
  }

  async function ownerComplaints(user, arg, query) {
    // arg may be "unassigned"; query may carry status/district/date filters from the dashboard.
    mountStaff(user, 'complaints', '<div class="topbar"><h1>Complaints — all centres</h1><span class="spacer"></span><button class="btn secondary" id="unassigned-btn">Unassigned (no centre yet)</button></div><div class="card">' + complaintFiltersHtml('oc') + '<div id="oc-body">' + loadingHtml() + '</div></div>');
    var body = document.getElementById('oc-body');
    if (query) {
      var st = document.getElementById('oc-status');
      if (query.status && st.querySelector('option[value="' + query.status + '"]')) st.value = query.status;
      if (query.district) document.getElementById('oc-district').value = query.district;
      if (query.date_from) document.getElementById('oc-from').value = query.date_from;
      if (query.date_to) document.getElementById('oc-to').value = query.date_to;
    }
    function refresh() { loadComplaintList(body, '/api/v1/complaints', 'oc', true, function (id) { openComplaintDetail(id, 'owner', refresh); }); }
    document.getElementById('oc-apply').addEventListener('click', refresh);
    document.getElementById('unassigned-btn').addEventListener('click', async function () {
      body.innerHTML = loadingHtml();
      try {
        var d = await Api.get('/api/v1/complaints/unassigned');
        var list = Api.itemsOf(d).items;
        body.innerHTML = tableHtml(['Complaint', 'Serial / Problem', 'Customer', 'Technician', 'Status / SLA', ''], list, function (c) { return complaintRow(c, false); }) + pagerHtml(Api.itemsOf(d).total);
        body.querySelectorAll('[data-open-complaint]').forEach(function (b) { b.addEventListener('click', function () { openComplaintDetail(b.getAttribute('data-open-complaint'), 'owner', refresh); }); });
      } catch (e) { body.innerHTML = '<div class="alert-box error">' + esc(errMsg(e)) + '</div>'; }
    });
    if (arg === 'unassigned') { document.getElementById('unassigned-btn').click(); return; }
    refresh();
  }

  /* ---------------- Owner: replacements ---------------- */
  async function ownerReplacements(user) {
    mountStaff(user, 'replacements', '<div class="topbar"><h1>Replacement Requests</h1></div><div class="card"><p class="muted">Only the Owner approves or rejects. On approval a new serial is issued from the same model + series, linked to the old serial, and the new unit carries only the remaining warranty of the original.</p><div id="rep-body">' + loadingHtml() + '</div></div>');
    var body = document.getElementById('rep-body');
    async function load() {
      body.innerHTML = loadingHtml();
      try {
        var list = Api.itemsOf(await Api.get('/api/v1/replacements')).items;
        body.innerHTML = tableHtml(['Complaint', 'Old serial', 'New serial', 'Reason', 'Status', 'Actions'], list, function (r) {
          return '<tr><td>' + esc(r.complaint_no || r.complaint_id || '') + '</td><td>' + esc(r.old_serial_no || r.old_serial_id || '') + '</td><td>' + esc(r.new_serial_no || r.new_serial_id || '—') + '</td><td>' + esc(r.reason || '') + '<div class="sub">' + esc(r.inspection || '') + '</div></td><td>' + statusBadge(r.status) + '</td><td class="nowrap">' +
            (r.status === 'requested' ? '<button class="btn small" data-approve="' + r.id + '">Approve</button> <button class="btn small danger" data-reject="' + r.id + '">Reject</button>' : '—') + '</td></tr>';
        });
        body.querySelectorAll('[data-approve]').forEach(function (b) { b.addEventListener('click', async function () { try { var d = await Api.post('/api/v1/replacements/' + b.getAttribute('data-approve') + '/approve', {}); var r = d.replacement || d; toast('Replacement approved. New serial: ' + (r.new_serial_no || r.new_serial_id || 'issued') + '.', 'success'); load(); } catch (e) { toast(errMsg(e), 'error'); } }); });
        body.querySelectorAll('[data-reject]').forEach(function (b) {
          b.addEventListener('click', function () {
            reasonModal('Reject Replacement', 'Reason for rejection', 'Reject Replacement', async function (reason) {
              try { await Api.post('/api/v1/replacements/' + b.getAttribute('data-reject') + '/reject', { reason: reason }); toast('Replacement rejected.', 'success'); load(); }
              catch (e) { toast(errMsg(e), 'error'); }
            });
          });
        });
      } catch (e) { body.innerHTML = '<div class="alert-box error">' + esc(errMsg(e)) + '</div>'; }
    }
    load();
  }

  /* ---------------- Owner: stock ---------------- */
  async function ownerStock(user) {
    mountStaff(user, 'stock', '<div class="topbar"><h1>Stock — Central Warehouse &amp; Centres</h1><span class="spacer"></span><button class="btn" id="purchase-btn">+ Warehouse Purchase</button></div>' +
      '<div class="tabs"><button class="active" data-tab="warehouse">Central Warehouse</button><button data-tab="requests">Stock Requests</button><button data-tab="challans">Challans</button><button data-tab="centres">Centre Stock</button></div>' +
      '<div class="card"><div id="stock-body">' + loadingHtml() + '</div></div>');
    var body = document.getElementById('stock-body');
    var tab = 'warehouse';
    async function loadWarehouse() {
      body.innerHTML = loadingHtml();
      try {
        var list = Api.itemsOf(await Api.get('/api/v1/stock/warehouse')).items;
        body.innerHTML = tableHtml(['Part', 'Good', 'Defective', ''], list, function (p) {
          return '<tr><td><b>' + esc(p.part_code || '') + '</b> — ' + esc(p.part_name || '') + '<div class="sub">' + esc(p.category || '') + ' · ' + esc(p.unit || '') + '</div></td><td><b>' + esc(p.good_qty) + '</b></td><td>' + esc(p.defective_qty) + '</td><td><button class="btn small secondary" data-adjust="' + (p.part_id || p.id) + '">Adjust</button></td></tr>';
        });
        body.querySelectorAll('[data-adjust]').forEach(function (b) {
          b.addEventListener('click', function () {
            var m = openModal('Adjust Warehouse Stock', '<form id="adj"><div class="field"><label>Good qty change (+ / −)</label><input type="number" id="adj-good" value="0"></div><div class="field"><label>Defective qty change (+ / −)</label><input type="number" id="adj-def" value="0"></div><div class="field"><label>Reason</label><input type="text" id="adj-reason" required placeholder="e.g. physical count correction"><div class="field-error">A reason is required.</div></div><div class="alert-box error" id="adj-err" style="display:none"></div></form>');
            var form = m.querySelector('#adj'); bindValidation(form);
            var acts = m.parentElement.querySelector('.modal-actions');
            var save = document.createElement('button'); save.className = 'btn'; save.type = 'button'; save.textContent = 'Apply Adjustment';
            save.addEventListener('click', async function () {
              if (!validateForm(form)) return;
              try { await Api.post('/api/v1/stock/warehouse/adjust', { part_id: b.getAttribute('data-adjust'), good_delta: Number(document.getElementById('adj-good').value || 0), defective_delta: Number(document.getElementById('adj-def').value || 0), reason: document.getElementById('adj-reason').value.trim() }); closeModal(); toast('Stock adjusted.', 'success'); loadWarehouse(); }
              catch (e) { var er = document.getElementById('adj-err'); er.textContent = errMsg(e); er.style.display = 'block'; }
            });
            acts.prepend(save);
          });
        });
      } catch (e) { body.innerHTML = '<div class="alert-box error">' + esc(errMsg(e)) + '</div>'; }
    }
    async function loadRequests() {
      body.innerHTML = loadingHtml();
      try {
        var list = Api.itemsOf(await Api.get('/api/v1/stock/requests')).items;
        body.innerHTML = tableHtml(['Centre', 'Part', 'Qty', 'Status', 'Requested', 'Actions'], list, function (r) {
          return '<tr><td>' + esc(r.centre_name || r.centre_id || '') + '</td><td>' + esc(r.part_name || r.part_code || '') + '</td><td>' + esc(r.qty) + '</td><td>' + statusBadge(r.status) + '</td><td>' + fmtDateTime(r.created_at) + '</td><td class="nowrap">' +
            (r.status === 'requested' ? '<button class="btn small" data-req-approve="' + r.id + '">Approve</button> <button class="btn small danger" data-req-reject="' + r.id + '">Reject</button>' : '') +
            (r.status === 'approved' ? ' <button class="btn small" data-req-dispatch="' + r.id + '">Dispatch (create challan)</button>' : '') +
            (r.status === 'dispatched' ? ' <button class="btn small secondary" data-req-confirm="' + r.id + '">Confirm Receipt</button> <button class="btn small danger" data-req-disc="' + r.id + '">Report Discrepancy</button>' : '') + '</td></tr>';
        });
        body.querySelectorAll('[data-req-approve]').forEach(function (b) { b.addEventListener('click', async function () { try { await Api.post('/api/v1/stock/requests/' + b.getAttribute('data-req-approve') + '/approve', {}); toast('Request approved — a transfer challan is created on dispatch.', 'success'); loadRequests(); } catch (e) { toast(errMsg(e), 'error'); } }); });
        body.querySelectorAll('[data-req-reject]').forEach(function (b) { b.addEventListener('click', async function () { try { await Api.post('/api/v1/stock/requests/' + b.getAttribute('data-req-reject') + '/reject', {}); toast('Request rejected.', 'success'); loadRequests(); } catch (e) { toast(errMsg(e), 'error'); } }); });
        body.querySelectorAll('[data-req-dispatch]').forEach(function (b) { b.addEventListener('click', async function () { try { var d = await Api.post('/api/v1/stock/requests/' + b.getAttribute('data-req-dispatch') + '/dispatch', {}); toast('Dispatched. Challan: ' + ((d.challan && d.challan.challan_no) || d.challan_no || ''), 'success'); loadRequests(); } catch (e) { toast(errMsg(e), 'error'); } }); });
        body.querySelectorAll('[data-req-confirm]').forEach(function (b) { b.addEventListener('click', async function () { try { await Api.post('/api/v1/stock/requests/' + b.getAttribute('data-req-confirm') + '/confirm-receipt', {}); toast('Receipt confirmed — centre stock increased.', 'success'); loadRequests(); } catch (e) { toast(errMsg(e), 'error'); } }); });
        body.querySelectorAll('[data-req-disc]').forEach(function (b) {
          b.addEventListener('click', function () {
            var m = openModal('Report Discrepancy', '<form id="dc"><div class="field"><label>Expected qty</label><input type="number" id="dc-exp" required min="0"></div><div class="field"><label>Received qty</label><input type="number" id="dc-rec" required min="0"></div><div class="field"><label>Note</label><textarea id="dc-note" rows="2" required></textarea><div class="field-error">A note is required.</div></div><div class="alert-box error" id="dc-err" style="display:none"></div></form>');
            var form = m.querySelector('#dc'); bindValidation(form);
            var acts = m.parentElement.querySelector('.modal-actions');
            var save = document.createElement('button'); save.className = 'btn'; save.type = 'button'; save.textContent = 'Report Discrepancy';
            save.addEventListener('click', async function () {
              if (!validateForm(form)) return;
              try { await Api.post('/api/v1/stock/requests/' + b.getAttribute('data-req-disc') + '/discrepancy', { expected_qty: Number(document.getElementById('dc-exp').value), received_qty: Number(document.getElementById('dc-rec').value), note: document.getElementById('dc-note').value.trim() }); closeModal(); toast('Discrepancy reported — Owner alert created.', 'success'); loadRequests(); }
              catch (e) { var er = document.getElementById('dc-err'); er.textContent = errMsg(e); er.style.display = 'block'; }
            });
            acts.prepend(save);
          });
        });
      } catch (e) { body.innerHTML = '<div class="alert-box error">' + esc(errMsg(e)) + '</div>'; }
    }
    async function loadChallans() {
      body.innerHTML = loadingHtml();
      try {
        var list = Api.itemsOf(await Api.get('/api/v1/stock/challans')).items;
        body.innerHTML = tableHtml(['Challan', 'Type', 'Centre', 'Part', 'Good', 'Defective', 'Status', ''], list, function (ch) {
          return '<tr><td><b>' + esc(ch.challan_no) + '</b></td><td>' + esc(ch.type) + '</td><td>' + esc(ch.centre_name || ch.centre_id || '') + '</td><td>' + esc(ch.part_name || ch.part_code || '') + '</td><td>' + esc(ch.qty_good) + '</td><td>' + esc(ch.qty_defective) + '</td><td>' + statusBadge(ch.status) + '</td><td><button class="btn small secondary" data-challan="' + ch.id + '">View</button></td></tr>';
        });
        body.querySelectorAll('[data-challan]').forEach(function (b) {
          b.addEventListener('click', async function () {
            try {
              var ch = await Api.get('/api/v1/stock/challans/' + b.getAttribute('data-challan'));
              openModal('Challan ' + (ch.challan_no || ''), '<dl class="kv"><dt>Type</dt><dd>' + esc(ch.type) + ' (stock challan — never a GST invoice)</dd><dt>Centre</dt><dd>' + esc(ch.centre_name || ch.centre_id || '') + '</dd><dt>Part</dt><dd>' + esc(ch.part_name || ch.part_code || '') + '</dd><dt>Good qty</dt><dd>' + esc(ch.qty_good) + '</dd><dt>Defective qty</dt><dd>' + esc(ch.qty_defective) + '</dd><dt>Status</dt><dd>' + statusBadge(ch.status) + '</dd><dt>Created</dt><dd>' + fmtDateTime(ch.created_at) + '</dd></dl>');
            } catch (e) { toast(errMsg(e), 'error'); }
          });
        });
      } catch (e) { body.innerHTML = '<div class="alert-box error">' + esc(errMsg(e)) + '</div>'; }
    }
    async function loadCentreStock() {
      body.innerHTML = loadingHtml();
      try {
        var centres = Api.itemsOf(await Api.get('/api/v1/centres')).items;
        var html = '';
        for (var i = 0; i < centres.length; i++) {
          var list = Api.itemsOf(await Api.get('/api/v1/stock/centre/' + centres[i].id)).items;
          html += '<h3>' + esc(centres[i].name) + '</h3>' + tableHtml(['Part', 'Good', 'Defective'], list, function (p) {
            return '<tr><td><b>' + esc(p.part_code || '') + '</b> — ' + esc(p.part_name || '') + '</td><td><b>' + esc(p.good_qty) + '</b></td><td>' + esc(p.defective_qty) + '</td></tr>';
          });
        }
        body.innerHTML = html || emptyHtml('📦', 'No centre stock', 'No stock has been issued to centres yet.');
      } catch (e) { body.innerHTML = '<div class="alert-box error">' + esc(errMsg(e)) + '</div>'; }
    }
    function loadTab() { if (tab === 'requests') loadRequests(); else if (tab === 'challans') loadChallans(); else if (tab === 'centres') loadCentreStock(); else loadWarehouse(); }
    document.querySelectorAll('.tabs button').forEach(function (b) {
      b.addEventListener('click', function () {
        document.querySelectorAll('.tabs button').forEach(function (x) { x.classList.remove('active'); });
        b.classList.add('active'); tab = b.getAttribute('data-tab'); loadTab();
      });
    });
    document.getElementById('purchase-btn').addEventListener('click', function () {
      var m = openModal('Warehouse Purchase Entry',
        '<form id="wp"><div class="field"><label>Part</label><select id="wp-part" required></select></div>' +
        '<div class="form-row"><div class="field"><label>Good qty</label><input type="number" id="wp-good" required min="0" value="0"></div><div class="field"><label>Defective qty</label><input type="number" id="wp-def" required min="0" value="0"></div></div>' +
        '<p class="muted small">Example: purchased 100 = Good 90 + Defective 10.</p>' +
        '<div class="alert-box error" id="wp-err" style="display:none"></div></form>');
      var form = m.querySelector('#wp'); bindValidation(form);
      Api.get('/api/v1/stock/warehouse').then(function (d) {
        var list = Api.itemsOf(d).items;
        document.getElementById('wp-part').innerHTML = list.map(function (p) { return '<option value="' + (p.part_id || p.id) + '">' + esc(p.part_code || '') + ' — ' + esc(p.part_name || '') + '</option>'; }).join('');
      });
      var acts = m.parentElement.querySelector('.modal-actions');
      var save = document.createElement('button'); save.className = 'btn'; save.type = 'button'; save.textContent = 'Record Purchase';
      save.addEventListener('click', async function () {
        if (!validateForm(form)) return;
        try { await Api.post('/api/v1/stock/warehouse/purchase', { part_id: document.getElementById('wp-part').value, qty_good: Number(document.getElementById('wp-good').value), qty_defective: Number(document.getElementById('wp-def').value) }); closeModal(); toast('Purchase recorded in warehouse stock.', 'success'); loadWarehouse(); }
        catch (e) { var er = document.getElementById('wp-err'); er.textContent = errMsg(e); er.style.display = 'block'; }
      });
      acts.prepend(save);
    });
    loadTab();
  }

  /* ---------------- Owner: payments ---------------- */
  async function ownerPayments(user) {
    mountStaff(user, 'payments', '<div class="topbar"><h1>Service Centre Payments</h1></div><div class="card"><p class="muted">LUMOVIR pays the centre only for in-warranty complaints completed and Happy-Code verified. Rates: local ₹180, outside / far ₹300, out-of-warranty ₹0. One payment per complaint — a reopened complaint serviced again gets no second payment. Sample rows are labelled <b>Demo sample</b>.</p>' +
      '<div class="toolbar"><div class="field"><label>Status</label><select id="pay-status"><option value="">All</option><option value="pending">Pending</option><option value="approved">Approved</option><option value="paid">Paid</option></select></div>' +
      '<div class="field"><label>Centre</label><select id="pay-centre"><option value="">All centres</option></select></div>' +
      '<button class="btn" id="pay-apply">Apply</button></div>' +
      '<div id="pay-body">' + loadingHtml() + '</div></div>');
    var body = document.getElementById('pay-body');
    Api.get('/api/v1/centres').then(function (d) {
      document.getElementById('pay-centre').innerHTML = '<option value="">All centres</option>' + Api.itemsOf(d).items.map(function (c) { return '<option value="' + c.id + '">' + esc(c.name) + '</option>'; }).join('');
    });
    async function load() {
      body.innerHTML = loadingHtml();
      try {
        var d = await Api.get('/api/v1/payments', { status: document.getElementById('pay-status').value || undefined, centre_id: document.getElementById('pay-centre').value || undefined });
        var list = Api.itemsOf(d).items;
        body.innerHTML = tableHtml(['Complaint', 'Centre', 'Amount', 'Status', 'Mode / Reference', 'Actions'], list, function (p) {
          return '<tr><td><b>' + esc(p.complaint_no || p.complaint_id || '') + '</b></td><td>' + esc(p.centre_name || p.centre_id || '') + '</td><td><b>' + inr(p.amount) + '</b>' + (p.is_demo_sample || p.demo_sample ? '<div class="sub">Demo sample</div>' : '') + '</td><td>' + statusBadge(p.status) + '</td><td>' + esc(p.mode || '—') + (p.reference_id ? '<div class="sub">' + esc(p.reference_id) + '</div>' : '') + '</td><td class="nowrap">' +
            (p.status === 'pending' ? '<button class="btn small" data-pay-approve="' + p.id + '">Approve</button> ' : '') +
            (p.status === 'approved' ? '<button class="btn small" data-pay-paid="' + p.id + '">Mark Paid</button>' : '') + '</td></tr>';
        }) + pagerHtml(Api.itemsOf(d).total);
        body.querySelectorAll('[data-pay-approve]').forEach(function (b) { b.addEventListener('click', async function () { try { await Api.post('/api/v1/payments/' + b.getAttribute('data-pay-approve') + '/approve', {}); toast('Payment approved.', 'success'); load(); } catch (e) { toast(errMsg(e), 'error'); } }); });
        body.querySelectorAll('[data-pay-paid]').forEach(function (b) {
          b.addEventListener('click', function () {
            var m = openModal('Mark Payment as Paid',
              '<form id="mp"><div class="field"><label>Payment mode</label><select id="mp-mode"><option value="UPI">UPI</option><option value="Bank Transfer">Bank Transfer</option><option value="Cash">Cash</option></select></div>' +
              '<div class="field"><label>Transaction / reference ID (as given by your bank / UPI app — never invent one)</label><input type="text" id="mp-ref" required placeholder="Paste the real reference from the payment app"><div class="field-error">The real transaction reference is required.</div></div>' +
              '<div class="alert-box error" id="mp-err" style="display:none"></div></form>');
            var form = m.querySelector('#mp'); bindValidation(form);
            var acts = m.parentElement.querySelector('.modal-actions');
            var save = document.createElement('button'); save.className = 'btn'; save.type = 'button'; save.textContent = 'Mark Paid';
            save.addEventListener('click', async function () {
              if (!validateForm(form)) return;
              try { await Api.post('/api/v1/payments/' + b.getAttribute('data-pay-paid') + '/mark-paid', { mode: document.getElementById('mp-mode').value, reference_id: document.getElementById('mp-ref').value.trim() }); closeModal(); toast('Payment marked as paid.', 'success'); load(); }
              catch (e) { var er = document.getElementById('mp-err'); er.textContent = errMsg(e); er.style.display = 'block'; }
            });
            acts.prepend(save);
          });
        });
      } catch (e) { body.innerHTML = '<div class="alert-box error">' + esc(errMsg(e)) + '</div>'; }
    }
    document.getElementById('pay-apply').addEventListener('click', load);
    load();
  }

  /* ---------------- Owner: reports / activity / settings ---------------- */
  var REPORTS = [
    ['warranty_registrations', 'Total Warranty Registrations'], ['complaints', 'Total Complaints'],
    ['pending_closed', 'Pending / Closed Complaints'], ['district_wise', 'District-wise Complaints'],
    ['centre_performance', 'Service Centre Performance'], ['replacement_requests', 'Replacement Requests'],
    ['warehouse_stock', 'Central Warehouse Stock'], ['centre_stock', 'Service Centre Stock'],
    ['centre_payments', 'Service Centre Payments'], ['customer_feedback', 'Customer Feedback'],
    ['dealer_wise', 'Dealer-wise Reports'], ['technician_activity', 'Technician Activity / Complaint History']
  ];
  async function ownerReports(user, preselect, query) {
    mountStaff(user, 'reports', '<div class="topbar"><h1>Reports</h1></div><div class="card"><p class="muted">All 12 reports export to Excel and PDF. Centres and technicians cannot export the bulk customer database — Owner only.</p>' +
      '<div class="toolbar"><div class="field"><label>Report</label><select id="rep-name">' + REPORTS.map(function (r) { return '<option value="' + r[0] + '">' + esc(r[1]) + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label>From</label><input type="date" id="rep-from"></div><div class="field"><label>To</label><input type="date" id="rep-to"></div>' +
      '<div class="field"><label>District</label><input type="text" id="rep-district" placeholder="All"></div>' +
      '<div class="field"><label>Centre</label><select id="rep-centre"><option value="">All centres</option></select></div>' +
      '<div class="field"><label>Product</label><select id="rep-product"><option value="">All products</option></select></div>' +
      '<button class="btn" id="rep-run">Run Report</button>' +
      '<button class="btn secondary" id="rep-xlsx">Export Excel</button>' +
      '<button class="btn secondary" id="rep-pdf">Export PDF</button></div>' +
      '<div id="rep-body">' + loadingHtml('Pick a report and press Run Report.') + '</div></div>');
    var body = document.getElementById('rep-body');
    if (preselect) { var sel = document.getElementById('rep-name'); if (sel.querySelector('option[value="' + preselect + '"]')) sel.value = preselect; }
    Api.get('/api/v1/centres').then(function (d) { document.getElementById('rep-centre').innerHTML = '<option value="">All centres</option>' + Api.itemsOf(d).items.map(function (c) { return '<option value="' + c.id + '">' + esc(c.name) + '</option>'; }).join(''); });
    Api.get('/api/v1/products').then(function (d) { document.getElementById('rep-product').innerHTML = '<option value="">All products</option>' + Api.itemsOf(d).items.map(function (p) { return '<option value="' + p.id + '">' + esc(p.name) + '</option>'; }).join(''); });
    function params() {
      return { date_from: document.getElementById('rep-from').value || undefined, date_to: document.getElementById('rep-to').value || undefined, district: document.getElementById('rep-district').value.trim() || undefined, centre_id: document.getElementById('rep-centre').value || undefined, product_id: document.getElementById('rep-product').value || undefined };
    }
    function name() { return document.getElementById('rep-name').value; }
    document.getElementById('rep-run').addEventListener('click', async function () {
      body.innerHTML = loadingHtml('Running report…');
      try {
        var d = await Api.get('/api/v1/reports/' + name(), Object.assign({ format: 'json' }, params()));
        var list = Api.itemsOf(d).items;
        if (!list.length) { body.innerHTML = emptyHtml('📊', 'No rows', 'No records match these filters.'); return; }
        var cols = Object.keys(list[0]).filter(function (k) { return k !== 'id'; });
        body.innerHTML = tableHtml(cols.map(function (k) { return k.replace(/_/g, ' '); }), list, function (row) {
          return '<tr>' + cols.map(function (k) { return '<td>' + esc(typeof row[k] === 'object' ? JSON.stringify(row[k]) : row[k]) + '</td>'; }).join('') + '</tr>';
        }) + pagerHtml(Api.itemsOf(d).total);
      } catch (e) { body.innerHTML = '<div class="alert-box error">' + esc(errMsg(e)) + '</div>'; }
    });
    document.getElementById('rep-xlsx').addEventListener('click', async function () {
      try { await Api.download('/api/v1/reports/' + name(), Object.assign({ format: 'xlsx' }, params()), name() + '.xlsx'); toast('Excel export downloaded.', 'success'); }
      catch (e) { toast(errMsg(e), 'error'); }
    });
    document.getElementById('rep-pdf').addEventListener('click', async function () {
      try { await Api.download('/api/v1/reports/' + name(), Object.assign({ format: 'pdf' }, params()), name() + '.pdf'); toast('PDF export downloaded.', 'success'); }
      catch (e) { toast(errMsg(e), 'error'); }
    });
  }
  async function ownerActivity(user) {
    mountStaff(user, 'activity', '<div class="topbar"><h1>Activity Log</h1></div><div class="card"><p class="muted">Owner-only. Append-only — nobody can edit or delete these entries.</p><div id="act-body">' + loadingHtml() + '</div></div>');
    var body = document.getElementById('act-body');
    try {
      var d = await Api.get('/api/v1/activity-log');
      var list = Api.itemsOf(d).items;
      body.innerHTML = tableHtml(['When', 'User', 'Role', 'Action', 'Related', 'Change'], list, function (a) {
        return '<tr><td class="nowrap">' + fmtDateTime(a.created_at) + '</td><td>' + esc(a.actor_name || '') + '</td><td>' + esc(a.actor_role || '') + '</td><td>' + esc(a.action || '') + '</td><td>' + esc((a.related_type || '') + ' ' + (a.related_id || '')) + '</td><td>' + esc(a.old_value || '') + (a.new_value ? ' → ' + esc(a.new_value) : '') + '</td></tr>';
      }) + pagerHtml(Api.itemsOf(d).total);
    } catch (e) { body.innerHTML = '<div class="alert-box error">' + esc(errMsg(e)) + '</div>'; }
  }
  async function ownerSettings(user) {
    mountStaff(user, 'settings', '<div class="topbar"><h1>Settings — Contact Details</h1></div><div class="card"><p class="muted">These details appear on the public Contact Us page. WhatsApp / SMS stay in demo mode — no gateway is connected.</p><form id="set-form"><div id="set-body">' + loadingHtml() + '</div></form></div>');
    var body = document.getElementById('set-body');
    try {
      var s = await Api.get('/api/v1/settings');
      var get = function (k) { return (s[k] != null ? s[k] : (s.settings && s.settings[k]) || ''); };
      body.innerHTML =
        '<div class="field"><label>Care mobile</label><input type="tel" id="set-care" value="' + esc(get('care_mobile')) + '" required></div>' +
        '<div class="field"><label>WhatsApp number</label><input type="tel" id="set-wa" value="' + esc(get('whatsapp_number')) + '"></div>' +
        '<div class="field"><label>Email</label><input type="email" id="set-email" value="' + esc(get('email')) + '" required></div>' +
        '<div class="field"><label>Office address</label><textarea id="set-addr" rows="3">' + esc(get('office_address')) + '</textarea></div>' +
        '<div class="alert-box error" id="set-err" style="display:none"></div>' +
        '<div class="alert-box success" id="set-ok" style="display:none"></div>' +
        '<button class="btn" type="submit">Save Settings</button>';
      var form = document.getElementById('set-form'); bindValidation(form);
      form.addEventListener('submit', async function (e) {
        e.preventDefault();
        if (!validateForm(form)) return;
        var err = document.getElementById('set-err'); err.style.display = 'none';
        try {
          await Api.put('/api/v1/settings', { care_mobile: document.getElementById('set-care').value.trim(), whatsapp_number: document.getElementById('set-wa').value.trim(), email: document.getElementById('set-email').value.trim(), office_address: document.getElementById('set-addr').value.trim() });
          var ok = document.getElementById('set-ok'); ok.textContent = 'Settings saved — the Contact Us page now shows the new details.'; ok.style.display = 'block';
          toast('Settings saved.', 'success');
        } catch (ex) { showError(err, ex); }
      });
    } catch (e) { body.innerHTML = '<div class="alert-box error">' + esc(errMsg(e)) + '</div>'; }
  }

  /* ---------------- Centre ---------------- */
  async function centreDashboard(user) {
    mountStaff(user, 'dashboard', '<div class="topbar"><h1>Centre Dashboard</h1><span class="spacer"></span><span class="badge navy">Service Centre Admin</span></div><div id="cd-body">' + loadingHtml('Loading your centre…') + '</div>');
    var body = document.getElementById('cd-body');
    try {
      var d = await Api.get('/api/v1/centre/dashboard');
      var s = d.stats || d;
      function stat(label, val, target) { return '<button class="stat" data-goto="' + target + '"><div class="label">' + esc(label) + '</div><div class="value">' + esc(val != null ? val : '—') + '</div><div class="hint">View →</div></button>'; }
      body.innerHTML =
        '<div class="stat-grid">' +
        stat('Today\u2019s complaints', s.todays_complaints != null ? s.todays_complaints : s.today_complaints, 'complaints') +
        stat('Pending complaints', s.pending_complaints, 'complaints') +
        stat('In progress', s.in_progress, 'complaints') +
        stat('Closed this month', s.closed_this_month != null ? s.closed_this_month : s.closed_complaints, 'complaints') +
        '</div>' +
        '<div class="panel-row"><div class="card"><h2>Today\u2019s work</h2><div id="cd-today">' + loadingHtml() + '</div></div>' +
        '<div class="card"><h2>Your monthly rating</h2><div id="cd-rating">' + loadingHtml() + '</div><p class="muted small">Feedback 40% · Resolution time 25% · Pending complaints 20% · Spare-parts return compliance 15%. Grades: A 90–100, B 75–89, C below 75. No technician rating.</p></div></div>';
      body.querySelectorAll('[data-goto]').forEach(function (b) { b.addEventListener('click', function () { go('app/' + b.getAttribute('data-goto')); }); });
      try {
        var list = Api.itemsOf(await Api.get('/api/v1/centre/complaints', { status: 'in_progress' })).items;
        document.getElementById('cd-today').innerHTML = list.length ? list.slice(0, 5).map(function (c) {
          return '<div class="alert-item"><span class="dot"></span><div><b>' + esc(c.complaint_no) + '</b> — ' + esc(c.customer_name || '') + ' · ' + esc(c.problem_text || '') + '<div class="small muted">' + esc(c.district || '') + ' · SLA ' + fmtDateTime(c.sla_deadline) + '</div></div></div>';
        }).join('') : emptyHtml('✅', 'Nothing in progress', 'New complaints will appear here as they are assigned.');
      } catch (e) { document.getElementById('cd-today').innerHTML = '<div class="alert-box error">' + esc(errMsg(e)) + '</div>'; }
      try {
        var month = new Date().toISOString().slice(0, 7);
        var r = await Api.get('/api/v1/reports/centre-rating', { centre_id: user.centre_id, month: month });
        document.getElementById('cd-rating').innerHTML = '<div class="grade">Grade ' + esc(r.grade || '—') + ' · ' + esc(r.score != null ? r.score : r.total_score) + ' / 100</div>' +
          '<div class="progress mt"><div style="width:' + (Number(r.score != null ? r.score : r.total_score) || 0) + '%"></div></div>' +
          '<p class="muted small mt">Month: ' + esc(month) + '</p>';
      } catch (e) { document.getElementById('cd-rating').innerHTML = '<div class="alert-box error">' + esc(errMsg(e)) + '</div>'; }
    } catch (e) { body.innerHTML = '<div class="alert-box error">' + esc(errMsg(e)) + '</div>'; }
  }
  async function centreComplaints(user) {
    mountStaff(user, 'complaints', '<div class="topbar"><h1>My Complaints</h1><span class="muted">Own centre only</span></div><div class="card">' + complaintFiltersHtml('cc') + '<div id="cc-body">' + loadingHtml() + '</div></div>');
    var body = document.getElementById('cc-body');
    function refresh() { loadComplaintList(body, '/api/v1/centre/complaints', 'cc', false, function (id) { openComplaintDetail(id, 'centre_admin', refresh); }); }
    document.getElementById('cc-apply').addEventListener('click', refresh);
    refresh();
  }
  async function centreTechnicians(user) {
    mountStaff(user, 'technicians', '<div class="topbar"><h1>My Technicians</h1><span class="spacer"></span><button class="btn" id="add-tech">+ Add Technician</button></div><div class="card"><p class="muted">You can create, edit and deactivate your own technicians. <b>Delete is Owner-only</b> — there is no delete button here.</p><div id="tech-body">' + loadingHtml() + '</div></div>');
    var body = document.getElementById('tech-body');
    async function load() {
      body.innerHTML = loadingHtml();
      try {
        var list = Api.itemsOf(await Api.get('/api/v1/centre/technicians')).items;
        body.innerHTML = tableHtml(['Name', 'Mobile', 'Email', 'Status', 'Actions'], list, function (t) {
          return '<tr><td><b>' + esc(t.name) + '</b></td><td>' + esc(t.mobile || '') + '</td><td>' + esc(t.email || '') + '</td><td>' + (t.is_blocked || t.active === false ? '<span class="badge red">Deactivated</span>' : '<span class="badge green">Active</span>') + '</td><td class="nowrap"><button class="btn small secondary" data-edit="' + t.id + '">Edit</button> ' + ((t.is_blocked || t.active === false) ? '' : '<button class="btn small danger" data-deact="' + t.id + '">Deactivate</button>') + '</td></tr>';
        });
        body.querySelectorAll('[data-edit]').forEach(function (b) { b.addEventListener('click', function () { techForm(b.getAttribute('data-edit')); }); });
        body.querySelectorAll('[data-deact]').forEach(function (b) {
          b.addEventListener('click', function () {
            confirmModal('Deactivate Technician', 'The technician will no longer receive new jobs. Their history stays. (Delete is Owner-only.)', 'Deactivate', async function () {
              try { await Api.post('/api/v1/centre/technicians/' + b.getAttribute('data-deact') + '/deactivate', {}); toast('Technician deactivated.', 'success'); load(); }
              catch (e) { toast(errMsg(e), 'error'); }
            });
          });
        });
      } catch (e) { body.innerHTML = '<div class="alert-box error">' + esc(errMsg(e)) + '</div>'; }
    }
    function techForm(id) {
      var isNew = !id;
      var m = openModal(isNew ? 'Add Technician' : 'Edit Technician',
        '<form id="tf2"><p class="muted small">Technician accounts are created with name + mobile only (per SRD); email is used for login.</p>' +
        '<div class="field"><label>Full name</label><input type="text" id="tf2-name" required></div>' +
        '<div class="field"><label>Mobile</label><input type="tel" id="tf2-mobile" required maxlength="10" inputmode="numeric"></div>' +
        '<div class="field"><label>Email (login)</label><input type="email" id="tf2-email" required></div>' +
        (isNew ? '<div class="field"><label>Temporary password</label><input type="password" id="tf2-pass" required minlength="8"></div>' : '') +
        '<div class="alert-box error" id="tf2-err" style="display:none"></div></form>');
      var form = m.querySelector('#tf2'); bindValidation(form);
      if (!isNew) Api.get('/api/v1/centre/technicians').then(function (d) {
        var t = Api.itemsOf(d).items.find(function (x) { return String(x.id) === String(id); });
        if (t) { document.getElementById('tf2-name').value = t.name || ''; document.getElementById('tf2-mobile').value = t.mobile || ''; document.getElementById('tf2-email').value = t.email || ''; }
      });
      var acts = m.parentElement.querySelector('.modal-actions');
      var save = document.createElement('button'); save.className = 'btn'; save.type = 'button'; save.textContent = isNew ? 'Create Technician' : 'Save Changes';
      save.addEventListener('click', async function () {
        if (!validateForm(form)) return;
        var payload = { name: document.getElementById('tf2-name').value.trim(), mobile: document.getElementById('tf2-mobile').value.trim(), email: document.getElementById('tf2-email').value.trim(), role: 'technician' };
        if (isNew) payload.password = document.getElementById('tf2-pass').value;
        try { if (isNew) await Api.post('/api/v1/centre/technicians', payload); else await Api.put('/api/v1/centre/technicians/' + id, payload); closeModal(); toast(isNew ? 'Technician created.' : 'Technician updated.', 'success'); load(); }
        catch (e) { var er = document.getElementById('tf2-err'); er.textContent = errMsg(e); er.style.display = 'block'; }
      });
      acts.prepend(save);
    }
    document.getElementById('add-tech').addEventListener('click', function () { techForm(null); });
    load();
  }
  async function centreStock(user) {
    mountStaff(user, 'stock', '<div class="topbar"><h1>My Stock, Requests &amp; Returns</h1><span class="spacer"></span><button class="btn" id="req-btn">+ Request Parts</button> <button class="btn secondary" id="ret-btn">Return Parts</button></div>' +
      '<div class="tabs"><button class="active" data-tab="mine">My Stock</button><button data-tab="requests">My Requests</button><button data-tab="challans">Challans</button></div>' +
      '<div class="card"><div id="cs-body">' + loadingHtml() + '</div></div>');
    var body = document.getElementById('cs-body');
    var tab = 'mine';
    async function loadMine() {
      body.innerHTML = loadingHtml();
      try {
        var list = Api.itemsOf(await Api.get('/api/v1/stock/centre/' + user.centre_id)).items;
        body.innerHTML = tableHtml(['Part', 'Good', 'Defective'], list, function (p) {
          return '<tr><td><b>' + esc(p.part_code || '') + '</b> — ' + esc(p.part_name || '') + '</td><td><b>' + esc(p.good_qty) + '</b></td><td>' + esc(p.defective_qty) + '</td></tr>';
        });
      } catch (e) { body.innerHTML = '<div class="alert-box error">' + esc(errMsg(e)) + '</div>'; }
    }
    async function loadRequests() {
      body.innerHTML = loadingHtml();
      try {
        var list = Api.itemsOf(await Api.get('/api/v1/stock/requests', { centre_id: user.centre_id })).items;
        body.innerHTML = tableHtml(['Part', 'Qty', 'Status', 'Requested', 'Actions'], list, function (r) {
          return '<tr><td>' + esc(r.part_name || r.part_code || '') + '</td><td>' + esc(r.qty) + '</td><td>' + statusBadge(r.status) + '</td><td>' + fmtDateTime(r.created_at) + '</td><td>' +
            (r.status === 'dispatched' ? '<button class="btn small" data-confirm="' + r.id + '">Confirm Receipt</button> <button class="btn small danger" data-disc="' + r.id + '">Report Discrepancy</button>' : '—') + '</td></tr>';
        });
        body.querySelectorAll('[data-confirm]').forEach(function (b) { b.addEventListener('click', async function () { try { await Api.post('/api/v1/stock/requests/' + b.getAttribute('data-confirm') + '/confirm-receipt', {}); toast('Receipt confirmed — your stock increased.', 'success'); loadRequests(); } catch (e) { toast(errMsg(e), 'error'); } }); });
        body.querySelectorAll('[data-disc]').forEach(function (b) {
          b.addEventListener('click', function () {
            var m = openModal('Report Discrepancy', '<form id="dc2"><div class="field"><label>Expected qty</label><input type="number" id="dc2-exp" required min="0"></div><div class="field"><label>Received qty</label><input type="number" id="dc2-rec" required min="0"></div><div class="field"><label>Note</label><textarea id="dc2-note" rows="2" required></textarea><div class="field-error">A note is required.</div></div><div class="alert-box error" id="dc2-err" style="display:none"></div></form>');
            var form = m.querySelector('#dc2'); bindValidation(form);
            var acts = m.parentElement.querySelector('.modal-actions');
            var save = document.createElement('button'); save.className = 'btn'; save.type = 'button'; save.textContent = 'Report Discrepancy';
            save.addEventListener('click', async function () {
              if (!validateForm(form)) return;
              try { await Api.post('/api/v1/stock/requests/' + b.getAttribute('data-disc') + '/discrepancy', { expected_qty: Number(document.getElementById('dc2-exp').value), received_qty: Number(document.getElementById('dc2-rec').value), note: document.getElementById('dc2-note').value.trim() }); closeModal(); toast('Discrepancy reported — Owner alert created.', 'success'); loadRequests(); }
              catch (e) { var er = document.getElementById('dc2-err'); er.textContent = errMsg(e); er.style.display = 'block'; }
            });
            acts.prepend(save);
          });
        });
      } catch (e) { body.innerHTML = '<div class="alert-box error">' + esc(errMsg(e)) + '</div>'; }
    }
    async function loadChallans() {
      body.innerHTML = loadingHtml();
      try {
        var list = Api.itemsOf(await Api.get('/api/v1/stock/challans', { centre_id: user.centre_id })).items;
        body.innerHTML = tableHtml(['Challan', 'Type', 'Part', 'Good', 'Defective', 'Status'], list, function (ch) {
          return '<tr><td><b>' + esc(ch.challan_no) + '</b></td><td>' + esc(ch.type) + '</td><td>' + esc(ch.part_name || ch.part_code || '') + '</td><td>' + esc(ch.qty_good) + '</td><td>' + esc(ch.qty_defective) + '</td><td>' + statusBadge(ch.status) + '</td></tr>';
        });
      } catch (e) { body.innerHTML = '<div class="alert-box error">' + esc(errMsg(e)) + '</div>'; }
    }
    function loadTab() { if (tab === 'requests') loadRequests(); else if (tab === 'challans') loadChallans(); else loadMine(); }
    document.querySelectorAll('.tabs button').forEach(function (b) {
      b.addEventListener('click', function () {
        document.querySelectorAll('.tabs button').forEach(function (x) { x.classList.remove('active'); });
        b.classList.add('active'); tab = b.getAttribute('data-tab'); loadTab();
      });
    });
    function partsSelectHtml() {
      return Api.get('/api/v1/stock/warehouse').then(function (d) {
        return Api.itemsOf(d).items.map(function (p) { return '<option value="' + (p.part_id || p.id) + '">' + esc(p.part_code || '') + ' — ' + esc(p.part_name || '') + '</option>'; }).join('');
      });
    }
    document.getElementById('req-btn').addEventListener('click', async function () {
      var opts = await partsSelectHtml();
      var m = openModal('Request Parts from Central Warehouse', '<form id="rq"><div class="field"><label>Part</label><select id="rq-part" required>' + opts + '</select></div><div class="field"><label>Quantity</label><input type="number" id="rq-qty" required min="1" value="1"></div><div class="alert-box error" id="rq-err" style="display:none"></div><p class="muted small">Owner approves → transfer challan → dispatch reduces warehouse stock → you confirm receipt.</p></form>');
      var form = m.querySelector('#rq'); bindValidation(form);
      var acts = m.parentElement.querySelector('.modal-actions');
      var save = document.createElement('button'); save.className = 'btn'; save.type = 'button'; save.textContent = 'Send Request';
      save.addEventListener('click', async function () {
        if (!validateForm(form)) return;
        try { await Api.post('/api/v1/centre/stock/request', { part_id: document.getElementById('rq-part').value, qty: Number(document.getElementById('rq-qty').value) }); closeModal(); toast('Parts request sent to the Owner.', 'success'); loadTab(); }
        catch (e) { var er = document.getElementById('rq-err'); er.textContent = errMsg(e); er.style.display = 'block'; }
      });
      acts.prepend(save);
    });
    document.getElementById('ret-btn').addEventListener('click', async function () {
      var list = Api.itemsOf(await Api.get('/api/v1/stock/centre/' + user.centre_id)).items;
      var m = openModal('Return Parts to Warehouse', '<form id="rt"><div class="field"><label>Part</label><select id="rt-part" required>' + list.map(function (p) { return '<option value="' + (p.part_id || p.id) + '">' + esc(p.part_code || '') + ' — ' + esc(p.part_name || '') + ' (Good ' + esc(p.good_qty) + ', Defective ' + esc(p.defective_qty) + ')</option>'; }).join('') + '</select></div><div class="form-row"><div class="field"><label>Good qty</label><input type="number" id="rt-good" required min="0" value="0"></div><div class="field"><label>Defective qty</label><input type="number" id="rt-def" required min="0" value="0"></div></div><div class="alert-box error" id="rt-err" style="display:none"></div><p class="muted small">A return challan is created; the warehouse confirms it. Good returns join Central Available, Defective join Central Defective.</p></form>');
      var form = m.querySelector('#rt'); bindValidation(form);
      var acts = m.parentElement.querySelector('.modal-actions');
      var save = document.createElement('button'); save.className = 'btn'; save.type = 'button'; save.textContent = 'Generate Return Challan';
      save.addEventListener('click', async function () {
        if (!validateForm(form)) return;
        try { var d = await Api.post('/api/v1/centre/stock/return', { part_id: document.getElementById('rt-part').value, qty_good: Number(document.getElementById('rt-good').value), qty_defective: Number(document.getElementById('rt-def').value) }); closeModal(); var ch = d.challan || d; toast('Return challan created: ' + (ch.challan_no || ''), 'success'); loadTab(); }
        catch (e) { var er = document.getElementById('rt-err'); er.textContent = errMsg(e); er.style.display = 'block'; }
      });
      acts.prepend(save);
    });
    loadTab();
  }
  async function centreReplacements(user) {
    mountStaff(user, 'replacements', '<div class="topbar"><h1>Replacement Requests</h1><span class="spacer"></span><button class="btn" id="new-rep">+ New Replacement Request</button></div><div class="card"><div id="cr-body">' + loadingHtml() + '</div></div>');
    var body = document.getElementById('cr-body');
    async function load() {
      body.innerHTML = loadingHtml();
      try {
        var list = Api.itemsOf(await Api.get('/api/v1/replacements', { centre_id: user.centre_id })).items;
        body.innerHTML = tableHtml(['Complaint', 'Old serial', 'New serial', 'Reason', 'Status'], list, function (r) {
          return '<tr><td>' + esc(r.complaint_no || r.complaint_id || '') + '</td><td>' + esc(r.old_serial_no || r.old_serial_id || '') + '</td><td>' + esc(r.new_serial_no || r.new_serial_id || '—') + '</td><td>' + esc(r.reason || '') + '</td><td>' + statusBadge(r.status) + '</td></tr>';
        });
      } catch (e) { body.innerHTML = '<div class="alert-box error">' + esc(errMsg(e)) + '</div>'; }
    }
    document.getElementById('new-rep').addEventListener('click', function () {
      var m = openModal('New Replacement Request (to Owner)',
        '<form id="nr"><div class="field"><label>Complaint</label><select id="nr-complaint" required></select></div>' +
        '<div class="field"><label>Old serial number</label><input type="text" id="nr-old" required placeholder="LUM-PR-BCF-261116-0001"></div>' +
        '<div class="field"><label>Reason</label><textarea id="nr-reason" rows="2" required></textarea><div class="field-error">A reason is required.</div></div>' +
        '<div class="field"><label>Inspection details</label><textarea id="nr-insp" rows="2"></textarea></div>' +
        '<div class="field"><label>Photos (optional)</label><div class="file-box"><input type="file" id="nr-photos" accept="image/*" multiple><div class="file-name"></div></div></div>' +
        '<div class="alert-box error" id="nr-err" style="display:none"></div></form>');
      var form = m.querySelector('#nr'); bindValidation(form);
      document.getElementById('nr-photos').addEventListener('change', function () { fileNameBox(this); });
      Api.get('/api/v1/centre/complaints').then(function (d) {
        var list = Api.itemsOf(d).items;
        document.getElementById('nr-complaint').innerHTML = list.map(function (c) { return '<option value="' + c.id + '">' + esc(c.complaint_no) + ' — ' + esc(c.customer_name || '') + '</option>'; }).join('');
      });
      var acts = m.parentElement.querySelector('.modal-actions');
      var save = document.createElement('button'); save.className = 'btn'; save.type = 'button'; save.textContent = 'Submit to Owner';
      save.addEventListener('click', async function () {
        if (!validateForm(form)) return;
        try {
          var fd = new FormData();
          fd.append('complaint_id', document.getElementById('nr-complaint').value);
          fd.append('old_serial_no', document.getElementById('nr-old').value.trim().toUpperCase());
          fd.append('reason', document.getElementById('nr-reason').value.trim());
          fd.append('inspection', document.getElementById('nr-insp').value.trim());
          var files = document.getElementById('nr-photos').files;
          for (var i = 0; i < files.length; i++) fd.append('photos', files[i]);
          await Api.post('/api/v1/centre/replacements', fd);
          closeModal(); toast('Replacement request submitted to the Owner.', 'success'); load();
        } catch (e) { var er = document.getElementById('nr-err'); er.textContent = errMsg(e); er.style.display = 'block'; }
      });
      acts.prepend(save);
    });
    load();
  }
  async function centrePayments(user) {
    mountStaff(user, 'payments', '<div class="topbar"><h1>My Payments &amp; Monthly Statement</h1></div><div class="card">' +
      '<div class="toolbar"><div class="field"><label>Statement month</label><input type="month" id="stmt-month" value="' + new Date().toISOString().slice(0, 7) + '"></div>' +
      '<button class="btn secondary" id="stmt-dl">Download Statement PDF</button></div>' +
      '<div id="cp-body">' + loadingHtml() + '</div></div>');
    var body = document.getElementById('cp-body');
    async function load() {
      body.innerHTML = loadingHtml();
      try {
        var list = Api.itemsOf(await Api.get('/api/v1/centre/payments')).items;
        body.innerHTML = tableHtml(['Complaint', 'Amount', 'Status', 'Mode / Reference'], list, function (p) {
          return '<tr><td><b>' + esc(p.complaint_no || p.complaint_id || '') + '</b></td><td><b>' + inr(p.amount) + '</b>' + (p.is_demo_sample || p.demo_sample ? '<div class="sub">Demo sample</div>' : '') + '</td><td>' + statusBadge(p.status) + '</td><td>' + esc(p.mode || '—') + (p.reference_id ? '<div class="sub">' + esc(p.reference_id) + '</div>' : '') + '</td></tr>';
        });
      } catch (e) { body.innerHTML = '<div class="alert-box error">' + esc(errMsg(e)) + '</div>'; }
    }
    document.getElementById('stmt-dl').addEventListener('click', async function () {
      try { await Api.download('/api/v1/centre/statement', { month: document.getElementById('stmt-month').value }, 'statement-' + document.getElementById('stmt-month').value + '.pdf'); toast('Statement PDF downloaded.', 'success'); }
      catch (e) { toast(errMsg(e), 'error'); }
    });
    load();
  }

  /* ---------------- Technician ---------------- */
  async function techJobs(user) {
    mountStaff(user, 'dashboard', '<div class="topbar"><h1>My Jobs</h1><span class="muted">Assigned jobs only</span></div><div class="card"><div class="toolbar"><div class="field"><label>Status</label><select id="tj-status"><option value="">All</option><option value="technician_assigned">Assigned</option><option value="in_progress">In Progress</option><option value="service_completed">Service Completed</option><option value="closed">Closed</option></select></div><button class="btn" id="tj-apply">Apply</button></div><div id="tj-body">' + loadingHtml() + '</div></div>');
    var body = document.getElementById('tj-body');
    async function load() {
      body.innerHTML = loadingHtml();
      try {
        var d = await Api.get('/api/v1/technician/jobs', { status: document.getElementById('tj-status').value || undefined });
        var list = Api.itemsOf(d).items;
        body.innerHTML = tableHtml(['Complaint', 'Customer', 'Problem', 'SLA deadline', 'Status', ''], list, function (j) {
          return '<tr><td><b>' + esc(j.complaint_no) + '</b></td><td>' + esc(j.customer_name || '') + '<div class="sub">' + esc(j.mobile || '') + ' · ' + esc(j.district || '') + '</div></td><td>' + esc(j.problem_text || (j.problem && j.problem.label) || '') + '</td><td>' + fmtDateTime(j.sla_deadline) + '</td><td>' + statusBadge(j.status) + '</td><td><button class="btn small" data-job="' + j.id + '">Open Job</button></td></tr>';
        });
        body.querySelectorAll('[data-job]').forEach(function (b) { b.addEventListener('click', function () { openTechJob(b.getAttribute('data-job'), load); }); });
      } catch (e) { body.innerHTML = '<div class="alert-box error">' + esc(errMsg(e)) + '</div>'; }
    }
    document.getElementById('tj-apply').addEventListener('click', load);
    load();
  }
  async function openTechJob(id, refresh) {
    var body = openModal('Job Details', loadingHtml('Loading job…'), { wide: true });
    try {
      var j = await Api.get('/api/v1/technician/jobs/' + id);
      var addr = fullAddress(j);
      body.innerHTML =
        '<dl class="kv"><dt>Complaint</dt><dd><b>' + esc(j.complaint_no) + '</b> ' + statusBadge(j.status) + '</dd>' +
        '<dt>Customer</dt><dd>' + esc(j.customer_name || '') + ' · <a href="tel:' + esc(String(j.mobile || '').replace(/\s/g, '')) + '">' + esc(j.mobile || '') + '</a></dd>' +
        '<dt>Full address</dt><dd>' + esc(addr) + (addr ? ' <a target="_blank" rel="noopener" href="' + mapLink(addr) + '">📍 Map directions →</a>' : '') + '</dd>' +
        '<dt>Problem</dt><dd>' + esc(j.problem_text || (j.problem && j.problem.label) || '') + '</dd>' +
        '<dt>Serial</dt><dd>' + esc(j.serial_no || (j.serial && j.serial.serial_no) || '') + '</dd>' +
        '<dt>SLA deadline</dt><dd>' + fmtDateTime(j.sla_deadline) + '</dd>' +
        '<dt>Centre</dt><dd>' + esc((j.centre && j.centre.name) || j.centre_name || '') + '</dd></dl>' +
        timelineHtml(j.events || j.timeline || []) +
        (j.service_report ? '<h3 class="mt">Service report</h3><p>' + esc(j.service_report.work_done || '') + '</p>' : '') +
        '<div id="tj-actions" class="mt"></div><div id="tj-msg"></div>';
      var actions = document.getElementById('tj-actions');
      function msg(text, ok) { var m = document.getElementById('tj-msg'); if (m) m.innerHTML = '<div class="alert-box ' + (ok ? 'success' : 'error') + '">' + esc(text) + '</div>'; }
      function addBtn(label, cls, fn) {
        var b = document.createElement('button'); b.className = 'btn small ' + (cls || 'secondary'); b.type = 'button'; b.textContent = label;
        b.addEventListener('click', fn); actions.appendChild(b); actions.appendChild(document.createTextNode(' '));
      }
      if (j.status !== 'closed' && j.status !== 'cancelled' && !j.service_report) {
        addBtn('Submit Service Report', '', function () { serviceReportModal(id, 'technician', function () { if (refresh) refresh(); openTechJob(id, refresh); }); });
        addBtn('Record Parts Used', 'secondary', function () { usePartsModal(id, 'technician', function () { if (refresh) refresh(); openTechJob(id, refresh); }); });
      }
      if (j.status === 'service_completed') {
        addBtn('Enter Happy Code', '', function () {
          var m = openModal('Verify Happy Code', '<form id="thc"><p class="muted small">Ask the customer to read out the 6-digit Happy Code. Correct code closes the complaint. After 3 wrong attempts the code is blocked for 30 minutes.</p><div class="field"><label>6-digit Happy Code</label><input type="text" id="thc-code" required maxlength="6" inputmode="numeric"><div class="field-error">Enter the 6-digit code.</div></div><div class="alert-box error" id="thc-err" style="display:none"></div></form>');
          var form = m.querySelector('#thc'); bindValidation(form);
          var acts = m.parentElement.querySelector('.modal-actions');
          var save = document.createElement('button'); save.className = 'btn'; save.type = 'button'; save.textContent = 'Verify & Close Complaint';
          save.addEventListener('click', async function () {
            if (!validateForm(form)) return;
            try { await Api.post('/api/v1/technician/jobs/' + id + '/happy-code', { happy_code: document.getElementById('thc-code').value.trim() }); closeModal(); toast('Happy Code verified — complaint closed.', 'success'); if (refresh) refresh(); }
            catch (e) { var er = document.getElementById('thc-err'); er.textContent = errMsg(e); er.style.display = 'block'; }
          });
          acts.prepend(save);
        });
      }
      if (j.status !== 'closed' && j.status !== 'cancelled') {
        addBtn('Set Alternate Mobile', 'ghost', function () { alternateMobileModal(id, function () { if (refresh) refresh(); openTechJob(id, refresh); }); });
      }
    } catch (e) { body.innerHTML = '<div class="alert-box error">' + esc(errMsg(e)) + '</div>'; }
  }

  /* ---------------- Customer Care ---------------- */
  async function careDesk(user) {
    mountStaff(user, 'dashboard', '<div class="topbar"><h1>Customer Care Desk</h1><span class="muted">Phone calls — human entry, no IVR</span></div>' +
      '<div class="card"><h2>Caller details &amp; serial search</h2>' +
      '<form id="care-search-form"><div class="form-row"><div class="field"><label>Caller name</label><input type="text" id="care-name" placeholder="Caller\u2019s name"></div>' +
      '<div class="field"><label>Caller mobile</label><input type="tel" id="care-mobile" maxlength="10" inputmode="numeric" placeholder="10-digit mobile"></div></div>' +
      '<div class="form-row"><div class="field"><label>Serial number</label><input type="text" id="care-serial" placeholder="LUM-PR-BCF-261116-0001" style="text-transform:uppercase"></div>' +
      '<div class="field"><label>&nbsp;</label><button class="btn block" type="submit">Search Serial</button></div></div>' +
      '<div class="alert-box error" id="care-err" style="display:none"></div></form>' +
      '<div id="care-result"></div></div>' +
      '<div class="grid cols-2"><div class="card"><h2>Manual warranty entry</h2><p class="muted">Enter a warranty on the caller\u2019s behalf — same checks as the website (serial valid, not already registered, 3 photos).</p><a class="btn" href="#/app/warranties">Open Manual Warranty Entry →</a></div>' +
      '<div class="card"><h2>Manual complaint entry</h2><p class="muted">Enter a complaint on the caller\u2019s behalf — same checks as the website (serial → warranty → problem).</p><a class="btn" href="#/app/complaints">Open Manual Complaint Entry →</a></div></div>');
    var form = document.getElementById('care-search-form');
    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      var serial = document.getElementById('care-serial').value.trim().toUpperCase();
      var err = document.getElementById('care-err'); err.style.display = 'none';
      var result = document.getElementById('care-result');
      if (!serial) { err.textContent = 'Enter a serial number to search.'; err.style.display = 'block'; return; }
      result.innerHTML = loadingHtml('Searching…');
      try {
        var d = await Api.get('/api/v1/care/search', { serial: serial });
        var s = d.serial || d;
        var w = d.warranty || s.warranty || null;
        result.innerHTML = '<div class="alert-box success">Serial found.</div>' +
          '<dl class="kv"><dt>Serial</dt><dd><b>' + esc(serial) + '</b></dd>' +
          '<dt>Product</dt><dd>' + esc(s.product_name || s.model_name || '') + (s.model_name ? ' — ' + esc(s.model_name) : '') + '</dd>' +
          '<dt>Status</dt><dd>' + statusBadge(s.status || 'active') + '</dd>' +
          (w ? '<dt>Warranty</dt><dd>' + esc(w.status || '') + ' · valid till ' + fmtDate(w.expiry_date) + ' · customer ' + esc(w.customer_name || '') + ' (' + esc(w.mobile || '') + ')</dd>' : '<dt>Warranty</dt><dd>Not registered yet</dd>') +
          (d.complaints && d.complaints.length ? '<dt>Complaints</dt><dd>' + d.complaints.map(function (c) { return esc(c.complaint_no) + ' (' + esc(c.status) + ')'; }).join(', ') + '</dd>' : '') + '</dl>' +
          '<p class="mt"><a class="btn secondary small" href="#/app/complaints">Raise a complaint for this serial →</a> <a class="btn ghost small" href="#/app/warranties">Register warranty →</a></p>';
      } catch (ex) { result.innerHTML = ''; showError(err, ex); }
    });
  }
  async function careWarranty(user) {
    mountStaff(user, 'warranties', '<div class="topbar"><h1>Manual Warranty Entry</h1><span class="muted">Customer Care — same checks as the website</span></div><div class="card"><form id="cw-form" enctype="multipart/form-data">' +
      '<div class="form-row"><div class="field"><label>Serial number</label><input type="text" id="cw-serial" required style="text-transform:uppercase"></div>' +
      '<div class="field"><label>Purchase date</label><input type="date" id="cw-purchase" required></div></div>' +
      '<div class="form-row"><div class="field"><label>Customer name</label><input type="text" id="cw-name" required></div>' +
      '<div class="field"><label>Mobile</label><input type="tel" id="cw-mobile" required maxlength="10" inputmode="numeric"></div></div>' +
      '<div class="form-row"><div class="field"><label>House / Building</label><input type="text" id="cw-house" required></div>' +
      '<div class="field"><label>Area / Locality</label><input type="text" id="cw-area" required></div></div>' +
      '<div class="form-row cols-3"><div class="field"><label>City / Taluka</label><input type="text" id="cw-city" required></div>' +
      '<div class="field"><label>District</label><input type="text" id="cw-district" required></div>' +
      '<div class="field"><label>PIN code</label><input type="text" id="cw-pin" required maxlength="6" inputmode="numeric"></div></div>' +
      '<div class="form-row"><div class="field"><label>State</label><input type="text" id="cw-state" required value="Maharashtra"></div>' +
      '<div class="field"><label>Dealer name</label><input type="text" id="cw-dealer" required placeholder="Dealer / shop name"></div></div>' +
      '<div class="field"><label>Invoice number (optional)</label><input type="text" id="cw-invoice"></div>' +
      '<div class="field"><label>Product photo</label><div class="file-box"><input type="file" id="cw-p1" accept="image/*" required><div class="file-name"></div></div><div class="field-error">Product photo is required.</div></div>' +
      '<div class="field"><label>Serial-label photo</label><div class="file-box"><input type="file" id="cw-p2" accept="image/*" required><div class="file-name"></div></div><div class="field-error">Serial-label photo is required.</div></div>' +
      '<div class="field"><label>Warranty card / invoice photo</label><div class="file-box"><input type="file" id="cw-p3" accept="image/*" required><div class="file-name"></div></div><div class="field-error">Warranty card / invoice photo is required.</div></div>' +
      '<div class="alert-box error" id="cw-err" style="display:none"></div>' +
      '<div class="alert-box success" id="cw-ok" style="display:none"></div>' +
      '<button class="btn" type="submit">Register Warranty</button></form></div>');
    var form = document.getElementById('cw-form'); bindValidation(form);
    ['cw-p1', 'cw-p2', 'cw-p3'].forEach(function (id) { document.getElementById(id).addEventListener('change', function () { fileNameBox(this); }); });
    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      var err = document.getElementById('cw-err'); err.style.display = 'none';
      var ok = document.getElementById('cw-ok'); ok.style.display = 'none';
      if (!validateForm(form)) { err.textContent = 'Please fix the highlighted fields.'; err.style.display = 'block'; return; }
      var btn = form.querySelector('button[type=submit]'); setBusy(btn, true);
      try {
        var fd = new FormData();
        fd.append('serial_no', document.getElementById('cw-serial').value.trim().toUpperCase());
        fd.append('customer_name', document.getElementById('cw-name').value.trim());
        fd.append('mobile', document.getElementById('cw-mobile').value.trim());
        fd.append('house', document.getElementById('cw-house').value.trim());
        fd.append('area', document.getElementById('cw-area').value.trim());
        fd.append('city', document.getElementById('cw-city').value.trim());
        fd.append('district', document.getElementById('cw-district').value.trim());
        fd.append('state', document.getElementById('cw-state').value.trim());
        fd.append('pin_code', document.getElementById('cw-pin').value.trim());
        fd.append('purchase_date', document.getElementById('cw-purchase').value);
        fd.append('invoice_no', document.getElementById('cw-invoice').value.trim());
        fd.append('dealer_name', document.getElementById('cw-dealer').value.trim());
        fd.append('photo_product', document.getElementById('cw-p1').files[0]);
        fd.append('photo_serial', document.getElementById('cw-p2').files[0]);
        fd.append('photo_card', document.getElementById('cw-p3').files[0]);
        var d = await Api.post('/api/v1/care/warranty', fd);
        var w = d.warranty || d;
        ok.style.display = 'block';
        ok.innerHTML = '<b>Warranty registered by Customer Care.</b>' + (w.expiry_date ? ' Valid till <b>' + fmtDate(w.expiry_date) + '</b>.' : '');
      } catch (ex) { showError(err, ex); }
      setBusy(btn, false);
    });
  }
  async function careComplaint(user) {
    mountStaff(user, 'complaints', '<div class="topbar"><h1>Manual Complaint Entry</h1><span class="muted">Customer Care — same checks as the website</span></div><div class="card"><form id="cc2-form">' +
      '<div class="field"><label>Serial number</label><input type="text" id="cc2-serial" required style="text-transform:uppercase"></div>' +
      '<div class="form-row"><div class="field"><label>Customer name</label><input type="text" id="cc2-name" required></div>' +
      '<div class="field"><label>Mobile</label><input type="tel" id="cc2-mobile" required maxlength="10" inputmode="numeric"></div></div>' +
      '<div class="form-row"><div class="field"><label>House / Building</label><input type="text" id="cc2-house" required></div>' +
      '<div class="field"><label>Area / Locality</label><input type="text" id="cc2-area" required></div></div>' +
      '<div class="form-row cols-3"><div class="field"><label>City / Taluka</label><input type="text" id="cc2-city" required></div>' +
      '<div class="field"><label>District</label><input type="text" id="cc2-district" required></div>' +
      '<div class="field"><label>PIN code</label><input type="text" id="cc2-pin" required maxlength="6" inputmode="numeric"></div></div>' +
      '<div class="field"><label>State</label><input type="text" id="cc2-state" required value="Maharashtra"></div>' +
      '<div class="field"><label>Problem</label><select id="cc2-problem" required><option value="">— Select the problem —</option></select></div>' +
      '<div class="field"><label>Describe the problem (optional)</label><textarea id="cc2-text" rows="3"></textarea></div>' +
      '<div class="alert-box error" id="cc2-err" style="display:none"></div>' +
      '<div class="alert-box success" id="cc2-ok" style="display:none"></div>' +
      '<button class="btn" type="submit">Raise Complaint</button></form></div>');
    var form = document.getElementById('cc2-form'); bindValidation(form);
    Api.get('/api/v1/public/problems').then(function (d) {
      var list = Api.itemsOf(d).items;
      document.getElementById('cc2-problem').innerHTML = '<option value="">— Select the problem —</option>' + list.map(function (p) { return '<option value="' + p.id + '">' + esc(p.label) + '</option>'; }).join('');
    }).catch(function () {});
    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      var err = document.getElementById('cc2-err'); err.style.display = 'none';
      var ok = document.getElementById('cc2-ok'); ok.style.display = 'none';
      if (!validateForm(form)) { err.textContent = 'Please fix the highlighted fields.'; err.style.display = 'block'; return; }
      var btn = form.querySelector('button[type=submit]'); setBusy(btn, true);
      try {
        var d = await Api.post('/api/v1/care/complaint', {
          serial_no: document.getElementById('cc2-serial').value.trim().toUpperCase(),
          customer_name: document.getElementById('cc2-name').value.trim(),
          mobile: document.getElementById('cc2-mobile').value.trim(),
          house: document.getElementById('cc2-house').value.trim(),
          area: document.getElementById('cc2-area').value.trim(),
          city: document.getElementById('cc2-city').value.trim(),
          district: document.getElementById('cc2-district').value.trim(),
          state: document.getElementById('cc2-state').value.trim(),
          pin_code: document.getElementById('cc2-pin').value.trim(),
          problem_id: document.getElementById('cc2-problem').value || null,
          problem_text: document.getElementById('cc2-text').value.trim(),
          created_via: 'phone'
        });
        var c = d.complaint || d;
        ok.style.display = 'block';
        ok.innerHTML = '<b>Complaint registered by phone.</b> Complaint number: <b>' + esc(c.complaint_no || d.complaint_no || '') + '</b>.' +
          (c.centre_name || (c.centre && c.centre.name) ? ' Assigned centre: <b>' + esc(c.centre_name || c.centre.name) + '</b>.' : ' No centre mapped to this PIN yet — Owner will assign one.');
      } catch (ex) { showError(err, ex); }
      setBusy(btn, false);
    });
  }

  /* ---------------- boot ---------------- */
  route();
})();
