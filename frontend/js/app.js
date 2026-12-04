// LUMOVIR CRM — Complete Frontend Workspace & Public Portals
(function () {
  'use strict';
  var Api = window.LumovirApi;
  var appEl = document.getElementById('app');
  var modalRoot = document.getElementById('modal-root');
  var toastWrap = document.getElementById('toast-wrap');

  var STATE = {
    authStatus: null,
    contact: { care_mobile: '9876500000', email: 'info@lumovir.demo', office_address: 'Viman Nagar, Pune, Maharashtra' },
    dashFilters: { period: 'monthly', product_id: '', centre_id: '', district: '', date_from: '', date_to: '' },
    stockTab: 'centre',
    userTab: 'staff',
    inv: { productId: null, rangeId: null, modelId: null },
    centreDetailId: null
  };

  function esc(v) {
    if (v === null || v === undefined) return '';
    return String(v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtDate(s) {
    if (!s) return '—';
    try { return new Date(s).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }); }
    catch (e) { return String(s).slice(0, 10); }
  }
  function fmtDT(s) {
    if (!s) return '—';
    try { return new Date(s).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); }
    catch (e) { return String(s); }
  }
  function badge(text, cls) {
    return '<span class="badge ' + (cls || '') + '">' + esc(text) + '</span>';
  }
  function statusBadge(s) {
    var m = {
      active: 'green', registered: 'grey', centre_assigned: 'amber', technician_assigned: 'amber',
      in_progress: 'amber', service_completed: 'green', closed: 'green', cancelled: 'red',
      reopened: 'red', pending: 'amber', approved: 'amber', paid: 'green', requested: 'amber',
      dispatched: 'amber', received: 'green', confirmed: 'green', issued: 'green', rejected: 'red',
      discrepancy: 'red', expired: 'red', transferred: 'grey', failed: 'red', logged: 'grey',
      queued_in_app: 'grey', completed: 'navy', verified: 'green', open: 'red', resolved: 'green',
      inactive: 'grey'
    };
    return badge(String(s || '').replace(/_/g, ' '), m[s] || '');
  }
  function starsHtml(n) {
    var out = '';
    for (var i = 1; i <= 5; i++) out += '<span style="color:' + (i <= n ? '#F59E0B' : '#CBD5E1') + '">&#9733;</span>';
    return out;
  }

  function toast(msg, type) {
    while (toastWrap.children.length >= 2) {
      toastWrap.removeChild(toastWrap.firstChild);
    }
    var d = document.createElement('div');
    d.className = 'toast ' + (type || '');
    d.textContent = msg;
    toastWrap.appendChild(d);
    setTimeout(function () { if (d.parentNode) d.remove(); }, 3000);
  }
  function closeModal() { modalRoot.innerHTML = ''; }
  function openModal(title, bodyHtml, wide) {
    modalRoot.innerHTML =
      '<div class="modal-backdrop" role="dialog" aria-modal="true">' +
      '<div class="modal' + (wide ? ' wide' : '') + '">' +
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px">' +
      '<h2 style="margin:0">' + esc(title) + '</h2>' +
      '<button type="button" class="btn ghost small" id="m-close-x" aria-label="Close modal">Close</button></div>' +
      bodyHtml + '</div></div>';
    modalRoot.querySelector('.modal-backdrop').onclick = function (e) {
      if (e.target.classList.contains('modal-backdrop')) closeModal();
    };
    modalRoot.querySelector('#m-close-x').onclick = closeModal;
    return modalRoot.querySelector('.modal');
  }
  function showAlert(el, msg, type) {
    if (!el) return;
    el.innerHTML = '<div class="alert-box ' + (type || 'info') + '">' + esc(msg) + '</div>';
  }
  function validateForm(form) {
    var ok = true;
    form.querySelectorAll('[required]').forEach(function (inp) {
      var errEl = inp.parentElement.querySelector('.field-error');
      var valid = inp.type === 'file' ? inp.files && inp.files.length > 0 : String(inp.value || '').trim() !== '';
      if (!valid) {
        inp.classList.add('invalid');
        if (errEl) { errEl.textContent = errEl.dataset.msg || 'This field is required'; errEl.classList.add('show'); }
        ok = false;
      } else {
        inp.classList.remove('invalid');
        if (errEl) errEl.classList.remove('show');
      }
    });
    return ok;
  }

  function roleHome(role) {
    if (role === 'owner') return '#/app/dashboard';
    if (role === 'centre_admin') return '#/app/centre-dashboard';
    if (role === 'technician') return '#/app/tech-jobs';
    if (role === 'customer_care') return '#/app/care';
    return '#/';
  }

  function currentWorkspace() {
    var u = Api.getUser();
    if (!u || !u.role) {
      return { role: '', user_id: null, centre_id: null, mobile: null, name: '' };
    }
    return {
      role: u.role,
      user_id: u.id || null,
      user_code: u.user_code || null,
      email: u.email || null,
      centre_id: u.centre_id || null,
      centre_name: u.centre_name || null,
      mobile: u.mobile || null,
      name: u.name || u.email || ''
    };
  }

  async function fetchAuthStatus(force) {
    if (STATE.authStatus && !force) return STATE.authStatus;
    try {
      STATE.authStatus = await Api.get('/api/v1/auth/status');
    } catch (e) {
      STATE.authStatus = { auth_bypass: false, owner_claimed: true, auth_mode: 'password' };
    }
    return STATE.authStatus;
  }

  async function signOut(targetHash) {
    try {
      if (Api.getToken()) await Api.post('/api/v1/auth/logout');
    } catch (e) {}
    Api.clearSession();
    toast('Signed out securely', 'success');
    location.hash = targetHash || '#/staff-login';
    route();
  }

  function activeNavLink(hash) {
    return function (path) { return hash === path ? 'active' : ''; };
  }

  function downloadBlueprintPdf() {
    Api.download('/api/v1/public/crm-guide.pdf', null, 'LUMOVIR-CRM-System-Guide.pdf')
      .then(function () { toast('System Guide PDF downloaded', 'success'); })
      .catch(function (e) { toast(e.message, 'error'); });
  }

  // ---------- Public Shell (Strict 3-Zone Top Bar & Clean Institutional Footer) ----------
  function renderPublicShell(activeHash, title, innerHtml) {
    var a = activeNavLink(activeHash);
    var u = Api.getUser();
    var isStaff = u && u.role && u.role !== 'customer';
    appEl.innerHTML =
      '<header class="pub-header"><div class="pub-header-inner">' +
      '<a href="#/" class="brand-wordmark"><img src="assets/logo.svg" alt=""><span>LUMOVIR</span></a>' +
      '<nav class="pub-nav" aria-label="Primary">' +
      '<a href="#/" class="' + a('#/') + '">Home</a>' +
      '<a href="#/warranty" class="' + a('#/warranty') + '">Register Warranty</a>' +
      '<a href="#/complaint" class="' + a('#/complaint') + '">Raise Complaint</a>' +
      '<a href="#/track" class="' + a('#/track') + '">Track &amp; Warranty</a>' +
      '</nav>' +
      '<div class="pub-cta">' +
      '<a href="' + (isStaff ? roleHome(u.role) : '#/staff-login') + '" class="btn small">' + (isStaff ? 'Open CRM' : 'Staff Sign In') + '</a>' +
      '</div></div></header>' +
      '<main class="container" role="main">' + innerHtml + '</main>' +
      '<footer class="pub-footer"><div class="pub-footer-inner">' +
      '<div><b>LUMOVIR Home Appliances</b><br><span class="small">' + esc(STATE.contact.office_address || 'Pune, Maharashtra') + '</span></div>' +
      '<div class="small">Helpline: <b id="f-care">' + esc(STATE.contact.care_mobile || '9876500000') + '</b> · Support: <b id="f-email">' + esc(STATE.contact.email || 'info@lumovir.demo') + '</b></div>' +
      '<div class="footer-links">' +
      '<a href="#/warranty">Warranty Registration</a>' +
      '<a href="#/complaint">Raise Complaint</a>' +
      '<a href="#/track">Track Complaint &amp; Warranty</a>' +
      '<a href="#/staff-login">Staff Sign In</a>' +
      '</div></div></footer>';
  }

  // ---------- Staff Workspace Shell ----------
  function renderStaffShell(activeHash, pageTitle, innerHtml, topActionsHtml) {
    var ws = currentWorkspace();
    var role = ws.role || '';

    var links = [];
    if (role === 'owner') {
      links.push({ sec: 'Operations' });
      links.push({ h: '#/app/dashboard', t: 'Owner Dashboard' });
      links.push({ h: '#/app/complaints', t: 'Centre Resolution Tracker' });
      links.push({ h: '#/app/warranties', t: 'Warranties' });
      links.push({ h: '#/app/replacements', t: 'Replacements' });
      links.push({ sec: 'Inventory & Serials' });
      links.push({ h: '#/app/inventory', t: 'Inventory & Serials' });
      links.push({ sec: 'Network & Billing' });
      links.push({ h: '#/app/centres', t: 'Centres, PINs & Dealers' });
      links.push({ h: '#/app/users', t: 'Staff & Technicians' });
      links.push({ h: '#/app/payments', t: 'Centre Payments' });
      links.push({ h: '#/app/reports', t: 'Reports (12)' });
      links.push({ sec: 'Governance' });
      links.push({ h: '#/app/backups', t: 'Data Backups' });
      links.push({ h: '#/app/activity', t: 'Activity & Alerts' });
      links.push({ h: '#/app/settings', t: 'Settings & Notifications' });
    } else if (role === 'centre_admin') {
      links.push({ sec: 'Service Centre' });
      links.push({ h: '#/app/centre-dashboard', t: 'Centre Dashboard' });
      links.push({ h: '#/app/complaints', t: 'Assigned Complaints' });
      links.push({ h: '#/app/centre-techs', t: 'My Technicians' });
      links.push({ h: '#/app/stock', t: 'Centre Stock & Returns' });
      links.push({ h: '#/app/replacements', t: 'Replacement Requests' });
      links.push({ h: '#/app/payments', t: 'Payouts & Statements' });
    } else if (role === 'technician') {
      links.push({ sec: 'Field Engineer' });
      links.push({ h: '#/app/tech-jobs', t: 'My Field Dashboard' });
    } else if (role === 'customer_care') {
      links.push({ sec: 'Call & Support Desk' });
      links.push({ h: '#/app/care', t: 'Search & Call Desk' });
      links.push({ h: '#/app/complaints', t: 'Complaints Directory' });
      links.push({ h: '#/app/warranties', t: 'Warranty Lookup' });
    }

    var currentSec = 'Workspace';
    var runningSec = '';
    links.forEach(function (it) {
      if (it.sec) runningSec = it.sec;
      else if (it.h === activeHash && runningSec) currentSec = runningSec;
    });

    var navHtml = links.map(function (it) {
      if (it.sec) return '<div class="nav-section">' + esc(it.sec) + '</div>';
      return '<a href="' + it.h + '" class="' + (activeHash === it.h ? 'active' : '') + '">' + esc(it.t) + '</a>';
    }).join('');

    appEl.innerHTML =
      '<div class="staff">' +
      '<aside class="sidebar" aria-label="Workspace Navigation">' +
      '<a href="#/" class="brand"><img src="assets/logo.svg" alt=""><span>LUMOVIR<small>' + esc(role.replace(/_/g, ' ')) + '</small></span></a>' +
      '<nav>' + navHtml + '<div class="nav-section">Public Site</div><a href="#/">Public Homepage</a><a href="#/track">Track &amp; Warranty</a></nav>' +
      '<div class="user-box">' +
      '<b>' + esc(ws.name) + '</b>' +
      '<div class="small" style="color:#94A3B8">' + esc((ws.user_code ? ws.user_code + ' · ' : '') + (ws.centre_name || role.replace(/_/g, ' '))) + '</div>' +
      '<div class="small" style="color:#94A3B8;margin-bottom:8px;word-break:break-all">' + esc(ws.email || '') + '</div>' +
      '<button type="button" class="btn secondary small block" id="staff-logout-btn">Sign Out</button>' +
      '</div>' +
      '</aside>' +
      '<main class="main">' +
      '<div class="topbar"><div><div class="topbar-crumb">' + esc(currentSec) + ' / ' + esc(pageTitle) + '</div><h1>' + esc(pageTitle) + '</h1></div><span class="spacer"></span>' +
      (topActionsHtml || '') +
      '</div>' +
      '<div id="main-body">' + innerHtml + '</div>' +
      '</main></div>';

    var logoutBtn = document.getElementById('staff-logout-btn');
    if (logoutBtn) logoutBtn.onclick = function () { signOut('#/staff-login'); };
  }

  // ---------- 1. PUBLIC ENTERPRISE CRM HOMEPAGE ----------
  async function renderHome() {
    var u = Api.getUser();
    var isStaff = u && u.role && u.role !== 'customer';
    renderPublicShell('#/', 'Home',
      '<section class="crm-hero">' +
      '<div class="crm-hero-copy">' +
      '<div class="crm-kicker">Enterprise Warranty &amp; After-Sales Service Platform</div>' +
      '<h1>Warranty, Dispatch &amp; Spare-Part Operations CRM</h1>' +
      '<p>Manage OEM serial batches, 3-photo warranty registration, PIN-routed SLA complaint dispatch, closed-loop technician spare inventory, and role-isolated operational workspaces in one synchronized system.</p>' +
      '<div class="hero-actions">' +
      '<a href="' + (isStaff ? roleHome(u.role) : '#/staff-login') + '" class="btn">' + (isStaff ? 'Open My CRM Workspace' : 'Staff Operations Sign In') + '</a>' +
      '<a href="#/track" class="btn secondary">Track Complaint &amp; Warranty</a>' +
      '<button type="button" class="btn ghost" id="home-guide-btn">System Blueprint PDF</button>' +
      '</div>' +
      '<div class="hero-meta-line">' +
      '<span><strong>8</strong> Appliance Categories</span>' +
      '<span aria-hidden="true">·</span>' +
      '<span><strong>72h / 96h</strong> PIN-Routed SLAs</span>' +
      '<span aria-hidden="true">·</span>' +
      '<span><strong>4</strong> Role Dashboards</span>' +
      '<span aria-hidden="true">·</span>' +
      '<span><strong>12</strong> Audit &amp; Payout Reports</span>' +
      '</div>' +
      '</div>' +
      '<aside class="crm-console-preview" aria-label="Operations Architecture Overview">' +
      '<div class="preview-head"><strong>Service Operations Architecture</strong><span>Synchronized Across Roles</span></div>' +
      '<div class="preview-rows">' +
      '<div class="preview-row"><div><div class="pr-title">Product &amp; Serial Batch Registry</div><div class="pr-sub">Product &rsaquo; Range &rsaquo; Model drill-down &amp; atomic OEM batches</div></div><div class="pr-val">6-digit seq</div></div>' +
      '<div class="preview-row"><div><div class="pr-title">PIN-Based Auto-Assignment</div><div class="pr-sub">Automatic branch routing, SLA clocks &amp; manual queue sync</div></div><div class="pr-val">72h / 96h</div></div>' +
      '<div class="preview-row"><div><div class="pr-title">Closed-Loop Spare Ledger</div><div class="pr-sub">Warehouse &rarr; Centre &rarr; Technician &rarr; Defective return</div></div><div class="pr-val">Good / Def</div></div>' +
      '<div class="preview-row"><div><div class="pr-title">Happy Code &amp; Payout Settlement</div><div class="pr-sub">SMS/WhatsApp 6-digit closure triggers branch payout &amp; A/B/C rating</div></div><div class="pr-val">Rs.180 / 300</div></div>' +
      '</div>' +
      '<div class="preview-foot"><span>Unified Self-Service Lookup · Complaints &amp; Certificates</span><a href="#/track?tab=warranty" class="btn small amber">Check Warranty Status</a></div>' +
      '</aside>' +
      '</section>' +
      '<div class="section-header"><h2>Customer &amp; Operations Access</h2><span>Direct workflows for warranty intake, complaints, live tracking, and staff workspaces</span></div>' +
      '<section class="grid cols-4 mb">' +
      '<div class="hub-card"><div class="hub-kicker">Customer Intake</div><h3>Register Product Warranty</h3><p>Validate serial authenticity, record dealer location &amp; purchase date, attach 3 proofs, and download your QR certificate PDF.</p><div class="hub-card-actions"><a href="#/warranty" class="btn small secondary">Open Warranty Form</a></div></div>' +
      '<div class="hub-card"><div class="hub-kicker">Service Intake</div><h3>Raise a Service Complaint</h3><p>Supports registered units and valid unregistered serials with dealer proof, fault media attachments, and automatic PIN routing.</p><div class="hub-card-actions"><a href="#/complaint" class="btn small secondary">Raise Complaint</a></div></div>' +
      '<div class="hub-card"><div class="hub-kicker">Unified Lookup</div><h3>Track Complaint &amp; Warranty</h3><p>Inspect live repair milestones by complaint number or look up active warranty coverage, motor/electrical terms, and PDF certificate.</p><div class="hub-card-actions"><a href="#/track" class="btn small secondary">Track Complaint</a><a href="#/track?tab=warranty" class="btn small ghost">Check Warranty</a></div></div>' +
      '<div class="hub-card"><div class="hub-kicker">Role Workspaces</div><h3>Staff CRM Operations</h3><p>Sign in with your assigned User ID or Email and Password to open Owner, Centre Manager, Technician, or Customer Care dashboards.</p><div class="hub-card-actions"><a href="#/staff-login" class="btn small">Staff Sign In</a></div></div>' +
      '</section>' +
      '<div class="section-header"><h2>End-to-End Service Workflow</h2><span>Synchronized from intake to verified payout</span></div>' +
      '<section class="lifecycle-grid">' +
      '<div class="lifecycle-item"><div class="lc-title">01. PIN Auto-Routing</div><p class="lc-desc">Incoming complaints resolve by customer PIN to the mapped Service Centre with local or outside SLA timers.</p></div>' +
      '<div class="lifecycle-item"><div class="lc-title">02. Technician Dispatch</div><p class="lc-desc">Centre managers assign field technicians, track active workload, and issue spare parts directly to engineers.</p></div>' +
      '<div class="lifecycle-item"><div class="lc-title">03. Report &amp; Parts Sync</div><p class="lc-desc">Service reports deduct technician/branch parts cleanly, log defective returns, and issue a 6-digit Happy Code.</p></div>' +
      '<div class="lifecycle-item"><div class="lc-title">04. Closure &amp; Settlement</div><p class="lc-desc">Happy Code verification closes the ticket, generates the centre payout record, and updates monthly ratings.</p></div>' +
      '</section>'
    );
    document.getElementById('home-guide-btn').onclick = downloadBlueprintPdf;
  }

  // ---------- 1B. DIRECT ROLE + CREDENTIALS STAFF SIGN IN (Password Authentication) ----------
  async function renderStaffLogin() {
    await fetchAuthStatus(true);
    var existing = Api.getUser();
    if (existing && existing.role && existing.role !== 'customer') {
      location.hash = roleHome(existing.role);
      return;
    }

    var roleDefs = [
      { id: 'owner', title: 'Owner / Super Admin', sub: 'Full platform & warehouse control', hint: 'LUM-OWN-001 or owner email', scope: 'Product/model catalog, serial batches, centres, PIN routing, spare dispatch, payouts, replacements, reports & backups.' },
      { id: 'centre_admin', title: 'Service Centre Manager', sub: 'Branch dispatch, team & stock', hint: 'LUM-SC-001 or centre email', scope: 'Branch complaints, PIN coverage, technician assignment, spare requests, defective returns & payout statements.' },
      { id: 'technician', title: 'Field Technician', sub: 'Assigned visits & Happy Code', hint: 'LUM-TECH-001 or technician email', scope: 'Personal assigned jobs, SLA timers, held spare consumption, defective handbacks, service reports & Happy Code closure.' },
      { id: 'customer_care', title: 'Customer Care Desk', sub: 'Call search & phone intake', hint: 'LUM-CARE-001 or care email', scope: 'Cross-customer serial/mobile/complaint lookup, phone warranty & complaint registration, and SLA delay notes.' }
    ];
    var selectedRole = 'owner';

    renderPublicShell('#/staff-login', 'Staff Sign In',
      '<div class="login-wrap">' +
      '<div class="login-split">' +
      '<div class="card" id="login-card" style="margin-bottom:0">' +
      '<div class="crm-kicker">Direct Workspace Authentication</div>' +
      '<h2>Staff Operations Sign In</h2>' +
      '<p class="small muted">Select your assigned role, enter your User ID or Email ID and Password, and launch your workspace directly.</p>' +
      '<div class="role-tabs" role="tablist" aria-label="Select Role">' +
      roleDefs.map(function (r) {
        return '<button type="button" class="role-tab' + (r.id === selectedRole ? ' active' : '') + '" data-rpick="' + r.id + '" role="tab" aria-selected="' + (r.id === selectedRole ? 'true' : 'false') + '">' +
          '<div class="rt-title">' + esc(r.title) + '</div><div class="rt-sub">' + esc(r.sub) + '</div></button>';
      }).join('') +
      '</div>' +
      '<div id="sl-msg"></div>' +
      '<form id="sl-form" novalidate>' +
      '<div class="field"><label for="sl-id">User ID, Email ID, or Mobile *</label>' +
      '<input id="sl-id" type="text" autocomplete="username" required placeholder="LUM-OWN-001 or owner@lumovir.demo"><div class="field-error"></div></div>' +
      '<div class="field"><label for="sl-pw">Password *</label>' +
      '<div class="pw-wrap"><input id="sl-pw" type="password" autocomplete="current-password" required placeholder="Enter assigned password">' +
      '<button type="button" class="pw-toggle" id="sl-pw-tog">Show</button></div><div class="field-error"></div></div>' +
      '<button type="submit" class="btn block" id="sl-submit">Sign In to Owner / Super Admin</button>' +
      '</form>' +
      '</div>' +
      '<aside class="auth-scope-panel" aria-label="Role Access Scope">' +
      '<div>' +
      '<div class="crm-kicker" style="color:#93C5FD;margin-bottom:6px">Role-Based Access Control</div>' +
      '<h3>Synchronized CRM Permissions</h3>' +
      '<p class="small" style="color:#CBD5E1">Every sign-in issues a role-scoped session token ensuring strict isolation across Owner, Branch Managers, Field Technicians, and Customer Care.</p>' +
      '<div class="scope-list">' +
      roleDefs.map(function (r) {
        return '<div class="scope-item' + (r.id === selectedRole ? ' selected' : '') + '" data-rscope="' + r.id + '">' +
          '<div class="sc-head">' + esc(r.title) + '</div>' +
          '<div class="sc-desc">' + esc(r.scope) + '</div></div>';
      }).join('') +
      '</div></div>' +
      '<div class="scope-foot">Credentials are provisioned and reset by the Owner under <b>Staff &amp; Technicians</b> or inside each Service Centre.</div>' +
      '</aside>' +
      '</div></div>'
    );

    function syncRoleSelection(nextRole) {
      selectedRole = nextRole;
      var def = roleDefs.find(function (r) { return r.id === nextRole; }) || roleDefs[0];
      document.querySelectorAll('[data-rpick]').forEach(function (btn) {
        var on = btn.dataset.rpick === nextRole;
        btn.classList.toggle('active', on);
        btn.setAttribute('aria-selected', on ? 'true' : 'false');
      });
      document.querySelectorAll('[data-rscope]').forEach(function (box) {
        box.classList.toggle('selected', box.dataset.rscope === nextRole);
      });
      var idInp = document.getElementById('sl-id');
      if (idInp) idInp.placeholder = def.hint;
      var subBtn = document.getElementById('sl-submit');
      if (subBtn) subBtn.textContent = 'Sign In to ' + def.title;
      var msg = document.getElementById('sl-msg');
      if (msg) msg.innerHTML = '';
    }

    document.querySelectorAll('[data-rpick]').forEach(function (btn) {
      btn.onclick = function () { syncRoleSelection(btn.dataset.rpick); };
    });

    var pwTog = document.getElementById('sl-pw-tog');
    if (pwTog) {
      pwTog.onclick = function () {
        var inp = document.getElementById('sl-pw');
        if (!inp) return;
        var show = inp.type === 'password';
        inp.type = show ? 'text' : 'password';
        pwTog.textContent = show ? 'Hide' : 'Show';
      };
    }

    var form = document.getElementById('sl-form');
    form.onsubmit = async function (e) {
      e.preventDefault();
      if (!validateForm(form)) return;
      var msg = document.getElementById('sl-msg');
      var btn = document.getElementById('sl-submit');
      msg.innerHTML = '';
      btn.disabled = true;
      btn.textContent = 'Signing in…';
      try {
        var res = await Api.post('/api/v1/auth/staff/login', {
          expected_role: selectedRole,
          identifier: document.getElementById('sl-id').value.trim(),
          password: document.getElementById('sl-pw').value
        });
        Api.setSession(res.access_token, res.user);
        toast('Welcome back, ' + res.user.name + '!', 'success');
        location.hash = roleHome(res.user.role);
      } catch (err) {
        showAlert(msg, err.message || 'Sign in failed.', 'error');
        var def = roleDefs.find(function (r) { return r.id === selectedRole; });
        btn.disabled = false;
        btn.textContent = 'Sign In to ' + (def ? def.title : 'Workspace');
      }
    };
  }

  // ---------- 2. WARRANTY REGISTRATION ----------
  async function renderWarrantyForm(params) {
    params = params || {};
    var u = Api.getUser();
    var isCareChannel = u && (u.role === 'customer_care' || u.role === 'owner') && params.channel === 'phone';
    renderPublicShell('#/warranty', 'Register Warranty',
      '<div class="container narrow" style="padding:0"><div class="card">' +
      (isCareChannel ? '<div class="callout" style="margin-top:0;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px"><span>Logging via <b>Customer Care Phone Channel</b> (' + esc(u.name) + ')</span><a href="#/app/care" class="btn small secondary">Back to Care Desk</a></div>' : '') +
      '<h2>Product Warranty Registration</h2>' +
      '<p class="small muted">Enter serial number (example unregistered serial: <code class="mono">LUM-PR-BCF-261116-0005</code> or <code class="mono">LUM-PR-MCF-261118-0003</code>) to calculate product-specific warranty coverage and issue your QR PDF certificate.</p>' +
      '<div id="w-msg"></div>' +
      '<form id="w-form" novalidate>' +
      '<fieldset><legend>1. Product Serial Check</legend>' +
      '<div class="form-row"><div class="field"><label for="w-serial">Serial Number *</label>' +
      '<input id="w-serial" name="serial" type="text" required placeholder="LUM-PR-BCF-261116-0005"><div class="field-error"></div></div>' +
      '<div class="field" style="display:flex;align-items:flex-end"><button type="button" class="btn secondary" id="w-check">Verify Serial</button></div></div>' +
      '<div id="w-serial-info"></div></fieldset>' +
      '<fieldset><legend>2. Purchase &amp; Dealer Details</legend>' +
      '<div class="form-row"><div class="field"><label for="w-date">Purchase Date *</label><input id="w-date" name="purchase_date" type="date" required><div class="field-error"></div></div>' +
      '<div class="field"><label for="w-inv">Invoice No</label><input id="w-inv" name="invoice_no" type="text" placeholder="INV-1042"></div></div>' +
      '<div class="form-row"><div class="field"><label for="w-dealer">Dealer / Shop Name *</label><input id="w-dealer" name="dealer_name" type="text" required list="dealer-list" placeholder="e.g. Patil Electronics"><datalist id="dealer-list"></datalist><div class="field-error"></div></div>' +
      '<div class="field"><label for="w-dloc">Dealer Location (City) *</label><input id="w-dloc" name="dealer_location" type="text" required placeholder="e.g. Ahilyanagar"><div class="field-error"></div></div></div>' +
      '</fieldset>' +
      '<fieldset><legend>3. Customer Contact &amp; Address</legend>' +
      '<div class="form-row"><div class="field"><label for="w-name">Full Name *</label><input id="w-name" name="customer_name" type="text" required><div class="field-error"></div></div>' +
      '<div class="field"><label for="w-mob">Mobile Number *</label><input id="w-mob" name="mobile" type="tel" required placeholder="9876500010"><div class="field-error"></div></div></div>' +
      '<div class="form-row cols-3"><div class="field"><label for="w-city">City *</label><input id="w-city" name="city" type="text" required><div class="field-error"></div></div>' +
      '<div class="field"><label for="w-dist">District</label><input id="w-dist" name="district" type="text"></div>' +
      '<div class="field"><label for="w-pin">PIN Code *</label><input id="w-pin" name="pin_code" type="text" required placeholder="414001"><div class="field-error"></div></div></div>' +
      '<div class="field"><label for="w-house">House / Street Address</label><input id="w-house" name="house" type="text"></div>' +
      '</fieldset>' +
      '<fieldset><legend>4. Three Compulsory Proof Photos</legend>' +
      '<div class="form-row cols-3">' +
      '<div class="field file-box"><label for="w-p1">Product Photo *</label><input id="w-p1" name="photo_product" type="file" accept="image/*" required><div class="field-error"></div></div>' +
      '<div class="field file-box"><label for="w-p2">Serial Label Photo *</label><input id="w-p2" name="photo_serial" type="file" accept="image/*" required><div class="field-error"></div></div>' +
      '<div class="field file-box"><label for="w-p3">Warranty Card / Invoice *</label><input id="w-p3" name="photo_card" type="file" accept="image/*" required><div class="field-error"></div></div>' +
      '</div></fieldset>' +
      '<button type="submit" class="btn block" id="w-submit">Complete Warranty Registration</button>' +
      '</form></div></div>'
    );

    Api.get('/api/v1/public/dealers/search', { q: '' }).then(function (d) {
      var dl = document.getElementById('dealer-list');
      if (dl) dl.innerHTML = Api.itemsOf(d).items.map(function (x) { return '<option value="' + esc(x.name) + '">'; }).join('');
    }).catch(function () {});

    document.getElementById('w-check').onclick = async function () {
      var sn = document.getElementById('w-serial').value.trim();
      var info = document.getElementById('w-serial-info');
      if (!sn) { showAlert(info, 'Please enter a serial number', 'error'); return; }
      try {
        var r = await Api.get('/api/v1/public/serial/check', { serial: sn });
        if (r.registered) showAlert(info, r.product_name + ' (' + r.model_name + ') is already registered under warranty.', 'info');
        else showAlert(info, 'Valid unregistered unit: ' + r.product_name + ' — ' + r.model_name + '. Ready for registration.', 'success');
      } catch (e) { showAlert(info, e.message, 'error'); }
    };

    var form = document.getElementById('w-form');
    form.onsubmit = async function (ev) {
      ev.preventDefault();
      var msg = document.getElementById('w-msg');
      if (!validateForm(form)) { showAlert(msg, 'Please fill all required fields and attach all 3 photos.', 'error'); return; }
      var btn = document.getElementById('w-submit');
      btn.disabled = true; btn.textContent = 'Registering…';
      try {
        var fd = new FormData(form);
        var endpoint = isCareChannel ? '/api/v1/care/warranty' : '/api/v1/public/warranty/register';
        var res = await Api.post(endpoint, fd);
        var certUrl = Api.base() + '/api/v1/public/warranty/certificate/' + encodeURIComponent(res.serial_no) + '.pdf';
        msg.innerHTML = '<div class="alert-box success"><b>Warranty Registered!</b> Serial <code class="mono">' + esc(res.serial_no) + '</code> active until <b>' + esc(res.warranty.expiry_date) + '</b>.<div class="mt" style="display:flex;gap:8px;flex-wrap:wrap"><a class="btn small" href="' + certUrl + '" target="_blank">Download Certificate PDF</a> <a class="btn small secondary" href="#/track?tab=warranty&serial=' + encodeURIComponent(res.serial_no) + '">Check Warranty Status</a></div></div>';
        toast('Warranty registered successfully', 'success');
      } catch (e) {
        showAlert(msg, e.message, 'error');
      } finally { btn.disabled = false; btn.textContent = 'Complete Warranty Registration'; }
    };
  }

  // ---------- 3. COMPLAINT REGISTRATION (Website & Customer Care Phone Channel) ----------
  async function renderComplaintForm(params) {
    params = params || {};
    var u = Api.getUser();
    var isCareChannel = u && (u.role === 'customer_care' || u.role === 'owner') && params.channel === 'phone';
    renderPublicShell('#/complaint', 'Raise Complaint',
      '<div class="container narrow" style="padding:0"><div class="card">' +
      (isCareChannel ? '<div class="callout" style="margin-top:0;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px"><span>Logging complaint via <b>Customer Care Phone Channel</b> (' + esc(u.name) + ')</span><a href="#/app/care" class="btn small secondary">Back to Care Desk</a></div>' : '') +
      '<h2>Raise a Service Complaint</h2>' +
      '<p class="small muted">Check your serial number first. Already registered warranties auto-fill customer details; unregistered valid serials can also file a complaint by supplying Dealer Name, Dealer Location, and Purchase Date.</p>' +
      '<div id="c-msg"></div>' +
      '<form id="c-form" novalidate>' +
      '<fieldset><legend>1. Verify Serial Number</legend>' +
      '<div class="form-row"><div class="field"><label for="c-serial">Serial Number *</label><input id="c-serial" name="serial_no" type="text" required placeholder="LUM-PR-BCF-261116-0001"><div class="field-error"></div></div>' +
      '<div class="field" style="display:flex;align-items:flex-end"><button type="button" class="btn secondary" id="c-check">Check Serial</button></div></div>' +
      '<div id="c-serial-info"></div>' +
      '<div id="c-unreg-fields" style="display:none;margin-top:12px;padding:12px;background:#FFFBEB;border:1px solid #FDE68A;border-radius:8px">' +
      '<b class="small" style="display:block;margin-bottom:8px;color:#92400E">Unregistered Valid Serial — Supply Purchase Details for Warranty Verification</b>' +
      '<div class="form-row cols-3">' +
      '<div class="field"><label for="c-dname">Dealer Name *</label><input id="c-dname" name="dealer_name" type="text"></div>' +
      '<div class="field"><label for="c-dloc">Dealer Location *</label><input id="c-dloc" name="dealer_location" type="text"></div>' +
      '<div class="field"><label for="c-pdate">Purchase Date *</label><input id="c-pdate" name="purchase_date" type="date"></div>' +
      '</div></div></fieldset>' +
      '<fieldset><legend>2. Fault Details &amp; Media Proof</legend>' +
      '<div class="form-row"><div class="field"><label for="c-prob">Select Problem</label><select id="c-prob" name="problem_id"><option value="">— Select reported problem —</option></select></div>' +
      '<div class="field"><label for="c-media">Photo or Short Video (optional)</label><input id="c-media" name="media" type="file" accept="image/*,video/*" multiple></div></div>' +
      '<div class="field"><label for="c-ptext">Describe Fault *</label><textarea id="c-ptext" name="problem_text" rows="2" required placeholder="e.g. Fan humming loudly or not rotating"></textarea><div class="field-error"></div></div>' +
      '</fieldset>' +
      '<fieldset><legend>3. Service Visit Location</legend>' +
      '<div class="form-row"><div class="field"><label for="c-name">Customer Name *</label><input id="c-name" name="customer_name" type="text" required><div class="field-error"></div></div>' +
      '<div class="field"><label for="c-mob">Registered Mobile *</label><input id="c-mob" name="mobile" type="tel" required><div class="field-error"></div></div></div>' +
      '<div class="form-row cols-3"><div class="field"><label for="c-city">City *</label><input id="c-city" name="city" type="text" required><div class="field-error"></div></div>' +
      '<div class="field"><label for="c-dist">District</label><input id="c-dist" name="district" type="text"></div>' +
      '<div class="field"><label for="c-pin">PIN Code *</label><input id="c-pin" name="pin_code" type="text" required placeholder="414001"><div class="field-error"></div></div></div>' +
      '<div class="field"><label for="c-house">House / Street / Landmark</label><input id="c-house" name="house" type="text"></div>' +
      '</fieldset>' +
      '<button type="submit" class="btn block" id="c-submit">' + (isCareChannel ? 'Log Phone Complaint' : 'Submit Complaint') + '</button>' +
      '</form></div></div>'
    );

    async function loadProblems(pid) {
      var res = await Api.get('/api/v1/public/problems', pid ? { product_id: pid } : null);
      var sel = document.getElementById('c-prob');
      sel.innerHTML = '<option value="">— Select reported problem —</option>' +
        Api.itemsOf(res).items.map(function (p) { return '<option value="' + p.id + '">' + esc(p.label) + '</option>'; }).join('');
    }
    loadProblems(null);

    document.getElementById('c-check').onclick = async function () {
      var sn = document.getElementById('c-serial').value.trim();
      var info = document.getElementById('c-serial-info');
      var unregBox = document.getElementById('c-unreg-fields');
      if (!sn) { showAlert(info, 'Enter serial number', 'error'); return; }
      try {
        var r = await Api.get('/api/v1/public/serial/check', { serial: sn });
        if (r.product_id) loadProblems(r.product_id);
        if (r.registered && r.warranty) {
          unregBox.style.display = 'none';
          document.getElementById('c-name').value = r.warranty.customer_name || '';
          document.getElementById('c-mob').value = r.warranty.customer_mobile || '';
          document.getElementById('c-city').value = r.warranty.city || '';
          document.getElementById('c-dist').value = r.warranty.district || '';
          document.getElementById('c-pin').value = r.warranty.pin_code || '';
          document.getElementById('c-house').value = r.warranty.house || '';
          showAlert(info, r.product_name + ' (' + r.model_name + ') — Warranty active until ' + r.warranty.expiry_date, 'success');
        } else {
          unregBox.style.display = 'block';
          showAlert(info, r.product_name + ' is valid but unregistered. Fill Dealer Name, Dealer Location & Purchase Date below to proceed.', 'info');
        }
      } catch (e) { showAlert(info, e.message, 'error'); }
    };

    var form = document.getElementById('c-form');
    form.onsubmit = async function (ev) {
      ev.preventDefault();
      var msg = document.getElementById('c-msg');
      if (!validateForm(form)) { showAlert(msg, 'Complete all required fields.', 'error'); return; }
      var btn = document.getElementById('c-submit');
      btn.disabled = true; btn.textContent = 'Submitting…';
      try {
        var fd = new FormData(form);
        var endpoint = isCareChannel ? '/api/v1/care/complaint' : '/api/v1/public/complaint/register';
        var res = await Api.post(endpoint, fd);
        msg.innerHTML = '<div class="alert-box success"><b>Complaint Registered: <span class="mono">' + esc(res.complaint_no) + '</span></b><br>' +
          (res.centre_name ? 'Assigned automatically to <b>' + esc(res.centre_name) + '</b>.' : 'Placed in Owner assignment queue (PIN outside mapped list).') +
          '<div class="mt" style="display:flex;gap:8px;flex-wrap:wrap"><a class="btn small" href="#/track?no=' + encodeURIComponent(res.complaint_no) + '">Track Live Status</a>' +
          (isCareChannel ? '<a class="btn small secondary" href="#/app/care">Return to Care Desk</a>' : '') + '</div></div>';
        toast('Complaint ' + res.complaint_no + ' registered', 'success');
      } catch (e) {
        showAlert(msg, e.message, 'error');
      } finally { btn.disabled = false; btn.textContent = isCareChannel ? 'Log Phone Complaint' : 'Submit Complaint'; }
    };
  }

  // ---------- 4. UNIFIED TRACK COMPLAINT & WARRANTY ----------
  async function renderTrack(params) {
    params = params || {};
    var activeTab = params.tab === 'warranty' || (params.serial && !params.no) ? 'warranty' : 'complaint';

    renderPublicShell('#/track', 'Track Complaint & Warranty',
      '<div class="container narrow" style="padding:0"><div class="card">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;margin-bottom:16px">' +
      '<div><h2 style="margin:0">Track Complaint &amp; Warranty Status</h2>' +
      '<p class="small muted mb-0">Inspect live complaint repair progress or check active warranty coverage &amp; PDF certificate.</p></div>' +
      '<div class="seg-control" role="tablist" aria-label="Tracking Mode">' +
      '<button type="button" class="' + (activeTab === 'complaint' ? 'active' : '') + '" data-tk-tab="complaint" role="tab" aria-selected="' + (activeTab === 'complaint' ? 'true' : 'false') + '">Complaint Status</button>' +
      '<button type="button" class="' + (activeTab === 'warranty' ? 'active' : '') + '" data-tk-tab="warranty" role="tab" aria-selected="' + (activeTab === 'warranty' ? 'true' : 'false') + '">Warranty Status</button>' +
      '</div></div>' +
      '<div id="tk-comp-pane" style="' + (activeTab === 'complaint' ? '' : 'display:none') + '">' +
      '<div class="form-row"><div class="field"><label for="t-no">Complaint Number *</label><input id="t-no" type="text" value="' + esc(params.no || 'LUM-CMP-2027-00148') + '" placeholder="LUM-CMP-2027-00148"></div>' +
      '<div class="field"><label for="t-mob">Mobile (optional verification)</label><input id="t-mob" type="tel" value="' + esc(params.mobile || '') + '" placeholder="9876500013"></div></div>' +
      '<button type="button" class="btn" id="t-btn">Check Complaint Status</button>' +
      '<div id="t-out" class="mt"></div>' +
      '</div>' +
      '<div id="tk-warr-pane" style="' + (activeTab === 'warranty' ? '' : 'display:none') + '">' +
      '<div class="form-row"><div class="field"><label for="tw-sn">Serial Number *</label><input id="tw-sn" type="text" value="' + esc(params.serial || 'LUM-PR-BCF-261116-0001') + '" placeholder="LUM-PR-BCF-261116-0001"></div>' +
      '<div class="field"><label for="tw-mob">Customer Mobile (optional verification)</label><input id="tw-mob" type="tel" value="' + esc(params.mobile || '') + '" placeholder="9876500010"></div></div>' +
      '<button type="button" class="btn" id="tw-btn">Check Warranty Status</button>' +
      '<div id="tw-out" class="mt"></div>' +
      '</div>' +
      '</div></div>'
    );

    function switchTab(tab) {
      activeTab = tab;
      document.querySelectorAll('[data-tk-tab]').forEach(function (btn) {
        var on = btn.dataset.tkTab === tab;
        btn.classList.toggle('active', on);
        btn.setAttribute('aria-selected', on ? 'true' : 'false');
      });
      document.getElementById('tk-comp-pane').style.display = tab === 'complaint' ? '' : 'none';
      document.getElementById('tk-warr-pane').style.display = tab === 'warranty' ? '' : 'none';
    }

    document.querySelectorAll('[data-tk-tab]').forEach(function (btn) {
      btn.onclick = function () { switchTab(btn.dataset.tkTab); };
    });

    async function runTrackComplaint() {
      var out = document.getElementById('t-out');
      try {
        var c = await Api.get('/api/v1/public/complaint/track', {
          complaint_no: document.getElementById('t-no').value.trim(),
          mobile: document.getElementById('t-mob').value.trim()
        });
        var steps = (c.events || []).map(function (ev, i) {
          var cls = i === c.events.length - 1 && c.status !== 'closed' ? 'current' : 'done';
          return '<li class="' + cls + '"><div class="t-title">' + esc(ev.step) + '</div><div class="t-date">' + esc(fmtDT(ev.created_at)) + ' · ' + esc(ev.note || '') + '</div></li>';
        }).join('');
        out.innerHTML = '<div style="border:1px solid var(--line);border-radius:8px;padding:16px;background:#FFFFFF">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">' +
          '<h3 style="margin:0" class="mono">' + esc(c.complaint_no) + '</h3>' + statusBadge(c.status) + '</div>' +
          '<dl class="kv mt">' +
          '<dt>Product / Serial</dt><dd>' + esc((c.product_name || '—') + ' — ' + (c.model_name || '—')) + ' (<span class="mono">' + esc(c.serial_no) + '</span>)</dd>' +
          '<dt>Service Centre</dt><dd>' + esc(c.centre_name || 'Pending Owner Assignment') + (c.centre_mobile ? ' · ' + esc(c.centre_mobile) : '') + '</dd>' +
          '<dt>Technician</dt><dd>' + esc(c.technician_name || 'Not assigned yet') + (c.technician_mobile ? ' · ' + esc(c.technician_mobile) : '') + '</dd>' +
          '<dt>SLA Deadline</dt><dd>' + esc(fmtDT(c.sla_deadline)) + (c.sla_overdue ? ' ' + badge('Overdue', 'red') : '') + '</dd>' +
          (c.service_report ? '<dt>Service Report</dt><dd>' + esc(c.service_report.problem_found + ' · ' + c.service_report.work_done) + '</dd>' : '') +
          '</dl>' +
          '<h4 class="mt">Progress Timeline</h4><ul class="timeline mt">' + steps + '</ul></div>';
      } catch (e) { showAlert(out, e.message, 'error'); }
    }

    async function runTrackWarranty() {
      var out = document.getElementById('tw-out');
      try {
        var r = await Api.get('/api/v1/public/warranty/verify', {
          serial: document.getElementById('tw-sn').value.trim(),
          mobile: document.getElementById('tw-mob').value.trim()
        });
        var certUrl = Api.base() + '/api/v1/public/warranty/certificate/' + encodeURIComponent(r.serial_no) + '.pdf';
        out.innerHTML = '<div class="alert-box ' + (r.valid ? 'success' : 'error') + '"><b>' + (r.valid ? 'Warranty Active &amp; Coverage Valid' : 'Warranty Expired or Inactive') + '</b></div>' +
          '<div style="border:1px solid var(--line);border-radius:8px;padding:16px;background:#FFFFFF">' +
          '<dl class="kv">' +
          '<dt>Serial Number</dt><dd class="mono strong">' + esc(r.serial_no) + '</dd>' +
          '<dt>Product / Model</dt><dd>' + esc(((r.product && r.product.name) || '—') + ' — ' + ((r.model && r.model.name) || '—')) + '</dd>' +
          '<dt>Registered Owner</dt><dd>' + esc(r.customer_name || '—') + '</dd>' +
          '<dt>Purchase Date</dt><dd>' + esc(r.warranty.purchase_date || '—') + (r.warranty.invoice_no ? ' · Invoice ' + esc(r.warranty.invoice_no) : '') + '</dd>' +
          '<dt>Standard Expiry</dt><dd><b>' + esc(r.warranty.expiry_date || '—') + '</b></dd>' +
          '<dt>Motor / Electrical</dt><dd>' + esc((r.warranty.motor_expiry_date || '—') + ' / ' + (r.warranty.electrical_expiry_date || '—')) + '</dd>' +
          '<dt>Manual Review</dt><dd>' + (r.warranty.manual_verified ? badge('Verified by Owner', 'green') : badge('Auto-Registered', 'grey')) + '</dd>' +
          '</dl><div class="mt"><a class="btn small" href="' + certUrl + '" target="_blank">Download Official PDF Certificate</a></div></div>';
      } catch (e) { showAlert(out, e.message, 'error'); }
    }

    document.getElementById('t-btn').onclick = runTrackComplaint;
    document.getElementById('tw-btn').onclick = runTrackWarranty;
    if (params.no) runTrackComplaint();
    if (params.serial) runTrackWarranty();
  }

  // ---------- 7. OWNER DASHBOARD (Real Filters + Inline SVG Charts + 4-Pillar Ratings + Clickable Alerts) ----------
  async function renderOwnerDashboard() {
    renderStaffShell('#/app/dashboard', 'Owner Operations Dashboard', '<div class="loading"><div class="spinner"></div>Loading operations overview…</div>',
      '<button type="button" class="btn secondary small" id="d-sla-btn">Run SLA Check</button>' +
      '<a href="#/app/complaints" class="btn small">Resolution Tracker</a>'
    );
    var body = document.getElementById('main-body');
    var [prodsRes, centresRes] = await Promise.all([
      Api.get('/api/v1/products').catch(function () { return { items: [] }; }),
      Api.get('/api/v1/centres').catch(function () { return { items: [] }; })
    ]);
    var products = Api.itemsOf(prodsRes).items;
    var centres = Api.itemsOf(centresRes).items;

    async function loadDash() {
      try {
        var f = STATE.dashFilters;
        var [dash, alerts] = await Promise.all([
          Api.get('/api/v1/dashboard/owner', f),
          Api.get('/api/v1/alerts', { page_size: 12 })
        ]);

        // District Horizontal Bar Chart (SVG)
        var distEntries = Object.entries(dash.district_wise_complaints || {});
        var maxDist = Math.max.apply(null, distEntries.map(function (e) { return e[1]; }).concat([1]));
        var distSvg = distEntries.length ? '<svg viewBox="0 0 420 ' + (distEntries.length * 32 + 12) + '" width="100%" style="max-height:220px">' +
          distEntries.map(function (e, idx) {
            var y = idx * 32 + 6;
            var barW = Math.max(12, Math.round((e[1] / maxDist) * 230));
            return '<text x="4" y="' + (y + 15) + '" font-size="12" font-weight="600" fill="#1E293B">' + esc(e[0].slice(0, 16)) + '</text>' +
              '<rect x="130" y="' + (y + 2) + '" width="' + barW + '" height="18" rx="4" fill="#0B3D91" />' +
              '<text x="' + (138 + barW) + '" y="' + (y + 15) + '" font-size="12" font-weight="700" fill="#0B3D91">' + e[1] + '</text>';
          }).join('') + '</svg>' : '<div class="empty small">No complaints in filter range</div>';

        // Status Pipeline Bar Chart (SVG)
        var statusMap = dash.status_breakdown || {};
        var stKeys = ['registered', 'centre_assigned', 'technician_assigned', 'in_progress', 'service_completed', 'closed'];
        var stLabels = { registered: 'Registered', centre_assigned: 'Centre', technician_assigned: 'Tech', in_progress: 'In Prog', service_completed: 'Done', closed: 'Closed' };
        var stColors = { registered: '#F59E0B', centre_assigned: '#3B82F6', technician_assigned: '#2563EB', in_progress: '#0284C7', service_completed: '#10B981', closed: '#15803D' };
        var maxSt = Math.max.apply(null, stKeys.map(function (k) { return statusMap[k] || 0; }).concat([1]));
        var stSvg = '<svg viewBox="0 0 440 175" width="100%" style="max-height:190px">' +
          stKeys.map(function (k, idx) {
            var v = statusMap[k] || 0;
            var x = idx * 70 + 18;
            var bh = Math.max(4, Math.round((v / maxSt) * 105));
            var y = 125 - bh;
            return '<rect x="' + x + '" y="' + y + '" width="40" height="' + bh + '" rx="4" fill="' + (stColors[k] || '#0B3D91') + '"/>' +
              '<text x="' + (x + 20) + '" y="' + (y - 6) + '" text-anchor="middle" font-size="12" font-weight="700" fill="#0F172A">' + v + '</text>' +
              '<text x="' + (x + 20) + '" y="146" text-anchor="middle" font-size="10.5" font-weight="600" fill="#475569">' + esc(stLabels[k] || k) + '</text>';
          }).join('') + '</svg>';

      var cards = [
        { lbl: 'Warranty Registrations', val: dash.todays_warranty_registrations + ' / ' + dash.total_warranties, hint: 'Period / Total filtered', h: '#/app/warranties' },
        { lbl: 'New Complaints', val: dash.new_complaints, hint: 'Auto-routed by PIN to Centres', h: '#/app/complaints' },
        { lbl: 'Open at Centres', val: dash.pending_complaints, hint: 'Managed by Service Centres', h: '#/app/complaints?status=pending' },
        { lbl: 'Unmapped PIN Queue', val: dash.unassigned_complaints, hint: 'PINs needing Centre mapping', h: '#/app/complaints?status=unassigned' },
        { lbl: 'Resolved by Centres', val: dash.closed_complaints, hint: 'Happy Code verified closures', h: '#/app/complaints?status=closed' },
        { lbl: 'Replacement Requests', val: dash.replacement_requests, hint: 'Awaiting Owner decision', h: '#/app/replacements' },
        { lbl: 'Net Centre Payouts', val: 'Rs. ' + (dash.centre_payments.net_centre_total != null ? dash.centre_payments.net_centre_total : (dash.centre_payments.pending_amount || 0)), hint: 'Gross Rs.' + (dash.centre_payments.gross_total || 0) + ' − Tech Rs.' + (dash.centre_payments.technician_deduction_total || 0) + ' · Pending Rs.' + (dash.centre_payments.pending_amount || 0), h: '#/app/payments' },
        { lbl: 'Warehouse / Centre Good', val: dash.warehouse_stock.good + ' / ' + dash.centre_stock.good, hint: 'Defective: ' + dash.warehouse_stock.defective + ' WH · ' + dash.centre_stock.defective + ' SC', h: '#/app/inventory' }
      ];

      var perfRows = (dash.centre_performance || []).map(function (p) {
        var b = p.rating_breakdown || {};
        return '<tr><td><b>' + esc(p.centre_name) + '</b><div class="sub">' + esc(p.city || '') + ' · ' + (p.pins_count || 0) + ' PINs</div></td>' +
          '<td class="tnum">' + p.total + '</td><td class="tnum strong" style="color:var(--green)">' + p.closed + '</td><td class="tnum">' + p.pending + '</td>' +
          '<td><b>' + esc(p.rating_score) + '</b> ' + badge('Grade ' + p.rating_grade, p.rating_grade === 'A' ? 'green' : p.rating_grade === 'B' ? 'amber' : 'red') +
          '<div class="sub">FB ' + (b.feedback_score || 0) + '% · SLA ' + (b.resolution_time_score || 0) + '% · Pend ' + (b.pending_complaints_score || 0) + '% · Ret ' + (b.spare_parts_return_score || 0) + '%</div></td></tr>';
      }).join('');

      var alList = Api.itemsOf(alerts).items;
      var alHtml = alList.length ? alList.map(function (a) {
        return '<div class="alert-item ' + (a.is_read ? 'read' : 'unread') + '" data-aid="' + a.id + '" data-rtype="' + esc(a.related_type || '') + '" data-rid="' + esc(a.related_id || '') + '">' +
          '<div style="flex:1"><div class="strong small">' + esc(a.title) + '</div>' +
          '<div class="small muted">' + esc(a.type.replace(/_/g, ' ')) + ' · ' + fmtDT(a.created_at) + '</div></div>' +
          '<div style="display:flex;align-items:center;gap:8px">' + badge(a.is_read ? 'Reviewed' : 'Action Needed', a.is_read ? 'grey' : 'amber') +
          '<span class="btn ghost small">Open</span></div></div>';
      }).join('') : '<div class="empty small">No active system alerts.</div>';

      body.innerHTML =
        '<div class="card"><div class="toolbar">' +
        '<div class="field"><label for="df-period">Period</label><select id="df-period">' +
        ['today', 'weekly', 'monthly', 'yearly'].map(function (p) { return '<option value="' + p + '"' + (f.period === p ? ' selected' : '') + '>' + p.charAt(0).toUpperCase() + p.slice(1) + '</option>'; }).join('') +
        '</select></div>' +
        '<div class="field"><label for="df-prod">Product</label><select id="df-prod"><option value="">All Products</option>' +
        products.map(function (p) { return '<option value="' + p.id + '"' + (String(f.product_id) === String(p.id) ? ' selected' : '') + '>' + esc(p.name) + '</option>'; }).join('') +
        '</select></div>' +
        '<div class="field"><label for="df-centre">Service Centre</label><select id="df-centre"><option value="">All Centres</option>' +
        centres.map(function (c) { return '<option value="' + c.id + '"' + (String(f.centre_id) === String(c.id) ? ' selected' : '') + '>' + esc(c.name) + '</option>'; }).join('') +
        '</select></div>' +
        '<div class="field"><label for="df-dist">District</label><input id="df-dist" type="text" value="' + esc(f.district) + '" placeholder="e.g. Pune"></div>' +
        '<div class="field"><label for="df-from">From</label><input id="df-from" type="date" value="' + esc(f.date_from) + '"></div>' +
        '<div class="field"><label for="df-to">To</label><input id="df-to" type="date" value="' + esc(f.date_to) + '"></div>' +
        '<button type="button" class="btn small" id="df-apply">Apply Filters</button>' +
        '<button type="button" class="btn ghost small" id="df-reset">Reset</button>' +
        '</div></div>' +
        '<div class="stat-grid">' + cards.map(function (c) {
          return '<button type="button" class="stat" data-nav="' + c.h + '"><div class="label">' + esc(c.lbl) + '</div><div class="value">' + esc(c.val) + '</div><div class="hint">' + esc(c.hint) + '</div></button>';
        }).join('') + '</div>' +
        '<div class="panel-row">' +
        '<div class="card"><h3>Complaints by District</h3><div class="chart-wrap">' + distSvg + '</div></div>' +
        '<div class="card"><h3>Complaint Status Pipeline</h3><div class="chart-wrap">' + stSvg + '</div></div>' +
        '</div>' +
        '<div class="panel-row">' +
        '<div class="card"><h3>Centre Resolution &amp; 4-Pillar Monthly Ratings</h3><div class="table-wrap"><table><thead><tr><th>Centre &amp; PINs</th><th>Total</th><th>Resolved</th><th>Open</th><th>Monthly Score (40/25/20/15)</th></tr></thead><tbody>' + perfRows + '</tbody></table></div></div>' +
        '<div class="card"><h3>Operational Alerts (Click to Inspect)</h3>' + alHtml + '</div>' +
        '</div>';

      body.querySelectorAll('[data-nav]').forEach(function (el) { el.onclick = function () { location.hash = el.dataset.nav; }; });
      body.querySelector('#df-apply').onclick = function () {
        STATE.dashFilters = {
          period: body.querySelector('#df-period').value,
          product_id: body.querySelector('#df-prod').value,
          centre_id: body.querySelector('#df-centre').value,
          district: body.querySelector('#df-dist').value.trim(),
          date_from: body.querySelector('#df-from').value,
          date_to: body.querySelector('#df-to').value
        };
        loadDash();
      };
      body.querySelector('#df-reset').onclick = function () {
        STATE.dashFilters = { period: 'monthly', product_id: '', centre_id: '', district: '', date_from: '', date_to: '' };
        loadDash();
      };
      body.querySelectorAll('.alert-item').forEach(function (el) {
        el.onclick = async function () {
          try { await Api.post('/api/v1/alerts/' + el.dataset.aid + '/read'); } catch (e) {}
          var rt = el.dataset.rtype, rid = el.dataset.rid;
          if (rt === 'complaint' && rid) openComplaintDetail(Number(rid), loadDash);
          else if (rt === 'replacement') location.hash = '#/app/replacements';
          else if (rt === 'stock_request' || rt === 'challan') location.hash = '#/app/inventory';
          else if (rt === 'backup') location.hash = '#/app/backups';
          else loadDash();
        };
      });
      } catch (e) {
        showAlert(body, e.message || 'Unable to load dashboard metrics.', 'error');
      }
    }

    document.getElementById('d-sla-btn').onclick = async function () {
      var res = await Api.post('/api/v1/admin/sla-check');
      toast('SLA check completed (' + res.overdue_alerts_created + ' new alerts)', 'success');
      loadDash();
    };
    loadDash();
  }

  // ---------- 8. COMPLAINTS & SHARED DETAIL MODAL ----------
  async function renderComplaints(params) {
    var ws = currentWorkspace();
    var isOwner = ws.role === 'owner';
    renderStaffShell(
      '#/app/complaints',
      isOwner ? 'Centre Resolution Tracker' : 'Assigned Branch Complaints',
      '<div class="loading"><div class="spinner"></div>Loading complaints…</div>'
    );
    var body = document.getElementById('main-body');
    var [centresRes, prodsRes] = await Promise.all([
      isOwner ? Api.get('/api/v1/centres').catch(function () { return { items: [] }; }) : Promise.resolve({ items: [] }),
      Api.get('/api/v1/products').catch(function () { return { items: [] }; })
    ]);
    var centres = Api.itemsOf(centresRes).items;
    var products = Api.itemsOf(prodsRes).items;

    var curStatus = params.status || '';
    var curCentre = params.centre_id || '';
    var curProd = '';
    var curSearch = '';

    async function loadList() {
      var endpoint = ws.role === 'centre_admin' ? '/api/v1/centre/complaints' : '/api/v1/complaints';
      var q = { page_size: 60 };
      if (curStatus) q.status = curStatus;
      if (curCentre && isOwner) q.centre_id = curCentre;
      if (curProd) q.product_id = curProd;
      if (curSearch) q.search = curSearch;

      var [data, latestCentresRes] = await Promise.all([
        Api.get(endpoint, q),
        isOwner ? Api.get('/api/v1/centres').catch(function () { return centresRes; }) : Promise.resolve(null)
      ]);
      if (isOwner && latestCentresRes) centres = Api.itemsOf(latestCentresRes).items;
      var rows = Api.itemsOf(data).items;

      var ownerHeader = '';
      if (isOwner) {
        var totalResolved = centres.reduce(function (s, ce) { return s + (ce.closed_complaints_count || 0); }, 0);
        var totalOpen = centres.reduce(function (s, ce) { return s + (ce.open_complaints_count || 0); }, 0);
        ownerHeader =
          '<div class="callout" style="margin-top:0;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px">' +
          '<div><b>PIN Auto-Routing Active:</b> Every complaint registered with a customer PIN goes directly to that PIN\'s Service Centre Manager to dispatch a technician and close via Happy Code. Monitor centre-wise resolution totals here (<b class="tnum">' + totalResolved + ' resolved</b> · <b class="tnum">' + totalOpen + ' open</b> across branches).</div>' +
          '<a href="#/app/centres" class="btn small secondary">Manage Centre PINs</a></div>' +
          '<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px">' +
          '<h3 style="margin:0">Centre-wise Complaint Resolution Summary</h3>' +
          (curCentre ? '<button type="button" class="btn ghost small" id="cs-clear-c">Show All Centres</button>' : '<span class="small muted">Click any centre to filter tickets</span>') +
          '</div><div class="table-wrap"><table><thead><tr><th>Service Centre</th><th>Assigned PINs</th><th>Resolved (Closed)</th><th>Open at Centre</th><th>Total Handled</th></tr></thead><tbody>' +
          centres.map(function (ce) {
            var resCount = ce.closed_complaints_count || 0;
            var openCount = ce.open_complaints_count || 0;
            var activeRow = String(curCentre) === String(ce.id);
            return '<tr style="' + (activeRow ? 'background:var(--blue-soft)' : '') + '"><td><button type="button" class="btn-link" data-cs-fcid="' + ce.id + '">' + esc(ce.name) + '</button><div class="sub">' + esc(ce.city || '') + '</div></td>' +
              '<td class="tnum">' + (ce.pins_count || 0) + ' PINs</td>' +
              '<td class="tnum strong" style="color:var(--green)">' + resCount + ' resolved</td>' +
              '<td class="tnum">' + openCount + ' open</td>' +
              '<td class="tnum strong">' + (resCount + openCount) + '</td></tr>';
          }).join('') + '</tbody></table></div></div>';
      }

      var toolbar = '<div class="card"><div class="toolbar">' +
        '<div class="field"><label for="cs-q">Search</label><input id="cs-q" type="text" value="' + esc(curSearch) + '" placeholder="Complaint, Serial, Mobile, Name"></div>' +
        '<div class="field"><label for="cs-st">Status</label><select id="cs-st"><option value="">All Statuses</option>' +
        ['pending', 'unassigned', 'registered', 'centre_assigned', 'technician_assigned', 'in_progress', 'service_completed', 'closed', 'reopened', 'cancelled'].map(function (s) {
          return '<option value="' + s + '"' + (curStatus === s ? ' selected' : '') + '>' + s.replace(/_/g, ' ') + '</option>';
        }).join('') + '</select></div>' +
        (isOwner ? '<div class="field"><label for="cs-c">Centre</label><select id="cs-c"><option value="">All Centres</option>' +
          centres.map(function (c) { return '<option value="' + c.id + '"' + (String(curCentre) === String(c.id) ? ' selected' : '') + '>' + esc(c.name) + '</option>'; }).join('') +
          '</select></div><div class="field"><label for="cs-p">Product</label><select id="cs-p"><option value="">All Products</option>' +
          products.map(function (p) { return '<option value="' + p.id + '"' + (String(curProd) === String(p.id) ? ' selected' : '') + '>' + esc(p.name) + '</option>'; }).join('') +
          '</select></div>' : '') +
        '<button type="button" class="btn small" id="cs-go">Filter</button>' +
        (isOwner ? '<button type="button" class="btn secondary small" id="cs-sync-pin">Sync Unassigned by PIN</button>' : '') +
        '</div></div>';

      var unassignedRows = rows.filter(function (c) {
        return !c.centre_id && c.status !== 'closed' && c.status !== 'cancelled';
      });
      var unassignedBanner = (isOwner && unassignedRows.length)
        ? '<div class="callout" id="cs-unassigned-banner" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-top:0">' +
          '<div><b>' + unassignedRows.length + ' unmapped PIN complaint(s)</b> (' +
          esc(Array.from(new Set(unassignedRows.map(function (r) { return r.pin_code; }).filter(Boolean))).join(', ')) +
          ') need a Service Centre mapping. Add those PINs inside a Service Centre or click <b>Assign Centre</b> to route them.</div>' +
          '<a href="#/app/centres" class="btn small secondary">Open Centres &amp; PINs</a></div>'
        : '';

      var tbl = rows.length ? '<div class="table-wrap"><table><thead><tr><th>Complaint</th><th>Customer &amp; PIN</th><th>Product / Serial</th><th>Centre &amp; Technician</th><th>SLA</th><th>Status</th><th>Action</th></tr></thead><tbody>' +
        rows.map(function (c) {
          var btnLbl = isOwner ? (c.centre_id ? 'Inspect' : 'Assign Centre') : 'Manage';
          return '<tr><td><b class="mono">' + esc(c.complaint_no) + '</b><div class="sub">Via ' + esc(c.created_via) + ' · ' + fmtDate(c.created_at) + '</div></td>' +
            '<td>' + esc(c.customer_name) + '<div class="sub">' + esc(c.customer_mobile) + ' · PIN ' + esc(c.pin_code || '—') + '</div></td>' +
            '<td>' + esc(c.product_name || '—') + '<div class="sub mono">' + esc(c.serial_no) + '</div></td>' +
            '<td>' + esc(c.centre_name || 'Unassigned') + '<div class="sub">' + esc(c.technician_name || 'Pending branch dispatch') + '</div></td>' +
            '<td>' + (c.sla_overdue ? badge('Overdue', 'red') : badge((c.sla_remaining_hours != null ? c.sla_remaining_hours + 'h left' : c.sla_hours + 'h'), 'grey')) + '</td>' +
            '<td>' + statusBadge(c.status) + '</td>' +
            '<td><button type="button" class="btn small secondary" data-open-cid="' + c.id + '">' + btnLbl + '</button></td></tr>';
        }).join('') + '</tbody></table></div>' : '<div class="card"><div class="empty">No complaints match your filters.</div></div>';

      body.innerHTML = ownerHeader + toolbar + unassignedBanner + tbl;
      body.querySelector('#cs-go').onclick = function () {
        curSearch = body.querySelector('#cs-q').value.trim();
        curStatus = body.querySelector('#cs-st').value;
        if (isOwner) { curCentre = body.querySelector('#cs-c').value; curProd = body.querySelector('#cs-p').value; }
        loadList();
      };
      var clearC = body.querySelector('#cs-clear-c');
      if (clearC) clearC.onclick = function () { curCentre = ''; loadList(); };
      body.querySelectorAll('[data-cs-fcid]').forEach(function (b) {
        b.onclick = function () {
          curCentre = curCentre === b.dataset.csFcid ? '' : b.dataset.csFcid;
          loadList();
        };
      });
      var syncBtn = body.querySelector('#cs-sync-pin');
      if (syncBtn) syncBtn.onclick = async function () {
        try {
          var res = await Api.post('/api/v1/complaints/sync-pins', {});
          toast(res.synced > 0 ? ('Synced ' + res.synced + ' open complaint(s) to mapped Service Centres') : 'All PIN-matched open complaints are already assigned', 'success');
          loadList();
        } catch (e) { toast(e.message, 'error'); }
      };
      body.querySelectorAll('[data-open-cid]').forEach(function (b) {
        b.onclick = function () { openComplaintDetail(Number(b.dataset.openCid), loadList); };
      });
    }
    loadList();
  }

  async function openComplaintDetail(cid, onDone) {
    var ws = currentWorkspace();
    var role = ws.role;
    try {
      var endpoint = role === 'technician' ? '/api/v1/technician/jobs/' + cid : '/api/v1/complaints/' + cid;
      var canStock = role === 'owner' || role === 'centre_admin' || role === 'technician';
      var [c, centresRes, usersRes, partsRes, techDashRes] = await Promise.all([
        Api.get(endpoint),
        role === 'owner' ? Api.get('/api/v1/centres').catch(function () { return { items: [] }; }) : Promise.resolve({ items: [] }),
        role === 'owner' ? Api.get('/api/v1/users').catch(function () { return { items: [] }; }) : role === 'centre_admin' ? Api.get('/api/v1/centre/technicians').catch(function () { return { items: [] }; }) : Promise.resolve({ items: [] }),
        canStock ? Api.get('/api/v1/stock/parts').catch(function () { return { items: [] }; }) : Promise.resolve({ items: [] }),
        role === 'technician' ? Api.get('/api/v1/technician/dashboard').catch(function () { return {}; }) : Promise.resolve({})
      ]);
      var centres = Api.itemsOf(centresRes).items;
      var techs = Api.itemsOf(usersRes).items.filter(function (u) {
        return u.role === 'technician' && (!c.centre_id || u.centre_id === c.centre_id || role === 'owner');
      });
      var centreStock = [];
      if (canStock) {
        centreStock = c.centre_id
          ? Api.itemsOf(await Api.get('/api/v1/stock/centre/' + c.centre_id).catch(function () { return { items: [] }; })).items
          : Api.itemsOf(partsRes).items;
        if (role === 'technician' && techDashRes && Array.isArray(techDashRes.my_spare_parts)) {
          var heldMap = {};
          techDashRes.my_spare_parts.forEach(function (mp) { heldMap[mp.part_id] = mp.good_qty || 0; });
          centreStock = centreStock.map(function (p) {
            var held = heldMap[p.part_id] || 0;
            return Object.assign({}, p, {
              tech_held: held,
              good_qty: held + (p.good_qty || 0),
              branch_good: p.good_qty || 0
            });
          });
        }
      }

      var eventsHtml = (c.events || []).map(function (ev) {
        return '<li class="done"><div class="t-title">' + esc(ev.step) + '</div><div class="t-date">' + fmtDT(ev.created_at) + ' · ' + esc(ev.actor_name) + ' · ' + esc(ev.note || '') + '</div></li>';
      }).join('');
      var partsUsedHtml = (c.part_usages || []).length ? c.part_usages.map(function (u) {
        return badge((u.part_code ? u.part_code + ' ' : '') + (u.part_name || '') + ' x' + u.qty, 'grey');
      }).join(' ') : 'None yet';

      var html =
        '<div id="cd-msg"></div>' +
        '<div class="grid cols-2 mb">' +
        '<div><dl class="kv">' +
        '<dt>Complaint No</dt><dd><b class="mono">' + esc(c.complaint_no) + '</b> ' + statusBadge(c.status) + '</dd>' +
        '<dt>Product / Serial</dt><dd>' + esc(c.product_name + ' — ' + c.model_name) + ' (<span class="mono">' + esc(c.serial_no) + '</span>)</dd>' +
        '<dt>Customer</dt><dd>' + esc(c.customer_name) + ' · ' + esc(c.customer_mobile) + (c.alternate_mobile ? ' (Alt: <b>' + esc(c.alternate_mobile) + '</b>)' : '') + '</dd>' +
        '<dt>Address &amp; PIN</dt><dd>' + esc([c.house, c.area, c.city, c.district, c.pin_code].filter(Boolean).join(', ')) + '</dd>' +
        '<dt>Service Centre</dt><dd>' + esc(c.centre_name || 'Unassigned') + ' · Tech: <b>' + esc(c.technician_name || 'Unassigned') + '</b></dd>' +
        '<dt>Problem</dt><dd>' + esc(c.problem_text || '') + (c.media_urls && c.media_urls.length ? '<div class="sub">Attachments: ' + esc(c.media_urls.join(', ')) + '</div>' : '') + '</dd>' +
        '<dt>Parts Used</dt><dd>' + partsUsedHtml + '</dd>' +
        (c.service_report ? '<dt>Service Report</dt><dd>' + esc(c.service_report.problem_found + ' -> ' + c.service_report.work_done) + '</dd>' : '') +
        (c.delay_reason ? '<dt>Delay Note</dt><dd>' + esc(c.delay_reason) + '</dd>' : '') +
        '</dl></div>' +
        '<div><h4>Lifecycle Timeline</h4><ul class="timeline">' + eventsHtml + '</ul></div></div>';
      html += '<div class="card" style="background:#F8FAFC;margin-bottom:0"><h4>' + (role === 'owner' ? 'Audit &amp; Escalation Controls' : 'Workflow Actions') + '</h4>' +
        (role === 'owner' ? '<div class="small muted" style="margin-bottom:6px">Field dispatch, service reports, and Happy Code closure are handled directly by the assigned Service Centre Manager &amp; Technician.</div>' : '') +
        '<div class="modal-actions" style="justify-content:flex-start;margin-top:8px">';

      if (role === 'centre_admin' && c.status !== 'closed' && c.status !== 'cancelled') {
        html += '<button type="button" class="btn small secondary" id="cd-assign-tech">Assign Technician</button>';
      }
      if (role === 'owner' && c.status !== 'closed' && c.status !== 'cancelled') {
        html += '<button type="button" class="btn small secondary" id="cd-reassign">' + (c.centre_id ? 'Reassign Centre' : 'Assign Unmapped Centre') + '</button>';
      }
      if ((role === 'technician' || role === 'centre_admin') && ['technician_assigned', 'centre_assigned', 'reopened'].indexOf(c.status) !== -1) {
        html += '<button type="button" class="btn small secondary" id="cd-start">Mark In Progress</button>';
      }
      if ((role === 'technician' || role === 'centre_admin') && c.status !== 'closed' && c.status !== 'cancelled') {
        html += '<button type="button" class="btn small" id="cd-report">Submit Service Report</button>';
        html += '<button type="button" class="btn small secondary" id="cd-use-part">Log Spare Part</button>';
        html += '<button type="button" class="btn small secondary" id="cd-req-rep">Request Replacement</button>';
      }
      if (role === 'technician' && c.status !== 'closed') {
        html += '<button type="button" class="btn small ghost" id="cd-alt-mob">Alternate Mobile</button>';
      }
      if ((role === 'technician' || role === 'centre_admin') && c.status === 'service_completed') {
        html += '<button type="button" class="btn amber small" id="cd-hc-verify">Verify Happy Code &amp; Close</button>';
      }
      if (role === 'owner' && c.status === 'service_completed') {
        html += '<button type="button" class="btn danger small" id="cd-hc-override">Emergency Override Close</button>';
      }
      if (role === 'centre_admin' || role === 'customer_care') {
        html += '<button type="button" class="btn ghost small" id="cd-delay">Delay Reason</button>';
      }
      if (role === 'owner' && c.status === 'closed') {
        html += '<button type="button" class="btn danger small" id="cd-reopen">Reopen Complaint</button>';
      }
      if (role === 'owner' && c.status !== 'closed' && c.status !== 'cancelled') {
        html += '<button type="button" class="btn danger small" id="cd-cancel">Cancel Complaint</button>';
      }
      html += '</div><div id="cd-subpanel" class="mt"></div></div>';

      var m = openModal('Complaint Detail — ' + c.complaint_no, html, true);
      var sub = m.querySelector('#cd-subpanel');
      var msg = m.querySelector('#cd-msg');

      function done(text) { toast(text, 'success'); closeModal(); if (onDone) onDone(); }

      var bAssign = m.querySelector('#cd-assign-tech');
      if (bAssign) bAssign.onclick = function () {
        sub.innerHTML = '<div class="form-row"><div class="field"><label>Select Technician</label><select id="at-id">' +
          techs.map(function (t) { return '<option value="' + t.id + '">' + esc(t.name + ' (' + (t.mobile || '') + ')') + '</option>'; }).join('') +
          '</select></div><div class="field" style="display:flex;align-items:flex-end"><button type="button" class="btn small" id="at-go">Confirm Assignment</button></div></div>';
        sub.querySelector('#at-go').onclick = async function () {
          try {
            var ep = role === 'centre_admin' ? '/api/v1/centre/complaints/' + cid + '/assign-technician' : '/api/v1/complaints/' + cid + '/assign-technician';
            await Api.post(ep, { technician_id: Number(sub.querySelector('#at-id').value) });
            done('Technician assigned');
          } catch (e) { showAlert(msg, e.message, 'error'); }
        };
      };

      var bReassign = m.querySelector('#cd-reassign');
      if (bReassign) bReassign.onclick = function () {
        sub.innerHTML = '<div class="form-row"><div class="field"><label>Target Service Centre *</label><select id="ra-cid">' +
          centres.map(function (ce) { return '<option value="' + ce.id + '"' + (ce.id === c.centre_id ? ' selected' : '') + '>' + esc(ce.name + ' (' + (ce.city || '') + ')') + '</option>'; }).join('') +
          '</select></div><div class="field"><label>Compulsory Reason *</label><input id="ra-r" type="text" placeholder="e.g. Manual assignment for Solapur PIN"></div></div>' +
          '<button type="button" class="btn small" id="ra-go">Assign Centre</button>';
        sub.querySelector('#ra-go').onclick = async function () {
          try {
            await Api.post('/api/v1/complaints/' + cid + '/reassign', { centre_id: Number(sub.querySelector('#ra-cid').value), reason: sub.querySelector('#ra-r').value });
            done('Service centre assigned');
          } catch (e) { showAlert(msg, e.message, 'error'); }
        };
      };

      var bStart = m.querySelector('#cd-start');
      if (bStart) bStart.onclick = async function () {
        try {
          var ep = role === 'technician' ? '/api/v1/technician/jobs/' + cid + '/start' : '/api/v1/complaints/' + cid + '/start';
          await Api.post(ep, {});
          done('Complaint marked In Progress');
        } catch (e) { showAlert(msg, e.message, 'error'); }
      };

      var bPart = m.querySelector('#cd-use-part');
      if (bPart) bPart.onclick = function () {
        sub.innerHTML = '<div class="form-row"><div class="field"><label>Spare Part (Centre Good Stock)</label><select id="up-pid">' +
          centreStock.map(function (p) { return '<option value="' + p.part_id + '">' + esc((p.part_code ? p.part_code + ' ' : '') + p.part_name + ' (Avail: ' + p.good_qty + ')') + '</option>'; }).join('') +
          '</select></div><div class="field"><label>Quantity</label><input id="up-qty" type="number" min="1" value="1"></div></div>' +
          '<button type="button" class="btn small" id="up-go">Deduct Part</button>';
        sub.querySelector('#up-go').onclick = async function () {
          try {
            var ep = role === 'technician' ? '/api/v1/technician/jobs/' + cid + '/use-parts' : '/api/v1/centre/complaints/' + cid + '/use-parts';
            await Api.post(ep, { part_id: Number(sub.querySelector('#up-pid').value), qty: Number(sub.querySelector('#up-qty').value) });
            done('Spare part logged to job');
          } catch (e) { showAlert(msg, e.message, 'error'); }
        };
      };

      var bReport = m.querySelector('#cd-report');
      if (bReport) bReport.onclick = function () {
        sub.innerHTML = '<div class="form-row"><div class="field"><label>Problem Found *</label><input id="sr-pf" type="text" placeholder="e.g. Burnt capacitor"></div>' +
          '<div class="field"><label>Work Done *</label><input id="sr-wd" type="text" placeholder="e.g. Replaced 2.5uF capacitor & tested"></div></div>' +
          '<div class="form-row"><div class="field"><label>Include Spare Part Used (optional)</label><select id="sr-part"><option value="">No spare part consumed</option>' +
          centreStock.map(function (p) { return '<option value="' + p.part_id + '">' + esc((p.part_code ? p.part_code + ' ' : '') + p.part_name + ' (' + (p.tech_held ? 'Held: ' + p.tech_held + ', Branch: ' + p.branch_good : p.good_qty + ' good') + ')') + '</option>'; }).join('') +
          '</select></div><div class="field"><label>Remarks</label><input id="sr-rem" type="text" placeholder="Verified running speed"></div></div>' +
          '<button type="button" class="btn small" id="sr-go">Submit Report &amp; Send Happy Code to Customer</button>';
        sub.querySelector('#sr-go').onclick = async function () {
          try {
            var pid = sub.querySelector('#sr-part').value;
            var ep = role === 'technician' ? '/api/v1/technician/jobs/' + cid + '/service-report' : '/api/v1/centre/complaints/' + cid + '/service-report';
            await Api.post(ep, {
              problem_found: sub.querySelector('#sr-pf').value,
              work_done: sub.querySelector('#sr-wd').value,
              remarks: sub.querySelector('#sr-rem').value,
              parts: pid ? [{ part_id: Number(pid), qty: 1 }] : []
            });
            done('Service report saved & 6-digit Happy Code dispatched via SMS/WhatsApp');
          } catch (e) { showAlert(msg, e.message, 'error'); }
        };
      };

      var bRep = m.querySelector('#cd-req-rep');
      if (bRep) bRep.onclick = function () {
        sub.innerHTML = '<div class="form-row"><div class="field"><label>Replacement Reason *</label><input id="rr-r" type="text" placeholder="e.g. Motor housing cracked"></div>' +
          '<div class="field"><label>Inspection Notes *</label><input id="rr-ins" type="text" placeholder="Verified at site"></div></div>' +
          '<button type="button" class="btn small" id="rr-go">Submit Replacement Request to Owner</button>';
        sub.querySelector('#rr-go').onclick = async function () {
          try {
            if (role === 'technician') {
              await Api.post('/api/v1/technician/jobs/' + cid + '/replacement', { reason: sub.querySelector('#rr-r').value, inspection: sub.querySelector('#rr-ins').value });
            } else {
              await Api.post('/api/v1/centre/replacements', { complaint_id: cid, old_serial_no: c.serial_no, reason: sub.querySelector('#rr-r').value, inspection: sub.querySelector('#rr-ins').value });
            }
            done('Replacement request sent to Owner');
          } catch (e) { showAlert(msg, e.message, 'error'); }
        };
      };

      var bAlt = m.querySelector('#cd-alt-mob');
      if (bAlt) bAlt.onclick = function () {
        sub.innerHTML = '<div class="form-row"><div class="field"><label>Customer Alternate Mobile *</label><input id="am-v" type="tel" placeholder="9876543210"></div>' +
          '<div class="field" style="display:flex;align-items:flex-end"><button type="button" class="btn small" id="am-go">Save Alternate Number</button></div></div>';
        sub.querySelector('#am-go').onclick = async function () {
          try { await Api.post('/api/v1/technician/jobs/' + cid + '/alternate-mobile', { alternate_mobile: sub.querySelector('#am-v').value }); done('Alternate mobile logged (original unchanged)'); }
          catch (e) { showAlert(msg, e.message, 'error'); }
        };
      };

      var bHcV = m.querySelector('#cd-hc-verify');
      if (bHcV) bHcV.onclick = function () {
        sub.innerHTML = '<div class="callout">Ask the customer for the 6-digit Happy Code sent to their mobile via SMS/WhatsApp. <b>Note:</b> 3 wrong attempts lock verification for 30 minutes (' + (c.happy_code_attempts || 0) + '/3 used).</div>' +
          '<div class="form-row"><div class="field"><label>6-Digit Happy Code *</label><input id="hc-v" type="text" maxlength="6" placeholder="e.g. 482916"></div>' +
          '<div class="field" style="display:flex;align-items:flex-end"><button type="button" class="btn amber small" id="hc-go">Verify &amp; Close Complaint</button></div></div>';
        sub.querySelector('#hc-go').onclick = async function () {
          try {
            var ep = role === 'technician' ? '/api/v1/technician/jobs/' + cid + '/happy-code' : '/api/v1/complaints/' + cid + '/happy-code/verify';
            await Api.post(ep, { code: sub.querySelector('#hc-v').value.trim() });
            done(role === 'technician' ? 'Happy Code verified — Field visit closed!' : 'Happy Code verified — Complaint closed & payout generated!');
          } catch (e) { showAlert(msg, e.message, 'error'); }
        };
      };

      var bHcR = m.querySelector('#cd-hc-reset');
      if (bHcR) bHcR.onclick = async function () {
        try { await Api.post('/api/v1/complaints/' + cid + '/happy-code/reset'); done('New Happy Code generated & sent to customer'); }
        catch (e) { showAlert(msg, e.message, 'error'); }
      };

      var bHcO = m.querySelector('#cd-hc-override');
      if (bHcO) bHcO.onclick = function () {
        sub.innerHTML = '<div class="form-row"><div class="field"><label>Compulsory Override Reason *</label><input id="ho-r" type="text" placeholder="Customer phone unavailable after verbal confirmation"></div>' +
          '<div class="field" style="display:flex;align-items:flex-end"><button type="button" class="btn danger small" id="ho-go">Confirm Override Close</button></div></div>';
        sub.querySelector('#ho-go').onclick = async function () {
          try { await Api.post('/api/v1/complaints/' + cid + '/happy-code/override', { reason: sub.querySelector('#ho-r').value }); done('Complaint closed via Owner override'); }
          catch (e) { showAlert(msg, e.message, 'error'); }
        };
      };

      var bDelay = m.querySelector('#cd-delay');
      if (bDelay) bDelay.onclick = function () {
        sub.innerHTML = '<div class="form-row"><div class="field"><label>SLA Delay Reason *</label><input id="dl-r" type="text" placeholder="e.g. Spare motor awaited from warehouse"></div>' +
          '<div class="field" style="display:flex;align-items:flex-end"><button type="button" class="btn small" id="dl-go">Save Delay Note</button></div></div>';
        sub.querySelector('#dl-go').onclick = async function () {
          try { await Api.post('/api/v1/complaints/' + cid + '/delay-reason', { reason: sub.querySelector('#dl-r').value }); done('Delay reason saved'); }
          catch (e) { showAlert(msg, e.message, 'error'); }
        };
      };

      var bReopen = m.querySelector('#cd-reopen');
      if (bReopen) bReopen.onclick = function () {
        sub.innerHTML = '<div class="form-row"><div class="field"><label>Reopen Reason *</label><input id="ro-r" type="text" placeholder="Customer reported issue recurred"></div>' +
          '<div class="field" style="display:flex;align-items:flex-end"><button type="button" class="btn danger small" id="ro-go">Reopen Complaint</button></div></div>';
        sub.querySelector('#ro-go').onclick = async function () {
          try { await Api.post('/api/v1/complaints/' + cid + '/reopen', { reason: sub.querySelector('#ro-r').value }); done('Complaint reopened'); }
          catch (e) { showAlert(msg, e.message, 'error'); }
        };
      };

      var bCancel = m.querySelector('#cd-cancel');
      if (bCancel) bCancel.onclick = function () {
        sub.innerHTML = '<div class="form-row"><div class="field"><label>Cancellation Reason *</label><input id="ca-r" type="text" placeholder="Duplicate request by customer"></div>' +
          '<div class="field" style="display:flex;align-items:flex-end"><button type="button" class="btn danger small" id="ca-go">Confirm Cancel</button></div></div>';
        sub.querySelector('#ca-go').onclick = async function () {
          try { await Api.post('/api/v1/complaints/' + cid + '/cancel', { reason: sub.querySelector('#ca-r').value }); done('Complaint cancelled'); }
          catch (e) { showAlert(msg, e.message, 'error'); }
        };
      };
    } catch (e) { toast(e.message, 'error'); }
  }

  // ---------- 9 & 10 & 13 UNIFIED: SINGLE-PAGE INVENTORY & SERIALS (PRODUCT > RANGE > MODEL > SPARE PARTS & BATCHES) ----------
  async function renderInventoryUnified() {
    renderStaffShell('#/app/inventory', 'Inventory & Serials', '<div class="loading"><div class="spinner"></div>Loading unified inventory…</div>');
    var body = document.getElementById('main-body');

    async function load() {
      try {
        var [ov, batchesRes, serialsRes, reqRes, chRes, probsRes] = await Promise.all([
          Api.get('/api/v1/inventory/overview'),
          Api.get('/api/v1/serials/batches'),
          Api.get('/api/v1/serials', { page_size: 40 }),
          Api.get('/api/v1/stock/requests'),
          Api.get('/api/v1/stock/challans'),
          Api.get('/api/v1/problems')
        ]);

        var products = ov.products || [];
        var ranges = ov.ranges || [];
        var models = ov.models || [];
        var spareParts = ov.spare_parts || [];
        var centreSync = ov.centre_sync || [];
        var centres = ov.centres || [];
        var batches = Api.itemsOf(batchesRes).items;
        var serials = Api.itemsOf(serialsRes).items;
        var reqs = Api.itemsOf(reqRes).items;
        var challans = Api.itemsOf(chRes).items;
        var problems = Api.itemsOf(probsRes).items;

        var selProd = STATE.inv.productId ? products.find(function (p) { return p.id === STATE.inv.productId; }) : null;
        if (!selProd) { STATE.inv.productId = null; STATE.inv.rangeId = null; STATE.inv.modelId = null; }
        var selRange = (selProd && STATE.inv.rangeId) ? ranges.find(function (r) { return r.id === STATE.inv.rangeId && r.product_id === selProd.id; }) : null;
        if (!selRange) { STATE.inv.rangeId = null; STATE.inv.modelId = null; }
        var selModel = (selProd && selRange && STATE.inv.modelId) ? models.find(function (m) { return m.id === STATE.inv.modelId && m.range_id === selRange.id; }) : null;
        if (!selModel) { STATE.inv.modelId = null; }

        // Always-visible Top Breadcrumb
        var crumbHtml = '<div class="crumb-bar" id="inv-breadcrumb">' +
          '<button type="button" class="crumb-btn' + (!selProd ? ' current' : '') + '" id="bc-root">Products</button>';
        if (selProd) {
          crumbHtml += '<span class="crumb-sep">&rsaquo;</span>' +
            '<button type="button" class="crumb-btn' + (selProd && !selRange ? ' current' : '') + '" id="bc-prod">' + esc(selProd.name + ' (' + selProd.code + ')') + '</button>';
        }
        if (selRange) {
          crumbHtml += '<span class="crumb-sep">&rsaquo;</span>' +
            '<button type="button" class="crumb-btn' + (selRange && !selModel ? ' current' : '') + '" id="bc-range">' + esc(selRange.name + ' (' + selRange.code + ')') + '</button>';
        }
        if (selModel) {
          crumbHtml += '<span class="crumb-sep">&rsaquo;</span>' +
            '<button type="button" class="crumb-btn current" id="bc-model">' + esc(selModel.name + ' (' + selModel.code + ')') + '</button>' +
            '<span class="crumb-sep">&rsaquo;</span><span class="small strong">Spare Parts &amp; Batches</span>';
        }
        crumbHtml += '</div>';

        // Inline Owner-only creation toolbar
        var actionBarHtml =
          '<div class="inv-toolbar">' +
          '<div class="small muted">Drill down: <b>Product &rsaquo; Range &rsaquo; Model &rsaquo; Spare Parts &amp; Batches</b></div>' +
          '<div class="inv-actions">' +
          '<button type="button" class="btn small" id="inv-add-prod">+ Product</button>' +
          '<button type="button" class="btn small" id="inv-add-range">+ Range</button>' +
          '<button type="button" class="btn small" id="inv-add-model">+ Model</button>' +
          '<button type="button" class="btn small secondary" id="inv-add-part">+ Spare Part</button>' +
          '<button type="button" class="btn small amber" id="inv-add-batch">+ Batch</button>' +
          '</div></div>';

        var viewHtml = '';

        if (!selProd) {
          // LEVEL 1: ALL PRODUCTS + CENTRE SYNC OVERVIEW + PENDING STOCK REQUESTS
          var prodRows = products.map(function (p) {
            return '<tr>' +
              '<td><b class="mono">' + esc(p.code) + '</b></td>' +
              '<td><button type="button" class="btn ghost small" data-pick-prod="' + p.id + '" style="font-weight:700;color:var(--navy)">' + esc(p.name) + ' &rsaquo;</button></td>' +
              '<td class="tnum">' + (p.ranges_count || 0) + '</td>' +
              '<td class="tnum">' + (p.models_count || 0) + '</td>' +
              '<td>' + p.default_warranty_months + ' mo' + (p.motor_warranty_months ? ' / Motor ' + p.motor_warranty_months + 'm' : '') + '</td>' +
              '<td>' + statusBadge(p.active ? 'active' : 'inactive') + '</td>' +
              '<td style="display:flex;gap:6px;flex-wrap:wrap">' +
              '<button type="button" class="btn small secondary" data-pick-prod="' + p.id + '">Open Ranges</button>' +
              '<button type="button" class="btn ghost small" data-toggle-p="' + p.id + '" data-act="' + (p.active ? '0' : '1') + '">' + (p.active ? 'Disable' : 'Enable') + '</button>' +
              '</td></tr>';
          }).join('');

          var syncRows = centreSync.map(function (cs) {
            return '<tr>' +
              '<td><b>' + esc(cs.centre_name) + '</b><div class="sub">' + esc(cs.city || '') + '</div></td>' +
              '<td class="tnum strong">' + cs.good_given_total + '</td>' +
              '<td class="tnum">' + cs.centre_good_on_hand + '</td>' +
              '<td class="tnum">' + cs.good_issued_tech_total + '</td>' +
              '<td class="tnum">' + (cs.centre_defective_pending_return > 0 ? badge(cs.centre_defective_pending_return + ' pending', 'amber') : '0') + '</td>' +
              '<td class="tnum strong">' + cs.defective_received_from_centre + '</td>' +
              '</tr>';
          }).join('');

          var openReqs = reqs.filter(function (r) { return r.status === 'requested' || r.status === 'approved'; });
          var openReturns = challans.filter(function (c) { return c.type === 'return' && c.status === 'created'; });

          viewHtml =
            '<div class="card"><h3>Product Catalogue (' + products.length + ' Products)</h3>' +
            '<div class="table-wrap"><table><thead><tr><th>Code</th><th>Product Name</th><th>Ranges</th><th>Models</th><th>Warranty</th><th>Status</th><th>Action</th></tr></thead><tbody>' +
            prodRows + '</tbody></table></div></div>' +
            '<div class="card"><h3>Service Centre Spare-Part Sync (Good Given vs Defective Received)</h3>' +
            '<div class="table-wrap"><table><thead><tr><th>Service Centre</th><th>Good Given to Centre</th><th>Good On Hand at Centre</th><th>Issued to Technicians</th><th>Defective at Centre</th><th>Defective Received by Owner</th></tr></thead><tbody>' +
            syncRows + '</tbody></table></div></div>' +
            '<div class="panel-row">' +
            '<div class="card" style="margin-bottom:0"><h3>Pending Centre Stock Requests (' + openReqs.length + ')</h3>' +
            (openReqs.length ? '<div class="table-wrap"><table><thead><tr><th>Centre</th><th>Spare Part</th><th>Qty</th><th>Action</th></tr></thead><tbody>' +
              openReqs.map(function (r) {
                return '<tr><td>' + esc(r.centre_name) + '</td><td><b>' + esc(r.part_name) + '</b></td><td class="tnum">' + r.qty + '</td>' +
                  '<td style="display:flex;gap:5px;flex-wrap:wrap">' +
                  '<button type="button" class="btn small" data-fulfill-req="' + r.id + '" data-q="' + r.qty + '">Send Good</button>' +
                  (r.status === 'requested' ? '<button type="button" class="btn danger small" data-srr="' + r.id + '">Reject</button>' : '') +
                  '</td></tr>';
              }).join('') + '</tbody></table></div>' : '<div class="empty small">No pending stock requests from centres.</div>') +
            '</div>' +
            '<div class="card" style="margin-bottom:0"><h3>Defective Return Challans to Confirm (' + openReturns.length + ')</h3>' +
            (openReturns.length ? '<div class="table-wrap"><table><thead><tr><th>Challan</th><th>Centre</th><th>Part</th><th>Defective Qty</th><th>Action</th></tr></thead><tbody>' +
              openReturns.map(function (ch) {
                return '<tr><td class="mono">' + esc(ch.challan_no) + '</td><td>' + esc(ch.centre_name) + '</td><td>' + esc(ch.part_name) + '</td><td class="tnum">' + ch.qty_defective + '</td>' +
                  '<td><button type="button" class="btn small" data-chc="' + ch.id + '">Confirm Defective Receipt</button></td></tr>';
              }).join('') + '</tbody></table></div>' : '<div class="empty small">No pending return challans awaiting receipt.</div>') +
            '</div></div>';

        } else if (!selRange) {
          // LEVEL 2: RANGES UNDER SELECTED PRODUCT + PRODUCT PREDEFINED PROBLEMS
          var prodRanges = ranges.filter(function (r) { return r.product_id === selProd.id; });
          var prodProblems = problems.filter(function (pr) { return pr.product_id === selProd.id; });

          viewHtml =
            '<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:12px">' +
            '<div><h3 style="margin:0">Ranges under ' + esc(selProd.name) + ' (<span class="mono">' + esc(selProd.code) + '</span>)</h3>' +
            '<div class="sub">Each Range has a unique 2-letter uppercase code (e.g. PR, SG, DL).</div></div>' +
            '<button type="button" class="btn small" id="lvl-add-range">+ Add Range under ' + esc(selProd.code) + '</button></div>' +
            (prodRanges.length ? '<div class="table-wrap"><table><thead><tr><th>Code</th><th>Range Name</th><th>Models</th><th>Status</th><th>Action</th></tr></thead><tbody>' +
              prodRanges.map(function (r) {
                return '<tr><td class="mono strong">' + esc(r.code) + '</td>' +
                  '<td><button type="button" class="btn ghost small" data-pick-range="' + r.id + '" style="font-weight:700;color:var(--navy)">' + esc(r.name) + ' &rsaquo;</button></td>' +
                  '<td class="tnum">' + (r.models_count || 0) + '</td>' +
                  '<td>' + statusBadge(r.active ? 'active' : 'inactive') + '</td>' +
                  '<td style="display:flex;gap:6px"><button type="button" class="btn small secondary" data-pick-range="' + r.id + '">Open Models</button>' +
                  '<button type="button" class="btn ghost small" data-toggle-r="' + r.id + '" data-act="' + (r.active ? '0' : '1') + '">' + (r.active ? 'Disable' : 'Enable') + '</button></td></tr>';
              }).join('') + '</tbody></table></div>' : '<div class="empty small">No ranges created under this product yet. Click "+ Add Range" above.</div>') +
            '</div>' +
            '<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:10px">' +
            '<h3 style="margin:0">Predefined Customer Fault Problems (' + esc(selProd.name) + ')</h3>' +
            '<button type="button" class="btn small secondary" id="inv-add-prob">+ Add Problem</button></div>' +
            (prodProblems.length ? '<div class="table-wrap"><table><thead><tr><th>Fault Description</th><th>Status</th><th>Action</th></tr></thead><tbody>' +
              prodProblems.map(function (pr) {
                return '<tr><td><b>' + esc(pr.label) + '</b></td><td>' + statusBadge(pr.active ? 'active' : 'inactive') + '</td>' +
                  '<td><button type="button" class="btn ghost small" data-toggle-pr="' + pr.id + '" data-act="' + (pr.active ? '0' : '1') + '">' + (pr.active ? 'Disable' : 'Enable') + '</button></td></tr>';
              }).join('') + '</tbody></table></div>' : '<div class="empty small">No predefined faults yet for this product.</div>') +
            '</div>';

        } else if (!selModel) {
          // LEVEL 3: MODELS UNDER SELECTED PRODUCT > RANGE
          var rangeModels = models.filter(function (m) { return m.range_id === selRange.id; });

          viewHtml =
            '<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:12px">' +
            '<div><h3 style="margin:0">Models in ' + esc(selProd.name) + ' &rsaquo; ' + esc(selRange.name) + ' (<span class="mono">' + esc(selRange.code) + '</span>)</h3>' +
            '<div class="sub">Click any Model to manage its quantity-only Spare Parts and Serial Batches.</div></div>' +
            '<button type="button" class="btn small" id="lvl-add-model">+ Add Model in ' + esc(selRange.code) + '</button></div>' +
            (rangeModels.length ? '<div class="table-wrap"><table><thead><tr><th>Model Code</th><th>Model Name</th><th>Size / Colour</th><th>Last Seq #</th><th>Spare Parts</th><th>Batches</th><th>Status</th><th>Action</th></tr></thead><tbody>' +
              rangeModels.map(function (m) {
                return '<tr><td class="mono strong">' + esc(m.code) + '</td>' +
                  '<td><button type="button" class="btn ghost small" data-pick-model="' + m.id + '" style="font-weight:700;color:var(--navy)">' + esc(m.name) + ' &rsaquo;</button></td>' +
                  '<td>' + esc((m.size || '—') + ' / ' + (m.colour || '—')) + '</td>' +
                  '<td class="mono tnum">' + String(m.last_seq || 0).padStart(6, '0') + '</td>' +
                  '<td class="tnum">' + (m.parts_count || 0) + '</td>' +
                  '<td class="tnum">' + (m.batches_count || 0) + '</td>' +
                  '<td>' + statusBadge(m.active ? 'active' : 'inactive') + '</td>' +
                  '<td style="display:flex;gap:6px"><button type="button" class="btn small secondary" data-pick-model="' + m.id + '">Spare Parts &amp; Batches</button>' +
                  '<button type="button" class="btn ghost small" data-toggle-m="' + m.id + '" data-act="' + (m.active ? '0' : '1') + '">' + (m.active ? 'Disable' : 'Enable') + '</button></td></tr>';
              }).join('') + '</tbody></table></div>' : '<div class="empty small">No models in this range yet. Click "+ Add Model" to create one.</div>') +
            '</div>';

        } else {
          // LEVEL 4: MODEL SPARE PARTS (QUANTITY ONLY: GOOD & DEFECTIVE) + ATOMIC SERIAL BATCHES + OEM EXPORT
          var modelParts = spareParts.filter(function (pt) { return pt.model_id === selModel.id; });
          var modelBatches = batches.filter(function (b) { return b.model_id === selModel.id; });
          var modelSerials = serials.filter(function (s) { return s.model_id === selModel.id; });
          var nextSeqNum = String((selModel.last_seq || 0) + 1).padStart(6, '0');

          viewHtml =
            '<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:12px">' +
            '<div><h3 style="margin:0">Spare Parts for ' + esc(selModel.name) + ' (<span class="mono">' + esc(selModel.code) + '</span>)</h3>' +
            '<div class="sub">Quantity-only per Model, per Centre (Good &amp; Defective counts — NO codes or barcodes).</div></div>' +
            '<button type="button" class="btn small" id="lvl-add-part">+ Spare Part</button></div>' +
            (modelParts.length ? '<div class="table-wrap"><table><thead><tr><th>Spare Part</th><th>WH Good</th><th>WH Def</th><th>Sent to Centres</th><th>Def Returned</th><th>Per-Centre Stock</th><th>Actions</th></tr></thead><tbody>' +
              modelParts.map(function (pt) {
                var cBadges = (pt.by_centre || []).filter(function (c) {
                  return c.good_qty > 0 || c.good_received > 0 || c.defective_qty > 0 || c.defective_returned_owner > 0;
                }).map(function (c) {
                  return '<div class="small">' + esc(c.centre_name.replace(' Service Centre', '')) + ': <b>' + c.good_qty + '</b> good' + (c.defective_qty > 0 ? ' · ' + c.defective_qty + ' def' : '') + '</div>';
                }).join('') || '<span class="muted small">None issued yet</span>';
                return '<tr>' +
                  '<td><b>' + esc(pt.name) + '</b></td>' +
                  '<td class="tnum strong">' + pt.warehouse_good + '</td>' +
                  '<td class="tnum">' + pt.warehouse_defective + '</td>' +
                  '<td class="tnum">' + pt.good_given_total + '</td>' +
                  '<td class="tnum">' + pt.defective_received_total + '</td>' +
                  '<td>' + cBadges + '</td>' +
                  '<td><div style="display:flex;gap:6px;flex-wrap:wrap">' +
                  '<button type="button" class="btn small" data-issue-part="' + pt.id + '" data-pname="' + esc(pt.name) + '" data-wh="' + pt.warehouse_good + '">Issue Good</button>' +
                  '<button type="button" class="btn secondary small" data-restock-part="' + pt.id + '" data-pname="' + esc(pt.name) + '">+ WH Good</button>' +
                  '</div></td></tr>';
              }).join('') + '</tbody></table></div>' : '<div class="empty small">No spare parts created for this model yet. Click "+ Spare Part" to add one.</div>') +
            '</div>' +
            '<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:12px">' +
            '<div><h3 style="margin:0">Serial Batches &amp; OEM Export (' + esc(selModel.code) + ')</h3>' +
            '<div class="sub">Per-variant sequence never resets. Next serial starts at <b class="mono">#' + nextSeqNum + '</b>.</div></div>' +
            '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
            '<button type="button" class="btn amber small" id="lvl-add-batch">+ Generate Batch</button>' +
            '<button type="button" class="btn secondary small" id="lvl-export-all">Export All OEM Excel</button>' +
            '</div></div>' +
            (modelBatches.length ? '<div class="table-wrap"><table><thead><tr><th>Batch No</th><th>Mfg Date</th><th>Serial Range</th><th>Total</th><th>Active / Reg / Cancel</th><th>OEM Excel</th></tr></thead><tbody>' +
              modelBatches.map(function (b) {
                return '<tr><td class="mono strong">' + esc(b.batch_no) + '</td><td>' + esc(b.mfg_date || '—') + '</td>' +
                  '<td class="mono">' + esc(b.serial_range || '—') + '</td><td class="tnum">' + b.total + '</td>' +
                  '<td class="tnum">' + b.active + ' / ' + b.registered + ' / ' + b.cancelled + '</td>' +
                  '<td><button type="button" class="btn ghost small" data-exp-batch="' + b.id + '">Export OEM XLSX</button></td></tr>';
              }).join('') + '</tbody></table></div>' : '<div class="empty small">No serial batches generated for this model yet.</div>') +
            (modelSerials.length ? '<h4 class="mt">Latest Serials (' + modelSerials.length + ')</h4><div class="table-wrap"><table><thead><tr><th>Serial No</th><th>Batch</th><th>Status</th><th>Action</th></tr></thead><tbody>' +
              modelSerials.slice(0, 20).map(function (s) {
                return '<tr><td class="mono strong">' + esc(s.serial_no) + '</td><td class="mono">' + esc(s.batch_no) + '</td><td>' + statusBadge(s.status) + '</td>' +
                  '<td>' + (s.status === 'active' ? '<button type="button" class="btn danger small" data-cans="' + esc(s.serial_no) + '">Cancel</button>' : '—') + '</td></tr>';
              }).join('') + '</tbody></table></div>' : '') +
            '</div>';
        }

        body.innerHTML = crumbHtml + actionBarHtml + viewHtml;

        // Breadcrumb clicks
        var bcRoot = body.querySelector('#bc-root');
        if (bcRoot) bcRoot.onclick = function () { STATE.inv = { productId: null, rangeId: null, modelId: null }; load(); };
        var bcProd = body.querySelector('#bc-prod');
        if (bcProd) bcProd.onclick = function () { STATE.inv.rangeId = null; STATE.inv.modelId = null; load(); };
        var bcRange = body.querySelector('#bc-range');
        if (bcRange) bcRange.onclick = function () { STATE.inv.modelId = null; load(); };

        // Drill-down clicks
        body.querySelectorAll('[data-pick-prod]').forEach(function (b) {
          b.onclick = function () { STATE.inv = { productId: Number(b.dataset.pickProd), rangeId: null, modelId: null }; load(); };
        });
        body.querySelectorAll('[data-pick-range]').forEach(function (b) {
          b.onclick = function () { STATE.inv.rangeId = Number(b.dataset.pickRange); STATE.inv.modelId = null; load(); };
        });
        body.querySelectorAll('[data-pick-model]').forEach(function (b) {
          b.onclick = function () { STATE.inv.modelId = Number(b.dataset.pickModel); load(); };
        });

        // Toggles
        body.querySelectorAll('[data-toggle-p]').forEach(function (b) {
          b.onclick = async function () { await Api.put('/api/v1/products/' + b.dataset.toggleP, { active: b.dataset.act === '1' }); load(); };
        });
        body.querySelectorAll('[data-toggle-r]').forEach(function (b) {
          b.onclick = async function () { await Api.put('/api/v1/ranges/' + b.dataset.toggleR, { active: b.dataset.act === '1' }); load(); };
        });
        body.querySelectorAll('[data-toggle-m]').forEach(function (b) {
          b.onclick = async function () { await Api.put('/api/v1/models/' + b.dataset.toggleM, { active: b.dataset.act === '1' }); load(); };
        });
        body.querySelectorAll('[data-toggle-pr]').forEach(function (b) {
          b.onclick = async function () { await Api.put('/api/v1/problems/' + b.dataset.togglePr, { active: b.dataset.act === '1' }); load(); };
        });

        // Inline Modal 1: + Product
        function openProductModal() {
          var m = openModal('Add New Product',
            '<div class="form-row"><div class="field"><label>2-Letter Product Code *</label><input id="np-c" maxlength="2" placeholder="BL" style="text-transform:uppercase"></div>' +
            '<div class="field"><label>Product Name *</label><input id="np-n" placeholder="Blender"></div></div>' +
            '<div class="form-row cols-3"><div class="field"><label>Default Months</label><input id="np-m" type="number" value="24"></div>' +
            '<div class="field"><label>Motor Months</label><input id="np-mm" type="number"></div><div class="field"><label>Electrical Months</label><input id="np-em" type="number"></div></div>' +
            '<div class="modal-actions"><button type="button" class="btn" id="np-go">Save Product</button></div>'
          );
          m.querySelector('#np-go').onclick = async function () {
            try {
              var created = await Api.post('/api/v1/products', {
                code: m.querySelector('#np-c').value.trim().toUpperCase(),
                name: m.querySelector('#np-n').value.trim(),
                default_warranty_months: Number(m.querySelector('#np-m').value || 24),
                motor_warranty_months: m.querySelector('#np-mm').value || null,
                electrical_warranty_months: m.querySelector('#np-em').value || null
              });
              toast('Product created (' + created.code + ')', 'success');
              STATE.inv = { productId: created.id, rangeId: null, modelId: null };
              closeModal(); load();
            } catch (e) { toast(e.message, 'error'); }
          };
        }

        // Inline Modal 2: + Range
        function openRangeModal() {
          var prodOpts = products.map(function (p) {
            return '<option value="' + p.id + '"' + (selProd && p.id === selProd.id ? ' selected' : '') + '>' + esc(p.name + ' (' + p.code + ')') + '</option>';
          }).join('');
          var m = openModal('Add Range under Product',
            '<div class="field"><label>Product *</label><select id="nr-p">' + prodOpts + '</select></div>' +
            '<div class="form-row"><div class="field"><label>2-Letter Range Code *</label><input id="nr-c" maxlength="2" placeholder="DL" style="text-transform:uppercase"></div>' +
            '<div class="field"><label>Range Name *</label><input id="nr-n" placeholder="DELUXE"></div></div>' +
            '<div class="modal-actions"><button type="button" class="btn" id="nr-go">Save Range</button></div>'
          );
          m.querySelector('#nr-go').onclick = async function () {
            try {
              var created = await Api.post('/api/v1/ranges', {
                product_id: Number(m.querySelector('#nr-p').value),
                code: m.querySelector('#nr-c').value.trim().toUpperCase(),
                name: m.querySelector('#nr-n').value.trim()
              });
              toast('Range created (' + created.code + ')', 'success');
              STATE.inv = { productId: created.product_id, rangeId: created.id, modelId: null };
              closeModal(); load();
            } catch (e) { toast(e.message, 'error'); }
          };
        }

        // Inline Modal 3: + Model
        function openModelModal() {
          var initProdId = selProd ? selProd.id : (products[0] && products[0].id);
          function rangeOptsFor(pid) {
            return ranges.filter(function (r) { return r.product_id === pid; }).map(function (r) {
              return '<option value="' + r.id + '"' + (selRange && r.id === selRange.id ? ' selected' : '') + '>' + esc(r.name + ' (' + r.code + ')') + '</option>';
            }).join('');
          }
          var m = openModal('Add Model under Product & Range',
            '<div class="form-row"><div class="field"><label>Product *</label><select id="nm-p">' +
            products.map(function (p) { return '<option value="' + p.id + '"' + (p.id === initProdId ? ' selected' : '') + '>' + esc(p.name + ' (' + p.code + ')') + '</option>'; }).join('') +
            '</select></div><div class="field"><label>Range *</label><select id="nm-r">' + rangeOptsFor(initProdId) + '</select></div></div>' +
            '<div class="form-row"><div class="field"><label>Model Code *</label><input id="nm-c" placeholder="AURA" style="text-transform:uppercase"></div>' +
            '<div class="field"><label>Model Name *</label><input id="nm-n" placeholder="Aura 1200mm"></div></div>' +
            '<div class="form-row"><div class="field"><label>Size (Optional)</label><input id="nm-sz" placeholder="1200mm"></div>' +
            '<div class="field"><label>Colour (Optional)</label><input id="nm-cl" placeholder="Smoked Brown"></div></div>' +
            '<div class="modal-actions"><button type="button" class="btn" id="nm-go">Save Model</button></div>'
          );
          m.querySelector('#nm-p').onchange = function () {
            m.querySelector('#nm-r').innerHTML = rangeOptsFor(Number(m.querySelector('#nm-p').value));
          };
          m.querySelector('#nm-go').onclick = async function () {
            try {
              var created = await Api.post('/api/v1/models', {
                product_id: Number(m.querySelector('#nm-p').value),
                range_id: Number(m.querySelector('#nm-r').value),
                code: m.querySelector('#nm-c').value.trim().toUpperCase(),
                name: m.querySelector('#nm-n').value.trim(),
                size: m.querySelector('#nm-sz').value.trim() || null,
                colour: m.querySelector('#nm-cl').value.trim() || null
              });
              toast('Model created (' + created.code + ')', 'success');
              STATE.inv = { productId: created.product_id, rangeId: created.range_id, modelId: created.id };
              closeModal(); load();
            } catch (e) { toast(e.message, 'error'); }
          };
        }

        // Inline Modal 4: + Spare Part (Quantity-Only, NO code)
        function openSparePartModal() {
          var modOpts = models.map(function (m) {
            return '<option value="' + m.id + '"' + (selModel && m.id === selModel.id ? ' selected' : '') + '>' + esc(m.product_code + ' / ' + m.range_code + ' — ' + m.name + ' (' + m.code + ')') + '</option>';
          }).join('');
          var m = openModal('Add Spare Part (Quantity Only)',
            '<div class="callout" style="margin-top:0">Spare parts are tracked by <b>Name + Good/Defective Quantity</b> per Model and per Centre. No code or barcode is required.</div>' +
            '<div class="field"><label>Model *</label><select id="nsp-m">' + modOpts + '</select></div>' +
            '<div class="form-row"><div class="field"><label>Spare Part Name *</label><input id="nsp-n" placeholder="e.g. Ball Bearing 6202"></div>' +
            '<div class="field"><label>Initial Warehouse Good Qty</label><input id="nsp-q" type="number" min="0" value="50"></div></div>' +
            '<div class="modal-actions"><button type="button" class="btn" id="nsp-go">Save Spare Part</button></div>'
          );
          m.querySelector('#nsp-go').onclick = async function () {
            try {
              var mid = Number(m.querySelector('#nsp-m').value);
              await Api.post('/api/v1/inventory/models/' + mid + '/parts', {
                name: m.querySelector('#nsp-n').value.trim(),
                initial_good_qty: Number(m.querySelector('#nsp-q').value || 0)
              });
              var modObj = models.find(function (x) { return x.id === mid; });
              if (modObj) STATE.inv = { productId: modObj.product_id, rangeId: modObj.range_id, modelId: modObj.id };
              toast('Spare part added', 'success'); closeModal(); load();
            } catch (e) { toast(e.message, 'error'); }
          };
        }

        // Inline Modal 5: + Batch (Atomic Serial Allocation)
        function openBatchModal() {
          var modOpts = models.map(function (m) {
            return '<option value="' + m.id + '"' + (selModel && m.id === selModel.id ? ' selected' : '') + '>' + esc(m.code + ' — ' + m.name + ' (Next #' + String((m.last_seq || 0) + 1).padStart(6, '0') + ')') + '</option>';
          }).join('');
          var m = openModal('Generate Atomic Serial Batch',
            '<div class="field"><label>Model Variant *</label><select id="nb-m">' + modOpts + '</select></div>' +
            '<div class="form-row"><div class="field"><label>Quantity (1–10000) *</label><input id="nb-q" type="number" min="1" max="10000" value="50"></div>' +
            '<div class="field"><label>Manufacturing Date *</label><input id="nb-d" type="date" value="' + new Date().toISOString().slice(0, 10) + '"></div></div>' +
            '<div class="modal-actions"><button type="button" class="btn amber" id="nb-go">Generate Serials</button></div>'
          );
          m.querySelector('#nb-go').onclick = async function () {
            try {
              var mid = Number(m.querySelector('#nb-m').value);
              var res = await Api.post('/api/v1/serials/generate', {
                model_id: mid,
                quantity: Number(m.querySelector('#nb-q').value),
                mfg_date: m.querySelector('#nb-d').value
              });
              var modObj = models.find(function (x) { return x.id === mid; });
              if (modObj) STATE.inv = { productId: modObj.product_id, rangeId: modObj.range_id, modelId: modObj.id };
              toast('Batch ' + res.batch_no + ' (' + String(res.seq_start).padStart(6, '0') + '–' + String(res.seq_end).padStart(6, '0') + ') generated', 'success');
              closeModal(); load();
            } catch (e) { toast(e.message, 'error'); }
          };
        }

        body.querySelector('#inv-add-prod').onclick = openProductModal;
        body.querySelector('#inv-add-range').onclick = openRangeModal;
        body.querySelector('#inv-add-model').onclick = openModelModal;
        body.querySelector('#inv-add-part').onclick = openSparePartModal;
        body.querySelector('#inv-add-batch').onclick = openBatchModal;

        var lvlRangeBtn = body.querySelector('#lvl-add-range');
        if (lvlRangeBtn) lvlRangeBtn.onclick = openRangeModal;
        var lvlModelBtn = body.querySelector('#lvl-add-model');
        if (lvlModelBtn) lvlModelBtn.onclick = openModelModal;
        var lvlPartBtn = body.querySelector('#lvl-add-part');
        if (lvlPartBtn) lvlPartBtn.onclick = openSparePartModal;
        var lvlBatchBtn = body.querySelector('#lvl-add-batch');
        if (lvlBatchBtn) lvlBatchBtn.onclick = openBatchModal;

        var addProbBtn = body.querySelector('#inv-add-prob');
        if (addProbBtn && selProd) {
          addProbBtn.onclick = function () {
            var m = openModal('Add Problem for ' + selProd.name,
              '<div class="field"><label>Problem Label *</label><input id="npr-l" placeholder="e.g. Capacitor weak or speed drop"></div>' +
              '<div class="modal-actions"><button type="button" class="btn" id="npr-go">Save Problem</button></div>'
            );
            m.querySelector('#npr-go').onclick = async function () {
              try {
                await Api.post('/api/v1/problems', { product_id: selProd.id, label: m.querySelector('#npr-l').value });
                toast('Problem added', 'success'); closeModal(); load();
              } catch (e) { toast(e.message, 'error'); }
            };
          };
        }

        // Issue Good to Centre
        body.querySelectorAll('[data-issue-part]').forEach(function (b) {
          b.onclick = function () {
            var pid = Number(b.dataset.issuePart);
            var m = openModal('Issue Good Stock to Centre — ' + b.dataset.pname,
              '<div class="callout" style="margin-top:0">Warehouse Good Available: <b>' + esc(b.dataset.wh) + '</b> pcs</div>' +
              '<div class="field"><label>Service Centre *</label><select id="ig-c">' +
              centres.map(function (c) { return '<option value="' + c.id + '">' + esc(c.name) + '</option>'; }).join('') +
              '</select></div>' +
              '<div class="field"><label>Quantity to Issue *</label><input id="ig-q" type="number" min="1" value="10"></div>' +
              '<div class="modal-actions"><button type="button" class="btn" id="ig-go">Send Good to Centre</button></div>'
            );
            m.querySelector('#ig-go').onclick = async function () {
              try {
                await Api.post('/api/v1/inventory/parts/' + pid + '/issue-centre', {
                  centre_id: Number(m.querySelector('#ig-c').value),
                  qty: Number(m.querySelector('#ig-q').value)
                });
                toast('Good spare parts issued to centre', 'success'); closeModal(); load();
              } catch (e) { toast(e.message, 'error'); }
            };
          };
        });

        // Restock Warehouse Good
        body.querySelectorAll('[data-restock-part]').forEach(function (b) {
          b.onclick = function () {
            var pid = Number(b.dataset.restockPart);
            var m = openModal('Add Warehouse Good Stock — ' + b.dataset.pname,
              '<div class="field"><label>Add Good Qty *</label><input id="rs-q" type="number" min="1" value="25"></div>' +
              '<div class="modal-actions"><button type="button" class="btn" id="rs-go">Add Good Qty</button></div>'
            );
            m.querySelector('#rs-go').onclick = async function () {
              try {
                await Api.post('/api/v1/inventory/parts/' + pid + '/restock', { qty: Number(m.querySelector('#rs-q').value) });
                toast('Warehouse Good stock updated', 'success'); closeModal(); load();
              } catch (e) { toast(e.message, 'error'); }
            };
          };
        });

        // Fulfill / Reject pending stock requests from Level 0
        body.querySelectorAll('[data-fulfill-req]').forEach(function (b) {
          b.onclick = async function () {
            try {
              await Api.post('/api/v1/stock/requests/' + b.dataset.fulfillReq + '/fulfill', { qty: Number(b.dataset.q) });
              toast('Good stock sent & synced with Service Centre', 'success'); load();
            } catch (e) { toast(e.message, 'error'); }
          };
        });
        body.querySelectorAll('[data-srr]').forEach(function (b) {
          b.onclick = async function () { await Api.post('/api/v1/stock/requests/' + b.dataset.srr + '/reject'); toast('Request rejected', 'success'); load(); };
        });
        body.querySelectorAll('[data-chc]').forEach(function (b) {
          b.onclick = async function () { await Api.post('/api/v1/stock/challans/' + b.dataset.chc + '/confirm'); toast('Defective return confirmed into Warehouse', 'success'); load(); };
        });

        // OEM Excel export & cancel serial
        var expAll = body.querySelector('#lvl-export-all');
        if (expAll) expAll.onclick = function () { Api.download('/api/v1/serials/export', null, 'oem-serials.xlsx'); };
        body.querySelectorAll('[data-exp-batch]').forEach(function (b) {
          b.onclick = function () { Api.download('/api/v1/serials/export', { batch_id: b.dataset.expBatch }, 'oem-serials-batch-' + b.dataset.expBatch + '.xlsx'); };
        });
        body.querySelectorAll('[data-cans]').forEach(function (b) {
          b.onclick = function () {
            var m = openModal('Cancel Serial ' + b.dataset.cans,
              '<div class="field"><label>Compulsory Reason *</label><input id="cs-r" placeholder="Damaged prior to dispatch"></div>' +
              '<div class="modal-actions"><button type="button" class="btn danger" id="cs-go">Confirm Cancel</button></div>'
            );
            m.querySelector('#cs-go').onclick = async function () {
              try {
                await Api.post('/api/v1/serials/' + encodeURIComponent(b.dataset.cans) + '/cancel', { reason: m.querySelector('#cs-r').value });
                toast('Serial cancelled', 'success'); closeModal(); load();
              } catch (e) { toast(e.message, 'error'); }
            };
          };
        });
      } catch (e) {
        showAlert(body, e.message || 'Unable to load unified inventory.', 'error');
      }
    }
    load();
  }

  // ---------- 11. WARRANTIES (VERIFICATION & OWNERSHIP TRANSFER) ----------
  async function renderWarranties() {
    var ws = currentWorkspace();
    var isOwner = ws.role === 'owner';
    renderStaffShell('#/app/warranties', 'Warranty Registrations & Verification', '<div class="loading"><div class="spinner"></div>Loading warranties…</div>');
    var body = document.getElementById('main-body');
    var curSearch = '';
    var curStatus = '';

    async function load() {
      try {
        var q = { page_size: 60 };
        if (curSearch) q.search = curSearch;
        if (curStatus) q.status = curStatus;
        var data = await Api.get('/api/v1/warranties', q);
        var items = Api.itemsOf(data).items;

        var toolbar = '<div class="card"><div class="toolbar">' +
          '<div class="field"><label for="w-q">Search</label><input id="w-q" type="text" value="' + esc(curSearch) + '" placeholder="Serial No, Customer, Mobile, Dealer"></div>' +
          '<div class="field"><label for="w-st">Status</label><select id="w-st"><option value="">All Statuses</option>' +
          '<option value="active"' + (curStatus === 'active' ? ' selected' : '') + '>Active</option>' +
          '<option value="expired"' + (curStatus === 'expired' ? ' selected' : '') + '>Expired</option>' +
          '</select></div>' +
          '<button type="button" class="btn small" id="w-go">Filter</button>' +
          '</div></div>';

        var tbl = items.length ? '<div class="table-wrap"><table><thead><tr><th>Serial &amp; Product</th><th>Customer &amp; Dealer</th><th>Purchase &amp; Expiry</th><th>Verification</th><th>Status</th><th>Actions</th></tr></thead><tbody>' +
          items.map(function (w) {
            var proofCount = [w.photo_product_url, w.photo_serial_url, w.photo_card_url].filter(Boolean).length;
            return '<tr><td><b class="mono">' + esc(w.serial_no) + '</b><div class="sub">' + esc((w.product_name || '') + (w.model_name ? ' · ' + w.model_name : '')) + '</div></td>' +
              '<td><b>' + esc(w.customer_name || '—') + '</b><div class="sub">' + esc(w.customer_mobile || '') + (w.dealer_name ? ' · ' + esc(w.dealer_name) : '') + '</div></td>' +
              '<td><div>Purchased: ' + esc(w.purchase_date || '—') + '</div><div class="sub">Expires: <b>' + esc(w.expiry_date || '—') + '</b></div></td>' +
              '<td>' + (w.manual_verified ? badge('Verified', 'green') + '<div class="sub">' + esc(w.manual_verified_by || '') + '</div>' : badge('Pending Review', 'amber')) +
              '<div class="sub">' + proofCount + '/3 proof photos</div></td>' +
              '<td>' + statusBadge(w.status) + '</td>' +
              '<td><div style="display:flex;gap:5px;flex-wrap:wrap">' +
              '<button type="button" class="btn small secondary" data-w-view="' + w.id + '">Inspect</button>' +
              (isOwner && !w.manual_verified ? '<button type="button" class="btn small" data-w-ver="' + w.id + '">Verify</button>' : '') +
              (isOwner ? '<button type="button" class="btn ghost small" data-w-tr="' + w.id + '">Transfer</button>' : '') +
              '</div></td></tr>';
          }).join('') + '</tbody></table></div>' : '<div class="card"><div class="empty">No warranties match your filters.</div></div>';

        body.innerHTML = toolbar + tbl;
        body.querySelector('#w-go').onclick = function () {
          curSearch = body.querySelector('#w-q').value.trim();
          curStatus = body.querySelector('#w-st').value;
          load();
        };
        body.querySelectorAll('[data-w-view]').forEach(function (b) {
          b.onclick = function () {
            var w = items.find(function (x) { return String(x.id) === String(b.dataset.wView); });
            if (!w) return;
            var th = (w.transfer_history || []).length
              ? '<ul class="timeline mt">' + w.transfer_history.map(function (t) {
                  return '<li class="done"><div class="t-title">' + esc(t.from_customer_name) + ' &rarr; ' + esc(t.to_customer_name) + ' (' + esc(t.to_customer_mobile) + ')</div>' +
                    '<div class="t-date">' + esc(t.transfer_date || '') + ' · By ' + esc(t.transferred_by || '') + ' · ' + esc(t.reason || '') + '</div></li>';
                }).join('') + '</ul>'
              : '<div class="small muted">No ownership transfers recorded.</div>';
            openModal('Warranty Details — ' + (w.serial_no || ''),
              '<dl class="kv">' +
              '<dt>Serial No</dt><dd><b class="mono">' + esc(w.serial_no) + '</b> ' + statusBadge(w.status) + '</dd>' +
              '<dt>Product / Model</dt><dd>' + esc((w.product_name || '—') + ' — ' + (w.model_name || '—')) + '</dd>' +
              '<dt>Customer</dt><dd>' + esc(w.customer_name || '—') + ' · ' + esc(w.customer_mobile || '—') + '</dd>' +
              '<dt>Dealer &amp; Invoice</dt><dd>' + esc((w.dealer_name || '—') + (w.dealer_city ? ' (' + w.dealer_city + ')' : '')) + ' · Invoice ' + esc(w.invoice_no || '—') + '</dd>' +
              '<dt>Warranty Dates</dt><dd>Purchased ' + esc(w.purchase_date || '—') + ' · Expires <b>' + esc(w.expiry_date || '—') + '</b>' +
              (w.motor_expiry_date ? ' (Motor: ' + esc(w.motor_expiry_date) + ')' : '') + '</dd>' +
              '<dt>Verification</dt><dd>' + (w.manual_verified ? badge('Verified by ' + (w.manual_verified_by || 'Owner'), 'green') : badge('Pending Owner Review', 'amber')) + '</dd>' +
              '<dt>Uploaded Proofs</dt><dd>Product: ' + esc(w.photo_product_url || '—') + '<br>Serial: ' + esc(w.photo_serial_url || '—') + '<br>Card/Invoice: ' + esc(w.photo_card_url || '—') + '</dd>' +
              '</dl><h4 class="mt">Ownership Transfer History</h4>' + th,
              true
            );
          };
        });
        body.querySelectorAll('[data-w-ver]').forEach(function (b) {
          b.onclick = async function () {
            try {
              await Api.post('/api/v1/warranties/' + b.dataset.wVer + '/verify', {});
              toast('Warranty manually verified', 'success');
              load();
            } catch (e) { toast(e.message, 'error'); }
          };
        });
        body.querySelectorAll('[data-w-tr]').forEach(function (b) {
          b.onclick = function () {
            var w = items.find(function (x) { return String(x.id) === String(b.dataset.wTr); });
            if (!w) return;
            var m = openModal('Transfer Warranty Ownership — ' + (w.serial_no || ''),
              '<p class="small muted">Current Owner: <b>' + esc(w.customer_name) + '</b> (' + esc(w.customer_mobile) + ')</p>' +
              '<div class="form-row"><div class="field"><label for="wt-nm">New Owner Name *</label><input id="wt-nm" placeholder="Full Name"></div>' +
              '<div class="field"><label for="wt-mb">New Owner Mobile *</label><input id="wt-mb" type="tel" placeholder="10-digit mobile"></div></div>' +
              '<div class="form-row"><div class="field"><label for="wt-pr">Proof Reference Note</label><input id="wt-pr" placeholder="Sale receipt / gift memo"></div>' +
              '<div class="field"><label for="wt-rs">Compulsory Transfer Reason *</label><input id="wt-rs" placeholder="e.g. Appliance resold with original bill"></div></div>' +
              '<div class="modal-actions"><button type="button" class="btn" id="wt-go">Transfer Ownership</button></div>'
            );
            m.querySelector('#wt-go').onclick = async function () {
              try {
                await Api.post('/api/v1/warranties/' + w.id + '/transfer', {
                  new_name: m.querySelector('#wt-nm').value.trim(),
                  new_mobile: m.querySelector('#wt-mb').value.trim(),
                  proof_note: m.querySelector('#wt-pr').value.trim(),
                  reason: m.querySelector('#wt-rs').value.trim()
                });
                toast('Warranty ownership transferred', 'success');
                closeModal();
                load();
              } catch (e) { toast(e.message, 'error'); }
            };
          };
        });
      } catch (e) {
        showAlert(body, e.message || 'Unable to load warranties.', 'error');
      }
    }
    load();
  }

  // ---------- 12. REPLACEMENTS (APPROVAL & NEW SERIAL ISSUANCE) ----------
  async function renderReplacements() {
    var ws = currentWorkspace();
    var isOwner = ws.role === 'owner';
    renderStaffShell('#/app/replacements', 'Unit Replacement Requests', '<div class="loading"><div class="spinner"></div>Loading replacement requests…</div>',
      (ws.role === 'centre_admin' ? '<button type="button" class="btn small" id="rep-new">+ Request Replacement</button>' : '')
    );
    var body = document.getElementById('main-body');
    var curStatus = '';

    async function load() {
      try {
        var q = {};
        if (curStatus) q.status = curStatus;
        var data = await Api.get('/api/v1/replacements', q);
        var items = Api.itemsOf(data).items;

        var flowGuide =
          '<div class="card" style="margin-bottom:16px">' +
          '<h3 style="margin-bottom:8px">How Unit Replacement Requests Work</h3>' +
          '<div class="grid cols-3">' +
          '<div class="callout" style="margin:0"><b>1. Raised for Unrepairable Units</b><div class="small" style="margin-top:4px">Technician or Service Centre Manager logs an inspection &amp; reason when a unit under warranty cannot be fixed with spare parts (no spares deducted).</div></div>' +
          '<div class="callout" style="margin:0"><b>2. Owner Approval &amp; New Serial</b><div class="small" style="margin-top:4px">Owner approves to auto-generate a new replacement serial number inheriting the original remaining Standard, Motor &amp; Electrical warranty dates.</div></div>' +
          '<div class="callout" style="margin:0"><b>3. Timeline &amp; Customer Sync</b><div class="small" style="margin-top:4px">Updates the complaint timeline with <i>Replacement Issued</i> and dispatches SMS/WhatsApp notification to the customer.</div></div>' +
          '</div></div>';

        var toolbar = '<div class="card"><div class="toolbar">' +
          '<div class="field"><label for="rp-st">Request Status</label><select id="rp-st"><option value="">All Statuses</option>' +
          '<option value="requested"' + (curStatus === 'requested' ? ' selected' : '') + '>Requested</option>' +
          '<option value="issued"' + (curStatus === 'issued' ? ' selected' : '') + '>Issued</option>' +
          '<option value="rejected"' + (curStatus === 'rejected' ? ' selected' : '') + '>Rejected</option>' +
          '</select></div>' +
          '<button type="button" class="btn small" id="rp-go">Filter</button>' +
          '</div></div>';

        var tbl = items.length ? '<div class="table-wrap"><table><thead><tr><th>Complaint</th><th>Old Serial &rarr; New Serial</th><th>Inspection &amp; Reason</th><th>Status</th><th>Decision</th><th>Actions</th></tr></thead><tbody>' +
          items.map(function (r) {
            var btns = ['<button type="button" class="btn small secondary" data-rp-cmp="' + r.complaint_id + '">Inspect Complaint</button>'];
            if (isOwner && r.status === 'requested') {
              btns.push('<button type="button" class="btn small" data-rp-app="' + r.id + '">Approve &amp; Issue Serial</button>');
              btns.push('<button type="button" class="btn danger small" data-rp-rej="' + r.id + '">Reject</button>');
            }
            return '<tr><td class="mono strong">' + esc(r.complaint_no || ('#' + r.complaint_id)) + '<div class="sub">' + fmtDate(r.created_at) + '</div></td>' +
              '<td><span class="mono">' + esc(r.old_serial_no || '—') + '</span>' +
              (r.new_serial_no ? '<div class="sub">&rarr; <b class="mono" style="color:var(--green)">' + esc(r.new_serial_no) + '</b></div>' : '<div class="sub">Awaiting new serial</div>') + '</td>' +
              '<td><div>' + esc(r.reason || '—') + '</div>' + (r.inspection ? '<div class="sub">' + esc(r.inspection) + '</div>' : '') + '</td>' +
              '<td>' + statusBadge(r.status) + '</td>' +
              '<td>' + esc(r.decided_by || 'Pending Owner') + '</td>' +
              '<td style="display:flex;gap:5px;flex-wrap:wrap">' + btns.join('') + '</td></tr>';
          }).join('') + '</tbody></table></div>' : '<div class="card"><div class="empty">No replacement requests found.</div></div>';

        body.innerHTML = flowGuide + toolbar + tbl;
        body.querySelector('#rp-go').onclick = function () {
          curStatus = body.querySelector('#rp-st').value;
          load();
        };
        body.querySelectorAll('[data-rp-cmp]').forEach(function (b) {
          b.onclick = function () { openComplaintDetail(Number(b.dataset.rpCmp), load); };
        });
        body.querySelectorAll('[data-rp-app]').forEach(function (b) {
          b.onclick = async function () {
            try {
              var res = await Api.post('/api/v1/replacements/' + b.dataset.rpApp + '/approve', {});
              toast('Approved! New replacement serial issued: ' + (res.new_serial_no || ''), 'success');
              load();
            } catch (e) { toast(e.message, 'error'); }
          };
        });
        body.querySelectorAll('[data-rp-rej]').forEach(function (b) {
          b.onclick = function () {
            var m = openModal('Reject Replacement Request',
              '<div class="field"><label for="rj-r">Rejection Reason *</label><input id="rj-r" placeholder="e.g. Repairable via spare part replacement"></div>' +
              '<div class="modal-actions"><button type="button" class="btn danger" id="rj-go">Confirm Reject</button></div>'
            );
            m.querySelector('#rj-go').onclick = async function () {
              try {
                await Api.post('/api/v1/replacements/' + b.dataset.rpRej + '/reject', { reason: m.querySelector('#rj-r').value.trim() });
                toast('Replacement request rejected', 'success');
                closeModal();
                load();
              } catch (e) { toast(e.message, 'error'); }
            };
          };
        });
      } catch (e) {
        showAlert(body, e.message || 'Unable to load replacement requests.', 'error');
      }
    }

    var reqNewBtn = document.getElementById('rep-new');
    if (reqNewBtn) reqNewBtn.onclick = async function () {
      try {
        var comps = Api.itemsOf(await Api.get('/api/v1/centre/complaints', { page_size: 50 })).items
          .filter(function (c) { return c.status !== 'closed' && c.status !== 'cancelled' && c.serial_no; });
        if (!comps.length) { toast('No open branch complaints with serial numbers available.', 'error'); return; }
        var m = openModal('Request Unit Replacement',
          '<div class="field"><label for="nr-c">Open Branch Complaint *</label><select id="nr-c">' +
          comps.map(function (c) { return '<option value="' + c.id + '" data-sn="' + esc(c.serial_no) + '">' + esc(c.complaint_no + ' — ' + c.serial_no + ' (' + c.customer_name + ')') + '</option>'; }).join('') +
          '</select></div>' +
          '<div class="field"><label for="nr-sn">Old Serial Number *</label><input id="nr-sn" class="mono" value="' + esc(comps[0].serial_no) + '" readonly></div>' +
          '<div class="field"><label for="nr-rs">Failure Reason *</label><input id="nr-rs" placeholder="e.g. Burnt stator coil unrepairable under warranty"></div>' +
          '<div class="field"><label for="nr-in">Technician Inspection Note</label><input id="nr-in" placeholder="Verified physical seal intact"></div>' +
          '<div class="modal-actions"><button type="button" class="btn" id="nr-go">Submit Replacement Request</button></div>'
        );
        m.querySelector('#nr-c').onchange = function () {
          var opt = m.querySelector('#nr-c').selectedOptions[0];
          if (opt) m.querySelector('#nr-sn').value = opt.dataset.sn || '';
        };
        m.querySelector('#nr-go').onclick = async function () {
          try {
            await Api.post('/api/v1/centre/replacements', {
              complaint_id: Number(m.querySelector('#nr-c').value),
              old_serial_no: m.querySelector('#nr-sn').value,
              reason: m.querySelector('#nr-rs').value.trim(),
              inspection: m.querySelector('#nr-in').value.trim()
            });
            toast('Replacement request submitted to Owner', 'success');
            closeModal();
            load();
          } catch (e) { toast(e.message, 'error'); }
        };
      } catch (e) { toast(e.message, 'error'); }
    };

    load();
  }

  // ---------- 13. CENTRE SPARE PARTS & RETURNS (Service Centre Role) ----------
  async function renderStock() {
    var ws = currentWorkspace();
    if (ws.role === 'owner') {
      location.hash = '#/app/inventory';
      return renderInventoryUnified();
    }
    STATE.stockTab = STATE.stockTab === 'warehouse' ? 'centre' : (STATE.stockTab || 'centre');
    renderStaffShell('#/app/stock', 'Centre Spare Parts & Returns', '<div class="loading"><div class="spinner"></div>Loading centre stock ledger…</div>');
    var body = document.getElementById('main-body');

    async function load() {
      var [partsRes, reqRes, chRes, techsRes] = await Promise.all([
        Api.get('/api/v1/stock/parts'),
        Api.get('/api/v1/stock/requests'),
        Api.get('/api/v1/stock/challans'),
        Api.get('/api/v1/centre/technicians').catch(function () { return { items: [] }; })
      ]);
      var parts = Api.itemsOf(partsRes).items;
      var reqs = Api.itemsOf(reqRes).items;
      var challans = Api.itemsOf(chRes).items;
      var techs = Api.itemsOf(techsRes).items.filter(function (t) { return !t.is_blocked; });

      var tabs = '<div class="tabs">' +
        '<button type="button" data-st="centre" class="' + (STATE.stockTab === 'centre' ? 'active' : '') + '">Centre Stock &amp; Flow</button>' +
        '<button type="button" data-st="requests" class="' + (STATE.stockTab === 'requests' ? 'active' : '') + '">My Stock Requests (' + reqs.length + ')</button>' +
        '<button type="button" data-st="challans" class="' + (STATE.stockTab === 'challans' ? 'active' : '') + '">Return &amp; Transfer Challans (' + challans.length + ')</button>' +
        '</div>';

      var panel = '';
      if (STATE.stockTab === 'centre') {
        var cid = ws.centre_id || 1;
        var cs = Api.itemsOf(await Api.get('/api/v1/stock/centre/' + cid)).items;
        panel = '<div class="toolbar">' +
          '<button type="button" class="btn small" id="cs-req">+ Request Good Stock</button>' +
          '<button type="button" class="btn small secondary" id="cs-issue-tech">Issue Good to Technician</button>' +
          '<button type="button" class="btn small amber" id="cs-ret-owner">Return Defective to Owner</button>' +
          '</div>' +
          '<div class="table-wrap"><table><thead><tr><th>Model</th><th>Spare Part</th><th>Good Received</th><th>Good On Hand</th><th>Issued to Tech</th><th>Defective On Hand</th><th>Defective Returned</th></tr></thead><tbody>' +
          cs.map(function (s) {
            return '<tr><td>' + esc(s.model_name || '—') + '</td><td><b>' + esc(s.part_name) + '</b></td>' +
              '<td class="tnum">' + (s.good_received || 0) + '</td><td class="tnum strong">' + s.good_qty + '</td>' +
              '<td class="tnum">' + (s.good_issued_tech || 0) + '</td>' +
              '<td class="tnum">' + (s.defective_qty > 0 ? badge(s.defective_qty + ' def', 'amber') : '0') + '</td>' +
              '<td class="tnum">' + (s.defective_returned_owner || 0) + '</td></tr>';
          }).join('') + '</tbody></table></div>';
      } else if (STATE.stockTab === 'requests') {
        panel = '<div class="table-wrap"><table><thead><tr><th>Spare Part</th><th>Qty</th><th>Status</th><th>Requested By</th><th>Action</th></tr></thead><tbody>' +
          reqs.map(function (r) {
            var act = r.status === 'dispatched' ? '<button type="button" class="btn small" data-src="' + r.id + '" data-q="' + r.qty + '">Confirm Receipt</button>' : '—';
            return '<tr><td><b>' + esc(r.part_name) + '</b></td><td class="tnum">' + r.qty + '</td><td>' + statusBadge(r.status) + '</td><td>' + esc(r.created_by) + '</td><td>' + act + '</td></tr>';
          }).join('') + '</tbody></table></div>';
      } else {
        panel = '<div class="table-wrap"><table><thead><tr><th>Challan No</th><th>Type</th><th>Spare Part</th><th>Good / Def</th><th>Status</th></tr></thead><tbody>' +
          challans.map(function (c) {
            return '<tr><td class="mono strong">' + esc(c.challan_no) + '</td><td>' + badge(c.type, c.type === 'return' ? 'amber' : 'navy') + '</td>' +
              '<td>' + esc(c.part_name) + '</td><td class="tnum">' + c.qty_good + ' / ' + c.qty_defective + '</td><td>' + statusBadge(c.status) + '</td></tr>';
          }).join('') + '</tbody></table></div>';
      }

      body.innerHTML = tabs + panel;
      body.querySelectorAll('[data-st]').forEach(function (b) { b.onclick = function () { STATE.stockTab = b.dataset.st; load(); }; });

      var csReq = body.querySelector('#cs-req');
      if (csReq) csReq.onclick = function () {
        var m = openModal('Request Good Stock from Owner',
          '<div class="field"><label>Model Spare Part *</label><select id="srq-p">' + parts.map(function (p) { return '<option value="' + p.id + '">' + esc((p.model_name ? p.model_name + ' — ' : '') + p.name) + '</option>'; }).join('') + '</select></div>' +
          '<div class="field"><label>Quantity *</label><input id="srq-q" type="number" min="1" value="10"></div>' +
          '<div class="modal-actions"><button type="button" class="btn" id="srq-go">Submit Request</button></div>'
        );
        m.querySelector('#srq-go').onclick = async function () {
          try {
            await Api.post('/api/v1/centre/stock/request', { part_id: Number(m.querySelector('#srq-p').value), qty: Number(m.querySelector('#srq-q').value) });
            toast('Good stock request sent to Owner', 'success'); closeModal(); load();
          } catch (e) { toast(e.message, 'error'); }
        };
      };

      var csIss = body.querySelector('#cs-issue-tech');
      if (csIss) csIss.onclick = function () {
        if (!techs.length) { toast('Add a Technician first in My Technicians', 'error'); return; }
        var m = openModal('Issue Good Spare Part to Technician',
          '<div class="field"><label>Technician *</label><select id="it-t">' + techs.map(function (t) { return '<option value="' + t.id + '">' + esc(t.name + ' (' + t.user_code + ')') + '</option>'; }).join('') + '</select></div>' +
          '<div class="field"><label>Spare Part *</label><select id="it-p">' + parts.map(function (p) { return '<option value="' + p.id + '">' + esc((p.model_name ? p.model_name + ' — ' : '') + p.name) + '</option>'; }).join('') + '</select></div>' +
          '<div class="field"><label>Good Qty *</label><input id="it-q" type="number" min="1" value="1"></div>' +
          '<div class="modal-actions"><button type="button" class="btn" id="it-go">Issue to Technician</button></div>'
        );
        m.querySelector('#it-go').onclick = async function () {
          try {
            await Api.post('/api/v1/centre/parts/issue-tech', { technician_id: Number(m.querySelector('#it-t').value), part_id: Number(m.querySelector('#it-p').value), qty: Number(m.querySelector('#it-q').value) });
            toast('Good spare part issued to technician', 'success'); closeModal(); load();
          } catch (e) { toast(e.message, 'error'); }
        };
      };

      var csRet = body.querySelector('#cs-ret-owner');
      if (csRet) csRet.onclick = function () {
        var m = openModal('Return Defective Spare Part to Owner',
          '<div class="field"><label>Spare Part *</label><select id="ro-p">' + parts.map(function (p) { return '<option value="' + p.id + '">' + esc((p.model_name ? p.model_name + ' — ' : '') + p.name) + '</option>'; }).join('') + '</select></div>' +
          '<div class="field"><label>Defective Qty to Return *</label><input id="ro-q" type="number" min="1" value="1"></div>' +
          '<div class="modal-actions"><button type="button" class="btn amber" id="ro-go">Return Defective to Owner</button></div>'
        );
        m.querySelector('#ro-go').onclick = async function () {
          try {
            await Api.post('/api/v1/centre/parts/return-owner', { part_id: Number(m.querySelector('#ro-p').value), qty: Number(m.querySelector('#ro-q').value) });
            toast('Defective part returned and synced with Owner', 'success'); closeModal(); load();
          } catch (e) { toast(e.message, 'error'); }
        };
      };

      body.querySelectorAll('[data-src]').forEach(function (b) {
        b.onclick = function () {
          var m = openModal('Confirm Stock Receipt',
            '<div class="field"><label>Actual Received Qty</label><input id="rc-q" type="number" value="' + esc(b.dataset.q) + '"></div>' +
            '<div class="field"><label>Mismatch Note (if short)</label><input id="rc-n" placeholder="Optional"></div><div class="modal-actions"><button type="button" class="btn" id="rc-go">Confirm Receipt</button></div>'
          );
          m.querySelector('#rc-go').onclick = async function () {
            await Api.post('/api/v1/stock/requests/' + b.dataset.src + '/confirm-receipt', { received_qty: Number(m.querySelector('#rc-q').value), note: m.querySelector('#rc-n').value });
            toast('Stock receipt confirmed', 'success'); closeModal(); load();
          };
        };
      });
    }
    load();
  }

  // ---------- 14. CENTRES, PER-CENTRE PINS, CREDENTIALS & DEALERS ----------
  async function renderCentres() {
    renderStaffShell('#/app/centres', 'Centres, PINs & Dealers', '<div class="loading"><div class="spinner"></div>Loading network…</div>');
    var body = document.getElementById('main-body');

    function openAddPinModal(centre, centres, onDone) {
      var m = openModal('Add Serviceable PIN(s) — ' + centre.name,
        '<div class="field"><label for="cp-pins">PIN Code(s) * (6-digit, comma or space separated)</label><input id="cp-pins" type="text" placeholder="e.g. 413001, 413002"></div>' +
        '<div class="field"><label for="cp-band">Distance Band &amp; SLA / Payout *</label><select id="cp-band">' +
        '<option value="local">Local (72h SLA · Rs.180 payout)</option>' +
        '<option value="outside">Outside (96h SLA · Rs.300 payout)</option>' +
        '<option value="far">Far (96h SLA · Rs.300 payout)</option>' +
        '</select></div>' +
        '<label class="checkbox-row field"><input id="cp-move" type="checkbox"> <span>Move PIN(s) to <b>' + esc(centre.name) + '</b> if already assigned to another centre (syncs open complaints automatically)</span></label>' +
        '<div class="modal-actions"><button type="button" class="btn" id="cp-go">Save PIN(s) &amp; Sync Queue</button></div>'
      );
      m.querySelector('#cp-go').onclick = async function () {
        try {
          var res = await Api.post('/api/v1/centres/' + centre.id + '/pins', {
            pin_codes: m.querySelector('#cp-pins').value,
            distance_band: m.querySelector('#cp-band').value,
            allow_move: m.querySelector('#cp-move').checked
          });
          var summary = [];
          if ((res.added || []).length) summary.push(res.added.length + ' added');
          if ((res.moved || []).length) summary.push(res.moved.length + ' moved');
          if ((res.updated || []).length) summary.push(res.updated.length + ' updated');
          if (res.synced_complaints > 0) summary.push(res.synced_complaints + ' complaint(s) routed');
          toast('PINs saved (' + (summary.join(' · ') || 'synced') + ')', 'success');
          closeModal();
          onDone();
        } catch (e) { toast(e.message, 'error'); }
      };
    }

    function openAssignLoginModal(centreId, centreName, onDone) {
      var m = openModal('Assign Staff Credentials — ' + centreName,
        '<div class="form-row"><div class="field"><label>Staff Name *</label><input id="cc-n" placeholder="e.g. Branch Manager"></div><div class="field"><label>User ID (Optional)</label><input id="cc-uc" placeholder="Auto-generated if blank"></div></div>' +
        '<div class="form-row"><div class="field"><label>Login Email ID *</label><input id="cc-e" type="email"></div><div class="field"><label>Mobile *</label><input id="cc-m" type="tel"></div></div>' +
        '<div class="form-row"><div class="field"><label>Role *</label><select id="cc-r"><option value="centre_admin">Centre Admin</option><option value="technician">Technician</option></select></div>' +
        '<div class="field"><label>Password (min 6 chars) *</label><input id="cc-pw" type="password"></div></div>' +
        '<div class="modal-actions"><button type="button" class="btn" id="cc-go">Create &amp; Assign Login</button></div>'
      );
      m.querySelector('#cc-go').onclick = async function () {
        try {
          var created = await Api.post('/api/v1/users', {
            name: m.querySelector('#cc-n').value,
            user_code: m.querySelector('#cc-uc').value.trim() || undefined,
            email: m.querySelector('#cc-e').value,
            mobile: m.querySelector('#cc-m').value,
            role: m.querySelector('#cc-r').value,
            centre_id: Number(centreId),
            password: m.querySelector('#cc-pw').value
          });
          toast('Assigned login ' + created.user_code + ' (' + created.email + ')', 'success');
          closeModal();
          onDone();
        } catch (e) { toast(e.message, 'error'); }
      };
    }

    async function load() {
      var [cRes, dRes] = await Promise.all([Api.get('/api/v1/centres'), Api.get('/api/v1/dealers')]);
      var centres = Api.itemsOf(cRes).items;
      var dealers = Api.itemsOf(dRes).items;

      var selectedCentre = STATE.centreDetailId
        ? centres.find(function (x) { return Number(x.id) === Number(STATE.centreDetailId); })
        : null;
      if (STATE.centreDetailId && !selectedCentre) STATE.centreDetailId = null;

      if (selectedCentre) {
        var ce = selectedCentre;
        var cePins = ce.pin_mappings || [];
        var ceAccts = ce.accounts || [];
        var ps = ce.payments_summary || { pending_amount: 0, approved_amount: 0, paid_amount: 0, total_amount: 0 };
        var otherCentres = centres.filter(function (x) { return x.id !== ce.id; });

        body.innerHTML =
          '<div class="crumb-bar">' +
          '<button type="button" class="crumb-btn" id="cdet-back">All Service Centres</button>' +
          '<span class="crumb-sep">&rsaquo;</span>' +
          '<button type="button" class="crumb-btn current" aria-current="page">' + esc(ce.name) + '</button>' +
          '<span style="flex:1"></span>' +
          '<div class="inv-actions">' +
          '<button type="button" class="btn small" id="ce-add-pin">+ Add PIN(s)</button>' +
          '<button type="button" class="btn small secondary" id="ce-add-cred">+ Assign Login</button>' +
          '<button type="button" class="btn small secondary" id="ce-edit-rates">Tech Fee Rates</button>' +
          '<button type="button" class="btn ghost small" id="ce-tog-act">' + (ce.active ? 'Deactivate Centre' : 'Activate Centre') + '</button>' +
          '</div></div>' +
          '<div class="callout" style="margin-top:0"><b>' + esc(ce.name) + '</b> · ' + esc([ce.city, ce.district, ce.pin_code].filter(Boolean).join(', ')) +
          (ce.mobile ? ' · ' + esc(ce.mobile) : '') + ' · Status: ' + statusBadge(ce.active ? 'active' : 'inactive') +
          ' · Tech Fee Deduction: <b class="tnum">Rs.' + esc(ce.tech_fee_local != null ? ce.tech_fee_local : 100) + ' Local / Rs.' + esc(ce.tech_fee_outside != null ? ce.tech_fee_outside : 180) + ' Outside</b>' +
          '<div class="small" style="margin-top:4px">Any PIN added, moved, updated, or deleted here automatically synchronizes matching open complaints and net centre / technician payout splits.</div></div>' +
          '<div class="stat-grid">' +
          '<div class="stat"><div class="label">Assigned PINs</div><div class="value">' + (ce.pins_count || cePins.length) + '</div><div class="hint">Auto-routes new complaints</div></div>' +
          '<button type="button" class="stat" id="ce-kpi-open"><div class="label">Open Complaints</div><div class="value">' + (ce.open_complaints_count || 0) + '</div><div class="hint">Click to inspect resolution tracker</div></button>' +
          '<div class="stat"><div class="label">Resolved Complaints</div><div class="value">' + (ce.closed_complaints_count || 0) + '</div><div class="hint">Happy Code verified</div></div>' +
          '<button type="button" class="stat" id="ce-kpi-pay"><div class="label">Net Centre Payouts</div><div class="value">Rs. ' + esc(ps.net_centre_total != null ? ps.net_centre_total : (ps.total_amount || 0)) + '</div><div class="hint">Gross Rs.' + esc(ps.total_amount || 0) + ' − Tech Rs.' + esc(ps.technician_deduction_total || 0) + '</div></button>' +
          '</div>' +
          '<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:10px">' +
          '<h3 style="margin:0">Serviceable PIN Codes (' + cePins.length + ')</h3>' +
          '<button type="button" class="btn small" id="ce-add-pin-2">+ Add PIN(s) to Centre</button></div>' +
          (cePins.length
            ? '<div class="table-wrap"><table><thead><tr><th>PIN Code</th><th>Distance Band</th><th>Open Complaints</th><th>Status</th><th>Actions</th></tr></thead><tbody>' +
              cePins.map(function (p) {
                return '<tr><td class="mono strong">' + esc(p.pin_code) + '</td>' +
                  '<td><select aria-label="Distance band for PIN ' + esc(p.pin_code) + '" data-pin-band="' + p.id + '" style="width:auto;padding:5px 8px;font-size:12.5px">' +
                  '<option value="local"' + (p.distance_band === 'local' ? ' selected' : '') + '>Local (72h / Rs.180)</option>' +
                  '<option value="outside"' + (p.distance_band === 'outside' ? ' selected' : '') + '>Outside (96h / Rs.300)</option>' +
                  '<option value="far"' + (p.distance_band === 'far' ? ' selected' : '') + '>Far (96h / Rs.300)</option>' +
                  '</select></td>' +
                  '<td class="tnum">' + (p.open_complaints_count || 0) + '</td>' +
                  '<td>' + statusBadge(p.active ? 'active' : 'inactive') + '</td>' +
                  '<td style="display:flex;gap:6px;flex-wrap:wrap">' +
                  (otherCentres.length ? '<button type="button" class="btn small secondary" data-pin-move="' + p.id + '" data-pin-code="' + esc(p.pin_code) + '" data-pin-band-val="' + esc(p.distance_band) + '">Move Centre</button>' : '') +
                  '<button type="button" class="btn danger small" data-pin-del="' + p.id + '" data-pin-code="' + esc(p.pin_code) + '">Delete PIN</button>' +
                  '</td></tr>';
              }).join('') +
              '</tbody></table></div>'
            : '<div class="empty small">No PIN codes assigned to this Service Centre yet. Click <b>+ Add PIN(s)</b> to route complaints here.</div>') +
          '</div>' +
          '<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:10px">' +
          '<h3 style="margin:0">Assigned Staff Credentials (' + ceAccts.length + ')</h3>' +
          '<button type="button" class="btn small secondary" id="ce-add-cred-2">+ Assign Login</button></div>' +
          (ceAccts.length
            ? '<div class="table-wrap"><table><thead><tr><th>User ID</th><th>Name</th><th>Email &amp; Mobile</th><th>Role</th><th>Credentials</th></tr></thead><tbody>' +
              ceAccts.map(function (a) {
                return '<tr><td class="mono strong">' + esc(a.user_code || '') + '</td><td><b>' + esc(a.name) + '</b></td>' +
                  '<td>' + esc(a.email) + '<div class="sub">' + esc(a.mobile || '—') + '</div></td>' +
                  '<td>' + esc(String(a.role || '').replace(/_/g, ' ')) + '</td>' +
                  '<td>' + statusBadge(a.is_blocked ? 'cancelled' : 'active') + '<div class="sub">' + (a.has_password ? 'Password Active' : 'Password Pending') + '</div></td></tr>';
              }).join('') +
              '</tbody></table></div>'
            : '<div class="empty small">No staff credentials assigned to this Service Centre yet.</div>') +
          '</div>';

        body.querySelector('#cdet-back').onclick = function () { STATE.centreDetailId = null; load(); };
        body.querySelector('#ce-kpi-open').onclick = function () { location.hash = '#/app/complaints?centre_id=' + ce.id; };
        body.querySelector('#ce-kpi-pay').onclick = function () { location.hash = '#/app/payments'; };
        body.querySelector('#ce-add-pin').onclick = function () { openAddPinModal(ce, centres, load); };
        body.querySelector('#ce-add-pin-2').onclick = function () { openAddPinModal(ce, centres, load); };
        body.querySelector('#ce-add-cred').onclick = function () { openAssignLoginModal(ce.id, ce.name, load); };
        body.querySelector('#ce-add-cred-2').onclick = function () { openAssignLoginModal(ce.id, ce.name, load); };
        body.querySelector('#ce-edit-rates').onclick = function () {
          var m = openModal('Technician Fee Deduction Rates — ' + ce.name,
            '<p class="small muted">When a technician completes a visit at the customer address, their visit fee is automatically deducted from the centre payout (Gross Rs.180 Local / Rs.300 Outside).</p>' +
            '<div class="form-row"><div class="field"><label for="cr-loc">Local Tech Deduction (Rs. 0-180)</label><input id="cr-loc" type="number" min="0" max="180" value="' + esc(ce.tech_fee_local != null ? ce.tech_fee_local : 100) + '"></div>' +
            '<div class="field"><label for="cr-out">Outside / Far Tech Deduction (Rs. 0-300)</label><input id="cr-out" type="number" min="0" max="300" value="' + esc(ce.tech_fee_outside != null ? ce.tech_fee_outside : 180) + '"></div></div>' +
            '<div class="modal-actions"><button type="button" class="btn" id="cr-save">Save Deduction Rates</button></div>'
          );
          m.querySelector('#cr-save').onclick = async function () {
            try {
              await Api.put('/api/v1/centres/' + ce.id, {
                tech_fee_local: Number(m.querySelector('#cr-loc').value),
                tech_fee_outside: Number(m.querySelector('#cr-out').value)
              });
              toast('Technician deduction rates updated', 'success');
              closeModal();
              load();
            } catch (e) { toast(e.message, 'error'); }
          };
        };
        body.querySelector('#ce-tog-act').onclick = async function () {
          try {
            await Api.put('/api/v1/centres/' + ce.id, { active: !ce.active });
            toast('Service Centre status updated', 'success');
            load();
          } catch (e) { toast(e.message, 'error'); }
        };
        body.querySelectorAll('[data-pin-band]').forEach(function (sel) {
          sel.onchange = async function () {
            try {
              var res = await Api.put('/api/v1/pin-mappings/' + sel.dataset.pinBand, { distance_band: sel.value });
              toast('Updated distance band' + (res.synced_complaints ? ' · synced ' + res.synced_complaints + ' complaint(s)' : ''), 'success');
              load();
            } catch (e) { toast(e.message, 'error'); load(); }
          };
        });
        body.querySelectorAll('[data-pin-move]').forEach(function (btn) {
          btn.onclick = function () {
            var m = openModal('Move PIN ' + btn.dataset.pinCode + ' to Another Centre',
              '<p class="small muted">Moving a PIN automatically transfers all open complaints on PIN <b class="mono">' + esc(btn.dataset.pinCode) + '</b> to the selected target Service Centre.</p>' +
              '<div class="field"><label for="mp-target">Target Service Centre *</label><select id="mp-target">' +
              otherCentres.map(function (oc) { return '<option value="' + oc.id + '">' + esc(oc.name + ' (' + (oc.city || '') + ')') + '</option>'; }).join('') +
              '</select></div>' +
              '<div class="field"><label for="mp-band">Distance Band *</label><select id="mp-band">' +
              '<option value="local"' + (btn.dataset.pinBandVal === 'local' ? ' selected' : '') + '>Local (72h / Rs.180)</option>' +
              '<option value="outside"' + (btn.dataset.pinBandVal === 'outside' ? ' selected' : '') + '>Outside (96h / Rs.300)</option>' +
              '<option value="far"' + (btn.dataset.pinBandVal === 'far' ? ' selected' : '') + '>Far (96h / Rs.300)</option>' +
              '</select></div>' +
              '<div class="modal-actions"><button type="button" class="btn" id="mp-go">Move PIN &amp; Sync Complaints</button></div>'
            );
            m.querySelector('#mp-go').onclick = async function () {
              try {
                var res = await Api.post('/api/v1/pin-mappings/' + btn.dataset.pinMove + '/move', {
                  target_centre_id: Number(m.querySelector('#mp-target').value),
                  distance_band: m.querySelector('#mp-band').value
                });
                toast('PIN ' + btn.dataset.pinCode + ' moved to ' + res.target_centre_name + (res.synced_complaints ? ' (' + res.synced_complaints + ' open complaint(s) transferred)' : ''), 'success');
                closeModal();
                load();
              } catch (e) { toast(e.message, 'error'); }
            };
          };
        });
        body.querySelectorAll('[data-pin-del]').forEach(function (btn) {
          btn.onclick = async function () {
            try {
              var res = await Api.del('/api/v1/pin-mappings/' + btn.dataset.pinDel);
              toast('PIN ' + btn.dataset.pinCode + ' deleted' + (res.synced_complaints ? ' (' + res.synced_complaints + ' open complaint(s) unassigned)' : ''), 'success');
              load();
            } catch (e) { toast(e.message, 'error'); }
          };
        });
        return;
      }

      body.innerHTML =
        '<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:10px">' +
        '<div><h3 style="margin:0">Service Centres (' + centres.length + ')</h3><p class="small muted mb-0">Click any Service Centre name to add, move, or delete its serviceable PINs and manage branch credentials.</p></div>' +
        '<button type="button" class="btn small" id="c-add">+ Add Centre &amp; Credentials</button></div>' +
        '<div class="table-wrap"><table><thead><tr><th>Service Centre &amp; Assigned Logins</th><th>City &amp; Assigned PINs</th><th>Queue &amp; Payouts</th><th>Status</th><th>Action</th></tr></thead><tbody>' +
        centres.map(function (c) {
          var accts = (c.accounts || []).map(function (a) {
            return '<div class="sub"><span class="mono">' + esc(a.user_code || '') + '</span> · ' + esc(a.email) + ' · ' + (a.has_password ? 'Password Active' : 'Password Pending') + '</div>';
          }).join('') || '<div class="sub">No logins assigned yet</div>';
          var pinList = (c.pin_mappings || []).map(function (p) { return p.pin_code; });
          var pinPreview = pinList.length
            ? '<div class="sub mono">' + esc(pinList.slice(0, 4).join(', ')) + (pinList.length > 4 ? ' +' + (pinList.length - 4) + ' more' : '') + '</div>'
            : '<div class="sub">No PINs mapped</div>';
          var ps = c.payments_summary || { pending_amount: 0, total_amount: 0 };
          return '<tr><td><button type="button" class="btn-link" data-open-centre="' + c.id + '">' + esc(c.name) + '</button>' +
            '<div class="sub">' + esc(c.mobile || '') + '</div>' + accts + '</td>' +
            '<td><b>' + esc(c.city || '—') + '</b> · <span class="tnum small muted">' + (c.pins_count || pinList.length) + ' PINs</span>' + pinPreview + '</td>' +
            '<td><b>' + (c.open_complaints_count || 0) + ' open</b> · ' + (c.closed_complaints_count || 0) + ' closed' +
            '<div class="sub">Payouts: Rs.' + esc(ps.total_amount || 0) + ' (Pending Rs.' + esc(ps.pending_amount || 0) + ')</div></td>' +
            '<td>' + statusBadge(c.active ? 'active' : 'inactive') + '</td>' +
            '<td style="display:flex;gap:5px;flex-wrap:wrap">' +
            '<button type="button" class="btn small" data-open-centre="' + c.id + '">Manage PINs</button>' +
            '<button type="button" class="btn small secondary" data-c-cred="' + c.id + '" data-c-name="' + esc(c.name) + '">+ Assign Login</button>' +
            '<button type="button" class="btn ghost small" data-c-tog="' + c.id + '" data-c-act="' + (c.active ? '0' : '1') + '">' + (c.active ? 'Deactivate' : 'Activate') + '</button></td></tr>';
        }).join('') +
        '</tbody></table></div></div>' +
        '<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><h3 style="margin:0">Dealer Directory (' + dealers.length + ')</h3><button type="button" class="btn small" id="dl-add">+ Add Dealer</button></div>' +
        '<div class="table-wrap"><table><thead><tr><th>Dealer Name</th><th>Shop</th><th>City / District</th><th>Mobile</th></tr></thead><tbody>' +
        dealers.map(function (d) { return '<tr><td><b>' + esc(d.name) + '</b></td><td>' + esc(d.shop_name || '—') + '</td><td>' + esc((d.city || '—') + ' / ' + (d.district || '—')) + '</td><td>' + esc(d.mobile || '—') + '</td></tr>'; }).join('') +
        '</tbody></table></div></div>';

      body.querySelectorAll('[data-open-centre]').forEach(function (btn) {
        btn.onclick = function () {
          STATE.centreDetailId = Number(btn.dataset.openCentre);
          load();
        };
      });

      body.querySelector('#c-add').onclick = function () {
        var m = openModal('Add Service Centre, PINs & Login Credentials',
          '<div class="form-row"><div class="field"><label>Centre Name *</label><input id="nc-n" placeholder="e.g. Nagpur Service Centre"></div><div class="field"><label>City *</label><input id="nc-c"></div></div>' +
          '<div class="form-row cols-3"><div class="field"><label>District</label><input id="nc-d"></div><div class="field"><label>Centre PIN Code</label><input id="nc-p" placeholder="440001"></div><div class="field"><label>Centre Mobile</label><input id="nc-m"></div></div>' +
          '<div class="form-row"><div class="field"><label>Initial Serviceable PIN(s) (Optional)</label><input id="nc-pins" placeholder="e.g. 440001, 440002"></div><div class="field"><label>PIN Distance Band</label><select id="nc-band"><option value="local">Local (72h / Rs.180)</option><option value="outside">Outside (96h / Rs.300)</option><option value="far">Far (96h / Rs.300)</option></select></div></div>' +
          '<fieldset><legend>Centre Manager Login Credentials</legend>' +
          '<div class="form-row"><div class="field"><label>Admin Name</label><input id="nc-an" placeholder="e.g. Nagpur Centre Admin"></div><div class="field"><label>User ID (Optional)</label><input id="nc-auc" placeholder="Auto e.g. LUM-SC-003"></div></div>' +
          '<div class="form-row"><div class="field"><label>Login Email ID *</label><input id="nc-ae" type="email" placeholder="centre.nagpur@lumovir.com"></div><div class="field"><label>Set Password (min 6 chars) *</label><input id="nc-apw" type="password" placeholder="Assign login password"></div></div>' +
          '</fieldset>' +
          '<div class="modal-actions"><button type="button" class="btn" id="nc-go">Create Centre, PINs &amp; Credentials</button></div>'
        );
        m.querySelector('#nc-go').onclick = async function () {
          try {
            var created = await Api.post('/api/v1/centres', {
              name: m.querySelector('#nc-n').value,
              city: m.querySelector('#nc-c').value,
              district: m.querySelector('#nc-d').value,
              pin_code: m.querySelector('#nc-p').value,
              pin_codes: m.querySelector('#nc-pins').value.trim(),
              distance_band: m.querySelector('#nc-band').value,
              mobile: m.querySelector('#nc-m').value,
              admin_name: m.querySelector('#nc-an').value.trim(),
              admin_user_code: m.querySelector('#nc-auc').value.trim(),
              admin_email: m.querySelector('#nc-ae').value.trim(),
              admin_password: m.querySelector('#nc-apw').value
            });
            toast('Service Centre created' + (created.synced_complaints ? ' · routed ' + created.synced_complaints + ' complaint(s)' : ''), 'success');
            closeModal();
            load();
          } catch (e) { toast(e.message, 'error'); }
        };
      };

      body.querySelectorAll('[data-c-cred]').forEach(function (btn) {
        btn.onclick = function () { openAssignLoginModal(btn.dataset.cCred, btn.dataset.cName, load); };
      });

      body.querySelectorAll('[data-c-tog]').forEach(function (btn) {
        btn.onclick = async function () {
          await Api.put('/api/v1/centres/' + btn.dataset.cTog, { active: btn.dataset.cAct === '1' });
          toast('Service Centre status updated', 'success'); load();
        };
      });

      body.querySelector('#dl-add').onclick = function () {
        var m = openModal('Add Dealer',
          '<div class="form-row"><div class="field"><label>Name *</label><input id="nd-n"></div><div class="field"><label>City *</label><input id="nd-c"></div></div>' +
          '<div class="form-row"><div class="field"><label>Mobile</label><input id="nd-m"></div><div class="field"><label>District</label><input id="nd-d"></div></div>' +
          '<div class="modal-actions"><button type="button" class="btn" id="nd-go">Save Dealer</button></div>'
        );
        m.querySelector('#nd-go').onclick = async function () {
          try { await Api.post('/api/v1/dealers', { name: m.querySelector('#nd-n').value, city: m.querySelector('#nd-c').value, mobile: m.querySelector('#nd-m').value, district: m.querySelector('#nd-d').value }); toast('Dealer added', 'success'); closeModal(); load(); }
          catch (e) { toast(e.message, 'error'); }
        };
      };
    }
    load();
  }

  async function renderUsers() {
    renderStaffShell('#/app/users', 'Staff & Technician Credentials', '<div class="loading"><div class="spinner"></div>Loading staff accounts…</div>');
    var body = document.getElementById('main-body');
    var centres = Api.itemsOf(await Api.get('/api/v1/centres').catch(function () { return { items: [] }; })).items;

    async function load() {
      var users = Api.itemsOf(await Api.get('/api/v1/users')).items;
      body.innerHTML =
        '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:12px">' +
        '<p class="small muted mb-0">Assign User IDs, Email IDs, and Passwords for every CRM role. Staff sign in directly at Staff Operations Sign In.</p>' +
        '<button type="button" class="btn small" id="u-add">+ Create Staff / Technician</button></div>' +
        '<div class="table-wrap"><table><thead><tr><th>User ID &amp; Name</th><th>Email ID &amp; Mobile</th><th>Role</th><th>Centre</th><th>Credentials</th><th>Actions</th></tr></thead><tbody>' +
        users.map(function (u) {
          return '<tr><td><span class="mono strong">' + esc(u.user_code || '') + '</span><div><b>' + esc(u.name) + '</b></div></td>' +
            '<td>' + esc(u.email) + '<div class="sub">' + esc(u.mobile || '—') + '</div></td>' +
            '<td>' + esc(u.role.replace(/_/g, ' ')) + '</td><td>' + esc(u.centre_name || 'Global') + '</td>' +
            '<td>' + statusBadge(u.is_blocked ? 'cancelled' : 'active') + ' <div class="sub">' + (u.has_password ? 'Password Active' : 'Password Pending') + '</div></td>' +
            '<td style="display:flex;gap:4px;flex-wrap:wrap">' +
            '<button type="button" class="btn small secondary" data-ued="' + u.id + '">Assign / Edit</button>' +
            (u.role !== 'owner' ? '<button type="button" class="btn ghost small" data-ub="' + u.id + '" data-act="' + (u.is_blocked ? 'reactivate' : 'block') + '">' + (u.is_blocked ? 'Reactivate' : 'Block') + '</button>' : '') +
            (u.role !== 'owner' ? '<button type="button" class="btn danger small" data-udel="' + u.id + '">Delete</button>' : '') +
            '</td></tr>';
        }).join('') + '</tbody></table></div>';

      body.querySelector('#u-add').onclick = function () {
        var m = openModal('Create Staff User / Technician Credentials',
          '<div class="form-row"><div class="field"><label>Full Name *</label><input id="nu-n"></div><div class="field"><label>User ID (Optional)</label><input id="nu-uc" placeholder="Auto e.g. LUM-SC-003"></div></div>' +
          '<div class="form-row"><div class="field"><label>Email ID *</label><input id="nu-e" type="email"></div><div class="field"><label>Mobile *</label><input id="nu-m" type="tel"></div></div>' +
          '<div class="form-row cols-3"><div class="field"><label>Role *</label><select id="nu-r"><option value="centre_admin">Centre Admin</option><option value="technician">Technician</option><option value="customer_care">Customer Care</option></select></div>' +
          '<div class="field"><label>Service Centre</label><select id="nu-c"><option value="">Global / None</option>' + centres.map(function (c) { return '<option value="' + c.id + '">' + esc(c.name) + '</option>'; }).join('') + '</select></div>' +
          '<div class="field"><label>Password (min 6 chars) *</label><input id="nu-pw" type="password"></div></div>' +
          '<div class="modal-actions"><button type="button" class="btn" id="nu-go">Create &amp; Issue Credentials</button></div>'
        );
        m.querySelector('#nu-go').onclick = async function () {
          try {
            var created = await Api.post('/api/v1/users', {
              name: m.querySelector('#nu-n').value,
              user_code: m.querySelector('#nu-uc').value.trim() || undefined,
              email: m.querySelector('#nu-e').value,
              mobile: m.querySelector('#nu-m').value,
              role: m.querySelector('#nu-r').value,
              centre_id: m.querySelector('#nu-c').value || null,
              password: m.querySelector('#nu-pw').value
            });
            toast('Created ' + created.user_code + ' (' + created.email + ')', 'success');
            closeModal(); load();
          } catch (e) { toast(e.message, 'error'); }
        };
      };

      body.querySelectorAll('[data-ued]').forEach(function (b) {
        b.onclick = function () {
          var u = users.find(function (x) { return String(x.id) === String(b.dataset.ued); });
          if (!u) return;
          var m = openModal('Assign / Edit Credentials — ' + u.name,
            '<div class="form-row"><div class="field"><label>Name *</label><input id="eu-n" value="' + esc(u.name) + '"></div><div class="field"><label>User ID *</label><input id="eu-uc" value="' + esc(u.user_code || '') + '"></div></div>' +
            '<div class="form-row"><div class="field"><label>Email ID *</label><input id="eu-e" type="email" value="' + esc(u.email) + '"></div><div class="field"><label>Mobile</label><input id="eu-m" type="tel" value="' + esc(u.mobile || '') + '"></div></div>' +
            (u.role !== 'owner' ? '<div class="form-row"><div class="field"><label>Assigned Centre</label><select id="eu-c"><option value="">Global / None</option>' + centres.map(function (c) { return '<option value="' + c.id + '"' + (c.id === u.centre_id ? ' selected' : '') + '>' + esc(c.name) + '</option>'; }).join('') + '</select></div>' : '<div class="form-row">') +
            '<div class="field"><label>' + (u.has_password ? 'New Password (leave blank to keep)' : 'Set Login Password (min 6 chars) *') + '</label><input id="eu-pw" type="password" placeholder="Enter new password"></div></div>' +
            '<div class="modal-actions"><button type="button" class="btn" id="eu-go">Save Credentials</button></div>'
          );
          m.querySelector('#eu-go').onclick = async function () {
            try {
              var payload = {
                name: m.querySelector('#eu-n').value.trim(),
                user_code: m.querySelector('#eu-uc').value.trim(),
                email: m.querySelector('#eu-e').value.trim(),
                mobile: m.querySelector('#eu-m').value.trim()
              };
              if (u.role !== 'owner' && m.querySelector('#eu-c')) payload.centre_id = m.querySelector('#eu-c').value || null;
              var npw = m.querySelector('#eu-pw').value;
              if (npw) payload.password = npw;
              await Api.put('/api/v1/users/' + u.id, payload);
              toast('Credentials updated', 'success'); closeModal(); load();
            } catch (e) { toast(e.message, 'error'); }
          };
        };
      });

      body.querySelectorAll('[data-ub]').forEach(function (b) {
        b.onclick = async function () { await Api.post('/api/v1/users/' + b.dataset.ub + '/' + b.dataset.act); toast('Account updated', 'success'); load(); };
      });
      body.querySelectorAll('[data-udel]').forEach(function (b) {
        b.onclick = async function () {
          try { await Api.del('/api/v1/users/' + b.dataset.udel); toast('User deleted', 'success'); load(); }
          catch (e) { toast(e.message, 'error'); }
        };
      });
    }
    load();
  }

  // ---------- 15. PAYMENTS (ADDRESS -> TECHNICIAN DEDUCTION -> NET CENTRE SETTLEMENT) ----------
  async function renderPayments() {
    var ws = currentWorkspace();
    var isOwner = ws.role === 'owner';
    var isCentreAdmin = ws.role === 'centre_admin';
    renderStaffShell('#/app/payments', 'Centre & Technician Payout Settlements', '<div class="loading"><div class="spinner"></div>Loading payments…</div>',
      '<button type="button" class="btn secondary small" id="pay-stmt">Download Statement PDF</button>'
    );
    var body = document.getElementById('main-body');
    var centres = isOwner ? Api.itemsOf(await Api.get('/api/v1/centres').catch(function () { return { items: [] }; })).items : [];
    var curCentre = '';
    var curStatus = '';

    async function load() {
      var q = { page_size: 60 };
      if (isOwner && curCentre) q.centre_id = curCentre;
      if (curStatus) q.status = curStatus;

      var data = await Api.get('/api/v1/payments', q);
      var items = Api.itemsOf(data).items;
      var summary = data.summary || {};
      var byCentre = summary.by_centre || [];
      var byTech = data.technician_summary || [];
      var rates = data.centre_rates || (byCentre[0] ? {
        tech_fee_local: byCentre[0].tech_fee_local != null ? byCentre[0].tech_fee_local : 100,
        tech_fee_outside: byCentre[0].tech_fee_outside != null ? byCentre[0].tech_fee_outside : 180
      } : { tech_fee_local: 100, tech_fee_outside: 180 });

      var flowBanner =
        '<div class="callout" style="margin-top:0;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px">' +
        '<div><b>Address &rarr; Technician Assignment &rarr; Centre Deduction Flow:</b> Closing a complaint at a customer address generates a Gross Centre Payout (<b class="tnum">Rs.180</b> Local / <b class="tnum">Rs.300</b> Outside). The assigned Technician\'s visit fee (<b class="tnum">Rs.' + esc(rates.tech_fee_local) + '</b> Local / <b class="tnum">Rs.' + esc(rates.tech_fee_outside) + '</b> Outside) is automatically deducted, leaving the <b>Net Centre Retained</b> share.</div>' +
        (isCentreAdmin ? '<button type="button" class="btn small secondary" id="pay-cfg-rates">Configure Tech Deduction Rates</button>' : '') +
        '</div>' +
        '<div class="stat-grid">' +
        '<div class="stat"><div class="label">Gross Centre Payout</div><div class="value">Rs. ' + esc(summary.gross_total || 0) + '</div><div class="hint">Pending Rs.' + esc(summary.pending_amount || 0) + ' · Paid Rs.' + esc(summary.paid_amount || 0) + '</div></div>' +
        '<div class="stat"><div class="label">− Technician Fee Deducted</div><div class="value" style="color:var(--orange)">Rs. ' + esc(summary.technician_deduction_total || 0) + '</div><div class="hint">Pending Tech Rs.' + esc(summary.tech_pending_amount || 0) + ' · Paid Tech Rs.' + esc(summary.tech_paid_amount || 0) + '</div></div>' +
        '<div class="stat"><div class="label">= Net Centre Retained</div><div class="value" style="color:var(--green)">Rs. ' + esc(summary.net_centre_total || 0) + '</div><div class="hint">After technician visit deductions</div></div>' +
        '<div class="stat"><div class="label">Tech Share Settled</div><div class="value">Rs. ' + esc(summary.tech_paid_amount || 0) + '</div><div class="hint">Rs.' + esc(summary.tech_pending_amount || 0) + ' due to technicians</div></div>' +
        '</div>';

      var summaryCard = '<div class="card"><h3 style="margin-bottom:10px">Centre-wise Gross, Technician Deduction &amp; Net Retained</h3>' +
        '<div class="table-wrap"><table><thead><tr><th>Service Centre</th><th>Assigned PINs</th><th>Open / Closed</th><th>Gross Total</th><th>− Tech Deducted</th><th>Net Retained</th><th>Tech Share</th><th>Centre Status</th></tr></thead><tbody>' +
        (byCentre.length ? byCentre.map(function (r) {
          return '<tr><td>' + (isOwner
            ? '<button type="button" class="btn-link" data-pay-cid="' + r.centre_id + '">' + esc(r.centre_name) + '</button>'
            : '<b>' + esc(r.centre_name) + '</b>') +
            '<div class="sub">Rates: Rs.' + esc(r.tech_fee_local != null ? r.tech_fee_local : 100) + ' Local · Rs.' + esc(r.tech_fee_outside != null ? r.tech_fee_outside : 180) + ' Out</div></td>' +
            '<td class="tnum">' + r.pins_count + ' PINs</td>' +
            '<td class="tnum">' + r.open_complaints + ' open · ' + r.closed_complaints + ' closed</td>' +
            '<td class="tnum strong">Rs.' + (r.gross_total != null ? r.gross_total : r.total_amount) + '</td>' +
            '<td class="tnum" style="color:var(--orange)">−Rs.' + (r.technician_deduction_total || 0) + '</td>' +
            '<td class="tnum strong" style="color:var(--green)">Rs.' + (r.net_centre_total != null ? r.net_centre_total : r.total_amount) + '</td>' +
            '<td class="tnum small">Rs.' + (r.tech_pending_amount || 0) + ' pend / Rs.' + (r.tech_paid_amount || 0) + ' paid</td>' +
            '<td class="tnum small">' + r.pending_count + 'p / ' + r.approved_count + 'a / ' + r.paid_count + 'd</td></tr>';
        }).join('') : '<tr><td colspan="8"><div class="empty small">No centres found.</div></td></tr>') +
        '</tbody></table></div></div>';

      var techCard = '<div class="card"><h3 style="margin-bottom:10px">Technician Visit Deductions (Earned Per Assigned Address)</h3>' +
        (byTech.length ? '<div class="table-wrap"><table><thead><tr><th>Technician</th><th>Service Centre</th><th>Closed Jobs</th><th>Gross Generated</th><th>− Deducted Share</th><th>Pending Tech Payout</th><th>Paid to Tech</th></tr></thead><tbody>' +
          byTech.map(function (t) {
            return '<tr><td><b>' + esc(t.technician_name) + '</b>' + (t.user_code ? '<div class="sub mono">' + esc(t.user_code) + '</div>' : '') + '</td>' +
              '<td>' + esc(t.centre_name) + '</td>' +
              '<td class="tnum">' + t.jobs_count + '</td>' +
              '<td class="tnum">Rs.' + t.gross_generated + '</td>' +
              '<td class="tnum strong">Rs.' + t.total_deducted + '</td>' +
              '<td class="tnum" style="color:var(--orange)">Rs.' + t.tech_pending + '</td>' +
              '<td class="tnum" style="color:var(--green)">Rs.' + t.tech_paid + '</td></tr>';
          }).join('') + '</tbody></table></div>'
        : '<div class="empty small">No technician-assigned closed complaint payouts yet.</div>') +
        '</div>';

      var filterBar = '<div class="card"><div class="toolbar">' +
        (isOwner ? '<div class="field"><label for="pay-centre">Service Centre</label><select id="pay-centre"><option value="">All Centres</option>' +
          centres.map(function (c) { return '<option value="' + c.id + '"' + (String(curCentre) === String(c.id) ? ' selected' : '') + '>' + esc(c.name) + '</option>'; }).join('') +
          '</select></div>' : '') +
        '<div class="field"><label for="pay-st">Settlement Status</label><select id="pay-st"><option value="">All Statuses</option>' +
        ['pending', 'approved', 'paid'].map(function (st) {
          return '<option value="' + st + '"' + (curStatus === st ? ' selected' : '') + '>' + st.charAt(0).toUpperCase() + st.slice(1) + '</option>';
        }).join('') + '</select></div>' +
        '<button type="button" class="btn small" id="pay-go">Filter</button>' +
        '</div></div>';

      var ledgerTable = items.length ? '<div class="table-wrap"><table><thead><tr><th>Complaint &amp; Address</th><th>PIN / Band</th><th>Assigned Tech</th><th>Gross</th><th>− Tech Fee</th><th>Net Centre</th><th>Centre Status</th><th>Tech Share Status</th><th>Actions</th></tr></thead><tbody>' +
        items.map(function (p) {
          var btns = [];
          if (isOwner && p.status === 'pending') btns.push('<button type="button" class="btn small" data-pa="' + p.id + '">Approve</button>');
          else if (isOwner && p.status === 'approved') btns.push('<button type="button" class="btn small" data-pm="' + p.id + '">Pay Centre</button>');
          if ((isOwner || isCentreAdmin) && (p.technician_deduction || 0) > 0 && p.tech_payout_status === 'pending') {
            btns.push('<button type="button" class="btn amber small" data-ptp="' + p.id + '" data-ptn="' + esc(p.technician_name || 'Technician') + '" data-ptamt="' + esc(p.technician_deduction) + '">Pay Tech Share</button>');
          }
          var techStatusHtml = p.tech_payout_status === 'paid'
            ? statusBadge('paid') + (p.tech_reference_id ? '<div class="sub mono">' + esc(p.tech_payment_mode + ' · ' + p.tech_reference_id) + '</div>' : '')
            : (p.tech_payout_status === 'pending' ? statusBadge('pending') : badge('No Tech', 'grey'));
          return '<tr><td><b class="mono">' + esc(p.complaint_no) + '</b><div class="sub">' + esc(p.customer_name || '') + (p.customer_address ? ' · ' + esc(p.customer_address) : '') + '</div></td>' +
            '<td><span class="mono">' + esc(p.pin_code || '—') + '</span><div class="sub">' + esc(p.distance_band || 'local') + '</div></td>' +
            '<td><b>' + esc(p.technician_name || 'Unassigned') + '</b><div class="sub">' + esc(p.centre_name || '') + '</div></td>' +
            '<td class="tnum">Rs.' + (p.gross_amount != null ? p.gross_amount : p.amount) + '</td>' +
            '<td class="tnum" style="color:var(--orange)">−Rs.' + (p.technician_deduction || 0) + '</td>' +
            '<td class="tnum strong" style="color:var(--green)">Rs.' + (p.net_centre_amount != null ? p.net_centre_amount : p.amount) + '</td>' +
            '<td>' + statusBadge(p.status) + (p.reference_id ? '<div class="sub mono">' + esc(p.mode + ' · ' + p.reference_id) + '</div>' : '') + '</td>' +
            '<td>' + techStatusHtml + '</td>' +
            '<td style="display:flex;gap:5px;flex-wrap:wrap">' + (btns.length ? btns.join('') : '—') + '</td></tr>';
        }).join('') + '</tbody></table></div>' : '<div class="card"><div class="empty">No payouts match your filters.</div></div>';

      body.innerHTML = flowBanner + summaryCard + techCard + filterBar + ledgerTable;

      var cfgBtn = body.querySelector('#pay-cfg-rates');
      if (cfgBtn) cfgBtn.onclick = function () {
        var m = openModal('Configure Branch Technician Fee Deduction Rates',
          '<p class="small muted">Set how much is deducted from the centre payout and credited to the assigned Technician when they resolve a complaint at the customer address.</p>' +
          '<div class="form-row"><div class="field"><label for="cr-l">Local Address Deduction (Rs. 0-180)</label><input id="cr-l" type="number" min="0" max="180" value="' + esc(rates.tech_fee_local) + '"></div>' +
          '<div class="field"><label for="cr-o">Outside / Far Deduction (Rs. 0-300)</label><input id="cr-o" type="number" min="0" max="300" value="' + esc(rates.tech_fee_outside) + '"></div></div>' +
          '<div class="modal-actions"><button type="button" class="btn" id="cr-go">Save Deduction Rates</button></div>'
        );
        m.querySelector('#cr-go').onclick = async function () {
          try {
            var res = await Api.put('/api/v1/centre/payout-rates', {
              tech_fee_local: Number(m.querySelector('#cr-l').value),
              tech_fee_outside: Number(m.querySelector('#cr-o').value)
            });
            toast('Updated rates' + (res.synced_pending_payments ? ' · synced ' + res.synced_pending_payments + ' pending payout(s)' : ''), 'success');
            closeModal();
            load();
          } catch (e) { toast(e.message, 'error'); }
        };
      };

      body.querySelector('#pay-go').onclick = function () {
        if (isOwner && body.querySelector('#pay-centre')) curCentre = body.querySelector('#pay-centre').value;
        curStatus = body.querySelector('#pay-st').value;
        load();
      };
      body.querySelectorAll('[data-pay-cid]').forEach(function (b) {
        b.onclick = function () {
          curCentre = curCentre === b.dataset.payCid ? '' : b.dataset.payCid;
          load();
        };
      });
      body.querySelectorAll('[data-pa]').forEach(function (b) { b.onclick = async function () { await Api.post('/api/v1/payments/' + b.dataset.pa + '/approve'); toast('Payment approved', 'success'); load(); }; });
      body.querySelectorAll('[data-pm]').forEach(function (b) {
        b.onclick = function () {
          var m = openModal('Record Centre Settlement',
            '<div class="form-row"><div class="field"><label>Payment Mode *</label><select id="pm-m"><option>UPI</option><option>NEFT</option><option>IMPS</option><option>Bank Transfer</option></select></div>' +
            '<div class="field"><label>Owner Reference / UTR No *</label><input id="pm-r" placeholder="UTR432198765432"></div></div>' +
            '<div class="modal-actions"><button type="button" class="btn" id="pm-go">Mark Centre Paid</button></div>'
          );
          m.querySelector('#pm-go').onclick = async function () {
            try { await Api.post('/api/v1/payments/' + b.dataset.pm + '/mark-paid', { mode: m.querySelector('#pm-m').value, reference_id: m.querySelector('#pm-r').value }); toast('Centre payment marked paid', 'success'); closeModal(); load(); }
            catch (e) { toast(e.message, 'error'); }
          };
        };
      });
      body.querySelectorAll('[data-ptp]').forEach(function (b) {
        b.onclick = function () {
          var m = openModal('Pay Deducted Fee to ' + b.dataset.ptn,
            '<div class="callout" style="margin-top:0">Deducted Technician Share Due: <b class="tnum">Rs. ' + esc(b.dataset.ptamt) + '</b></div>' +
            '<div class="form-row"><div class="field"><label for="pt-m">Payment Mode *</label><select id="pt-m"><option>UPI</option><option>IMPS</option><option>Bank Transfer</option><option>Cash</option></select></div>' +
            '<div class="field"><label for="pt-r">Transfer Reference / Voucher *</label><input id="pt-r" placeholder="UPI-TECH-1042"></div></div>' +
            '<div class="modal-actions"><button type="button" class="btn amber" id="pt-go">Confirm Technician Payout</button></div>'
          );
          m.querySelector('#pt-go').onclick = async function () {
            try {
              await Api.post('/api/v1/payments/' + b.dataset.ptp + '/mark-tech-paid', {
                mode: m.querySelector('#pt-m').value,
                reference_id: m.querySelector('#pt-r').value
              });
              toast('Technician share marked paid', 'success');
              closeModal();
              load();
            } catch (e) { toast(e.message, 'error'); }
          };
        };
      });
    }
    document.getElementById('pay-stmt').onclick = function () {
      var cid = curCentre || ws.centre_id || (centres[0] && centres[0].id) || 1;
      var ep = ws.role === 'centre_admin' ? '/api/v1/centre/statement' : '/api/v1/payments/statement';
      Api.download(ep, { centre_id: cid, month: new Date().toISOString().slice(0, 7) });
    };
    load();
  }

  // ---------- 16. REPORTS (12 REPORTS + FILTERS + EXPORTS) ----------
  async function renderReports() {
    var ws = currentWorkspace();
    var isOwner = ws.role === 'owner';
    renderStaffShell('#/app/reports', 'Reports & Analytics Exports', '<div class="loading"><div class="spinner"></div>Loading report viewer…</div>');
    var body = document.getElementById('main-body');
    var [centresRes, prodsRes] = await Promise.all([Api.get('/api/v1/centres').catch(function () { return { items: [] }; }), Api.get('/api/v1/products').catch(function () { return { items: [] }; })]);
    var centres = Api.itemsOf(centresRes).items;
    var products = Api.itemsOf(prodsRes).items;

    var reportList = [
      ['complaints', 'Complaints Register'],
      ['warranty_registrations', 'Warranty Registrations'],
      ['pending_closed', 'Pending vs Closed Summary'],
      ['district_wise', 'District-wise Complaints'],
      ['centre_performance', 'Centre Performance & Ratings'],
      ['replacement_requests', 'Replacement Requests'],
      ['warehouse_stock', 'Warehouse Inventory'],
      ['centre_stock', 'Service Centre Inventory'],
      ['centre_payments', 'Centre Settlements'],
      ['customer_feedback', 'Customer Feedback'],
      ['dealer_wise', 'Dealer-wise Sales & Registrations'],
      ['technician_activity', 'Technician Productivity']
    ];

    body.innerHTML =
      '<div class="card"><div class="toolbar">' +
      '<div class="field"><label>Select Report</label><select id="rp-name">' + reportList.map(function (r) { return '<option value="' + r[0] + '">' + esc(r[1]) + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label>Product</label><select id="rp-p"><option value="">All Products</option>' + products.map(function (p) { return '<option value="' + p.id + '">' + esc(p.name) + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label>Centre</label><select id="rp-c"><option value="">All Centres</option>' + centres.map(function (c) { return '<option value="' + c.id + '">' + esc(c.name) + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label>From</label><input id="rp-f" type="date"></div>' +
      '<div class="field"><label>To</label><input id="rp-t" type="date"></div>' +
      '<button type="button" class="btn small" id="rp-run">Run Report</button>' +
      (isOwner ? '<button type="button" class="btn secondary small" id="rp-xlsx">Export XLSX</button><button type="button" class="btn ghost small" id="rp-pdf">Export PDF</button>' : '') +
      '</div></div><div id="rp-out"></div>';

    function curParams(extra) {
      return Object.assign({
        product_id: body.querySelector('#rp-p').value,
        centre_id: body.querySelector('#rp-c').value,
        date_from: body.querySelector('#rp-f').value,
        date_to: body.querySelector('#rp-t').value
      }, extra || {});
    }

    async function runReport() {
      var name = body.querySelector('#rp-name').value;
      var out = body.querySelector('#rp-out');
      try {
        var res = await Api.get('/api/v1/reports/' + name, curParams());
        out.innerHTML = '<div class="table-wrap"><table><thead><tr>' + res.headers.map(function (h) { return '<th>' + esc(h) + '</th>'; }).join('') + '</tr></thead><tbody>' +
          res.items.map(function (row) { return '<tr>' + res.headers.map(function (h) { return '<td>' + esc(row[h]) + '</td>'; }).join('') + '</tr>'; }).join('') +
          '</tbody></table></div>';
      } catch (e) { showAlert(out, e.message, 'error'); }
    }
    body.querySelector('#rp-run').onclick = runReport;
    if (isOwner) {
      body.querySelector('#rp-xlsx').onclick = function () { Api.download('/api/v1/reports/' + body.querySelector('#rp-name').value, curParams({ format: 'xlsx' })); };
      body.querySelector('#rp-pdf').onclick = function () { Api.download('/api/v1/reports/' + body.querySelector('#rp-name').value, curParams({ format: 'pdf' })); };
    }
    runReport();
  }

  // ---------- 17. DATA BACKUP & RESTORE (SRD §26) ----------
  async function renderBackups() {
    renderStaffShell('#/app/backups', 'Data Backup & Restore Console', '<div class="loading"><div class="spinner"></div>Loading backup snapshots…</div>');
    var body = document.getElementById('main-body');
    async function load() {
      var data = await Api.get('/api/v1/backups');
      var items = Api.itemsOf(data).items;
      body.innerHTML =
        '<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px">' +
        '<div><h3 style="margin:0">Automated Daily &amp; On-Demand Backups</h3><p class="small muted mb-0">Generate verifiable snapshots, download JSON archives, test restore integrity, and monitor backup failure alerts.</p></div>' +
        '<div style="display:flex;gap:8px"><button type="button" class="btn small" id="bk-run">+ Run Manual Backup</button>' +
        '<button type="button" class="btn ghost small" id="bk-fail">Simulate Failure Alert</button></div></div></div>' +
        '<div class="table-wrap"><table><thead><tr><th>Snapshot ID</th><th>Type</th><th>Size</th><th>Checksum</th><th>Last Restore Test</th><th>Status</th><th>Actions</th></tr></thead><tbody>' +
        items.map(function (b) {
          return '<tr><td class="mono strong">' + esc(b.backup_no) + '<div class="sub">' + fmtDT(b.created_at) + '</div></td>' +
            '<td>' + esc(b.type === 'daily_auto' ? 'Daily Auto' : 'Manual') + '</td>' +
            '<td class="tnum">' + b.size_kb + ' KB</td><td class="mono small">' + esc(b.checksum) + '</td>' +
            '<td>' + (b.last_restore_test_at ? fmtDT(b.last_restore_test_at) : 'Pending verification') + '</td>' +
            '<td>' + statusBadge(b.status) + '</td>' +
            '<td style="display:flex;gap:4px;flex-wrap:wrap">' +
            (b.status !== 'failed' ? '<button type="button" class="btn small secondary" data-bkv="' + b.id + '">Verify</button> <button type="button" class="btn ghost small" data-bkd="' + b.id + '">Download</button> <button type="button" class="btn danger small" data-bkr="' + b.id + '">Restore</button>' : badge('Alert Sent', 'red')) +
            '</td></tr>';
        }).join('') + '</tbody></table></div>';

      body.querySelector('#bk-run').onclick = async function () { await Api.post('/api/v1/backups/run'); toast('Manual backup created', 'success'); load(); };
      body.querySelector('#bk-fail').onclick = async function () { await Api.post('/api/v1/backups/simulate-failure'); toast('Simulated backup failure alert generated', 'error'); load(); };
      body.querySelectorAll('[data-bkv]').forEach(function (btn) {
        btn.onclick = async function () { await Api.post('/api/v1/backups/' + btn.dataset.bkv + '/verify'); toast('Restore integrity verified', 'success'); load(); };
      });
      body.querySelectorAll('[data-bkd]').forEach(function (btn) {
        btn.onclick = function () { Api.download('/api/v1/backups/' + btn.dataset.bkd + '/download'); };
      });
      body.querySelectorAll('[data-bkr]').forEach(function (btn) {
        btn.onclick = function () {
          var m = openModal('Restore System from Backup',
            '<div class="field"><label>Compulsory Restore Reason *</label><input id="br-r" placeholder="Disaster recovery / schema verification"></div>' +
            '<div class="modal-actions"><button type="button" class="btn danger" id="br-go">Confirm Restore</button></div>'
          );
          m.querySelector('#br-go').onclick = async function () {
            try { await Api.post('/api/v1/backups/' + btn.dataset.bkr + '/restore', { reason: m.querySelector('#br-r').value }); toast('Snapshot restore verified & logged', 'success'); closeModal(); load(); }
            catch (e) { toast(e.message, 'error'); }
          };
        };
      });
    }
    load();
  }

  // ---------- 18. ACTIVITY LOG & SETTINGS ----------
  async function renderActivity() {
    renderStaffShell('#/app/activity', 'Audit Activity Log & System Alerts', '<div class="loading"><div class="spinner"></div>Loading audit trail…</div>');
    var body = document.getElementById('main-body');
    var q = '';
    async function load() {
      var data = await Api.get('/api/v1/activity-log', { search: q, page_size: 40 });
      var items = Api.itemsOf(data).items;
      body.innerHTML = '<div class="card"><div class="toolbar"><div class="field"><label>Filter Audit Trail</label><input id="al-q" value="' + esc(q) + '" placeholder="Search action, actor, or record type"></div><button type="button" class="btn small" id="al-go">Search</button></div></div>' +
        '<div class="table-wrap"><table><thead><tr><th>Timestamp</th><th>Actor</th><th>Role</th><th>Action</th><th>Details</th></tr></thead><tbody>' +
        items.map(function (a) {
          return '<tr><td class="nowrap small">' + fmtDT(a.created_at) + '</td><td><b>' + esc(a.actor_name) + '</b></td><td class="small">' + esc(String(a.actor_role || 'system').replace(/_/g, ' ')) + '</td>' +
            '<td>' + esc(a.action) + '</td><td class="small muted">' + esc([a.old_value ? 'Old: ' + a.old_value : '', a.new_value ? 'New: ' + a.new_value : ''].filter(Boolean).join(' · ') || '—') + '</td></tr>';
        }).join('') + '</tbody></table></div>';
      body.querySelector('#al-go').onclick = function () { q = body.querySelector('#al-q').value.trim(); load(); };
    }
    load();
  }

  async function renderSettings() {
    renderStaffShell('#/app/settings', 'Settings & Notification Log', '<div class="loading"><div class="spinner"></div>Loading configuration…</div>');
    var body = document.getElementById('main-body');
    var [s, nRes] = await Promise.all([Api.get('/api/v1/settings'), Api.get('/api/v1/notifications')]);
    var notifs = Api.itemsOf(nRes).items;
    body.innerHTML =
      '<div class="grid cols-2 mb">' +
      '<div class="card" style="margin-bottom:0"><h3>Customer Care Contact Details</h3>' +
      '<div class="field"><label>Helpline Mobile</label><input id="s-mob" value="' + esc(s.care_mobile) + '"></div>' +
      '<div class="field"><label>Support Email</label><input id="s-em" value="' + esc(s.email) + '"></div>' +
      '<div class="field"><label>Office Address</label><input id="s-ad" value="' + esc(s.office_address) + '"></div>' +
      '<button type="button" class="btn small" id="s-save">Save Settings</button></div>' +
      '<div class="card" style="margin-bottom:0"><h3>Operational SLA, Payout &amp; Auth Policy</h3>' +
      '<dl class="kv mt">' +
      '<dt>Local PIN SLA &amp; Payout</dt><dd class="tnum"><b>72h</b> SLA · <b>Rs. 180</b> branch settlement</dd>' +
      '<dt>Outside / Far PIN</dt><dd class="tnum"><b>96h</b> SLA · <b>Rs. 300</b> branch settlement</dd>' +
      '<dt>Happy Code Lock</dt><dd class="tnum"><b>3 attempts</b> max · 30 min lockout &amp; Owner alert</dd>' +
      '<dt>Staff Authentication</dt><dd>Role + User ID/Email + Bcrypt Password (<a href="#/app/users">Manage Staff</a>)</dd>' +
      '<dt>Centre Rating Weights</dt><dd class="tnum">Feedback 40% · SLA 25% · Backlog 20% · Defective Return 15%</dd>' +
      '</dl></div></div>' +
      '<div class="card"><h3>Outbound Notification Audit Log</h3>' +
      '<p class="small muted">Automated customer complaint status &amp; 6-digit Happy Code dispatches queued/logged across SMS &amp; WhatsApp channels.</p>' +
      '<div class="table-wrap"><table><thead><tr><th>Channel</th><th>Mobile</th><th>Event</th><th>Message</th></tr></thead><tbody>' +
      notifs.slice(0, 12).map(function (n) { return '<tr><td class="small strong">' + esc(n.channel) + '</td><td class="mono">' + esc(n.recipient_mobile) + '</td><td>' + esc(n.event) + '</td><td class="small">' + esc(n.message) + '</td></tr>'; }).join('') +
      '</tbody></table></div></div>';
    body.querySelector('#s-save').onclick = async function () {
      await Api.put('/api/v1/settings', { care_mobile: body.querySelector('#s-mob').value, email: body.querySelector('#s-em').value, office_address: body.querySelector('#s-ad').value });
      toast('Settings saved', 'success');
    };
  }

  // ---------- 19. CENTRE ADMIN DASHBOARD & TECHNICIANS ----------
  async function renderCentreDashboard() {
    renderStaffShell('#/app/centre-dashboard', 'Service Centre Manager Dashboard', '<div class="loading"><div class="spinner"></div>Loading branch summary…</div>',
      '<a href="#/app/complaints" class="btn small">Manage Branch Jobs</a>' +
      '<a href="#/app/centre-techs" class="btn secondary small">+ Add Technician</a>'
    );
    var body = document.getElementById('main-body');
    var queueFilter = 'all';
    try {
      var [d, cRes] = await Promise.all([Api.get('/api/v1/centre/dashboard'), Api.get('/api/v1/centre/complaints', { page_size: 50 })]);
      var allComps = Api.itemsOf(cRes).items;
      var r = d.rating || {};
      var ps = d.payout_summary || { pending_amount: 0, paid_amount: 0, pending_count: d.pending_payments || 0, approved_count: 0, paid_count: 0 };
      var techs = d.technician_workload || [];
      var lowParts = d.low_stock_parts || [];
      var ledger = d.spare_parts_ledger || [];
      var techAllocs = d.tech_allocations || [];
      var activeTechs = techs.filter(function (t) { return !t.is_blocked; });
      var centrePins = d.centre_pins || [];

      body.innerHTML =
        '<div class="callout" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-top:0">' +
        '<div><b>' + esc(d.centre_name || 'Service Centre') + '</b> · Branch Operations, PIN Coverage, Spare Stock &amp; Payouts</div>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap"><a href="#/app/stock" class="btn small secondary">Centre Stock</a><a href="#/app/payments" class="btn small secondary">Payouts &amp; Statement</a></div></div>' +
        '<div class="stat-grid">' +
        '<div class="stat" id="cm-kpi-unassigned"><div class="label">Unassigned Dispatch</div><div class="value" style="color:' + ((d.unassigned_jobs || 0) > 0 ? 'var(--orange)' : 'var(--navy)') + '">' + (d.unassigned_jobs || 0) + '</div><div class="hint">Open jobs needing technician</div></div>' +
        '<div class="stat" id="cm-kpi-open"><div class="label">Open Branch Jobs</div><div class="value">' + d.pending_complaints + '</div><div class="hint">' + (d.overdue_sla || 0) + ' SLA overdue · ' + d.closed_complaints + ' closed</div></div>' +
        '<div class="stat" id="cm-kpi-pay"><div class="label">Net Centre Retained</div><div class="value">Rs. ' + esc(ps.net_centre_total != null ? ps.net_centre_total : (ps.pending_amount || 0)) + '</div><div class="hint">Gross Rs.' + esc(ps.gross_total || 0) + ' − Tech Rs.' + esc(ps.technician_deduction_total || 0) + ' (Pending Tech Rs.' + esc(ps.tech_pending_amount || 0) + ')</div></div>' +
        '<div class="stat"><div class="label">Branch PINs / Rating</div><div class="value">' + centrePins.length + ' PINs · ' + esc(r.grade) + '</div><div class="hint">' + d.technicians + ' active technicians</div></div>' +
        '</div>' +
        '<div class="panel-row">' +
        '<div class="card" style="margin-bottom:0"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><h3 style="margin:0">Technician Dispatch &amp; Workload</h3><a href="#/app/centre-techs" class="btn small secondary">Manage Team</a></div>' +
        '<div class="table-wrap"><table><thead><tr><th>User ID</th><th>Technician</th><th>Active / Closed</th><th>Deducted Fee Earned</th><th>Status</th></tr></thead><tbody>' +
        (techs.length ? techs.map(function (t) {
          return '<tr><td class="mono">' + esc(t.user_code || '') + '</td><td><b>' + esc(t.name) + '</b><div class="sub">' + esc(t.mobile || '') + '</div></td>' +
            '<td class="tnum"><b>' + t.active_jobs + '</b> active · ' + t.completed_jobs + ' closed</td>' +
            '<td class="tnum"><b>Rs.' + (t.deducted_earnings_total || 0) + '</b><div class="sub">Rs.' + (t.deducted_earnings_pending || 0) + ' pending</div></td>' +
            '<td>' + statusBadge(t.is_blocked ? 'inactive' : 'active') + '</td></tr>';
        }).join('') : '<tr><td colspan="5"><div class="empty small">No technicians added to this branch yet.</div></td></tr>') +
        '</tbody></table></div></div>' +
        '<div class="card" style="margin-bottom:0"><div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;margin-bottom:10px"><h3 style="margin:0">Branch Serviceable PINs (' + centrePins.length + ')</h3>' +
        '<button type="button" class="btn small" id="cm-add-pin">+ Add PIN(s)</button></div>' +
        '<div class="table-wrap"><table><thead><tr><th>PIN Code</th><th>Distance Band</th><th>Open Jobs</th><th>Action</th></tr></thead><tbody>' +
        (centrePins.length ? centrePins.map(function (p) {
          return '<tr><td class="mono strong">' + esc(p.pin_code) + '</td>' +
            '<td><select aria-label="Distance band for PIN ' + esc(p.pin_code) + '" data-cmpin-band="' + p.id + '" style="width:auto;padding:4px 7px;font-size:12px">' +
            '<option value="local"' + (p.distance_band === 'local' ? ' selected' : '') + '>Local (Rs.180)</option>' +
            '<option value="outside"' + (p.distance_band === 'outside' ? ' selected' : '') + '>Outside (Rs.300)</option>' +
            '<option value="far"' + (p.distance_band === 'far' ? ' selected' : '') + '>Far (Rs.300)</option></select></td>' +
            '<td class="tnum">' + (p.open_complaints_count || 0) + '</td>' +
            '<td><button type="button" class="btn danger small" data-cmpin-del="' + p.id + '" data-cmpin-code="' + esc(p.pin_code) + '">Delete</button></td></tr>';
        }).join('') : '<tr><td colspan="4"><div class="empty small">No PINs mapped to this branch yet.</div></td></tr>') +
        '</tbody></table></div></div></div>' +
        '<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;margin-bottom:10px"><h3 style="margin:0">Branch Stock &amp; Requests</h3>' +
        '<div style="display:flex;gap:6px;flex-wrap:wrap"><button type="button" class="btn small" id="cm-req-stock">+ Request Good</button><button type="button" class="btn small secondary" id="cm-issue-tech">Issue to Tech</button><button type="button" class="btn small amber" id="cm-ret-owner">Return Defective</button></div></div>' +
        '<div class="small muted mb">Pending Warehouse Stock Requests: <b>' + (d.pending_stock_requests || 0) + '</b></div>' +
        '<div class="table-wrap"><table><thead><tr><th>Part</th><th>Good On Hand</th><th>Defective</th></tr></thead><tbody>' +
        (lowParts.length ? lowParts.map(function (p) {
          return '<tr><td><b>' + esc(p.part_name) + '</b>' + (p.model_name ? '<div class="sub">' + esc(p.model_name) + '</div>' : '') + '</td><td>' + badge(p.good_qty + ' left', p.good_qty === 0 ? 'red' : 'amber') + '</td><td class="tnum">' + p.defective_qty + '</td></tr>';
        }).join('') : '<tr><td colspan="3"><div class="empty small">All branch spare parts have &gt; 5 good units.</div></td></tr>') +
        '</tbody></table></div></div>' +
        '<div class="card"><h3>Branch Spare Parts Flow (Good Received · Issued to Tech · Defective Received / Returned)</h3>' +
        '<div class="table-wrap"><table><thead><tr><th>Model</th><th>Spare Part</th><th>Good Received</th><th>Good On Hand</th><th>Issued to Tech</th><th>Defective at Centre</th><th>Returned to Owner</th><th>Actions</th></tr></thead><tbody>' +
        ledger.map(function (p) {
          return '<tr><td>' + esc(p.model_name || '—') + '</td><td><b>' + esc(p.part_name) + '</b></td>' +
            '<td class="tnum">' + p.good_received + '</td><td class="tnum strong">' + p.good_qty + '</td>' +
            '<td class="tnum">' + p.good_issued_tech + '</td>' +
            '<td class="tnum">' + (p.defective_qty > 0 ? badge(p.defective_qty + ' def', 'amber') : '0') + '</td>' +
            '<td class="tnum">' + p.defective_returned_owner + '</td>' +
            '<td style="display:flex;gap:5px;flex-wrap:wrap">' +
            (p.good_qty > 0 && activeTechs.length ? '<button type="button" class="btn small secondary" data-cmit="' + p.part_id + '" data-pn="' + esc(p.part_name) + '">Issue Tech</button>' : '') +
            (p.defective_qty > 0 ? '<button type="button" class="btn small amber" data-cmro="' + p.part_id + '" data-pn="' + esc(p.part_name) + '" data-dq="' + p.defective_qty + '">Return Defective</button>' : '') +
            '</td></tr>';
        }).join('') + '</tbody></table></div>' +
        (techAllocs.length ? '<h4 class="mt">Technician Stock Held</h4><div class="table-wrap"><table><thead><tr><th>Technician</th><th>Spare Part</th><th>Good Held</th><th>Good Received</th><th>Defective Handed Back</th></tr></thead><tbody>' +
          techAllocs.map(function (a) {
            return '<tr><td><b>' + esc(a.technician_name) + '</b></td><td>' + esc(a.part_name) + '</td><td class="tnum strong">' + a.good_qty + '</td><td class="tnum">' + a.good_received + '</td><td class="tnum">' + a.defective_handed_back + '</td></tr>';
          }).join('') + '</tbody></table></div>' : '') +
        '</div>' +
        '<div class="card"><h3>4-Pillar Monthly Rating Breakdown</h3><div class="rating-pillars">' +
        '<div class="pillar"><div class="p-lbl">Customer Feedback (40%)</div><div class="p-val">' + esc(r.feedback_score) + '%</div></div>' +
        '<div class="pillar"><div class="p-lbl">SLA Resolution (25%)</div><div class="p-val">' + esc(r.resolution_time_score) + '%</div></div>' +
        '<div class="pillar"><div class="p-lbl">Pending Backlog (20%)</div><div class="p-val">' + esc(r.pending_complaints_score) + '%</div></div>' +
        '<div class="pillar"><div class="p-lbl">Defective Returns (15%)</div><div class="p-val">' + esc(r.spare_parts_return_score) + '%</div></div>' +
        '</div></div>' +
        '<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:12px">' +
        '<h3 style="margin:0">Branch Complaints Dispatch Queue</h3>' +
        '<div class="tabs" style="margin:0;border:0;padding:0">' +
        '<button type="button" class="active" data-qf="all">All (' + allComps.length + ')</button>' +
        '<button type="button" data-qf="unassigned">Needs Tech (' + (d.unassigned_jobs || 0) + ')</button>' +
        '<button type="button" data-qf="open">Open (' + d.pending_complaints + ')</button>' +
        '<button type="button" data-qf="closed">Closed (' + d.closed_complaints + ')</button>' +
        '</div></div><div class="table-wrap"><table><thead><tr><th>Complaint</th><th>Customer &amp; PIN</th><th>Product</th><th>Technician</th><th>Status</th><th>Action</th></tr></thead><tbody id="cm-qbody"></tbody></table></div></div>';

      var cmAddPinBtn = body.querySelector('#cm-add-pin');
      if (cmAddPinBtn) cmAddPinBtn.onclick = function () {
        var m = openModal('Add Branch PIN Code(s)',
          '<div class="field"><label for="cmp-pins">6-Digit PIN Code(s) *</label><input id="cmp-pins" placeholder="e.g. 411005, 411006"></div>' +
          '<div class="field"><label for="cmp-band">Distance Band *</label><select id="cmp-band"><option value="local">Local (72h / Rs.180)</option><option value="outside">Outside (96h / Rs.300)</option><option value="far">Far (96h / Rs.300)</option></select></div>' +
          '<div class="modal-actions"><button type="button" class="btn" id="cmp-go">Save Branch PIN(s)</button></div>'
        );
        m.querySelector('#cmp-go').onclick = async function () {
          try {
            var res = await Api.post('/api/v1/centre/pins', {
              pin_codes: m.querySelector('#cmp-pins').value,
              distance_band: m.querySelector('#cmp-band').value
            });
            toast('Branch PIN added' + (res.synced_complaints ? ' · synced ' + res.synced_complaints + ' complaint(s)' : ''), 'success');
            closeModal();
            renderCentreDashboard();
          } catch (e) { toast(e.message, 'error'); }
        };
      };
      body.querySelectorAll('[data-cmpin-band]').forEach(function (sel) {
        sel.onchange = async function () {
          try {
            var res = await Api.put('/api/v1/centre/pins/' + sel.dataset.cmpinBand, { distance_band: sel.value });
            toast('Updated PIN band' + (res.synced_complaints ? ' · synced ' + res.synced_complaints + ' complaint(s)' : ''), 'success');
            renderCentreDashboard();
          } catch (e) { toast(e.message, 'error'); renderCentreDashboard(); }
        };
      });
      body.querySelectorAll('[data-cmpin-del]').forEach(function (btn) {
        btn.onclick = async function () {
          try {
            var res = await Api.del('/api/v1/centre/pins/' + btn.dataset.cmpinDel);
            toast('Removed PIN ' + btn.dataset.cmpinCode + (res.synced_complaints ? ' (' + res.synced_complaints + ' complaint(s) unassigned)' : ''), 'success');
            renderCentreDashboard();
          } catch (e) { toast(e.message, 'error'); }
        };
      });

      function openIssueTechModal(defaultPartId) {
        if (!activeTechs.length) { toast('Add a Technician first in My Technicians', 'error'); return; }
        var m = openModal('Issue Good Spare Part to Technician',
          '<div class="field"><label>Technician *</label><select id="it-t">' + activeTechs.map(function (t) { return '<option value="' + t.id + '">' + esc(t.name + ' (' + t.user_code + ')') + '</option>'; }).join('') + '</select></div>' +
          '<div class="field"><label>Spare Part *</label><select id="it-p">' + ledger.map(function (p) { return '<option value="' + p.part_id + '"' + (defaultPartId && p.part_id === defaultPartId ? ' selected' : '') + '>' + esc((p.model_name ? p.model_name + ' — ' : '') + p.part_name + ' (' + p.good_qty + ' good)') + '</option>'; }).join('') + '</select></div>' +
          '<div class="field"><label>Good Qty *</label><input id="it-q" type="number" min="1" value="1"></div>' +
          '<div class="modal-actions"><button type="button" class="btn" id="it-go">Issue to Technician</button></div>'
        );
        m.querySelector('#it-go').onclick = async function () {
          try {
            await Api.post('/api/v1/centre/parts/issue-tech', { technician_id: Number(m.querySelector('#it-t').value), part_id: Number(m.querySelector('#it-p').value), qty: Number(m.querySelector('#it-q').value) });
            toast('Good part issued to technician', 'success'); closeModal(); renderCentreDashboard();
          } catch (e) { toast(e.message, 'error'); }
        };
      }

      function openReturnOwnerModal(defaultPartId, maxDef) {
        var m = openModal('Return Defective Spare Part to Owner',
          '<div class="field"><label>Spare Part *</label><select id="ro-p">' + ledger.map(function (p) { return '<option value="' + p.part_id + '"' + (defaultPartId && p.part_id === defaultPartId ? ' selected' : '') + '>' + esc((p.model_name ? p.model_name + ' — ' : '') + p.part_name + ' (' + p.defective_qty + ' defective)') + '</option>'; }).join('') + '</select></div>' +
          '<div class="field"><label>Defective Qty *</label><input id="ro-q" type="number" min="1" value="' + (maxDef || 1) + '"></div>' +
          '<div class="modal-actions"><button type="button" class="btn amber" id="ro-go">Return Defective to Owner</button></div>'
        );
        m.querySelector('#ro-go').onclick = async function () {
          try {
            await Api.post('/api/v1/centre/parts/return-owner', { part_id: Number(m.querySelector('#ro-p').value), qty: Number(m.querySelector('#ro-q').value) });
            toast('Defective part returned to Owner', 'success'); closeModal(); renderCentreDashboard();
          } catch (e) { toast(e.message, 'error'); }
        };
      }

      var cmReqBtn = body.querySelector('#cm-req-stock');
      if (cmReqBtn) cmReqBtn.onclick = function () {
        var m = openModal('Request Good Stock from Owner',
          '<div class="field"><label>Spare Part *</label><select id="crq-p">' + ledger.map(function (p) { return '<option value="' + p.part_id + '">' + esc((p.model_name ? p.model_name + ' — ' : '') + p.part_name) + '</option>'; }).join('') + '</select></div>' +
          '<div class="field"><label>Requested Good Qty *</label><input id="crq-q" type="number" min="1" value="10"></div>' +
          '<div class="modal-actions"><button type="button" class="btn" id="crq-go">Send Request</button></div>'
        );
        m.querySelector('#crq-go').onclick = async function () {
          try {
            await Api.post('/api/v1/centre/stock/request', { part_id: Number(m.querySelector('#crq-p').value), qty: Number(m.querySelector('#crq-q').value) });
            toast('Stock request sent to Owner', 'success'); closeModal(); renderCentreDashboard();
          } catch (e) { toast(e.message, 'error'); }
        };
      };
      var cmIssBtn = body.querySelector('#cm-issue-tech');
      if (cmIssBtn) cmIssBtn.onclick = function () { openIssueTechModal(); };
      var cmRetBtn = body.querySelector('#cm-ret-owner');
      if (cmRetBtn) cmRetBtn.onclick = function () { openReturnOwnerModal(); };
      body.querySelectorAll('[data-cmit]').forEach(function (b) { b.onclick = function () { openIssueTechModal(Number(b.dataset.cmit)); }; });
      body.querySelectorAll('[data-cmro]').forEach(function (b) { b.onclick = function () { openReturnOwnerModal(Number(b.dataset.cmro), Number(b.dataset.dq || 1)); }; });

      function renderQueueRows() {
        var qb = document.getElementById('cm-qbody');
        if (!qb) return;
        var filtered = allComps.filter(function (c) {
          var isClosed = c.status === 'closed' || c.status === 'cancelled';
          if (queueFilter === 'unassigned') return !isClosed && !c.technician_id;
          if (queueFilter === 'open') return !isClosed;
          if (queueFilter === 'closed') return c.status === 'closed';
          return true;
        });
        if (!filtered.length) {
          qb.innerHTML = '<tr><td colspan="6"><div class="empty small">No complaints in this view.</div></td></tr>';
          return;
        }
        qb.innerHTML = filtered.slice(0, 30).map(function (c) {
          return '<tr><td class="mono strong">' + esc(c.complaint_no) + '</td>' +
            '<td><b>' + esc(c.customer_name) + '</b><div class="sub">' + esc(c.customer_mobile || '') + (c.pin_code ? ' · PIN ' + esc(c.pin_code) : '') + '</div></td>' +
            '<td>' + esc((c.product_name || '') + (c.model_name ? ' · ' + c.model_name : '')) + '</td>' +
            '<td>' + esc(c.technician_name || 'Unassigned') + '</td>' +
            '<td>' + statusBadge(c.status) + '</td>' +
            '<td><button type="button" class="btn small secondary" data-cmq="' + c.id + '">Open</button></td></tr>';
        }).join('');
        qb.querySelectorAll('[data-cmq]').forEach(function (btn) {
          btn.onclick = function () { openComplaintDetail(Number(btn.dataset.cmq), renderCentreDashboard); };
        });
      }

      body.querySelectorAll('[data-qf]').forEach(function (btn) {
        btn.onclick = function () {
          queueFilter = btn.dataset.qf;
          body.querySelectorAll('[data-qf]').forEach(function (b) { b.classList.toggle('active', b === btn); });
          renderQueueRows();
        };
      });
      var kUn = document.getElementById('cm-kpi-unassigned');
      if (kUn) kUn.onclick = function () {
        var btn = body.querySelector('[data-qf="unassigned"]');
        if (btn) btn.click();
      };
      var kPay = document.getElementById('cm-kpi-pay');
      if (kPay) kPay.onclick = function () { location.hash = '#/app/payments'; };
      renderQueueRows();
    } catch (e) {
      showAlert(body, e.message || 'Unable to load centre dashboard.', 'error');
    }
  }

  async function renderCentreTechs() {
    renderStaffShell('#/app/centre-techs', 'My Branch Technicians', '<div class="loading"><div class="spinner"></div>Loading technicians…</div>');
    var body = document.getElementById('main-body');
    async function load() {
      try {
        var items = Api.itemsOf(await Api.get('/api/v1/centre/technicians')).items;
        body.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:12px">' +
          '<p class="small muted mb-0">Create technician login credentials, update contact info or password, and manage active field access.</p>' +
          '<button type="button" class="btn small" id="ct-add">+ Add Technician Credentials</button></div>' +
          '<div class="table-wrap"><table><thead><tr><th>User ID</th><th>Name</th><th>Mobile</th><th>Email ID</th><th>Status</th><th>Action</th></tr></thead><tbody>' +
          items.map(function (t) {
            return '<tr><td class="mono strong">' + esc(t.user_code || '') + '</td><td><b>' + esc(t.name) + '</b></td><td class="mono">' + esc(t.mobile) + '</td><td>' + esc(t.email) + '</td><td>' + statusBadge(t.is_blocked ? 'inactive' : 'active') + '</td>' +
              '<td style="display:flex;gap:6px;flex-wrap:wrap">' +
              '<button type="button" class="btn small secondary" data-cted="' + t.id + '">Edit</button>' +
              (!t.is_blocked
                ? '<button type="button" class="btn danger small" data-ctd="' + t.id + '">Deactivate</button>'
                : '<button type="button" class="btn small" data-ctr="' + t.id + '">Reactivate</button>') +
              '</td></tr>';
          }).join('') + '</tbody></table></div>';

        body.querySelector('#ct-add').onclick = function () {
          var m = openModal('Add Centre Technician Credentials',
            '<div class="form-row"><div class="field"><label>Technician Name *</label><input id="ctn"></div><div class="field"><label>Mobile Number *</label><input id="ctm" type="tel"></div></div>' +
            '<div class="form-row"><div class="field"><label>Email ID (Optional)</label><input id="cte" type="email" placeholder="Auto-generated if blank"></div><div class="field"><label>Password (min 6 chars) *</label><input id="ctpw" type="password"></div></div>' +
            '<div class="modal-actions"><button type="button" class="btn" id="ct-go">Create Technician Login</button></div>'
          );
          m.querySelector('#ct-go').onclick = async function () {
            try {
              await Api.post('/api/v1/centre/technicians', {
                name: m.querySelector('#ctn').value,
                mobile: m.querySelector('#ctm').value,
                email: m.querySelector('#cte').value.trim() || undefined,
                password: m.querySelector('#ctpw').value
              });
              toast('Technician login created', 'success'); closeModal(); load();
            } catch (e) { toast(e.message, 'error'); }
          };
        };

        body.querySelectorAll('[data-cted]').forEach(function (b) {
          b.onclick = function () {
            var t = items.find(function (x) { return String(x.id) === String(b.dataset.cted); });
            if (!t) return;
            var m = openModal('Edit Technician — ' + (t.user_code || t.name),
              '<div class="form-row"><div class="field"><label>Name *</label><input id="ect-n" value="' + esc(t.name) + '"></div>' +
              '<div class="field"><label>Mobile *</label><input id="ect-m" type="tel" value="' + esc(t.mobile || '') + '"></div></div>' +
              '<div class="form-row"><div class="field"><label>Email ID *</label><input id="ect-e" type="email" value="' + esc(t.email || '') + '"></div>' +
              '<div class="field"><label>New Password (leave blank to keep)</label><input id="ect-pw" type="password" placeholder="Min 6 characters"></div></div>' +
              '<div class="modal-actions"><button type="button" class="btn" id="ect-go">Save Changes</button></div>'
            );
            m.querySelector('#ect-go').onclick = async function () {
              try {
                var payload = {
                  name: m.querySelector('#ect-n').value.trim(),
                  mobile: m.querySelector('#ect-m').value.trim(),
                  email: m.querySelector('#ect-e').value.trim()
                };
                var npw = m.querySelector('#ect-pw').value;
                if (npw) payload.password = npw;
                await Api.put('/api/v1/centre/technicians/' + t.id, payload);
                toast('Technician updated', 'success'); closeModal(); load();
              } catch (e) { toast(e.message, 'error'); }
            };
          };
        });

        body.querySelectorAll('[data-ctd]').forEach(function (b) {
          b.onclick = async function () {
            try { await Api.post('/api/v1/centre/technicians/' + b.dataset.ctd + '/deactivate'); toast('Technician deactivated', 'success'); load(); }
            catch (e) { toast(e.message, 'error'); }
          };
        });
        body.querySelectorAll('[data-ctr]').forEach(function (b) {
          b.onclick = async function () {
            try { await Api.post('/api/v1/centre/technicians/' + b.dataset.ctr + '/reactivate'); toast('Technician reactivated', 'success'); load(); }
            catch (e) { toast(e.message, 'error'); }
          };
        });
      } catch (e) {
        showAlert(body, e.message || 'Unable to load technicians.', 'error');
      }
    }
    load();
  }

  // ---------- 20. TECHNICIAN WORKSPACE ----------
  async function renderTechJobs() {
    renderStaffShell('#/app/tech-jobs', 'Field Technician Dashboard', '<div class="loading"><div class="spinner"></div>Loading your field dashboard…</div>');
    var body = document.getElementById('main-body');
    var activeTab = 'active';
    var searchTerm = '';

    async function load() {
      try {
        var [d, jobsRes, earnRes] = await Promise.all([
          Api.get('/api/v1/technician/dashboard'),
          Api.get('/api/v1/technician/jobs'),
          Api.get('/api/v1/technician/earnings').catch(function () { return { items: [], summary: { jobs_count: 0, total_earned: 0, pending_payout: 0, paid_payout: 0 } }; })
        ]);
        var items = Api.itemsOf(jobsRes).items;
        var earnItems = Api.itemsOf(earnRes).items;
        var earnSum = earnRes.summary || { jobs_count: 0, total_earned: 0, pending_payout: 0, paid_payout: 0 };
        var parts = d.available_parts || [];

        function filteredJobs() {
          var q = searchTerm.trim().toLowerCase();
          return items.filter(function (c) {
            if (activeTab === 'active' && ['closed', 'cancelled'].indexOf(c.status) !== -1) return false;
            if (activeTab === 'assigned' && c.status !== 'technician_assigned' && c.status !== 'reopened') return false;
            if (activeTab === 'in_progress' && c.status !== 'in_progress') return false;
            if (activeTab === 'awaiting_hc' && c.status !== 'service_completed') return false;
            if (activeTab === 'closed' && c.status !== 'closed') return false;
            if (q) {
              var hay = [c.complaint_no, c.customer_name, c.customer_mobile, c.pin_code, c.serial_no, c.product_name].join(' ').toLowerCase();
              if (hay.indexOf(q) === -1) return false;
            }
            return true;
          });
        }

        function renderCards() {
          var wrap = document.getElementById('tj-cards');
          if (!wrap) return;
          var list = filteredJobs();
          if (!list.length) {
            wrap.innerHTML = '<div class="card"><div class="empty">No field jobs match this filter.</div></div>';
            return;
          }
          var nowMs = Date.now();
          wrap.innerHTML = '<div class="grid cols-2">' + list.map(function (c) {
            var isOpen = ['closed', 'cancelled'].indexOf(c.status) === -1;
            var overdue = isOpen && c.sla_deadline && new Date(c.sla_deadline).getTime() < nowMs;
            var primaryBtn = '';
            if (c.status === 'technician_assigned' || c.status === 'reopened') {
              primaryBtn = '<button type="button" class="btn small" data-tstart="' + c.id + '">Start Visit</button>';
            } else if (c.status === 'service_completed') {
              primaryBtn = '<button type="button" class="btn amber small" data-tj="' + c.id + '">Verify Happy Code</button>';
            }
            return '<div class="card">' +
              '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">' +
              '<b class="mono">' + esc(c.complaint_no) + '</b>' +
              '<div style="display:flex;gap:6px;align-items:center">' +
              (isOpen && c.sla_deadline ? badge(overdue ? 'SLA Overdue' : 'Within SLA', overdue ? 'red' : 'green') : '') +
              statusBadge(c.status) + '</div></div>' +
              '<div class="strong mt">' + esc(c.product_name + ' — ' + c.model_name) + ' (<span class="mono">' + esc(c.serial_no) + '</span>)</div>' +
              '<div class="small muted">' + esc(c.customer_name + ' · ' + c.customer_mobile) + (c.alternate_mobile ? ' / Alt: ' + esc(c.alternate_mobile) : '') + '</div>' +
              '<div class="small muted">' + esc([c.house, c.area, c.city, c.pin_code].filter(Boolean).join(', ')) + '</div>' +
              '<div class="small mt">Fault: <b>' + esc(c.problem_text || '') + '</b></div>' +
              ((c.part_usages || []).length ? '<div class="small muted mt">Parts logged: ' + c.part_usages.map(function (u) { return esc((u.part_code ? u.part_code + ' ' : '') + (u.part_name || '') + ' x' + u.qty); }).join(', ') + '</div>' : '') +
              '<div class="mt" style="display:flex;gap:8px;flex-wrap:wrap">' +
              primaryBtn +
              '<button type="button" class="btn small ' + (primaryBtn ? 'secondary' : '') + '" data-tj="' + c.id + '">Open Job &amp; Actions</button>' +
              '</div></div>';
          }).join('') + '</div>';

          wrap.querySelectorAll('[data-tj]').forEach(function (b) {
            b.onclick = function () { openComplaintDetail(Number(b.dataset.tj), load); };
          });
          wrap.querySelectorAll('[data-tstart]').forEach(function (b) {
            b.onclick = async function () {
              try {
                await Api.post('/api/v1/technician/jobs/' + b.dataset.tstart + '/start', {});
                toast('Visit marked In Progress', 'success');
                load();
              } catch (e) { toast(e.message, 'error'); }
            };
          });
        }

        var myParts = d.my_spare_parts || [];
        var openJobs = items.filter(function (c) { return ['closed', 'cancelled'].indexOf(c.status) === -1; });

        body.innerHTML =
          '<div class="callout" style="margin-top:0"><b>' + esc(d.technician_name || 'Technician') + '</b>' +
          (d.user_code ? ' (' + esc(d.user_code) + ')' : '') +
          ' · Assigned Branch: <b>' + esc(d.centre_name || 'Service Centre') + '</b> · Showing only jobs &amp; spare parts assigned to you.</div>' +
          '<div class="stat-grid">' +
          '<div class="stat" data-ttab="assigned"><div class="label">To Start / Assigned</div><div class="value">' + (d.assigned_pending || 0) + '</div><div class="hint">Ready for site visit</div></div>' +
          '<div class="stat" data-ttab="in_progress"><div class="label">In Progress</div><div class="value">' + (d.in_progress || 0) + '</div><div class="hint">Submit report after repair</div></div>' +
          '<div class="stat" data-ttab="awaiting_hc"><div class="label">Awaiting Happy Code</div><div class="value" style="color:' + ((d.awaiting_happy_code || 0) > 0 ? 'var(--orange)' : 'var(--navy)') + '">' + (d.awaiting_happy_code || 0) + '</div><div class="hint">Collect 6-digit code to close</div></div>' +
          '<div class="stat" data-ttab="closed"><div class="label">My Visit Earnings</div><div class="value" style="color:var(--green)">Rs. ' + esc(earnSum.total_earned || 0) + '</div><div class="hint">Rs.' + esc(earnSum.pending_payout || 0) + ' pending · ' + (d.closed || 0) + ' closed</div></div>' +
          '</div>' +
          '<div class="card"><div class="toolbar" style="margin-bottom:10px">' +
          '<div class="tabs" style="margin:0;border:0;padding:0;flex:2">' +
          '<button type="button" class="' + (activeTab === 'active' ? 'active' : '') + '" data-tfilter="active">Active Queue (' + ((d.assigned_pending || 0) + (d.in_progress || 0) + (d.awaiting_happy_code || 0)) + ')</button>' +
          '<button type="button" class="' + (activeTab === 'assigned' ? 'active' : '') + '" data-tfilter="assigned">To Start (' + (d.assigned_pending || 0) + ')</button>' +
          '<button type="button" class="' + (activeTab === 'in_progress' ? 'active' : '') + '" data-tfilter="in_progress">In Progress (' + (d.in_progress || 0) + ')</button>' +
          '<button type="button" class="' + (activeTab === 'awaiting_hc' ? 'active' : '') + '" data-tfilter="awaiting_hc">Happy Code (' + (d.awaiting_happy_code || 0) + ')</button>' +
          '<button type="button" class="' + (activeTab === 'closed' ? 'active' : '') + '" data-tfilter="closed">Completed (' + (d.closed || 0) + ')</button>' +
          '</div>' +
          '<div class="field" style="max-width:260px"><input id="tj-search" type="text" placeholder="Search complaint, customer, PIN…"></div>' +
          '</div><div id="tj-cards"></div></div>' +
          '<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px">' +
          '<h3 style="margin:0">My Address Visit Earnings (Deducted from Centre Payout)</h3>' +
          '<div class="small muted">Earned: <b class="tnum">Rs.' + esc(earnSum.total_earned || 0) + '</b> · Pending: <b class="tnum" style="color:var(--orange)">Rs.' + esc(earnSum.pending_payout || 0) + '</b> · Paid: <b class="tnum" style="color:var(--green)">Rs.' + esc(earnSum.paid_payout || 0) + '</b></div></div>' +
          (earnItems.length ? '<div class="table-wrap"><table><thead><tr><th>Complaint &amp; Address</th><th>PIN / Band</th><th>My Deducted Fee</th><th>Payout Status &amp; Reference</th></tr></thead><tbody>' +
            earnItems.map(function (ei) {
              return '<tr><td><button type="button" class="btn-link mono" data-te-cmp="' + ei.complaint_id + '">' + esc(ei.complaint_no) + '</button><div class="sub">' + esc(ei.customer_name || '') + (ei.customer_address ? ' · ' + esc(ei.customer_address) : '') + '</div></td>' +
                '<td><span class="mono">' + esc(ei.pin_code || '—') + '</span> · ' + esc(ei.distance_band || 'local') + '</td>' +
                '<td class="tnum strong" style="color:var(--green)">Rs.' + esc(ei.technician_fee || 0) + '</td>' +
                '<td>' + statusBadge(ei.tech_payout_status || 'pending') + (ei.tech_reference_id ? '<div class="sub mono">' + esc(ei.tech_payment_mode + ' · ' + ei.tech_reference_id) + '</div>' : '<div class="sub">Deducted from branch Rs.' + esc(ei.gross_amount || 0) + '</div>') + '</td></tr>';
            }).join('') + '</tbody></table></div>'
          : '<div class="empty small">Complete a visit with Happy Code verification to record your address visit fee here.</div>') +
          '</div>' +
          '<div class="card"><h3>My Issued Spare Parts &amp; Defective Returns</h3>' +
          (myParts.length ? '<div class="table-wrap"><table><thead><tr><th>Model</th><th>Spare Part</th><th>Good Received</th><th>Good Held</th><th>Defective Handed Back</th><th>Action</th></tr></thead><tbody>' +
            myParts.map(function (mp) {
              return '<tr><td>' + esc(mp.model_name || '—') + '</td><td><b>' + esc(mp.part_name) + '</b></td>' +
                '<td class="tnum">' + mp.good_received + '</td><td class="tnum strong">' + mp.good_qty + '</td><td class="tnum">' + mp.defective_handed_back + '</td>' +
                '<td>' + (mp.good_qty > 0 ? '<button type="button" class="btn small amber" data-tret="' + mp.part_id + '" data-pn="' + esc(mp.part_name) + '" data-g="' + mp.good_qty + '">Use &amp; Return Defective</button>' : '<span class="small muted">Returned</span>') + '</td></tr>';
            }).join('') + '</tbody></table></div>' : '<div class="empty small">No spare parts issued directly to you yet. Your Service Centre Manager can issue Good parts here.</div>') +
          '</div>' +
          '<div class="card"><h3 style="margin-bottom:10px">Branch Good Stock Available (' + parts.length + ')</h3>' +
          (parts.length ? '<div class="table-wrap"><table><thead><tr><th>Model</th><th>Spare Part</th><th>Good Qty Available</th></tr></thead><tbody>' +
            parts.map(function (p) {
              return '<tr><td>' + esc(p.model_name || '—') + '</td><td><b>' + esc(p.part_name) + '</b></td><td class="tnum strong">' + p.good_qty + '</td></tr>';
            }).join('') + '</tbody></table></div>'
          : '<div class="small muted">No spare parts currently in branch good stock.</div>') +
          '</div>';

        body.querySelectorAll('[data-te-cmp]').forEach(function (b) {
          b.onclick = function () { openComplaintDetail(Number(b.dataset.teCmp), load); };
        });

        body.querySelectorAll('[data-tret]').forEach(function (b) {
          b.onclick = function () {
            var m = openModal('Use Good Part & Return Defective — ' + b.dataset.pn,
              '<div class="callout" style="margin-top:0">Good Held: <b>' + esc(b.dataset.g) + '</b> pcs</div>' +
              '<div class="field"><label>Link to Field Job (Optional)</label><select id="trd-c"><option value="">General Branch Return</option>' +
              openJobs.map(function (j) { return '<option value="' + j.id + '">' + esc(j.complaint_no + ' — ' + j.customer_name) + '</option>'; }).join('') +
              '</select></div>' +
              '<div class="field"><label>Defective Qty Returned to Centre *</label><input id="trd-q" type="number" min="1" max="' + esc(b.dataset.g) + '" value="1"></div>' +
              '<div class="modal-actions"><button type="button" class="btn amber" id="trd-go">Confirm Defective Return</button></div>'
            );
            m.querySelector('#trd-go').onclick = async function () {
              try {
                await Api.post('/api/v1/technician/parts/return-defective', {
                  part_id: Number(b.dataset.tret),
                  qty: Number(m.querySelector('#trd-q').value),
                  complaint_id: m.querySelector('#trd-c').value ? Number(m.querySelector('#trd-c').value) : null
                });
                toast('Defective spare part returned to Service Centre', 'success'); closeModal(); load();
              } catch (e) { toast(e.message, 'error'); }
            };
          };
        });

        body.querySelectorAll('[data-tfilter]').forEach(function (btn) {
          btn.onclick = function () {
            activeTab = btn.dataset.tfilter;
            body.querySelectorAll('[data-tfilter]').forEach(function (b) { b.classList.toggle('active', b === btn); });
            renderCards();
          };
        });
        body.querySelectorAll('.stat[data-ttab]').forEach(function (st) {
          st.onclick = function () {
            var btn = body.querySelector('[data-tfilter="' + st.dataset.ttab + '"]');
            if (btn) btn.click();
          };
        });
        var searchInp = document.getElementById('tj-search');
        if (searchInp) {
          searchInp.value = searchTerm;
          searchInp.oninput = function () {
            searchTerm = searchInp.value;
            renderCards();
          };
        }
        renderCards();
      } catch (e) {
        showAlert(body, e.message || 'Unable to load assigned jobs.', 'error');
      }
    }
    load();
  }

  // ---------- 21. CUSTOMER CARE DESK ----------
  async function renderCare() {
    renderStaffShell('#/app/care', 'Customer Care Search & Call Desk',
      '<div id="cr-stats"></div>' +
      '<div class="card"><h3>Quick Customer / Serial / Complaint Lookup</h3>' +
      '<div class="form-row"><div class="field"><label for="cr-q">Serial Number, Complaint No, or Customer Mobile *</label><input id="cr-q" type="text" value="LUM-PR-MCF-261118-0001" placeholder="e.g. LUM-PR-MCF-261118-0001, LUM-CMP-2027-00148, or 9876500010"></div>' +
      '<div class="field" style="display:flex;align-items:flex-end;gap:8px;flex-wrap:wrap"><button type="button" class="btn" id="cr-find">Search Record</button><a href="#/complaint?channel=phone" class="btn secondary">Log Phone Complaint</a><a href="#/warranty?channel=phone" class="btn ghost">Phone Warranty</a></div></div>' +
      '<div id="cr-out" class="mt"></div></div>' +
      '<div class="card"><h3>Recent Customer Complaints Queue</h3><div id="cr-recent"><div class="loading"><div class="spinner"></div>Loading live queue…</div></div></div>'
    );

    Api.get('/api/v1/complaints', { page_size: 40 }).then(function (data) {
      var rows = Api.itemsOf(data).items;
      var openCount = rows.filter(function (c) { return ['closed', 'cancelled'].indexOf(c.status) === -1; }).length;
      var unassCount = rows.filter(function (c) { return !c.centre_id && ['closed', 'cancelled'].indexOf(c.status) === -1; }).length;
      var hcCount = rows.filter(function (c) { return c.status === 'service_completed'; }).length;
      var overdueCount = rows.filter(function (c) { return c.sla_overdue; }).length;

      var stEl = document.getElementById('cr-stats');
      if (stEl) {
        stEl.innerHTML = '<div class="stat-grid">' +
          '<a href="#/app/complaints?status=pending" class="stat" style="text-decoration:none"><div class="label">Open Complaints</div><div class="value">' + openCount + '</div><div class="hint">Active support tickets</div></a>' +
          '<a href="#/app/complaints?status=unassigned" class="stat" style="text-decoration:none"><div class="label">Unassigned PIN Queue</div><div class="value">' + unassCount + '</div><div class="hint">Awaiting centre mapping</div></a>' +
          '<a href="#/app/complaints?status=service_completed" class="stat" style="text-decoration:none"><div class="label">Awaiting Happy Code</div><div class="value">' + hcCount + '</div><div class="hint">Ready for customer confirmation</div></a>' +
          '<a href="#/app/complaints" class="stat" style="text-decoration:none"><div class="label">SLA Overdue</div><div class="value" style="color:' + (overdueCount > 0 ? 'var(--red)' : 'var(--navy)') + '">' + overdueCount + '</div><div class="hint">Follow up with branch</div></a>' +
          '</div>';
      }

      var recEl = document.getElementById('cr-recent');
      if (recEl) {
        var activeRows = rows.slice(0, 8);
        recEl.innerHTML = activeRows.length
          ? '<div class="table-wrap"><table><thead><tr><th>Complaint No</th><th>Customer &amp; Mobile</th><th>Product / Serial</th><th>Centre</th><th>Status</th><th>Action</th></tr></thead><tbody>' +
            activeRows.map(function (c) {
              return '<tr><td class="mono"><b>' + esc(c.complaint_no) + '</b></td>' +
                '<td>' + esc(c.customer_name) + '<div class="sub">' + esc(c.customer_mobile) + '</div></td>' +
                '<td>' + esc(c.product_name || '—') + '<div class="sub mono">' + esc(c.serial_no) + '</div></td>' +
                '<td>' + esc(c.centre_name || 'Unassigned') + '</td>' +
                '<td>' + statusBadge(c.status) + '</td>' +
                '<td><button type="button" class="btn small secondary" data-cr-open="' + c.id + '">Inspect</button></td></tr>';
            }).join('') + '</tbody></table></div>'
          : '<div class="empty small">No complaints logged yet.</div>';
        recEl.querySelectorAll('[data-cr-open]').forEach(function (b) {
          b.onclick = function () { openComplaintDetail(Number(b.dataset.crOpen)); };
        });
      }
    }).catch(function (e) {
      var recEl = document.getElementById('cr-recent');
      if (recEl) showAlert(recEl, e.message || 'Unable to load complaints queue.', 'error');
    });

    document.getElementById('cr-find').onclick = async function () {
      var out = document.getElementById('cr-out');
      try {
        var r = await Api.get('/api/v1/care/search', { serial: document.getElementById('cr-q').value.trim() });
        out.innerHTML =
          (r.customer ? '<div class="callout">Customer: <b>' + esc(r.customer.name) + '</b> (' + esc(r.customer.mobile) + ') · PIN ' + esc(r.customer.pin_code || '—') + '</div>' : '') +
          (r.warranty ? '<div class="alert-box info">Warranty <b class="mono">' + esc(r.warranty.serial_no) + '</b> · Expires <b>' + esc(r.warranty.expiry_date) + '</b> · ' + statusBadge(r.warranty.status) + '</div>' : '<div class="alert-box info">No registered warranty found yet.</div>') +
          '<h4>Complaint History (' + (r.complaints || []).length + ')</h4>' +
          ((r.complaints || []).length ? '<div class="table-wrap"><table><thead><tr><th>Complaint No</th><th>Issue</th><th>Centre</th><th>Status</th><th>Open</th></tr></thead><tbody>' +
            r.complaints.map(function (c) { return '<tr><td class="mono">' + esc(c.complaint_no) + '</td><td>' + esc(c.problem_text) + '</td><td>' + esc(c.centre_name || 'Unassigned') + '</td><td>' + statusBadge(c.status) + '</td><td><button type="button" class="btn small secondary" data-ccid="' + c.id + '">View</button></td></tr>'; }).join('') +
            '</tbody></table></div>' : '<div class="empty small">No complaints logged yet.</div>');
        out.querySelectorAll('[data-ccid]').forEach(function (b) { b.onclick = function () { openComplaintDetail(Number(b.dataset.ccid)); }; });
      } catch (e) { showAlert(out, e.message, 'error'); }
    };
  }

  // ---------- Router ----------
  async function route() {
    Api.get('/api/v1/public/settings/contact').then(function (c) { STATE.contact = c; }).catch(function () {});

    var raw = location.hash || '#/';
    var parts = raw.split('?');
    var path = parts[0];
    var params = {};
    if (parts[1]) {
      new URLSearchParams(parts[1]).forEach(function (v, k) { params[k] = v; });
    }

    if (path === '#/' || path === '') return renderHome();
    if (path === '#/warranty') return renderWarrantyForm(params);
    if (path === '#/complaint') return renderComplaintForm(params);
    if (path === '#/track') return renderTrack(params);
    if (path === '#/verify') return renderTrack(Object.assign({}, params, { tab: 'warranty' }));
    if (path === '#/portal') return renderHome();
    if (path === '#/staff-login') return renderStaffLogin();

    // Strict authentication guard for all CRM workspace routes (#/app*)
    if (path === '#/app/blueprint') {
      location.hash = '#/';
      return renderHome();
    }
    var u = Api.getUser();
    if (!Api.getToken() || !u || !u.role || u.role === 'customer') {
      location.hash = '#/staff-login';
      return renderStaffLogin();
    }
    if (path === '#/app') {
      location.hash = roleHome(u.role);
      return;
    }

    var r = u.role;
    var ownerOnly = ['#/app/dashboard', '#/app/inventory', '#/app/products', '#/app/serials', '#/app/centres', '#/app/users', '#/app/reports', '#/app/backups', '#/app/activity', '#/app/settings'];
    if (ownerOnly.indexOf(path) !== -1 && r !== 'owner') {
      location.hash = roleHome(r);
      return;
    }
    if ((path === '#/app/centre-dashboard' || path === '#/app/centre-techs') && r !== 'centre_admin') {
      location.hash = roleHome(r);
      return;
    }
    if (path === '#/app/tech-jobs' && r !== 'technician') {
      location.hash = roleHome(r);
      return;
    }
    if (path === '#/app/care' && r !== 'customer_care' && r !== 'owner') {
      location.hash = roleHome(r);
      return;
    }
    if ((path === '#/app/stock' || path === '#/app/payments' || path === '#/app/replacements') && r !== 'owner' && r !== 'centre_admin') {
      location.hash = roleHome(r);
      return;
    }
    if (path === '#/app/complaints' && r !== 'owner' && r !== 'centre_admin' && r !== 'customer_care') {
      location.hash = roleHome(r);
      return;
    }
    if (path === '#/app/warranties' && r !== 'owner' && r !== 'customer_care') {
      location.hash = roleHome(r);
      return;
    }

    if (path === '#/app/dashboard') return renderOwnerDashboard();
    if (path === '#/app/complaints') return renderComplaints(params);
    if (path === '#/app/inventory' || (r === 'owner' && (path === '#/app/products' || path === '#/app/serials' || path === '#/app/stock'))) {
      return renderInventoryUnified();
    }
    if (path === '#/app/warranties') return renderWarranties();
    if (path === '#/app/replacements') return renderReplacements();
    if (path === '#/app/stock') return renderStock();
    if (path === '#/app/centres') return renderCentres();
    if (path === '#/app/users') return renderUsers();
    if (path === '#/app/payments') return renderPayments();
    if (path === '#/app/reports') return renderReports();
    if (path === '#/app/backups') return renderBackups();
    if (path === '#/app/activity') return renderActivity();
    if (path === '#/app/settings') return renderSettings();
    if (path === '#/app/centre-dashboard') return renderCentreDashboard();
    if (path === '#/app/centre-techs') return renderCentreTechs();
    if (path === '#/app/tech-jobs') return renderTechJobs();
    if (path === '#/app/care') return renderCare();
    return renderHome();
  }

  window.LumovirApp = {
    onUnauthorized: function () {
      toast('Please sign in with your credentials to access this section.', 'error');
      location.hash = '#/staff-login';
    }
  };

  window.addEventListener('hashchange', route);
  route();
})();
