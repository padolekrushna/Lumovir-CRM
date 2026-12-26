// LUMOVIR CRM — Complete Frontend Workspace & Public Portals
(function () {
  'use strict';
  var Api = window.LumovirApi;
  var appEl = document.getElementById('app');
  var modalRoot = document.getElementById('modal-root');
  var lightboxRoot = document.getElementById('lightbox-root');
  if (!lightboxRoot) {
    lightboxRoot = document.createElement('div');
    lightboxRoot.id = 'lightbox-root';
    document.body.appendChild(lightboxRoot);
  }
  var toastWrap = document.getElementById('toast-wrap');

  var STATE = {
    authStatus: null,
    contact: { care_mobile: '+91 84211 57307', email: 'contact@lumovir.com', office_address: 'Viman Nagar, Pune, Maharashtra' },
    dashFilters: { period: 'monthly', product_id: '', centre_id: '', district: '', date_from: '', date_to: '' },
    stockTab: 'centre',
    userTab: 'staff',
    salesTab: 'invoices',
    inv: { productId: null, rangeId: null, modelId: null },
    invTab: 'catalog',
    centreDetailId: null
  };
  var replacementPollTimer = null;
  var complaintModalPollTimer = null;
  var panelPollTimer = null;
  function clearReplacementPoll() {
    if (replacementPollTimer) { clearInterval(replacementPollTimer); replacementPollTimer = null; }
  }
  function clearPanelPoll() {
    clearReplacementPoll();
    if (panelPollTimer) { clearInterval(panelPollTimer); panelPollTimer = null; }
  }
  function startPanelAutoRefresh(expectedHashPath, refreshFn, intervalMs) {
    clearPanelPoll();
    var inFlight = false;
    panelPollTimer = setInterval(function () {
      if (inFlight) return;
      var curPath = (location.hash || '#/').split('?')[0] || '#/';
      if (curPath !== expectedHashPath) {
        clearPanelPoll();
        return;
      }
      if (document.hidden) return;
      if (modalRoot && modalRoot.innerHTML) return;
      var bodyEl = document.getElementById('main-body') || document.getElementById('app');
      var ae = document.activeElement;
      if (ae && bodyEl && bodyEl.contains(ae) && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName)) return;
      inFlight = true;
      var prevY = window.scrollY;
      Promise.resolve(refreshFn(true)).catch(function () {}).finally(function () {
        inFlight = false;
        if (Math.abs(window.scrollY - prevY) > 4) {
          requestAnimationFrame(function () { window.scrollTo(0, prevY); });
        }
      });
    }, intervalMs || 5000);
  }
  function clearComplaintModalPoll() {
    if (complaintModalPollTimer) { clearInterval(complaintModalPollTimer); complaintModalPollTimer = null; }
  }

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
      inactive: 'grey', pending_approval: 'amber'
    };
    var labels = {
      discrepancy: 'shortage / mismatch',
      queued_in_app: 'saved in app',
      centre_assigned: 'sent to centre',
      technician_assigned: 'technician assigned',
      service_completed: 'repair finished',
      pending_approval: 'pending approval'
    };
    return badge(labels[s] || String(s || '').replace(/_/g, ' '), m[s] || '');
  }
  function starsHtml(n) {
    var out = '';
    for (var i = 1; i <= 5; i++) out += '<span style="color:' + (i <= n ? '#F59E0B' : '#CBD5E1') + '">&#9733;</span>';
    return out;
  }
  function mediaSrc(url) {
    var s = String(url || '').trim();
    if (!s) return '';
    if (/^(data:|https?:\/\/|blob:)/i.test(s)) return s;
    return (Api.base() || '') + '/' + s.replace(/^\//, '');
  }
  function renderMediaPreview(url, label) {
    var s = String(url || '').trim();
    if (!s) return '<span class="muted">—</span>';
    if (s.indexOf('demo/') === 0) {
      return badge((label ? label + ': ' : '') + s, 'grey');
    }
    var src = mediaSrc(s);
    var isVideo = /^data:video\//i.test(s) || /\.(mp4|webm|mov|m4v)(\?|$)/i.test(s);
    if (isVideo) {
      return '<div style="display:inline-flex;flex-direction:column;gap:4px;margin:4px 6px 4px 0">' +
        (label ? '<span class="small muted">' + esc(label) + '</span>' : '') +
        '<video controls src="' + esc(src) + '" style="max-height:110px;max-width:190px;border-radius:6px;border:1px solid var(--line)"></video></div>';
    }
    var safeTitle = esc(label || 'Attachment');
    return '<button type="button" class="media-thumb-btn" data-lightbox-src="' + esc(src) + '" data-lightbox-title="' + safeTitle + '" title="Click to inspect &amp; zoom ' + safeTitle + '">' +
      (label ? '<span class="small muted">' + esc(label) + '</span>' : '') +
      '<img src="' + esc(src) + '" alt="' + safeTitle + '"></button>';
  }
  function parseIndiaPostClient(pin, poList) {
    if (!Array.isArray(poList) || !poList.length) return null;
    function clean(v) {
      var s = String(v == null ? '' : v).trim().replace(/\s+/g, ' ');
      return (!s || /^(na|n\/a|null|undefined|-)$/i.test(s)) ? '' : s;
    }
    function cleanTal(v) {
      var s = clean(v);
      if (!s) return '';
      return s.replace(/\s+(?:Sub[\s-]?district|Taluka|Taluk|Tehsil|Tahsil|Mandal|C\.?D\.?\s*Block|Block)\.?$/i, '').trim() || s;
    }
    function pickTop(map) {
      var best = '', bestW = -1;
      Object.keys(map).forEach(function (k) {
        if (map[k] > bestW) { best = k; bestW = map[k]; }
      });
      return best;
    }
    var blockW = {}, distW = {}, divW = {}, stateW = {}, offices = [], primaryOffice = '';
    poList.forEach(function (po) {
      if (!po || typeof po !== 'object') return;
      var isDel = String(po.DeliveryStatus || '').toLowerCase() === 'delivery';
      var bt = String(po.BranchType || '').toLowerCase();
      var isSubHead = bt.indexOf('sub') !== -1 || bt.indexOf('head') !== -1;
      var w = (isDel ? 3 : 1) + (isSubHead ? 2 : 1);
      var blk = cleanTal(po.Taluk || po.taluk || po.SubDistrict || po.Block), dst = clean(po.District).replace(/\s+District\.?$/i, '').trim(), div = clean(po.Division), st = clean(po.State), nm = clean(po.Name);
      if (blk) blockW[blk] = (blockW[blk] || 0) + w;
      if (dst) distW[dst] = (distW[dst] || 0) + w;
      if (div) divW[div] = (divW[div] || 0) + w;
      if (st) stateW[st] = (stateW[st] || 0) + w;
      if (nm && offices.indexOf(nm) === -1) offices.push(nm);
      if (nm && !primaryOffice && isDel && isSubHead) primaryOffice = nm;
    });
    var st = pickTop(stateW);
    var dist = pickTop(distW) || pickTop(divW);
    var div = pickTop(divW);
    var tal = pickTop(blockW) || div || dist;
    var city = (primaryOffice || offices[0] || '').replace(/\s*\([^)]*\)\s*$/g, '').trim() || tal || dist;
    if (!city && !tal && !dist && !st) return null;
    return {
      pin_code: pin,
      city: city,
      taluka: tal,
      taluka_options: Object.keys(blockW),
      district: dist,
      division: div,
      state: st
    };
  }

  function normGeoClientKey(v) {
    return String(v || '')
      .replace(/\s+(?:Sub[\s-]?district|Taluka|Taluk|Tehsil|Tahsil|District|Division|Block|City)\.?$/gi, '')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '')
      .replace(/w/g, 'v');
  }

  async function fetchPinGeoResilient(pin) {
    var g = null;
    try { g = await Api.get('/api/v1/public/pincode/' + encodeURIComponent(pin)); } catch (e) {}
    if (!g || (g.found && (!g.taluka || !g.city || !g.district))) {
      try {
        var r = await fetch('https://api.postalpincode.in/pincode/' + encodeURIComponent(pin));
        if (r.ok) {
          var arr = await r.json();
          var poList = arr && arr[0] && arr[0].Status === 'Success' ? arr[0].PostOffice : null;
          var parsed = parseIndiaPostClient(pin, poList);
          if (parsed) {
            var baseTal = (g && g.taluka) || parsed.taluka;
            var baseDist = (g && g.district) || parsed.district;
            var div = parsed.division || '';
            if (!baseTal || normGeoClientKey(baseTal) === normGeoClientKey(baseDist) || (div && normGeoClientKey(baseTal) === normGeoClientKey(div))) {
              try {
                var nr = await fetch('https://nominatim.openstreetmap.org/search?postalcode=' + encodeURIComponent(pin) + '&country=India&format=json&addressdetails=1');
                if (nr.ok) {
                  var narr = await nr.json();
                  var nomAddr = narr && narr[0] && narr[0].address;
                  var nomTal = nomAddr && nomAddr.county ? String(nomAddr.county).replace(/\s+(?:Sub[\s-]?district|Taluka|Taluk|Tehsil|Tahsil|Mandal|Block)\.?$/i, '').trim() : '';
                  if (nomTal) {
                    parsed.taluka = nomTal;
                    parsed.taluka_options = [nomTal];
                    if (g) g.taluka = nomTal;
                  }
                }
              } catch (eNom) {}
            }
            g = Object.assign({}, g || { pin_code: pin }, {
              found: true,
              city: (g && g.city) || parsed.city,
              taluka: (g && g.taluka) || parsed.taluka,
              taluka_options: (g && g.taluka_options && g.taluka_options.length) ? g.taluka_options : parsed.taluka_options,
              district: baseDist,
              state: (g && g.state) || parsed.state,
              country: 'India'
            });
          }
        }
      } catch (e2) {}
    }
    if (g) {
      g.country = g.country || 'India';
      g.found = Boolean(g.found || g.city || g.taluka || g.district || g.mapped);
    }
    return g;
  }

  function clearInputInvalid(el) {
    if (!el || !el.closest) return;
    var f = el.closest('.field');
    if (f) {
      f.classList.remove('invalid');
      var err = f.querySelector('.field-error');
      if (err) err.textContent = '';
    }
  }

  function formatPinGeoSummary(g) {
    return [
      g.city ? 'City: ' + g.city : '',
      g.taluka ? 'Taluka: ' + g.taluka : '',
      g.district ? 'District: ' + g.district : '',
      g.state ? 'State: ' + g.state : '',
      'Country: ' + (g.country || 'India')
    ].filter(Boolean).join(' · ');
  }

  function bindPinAutofill(pinInput, map, noteEl) {
    if (!pinInput) return;
    var timer = null;
    async function resolvePin(pin) {
      if (!pin) {
        if (noteEl) noteEl.textContent = '';
        return;
      }
      if (!/^\d{6}$/.test(pin)) {
        if (noteEl) noteEl.innerHTML = '<span style="color:#B45309">Enter a valid 6-digit Indian PIN code to verify City, Taluka, District, State &amp; Country.</span>';
        return;
      }
      try {
        var g = await fetchPinGeoResilient(pin);
        if (!g || !g.found) {
          if (noteEl) noteEl.innerHTML = '<span style="color:#B91C1C;font-weight:600">Warning: PIN ' + esc(pin) + ' was not found in the Indian postal directory. Please double-check before saving.</span>';
          return;
        }
        if (g.city && map.city) { map.city.value = g.city; clearInputInvalid(map.city); }
        if (g.taluka && map.taluka) { map.taluka.value = g.taluka; clearInputInvalid(map.taluka); }
        if (g.district && map.district) { map.district.value = g.district; clearInputInvalid(map.district); }
        if (g.state && map.state) { map.state.value = g.state; clearInputInvalid(map.state); }
        if (g.country && map.country) { map.country.value = g.country; clearInputInvalid(map.country); }
        if (noteEl) {
          noteEl.innerHTML = '<span style="color:#0F172A">PIN <b>' + esc(pin) + '</b> &rarr; ' + esc(formatPinGeoSummary(g)) +
            (g.mapped && g.centre_name ? ' · Mapped Centre: <b>' + esc(g.centre_name) + '</b>' : '') + '</span>';
        }
      } catch (e) {}
    }
    pinInput.addEventListener('input', function () {
      clearTimeout(timer);
      var pin = this.value.trim();
      timer = setTimeout(function () { resolvePin(pin); }, 200);
    });
    pinInput.addEventListener('change', function () {
      clearTimeout(timer);
      resolvePin(this.value.trim());
    });
    pinInput.addEventListener('blur', function () {
      clearTimeout(timer);
      resolvePin(this.value.trim());
    });
  }

  function bindMultiPinPreview(pinInput, previewEl) {
    if (!pinInput || !previewEl) return;
    var timer = null;
    async function resolveAll() {
      var raw = pinInput.value.trim();
      if (!raw) { previewEl.innerHTML = ''; return; }
      var tokens = raw.split(/[\s,;]+/).filter(Boolean);
      if (!tokens.length) { previewEl.innerHTML = ''; return; }
      var validPins = [];
      var invalidTokens = [];
      tokens.forEach(function (t) {
        if (/^\d{6}$/.test(t)) {
          if (validPins.indexOf(t) === -1) validPins.push(t);
        } else {
          invalidTokens.push(t);
        }
      });
      var lines = invalidTokens.map(function (t) {
        return '<div class="small" style="color:#B91C1C;font-weight:600">Invalid PIN format: <code>' + esc(t) + '</code> (must be 6 digits)</div>';
      });
      if (validPins.length) {
        previewEl.innerHTML = lines.join('') + '<div class="small muted">Checking PIN location(s)…</div>';
        var results = await Promise.all(validPins.slice(0, 10).map(function (p) {
          return fetchPinGeoResilient(p).then(function (g) { return { pin: p, geo: g }; }).catch(function () { return { pin: p, geo: null }; });
        }));
        lines = lines.concat(results.map(function (item) {
          var g = item.geo;
          if (!g || !g.found) {
            return '<div class="small" style="color:#B91C1C;font-weight:600">Warning: PIN <b>' + esc(item.pin) + '</b> not found in India Post directory — verify before saving</div>';
          }
          return '<div class="small" style="color:#0F172A"><b>' + esc(item.pin) + '</b>: ' + esc(formatPinGeoSummary(g)) +
            (g.mapped && g.centre_name ? ' <span class="muted">(Currently: ' + esc(g.centre_name) + ')</span>' : '') + '</div>';
        }));
      }
      previewEl.innerHTML = lines.join('');
    }
    pinInput.addEventListener('input', function () { clearTimeout(timer); timer = setTimeout(resolveAll, 240); });
    pinInput.addEventListener('change', function () { clearTimeout(timer); resolveAll(); });
    pinInput.addEventListener('blur', function () { clearTimeout(timer); resolveAll(); });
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

  function runWithButtonLock(btn, fn, busyText) {
    if (!btn) return Promise.resolve();
    if (typeof btn === 'string') btn = document.getElementById(btn);
    if (!btn || btn.disabled || btn.classList.contains('is-busy')) return Promise.resolve();
    var origText = btn.textContent;
    btn.disabled = true;
    btn.classList.add('is-busy');
    if (busyText) btn.textContent = busyText;
    var unlock = function () {
      btn.disabled = false;
      btn.classList.remove('is-busy');
      if (busyText) btn.textContent = origText;
    };
    try {
      var res = fn();
      if (res && typeof res.then === 'function') {
        return res.then(function (val) {
          unlock();
          return val;
        }, function (err) {
          unlock();
          throw err;
        });
      }
      unlock();
      return Promise.resolve(res);
    } catch (err) {
      unlock();
      return Promise.reject(err);
    }
  }

  document.addEventListener('click', function (e) {
    var btn = e.target && e.target.closest ? e.target.closest('.btn') : null;
    if (!btn) return;
    if (btn.disabled || btn.classList.contains('is-busy')) {
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    var now = Date.now();
    var last = Number(btn.dataset.crmClickTime || 0);
    if (last && (now - last) < 450) {
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    btn.dataset.crmClickTime = String(now);
  }, true);

  function closeLightbox() {
    if (lightboxRoot) lightboxRoot.innerHTML = '';
  }
  function openLightbox(src, title) {
    if (!src || !lightboxRoot) return;
    var zoom = 1;
    var baseWidth = 0;
    lightboxRoot.innerHTML =
      '<div class="lightbox-backdrop" role="dialog" aria-modal="true" aria-label="Image Preview">' +
      '<div class="lightbox-bar">' +
      '<div class="lightbox-title">' + esc(title || 'Attachment Preview') + '</div>' +
      '<div class="lightbox-controls">' +
      '<button type="button" id="lb-out" title="Zoom Out">-</button>' +
      '<button type="button" id="lb-reset" title="Reset Zoom"><span id="lb-zoom-val">100%</span></button>' +
      '<button type="button" id="lb-in" title="Zoom In">+</button>' +
      '<button type="button" id="lb-close" aria-label="Close image preview">Close</button>' +
      '</div></div>' +
      '<div class="lightbox-stage" id="lb-stage">' +
      '<img id="lb-img" src="' + esc(src) + '" alt="' + esc(title || 'Preview') + '">' +
      '</div></div>';

    var img = document.getElementById('lb-img');
    var stage = document.getElementById('lb-stage');
    var zoomLbl = document.getElementById('lb-zoom-val');

    function applyZoom(nextZoom) {
      zoom = Math.max(0.5, Math.min(4, Math.round(nextZoom * 100) / 100));
      if (zoomLbl) zoomLbl.textContent = Math.round(zoom * 100) + '%';
      if (!img) return;
      if (zoom === 1) {
        img.style.width = '';
        img.style.maxWidth = '92vw';
        img.style.maxHeight = '82vh';
        img.style.cursor = 'zoom-in';
      } else {
        if (!baseWidth) {
          baseWidth = img.clientWidth || Math.min(window.innerWidth * 0.72, 640);
        }
        img.style.maxWidth = 'none';
        img.style.maxHeight = 'none';
        img.style.width = Math.round(baseWidth * zoom) + 'px';
        img.style.cursor = zoom >= 2 ? 'zoom-out' : 'zoom-in';
      }
    }

    if (img) {
      img.onload = function () {
        if (!baseWidth) baseWidth = img.clientWidth || Math.min(window.innerWidth * 0.72, 640);
      };
      img.onclick = function (ev) {
        ev.stopPropagation();
        applyZoom(zoom === 1 ? 2 : 1);
      };
    }
    if (stage) {
      stage.onclick = function (ev) {
        if (ev.target === stage) closeLightbox();
      };
      stage.addEventListener('wheel', function (ev) {
        ev.preventDefault();
        applyZoom(zoom + (ev.deltaY < 0 ? 0.25 : -0.25));
      }, { passive: false });
    }
    var btnOut = document.getElementById('lb-out');
    var btnIn = document.getElementById('lb-in');
    var btnReset = document.getElementById('lb-reset');
    var btnClose = document.getElementById('lb-close');
    if (btnOut) btnOut.onclick = function () { applyZoom(zoom - 0.25); };
    if (btnIn) btnIn.onclick = function () { applyZoom(zoom + 0.25); };
    if (btnReset) btnReset.onclick = function () { applyZoom(1); };
    if (btnClose) btnClose.onclick = closeLightbox;
  }

  document.addEventListener('click', function (ev) {
    var btn = ev.target && ev.target.closest ? ev.target.closest('[data-lightbox-src]') : null;
    if (!btn) return;
    ev.preventDefault();
    openLightbox(btn.getAttribute('data-lightbox-src'), btn.getAttribute('data-lightbox-title') || 'Attachment Preview');
  });
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape') {
      if (lightboxRoot && lightboxRoot.innerHTML) { closeLightbox(); return; }
      if (modalRoot && modalRoot.innerHTML) closeModal();
    }
  });

  function closeModal() { clearComplaintModalPoll(); modalRoot.innerHTML = ''; }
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
  function openConfirmModal(title, message, confirmLabel, onConfirm) {
    var m = openModal(title,
      '<p style="margin:6px 0 14px">' + esc(message) + '</p>' +
      '<div class="modal-actions">' +
      '<button type="button" class="btn ghost small" id="cm-no">Keep As Is</button>' +
      '<button type="button" class="btn danger small" id="cm-yes">' + esc(confirmLabel || 'Confirm') + '</button>' +
      '</div>'
    );
    m.querySelector('#cm-no').onclick = closeModal;
    m.querySelector('#cm-yes').onclick = async function () {
      var btn = m.querySelector('#cm-yes');
      btn.disabled = true;
      try {
        await onConfirm();
      } finally {
        btn.disabled = false;
      }
    };
  }
  function renderFlowGuide(title, subtitle, steps) {
    return '<div class="flow-guide">' +
      '<div class="flow-guide-head">' +
      '<div class="flow-guide-title">' + esc(title) + '</div>' +
      (subtitle ? '<div class="flow-guide-sub">' + esc(subtitle) + '</div>' : '') +
      '</div>' +
      '<div class="flow-guide-steps">' +
      steps.map(function (st, idx) {
        return '<div class="flow-step"><b>' + (idx + 1) + '. ' + esc(st[0]) + ':</b> ' + esc(st[1]) + '</div>';
      }).join('') +
      '</div></div>';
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
      '<a href="#/" class="brand-wordmark" aria-label="LUMOVIR Home"><img src="assets/lumovir-logo.png" alt="LUMOVIR — Everyday Innovation"></a>' +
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
      '<div class="small">Customer Care: <b id="f-care">' + esc(STATE.contact.care_mobile || '+91 84211 57307') + '</b> · Email: <b id="f-email">' + esc(STATE.contact.email || 'contact@lumovir.com') + '</b></div>' +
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
      links.push({ h: '#/app/stock-panel', t: 'Stock Panel' });
      links.push({ h: '#/app/inventory', t: 'Inventory & Serials' });
      links.push({ h: '#/app/stock-ledger', t: 'Stock Ledger & Reconcile' });
      links.push({ sec: 'Network & Billing' });
      links.push({ h: '#/app/purchases', t: 'Purchases & Debit Notes' });
      links.push({ h: '#/app/sales', t: 'Sales & Credit Notes' });
      links.push({ h: '#/app/centres', t: 'Centres, PINs & Dealers' });
      links.push({ h: '#/app/users', t: 'Staff & Technicians' });
      links.push({ h: '#/app/payments', t: 'Centre Balance' });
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
      links.push({ h: '#/app/stock-ledger', t: 'My Stock Ledger' });
      links.push({ h: '#/app/replacements', t: 'Replacement Requests' });
      links.push({ h: '#/app/payments', t: 'Centre Balance & Statements' });
      links.push({ h: '#/app/centre-invoices', t: 'HQ Invoices & Credit Notes' });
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
      '<a href="#/" class="brand"><span class="brand-logo-wrap"><img src="assets/lumovir-logo.png" alt="LUMOVIR — Everyday Innovation"></span><small>' + esc(role.replace(/_/g, ' ')) + '</small></a>' +
      '<nav>' + navHtml + '</nav>' +
      '<div class="user-box">' +
      '<b>' + esc(ws.name) + '</b>' +
      '<div class="small" style="color:#94A3B8">' + esc((ws.user_code ? ws.user_code + ' · ' : '') + (ws.centre_name || role.replace(/_/g, ' '))) + '</div>' +
      '<div class="small" style="color:#94A3B8;margin-bottom:8px;word-break:break-all">' + esc(ws.email || '') + '</div>' +
      '<button type="button" class="btn secondary small block" id="staff-logout-btn">Sign Out</button>' +
      '</div>' +
      '</aside>' +
      '<main class="main">' +
      '<div class="topbar"><div><div class="topbar-crumb">' + esc(currentSec) + ' / ' + esc(pageTitle) + '</div><h1>' + esc(pageTitle) + '</h1></div><span class="spacer"></span>' +
      '<div style="display:flex;align-items:center;gap:8px;margin-right:12px;font-size:12px;padding:4px 10px;background:#F1F5F9;border:1px solid #CBD5E1;border-radius:6px;color:#334155"><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:#10B981"></span><span>Live Cloud Sync</span><button type="button" class="btn ghost small" style="padding:2px 8px;font-size:11px;min-height:24px;line-height:1" id="global-sync-btn" title="Sync live complaints with Cloud Database">Sync</button></div>' +
      (topActionsHtml || '') +
      '</div>' +
      '<div id="main-body">' + innerHtml + '</div>' +
      '</main></div>';

    var logoutBtn = document.getElementById('staff-logout-btn');
    if (logoutBtn) logoutBtn.onclick = function () { signOut('#/staff-login'); };
    var syncBtn = document.getElementById('global-sync-btn');
    if (syncBtn) {
      syncBtn.onclick = async function () {
        syncBtn.disabled = true;
        syncBtn.textContent = 'Syncing…';
        try {
          var res = await Api.post('/api/v1/sync/pull');
          if (res && res.success === false) {
            toast('Sync error: ' + (res.error || 'Unable to sync with Cloud DB'), 'error');
          } else {
            toast('Synchronized with Cloud DB' + (res && res.pulledComplaints > 0 ? (' (' + res.pulledComplaints + ' new)') : ''), 'success');
            route();
          }
        } catch (e) {
          toast('Sync error: ' + (e.message || 'Network issue'), 'error');
        } finally {
          syncBtn.disabled = false;
          syncBtn.textContent = 'Sync';
        }
      };
    }
  }

  // ---------- 1. PUBLIC ENTERPRISE CRM HOMEPAGE ----------
  async function renderHome() {
    var u = Api.getUser();
    var isStaff = u && u.role && u.role !== 'customer';
    renderPublicShell('#/', 'Home',
      '<section class="crm-hero">' +
      '<div class="crm-hero-copy">' +
      '<div class="crm-kicker">Warranty &amp; After-Sales Service Management</div>' +
      '<h1>Warranty, Dispatch &amp; Spare-Part Operations CRM</h1>' +
      '<p>Manage product serial number batches, warranty registration, automatic area-based complaint routing, technician spare-part stock, and service centre balances in one live system.</p>' +
      '<div class="hero-actions">' +
      '<a href="' + (isStaff ? roleHome(u.role) : '#/staff-login') + '" class="btn">' + (isStaff ? 'Open My CRM Workspace' : 'Staff Operations Sign In') + '</a>' +
      '<a href="#/track" class="btn secondary">Track Complaint &amp; Warranty</a>' +
      '<button type="button" class="btn ghost" id="home-guide-btn">Download System Guide PDF</button>' +
      '</div>' +
      '<div class="hero-meta-line">' +
      '<span><strong>8</strong> Appliance Categories</span>' +
      '<span aria-hidden="true">·</span>' +
      '<span><strong>48h / 72h</strong> Target Repair Times</span>' +
      '<span aria-hidden="true">·</span>' +
      '<span><strong>2</strong> Operational Portals</span>' +
      '<span aria-hidden="true">·</span>' +
      '<span><strong>12</strong> Audit &amp; Balance Reports</span>' +
      '</div>' +
      '</div>' +
      '<aside class="crm-console-preview" aria-label="Operations Architecture Overview">' +
      '<div class="preview-head"><strong>How Everything Connects Live</strong><span>Synced Across All Staff Panels</span></div>' +
      '<div class="preview-rows">' +
      '<div class="preview-row"><div><div class="pr-title">Product &amp; Serial Number Batches</div><div class="pr-sub">Product &rsaquo; Range &rsaquo; Model drill-down &amp; factory serial batches</div></div><div class="pr-val">6-digit seq</div></div>' +
      '<div class="preview-row"><div><div class="pr-title">PIN-Based Auto-Assignment</div><div class="pr-sub">Complaints route directly to the mapped Service Centre by PIN</div></div><div class="pr-val">48h / 72h</div></div>' +
      '<div class="preview-row"><div><div class="pr-title">Complete Spare Part Tracking</div><div class="pr-sub">Warehouse &rarr; Centre &rarr; Technician Repair &rarr; Damaged Return</div></div><div class="pr-val">Good / Damaged</div></div>' +
      '<div class="preview-row"><div><div class="pr-title">Closure &amp; Centre Balance</div><div class="pr-sub">Repair closure updates Service Centre earnings minus damaged stock</div></div><div class="pr-val">Rs.180 / 300</div></div>' +
      '</div>' +
      '<div class="preview-foot"><span>Unified Self-Service Lookup · Complaints &amp; Certificates</span><a href="#/track?tab=warranty" class="btn small amber">Check Warranty Status</a></div>' +
      '</aside>' +
      '</section>' +
      '<div class="section-header"><h2>Customer &amp; Operations Access</h2><span>Direct workflows for warranty intake, complaints, live tracking, and staff workspaces</span></div>' +
      '<section class="grid cols-4 mb">' +
      '<div class="hub-card"><div class="hub-kicker">Customer Intake</div><h3>Register Product Warranty</h3><p>Check serial number validity, save shop &amp; purchase date, upload 2 photos, and download your QR warranty PDF.</p><div class="hub-card-actions"><a href="#/warranty" class="btn small secondary">Open Warranty Form</a></div></div>' +
      '<div class="hub-card"><div class="hub-kicker">Service Intake</div><h3>Raise a Service Complaint</h3><p>Works for registered warranties and valid unregistered serials with dealer proof, fault media, and automatic PIN routing.</p><div class="hub-card-actions"><a href="#/complaint" class="btn small secondary">Raise Complaint</a></div></div>' +
      '<div class="hub-card"><div class="hub-kicker">Unified Lookup</div><h3>Track Complaint &amp; Warranty</h3><p>Check live repair steps using a complaint number or view active warranty dates, motor/electrical cover, and PDF certificate.</p><div class="hub-card-actions"><a href="#/track" class="btn small secondary">Track Complaint</a><a href="#/track?tab=warranty" class="btn small ghost">Check Warranty</a></div></div>' +
      '<div class="hub-card"><div class="hub-kicker">Role Workspaces</div><h3>Staff CRM Operations</h3><p>Sign in with your assigned User ID or Email and Password to open Owner / Super Admin or Service Centre Manager dashboards.</p><div class="hub-card-actions"><a href="#/staff-login" class="btn small">Staff Sign In</a></div></div>' +
      '</section>' +
      '<div class="section-header"><h2>End-to-End Service Workflow</h2><span>Synchronized from intake to damaged spare return &amp; balance settlement</span></div>' +
      '<section class="lifecycle-grid">' +
      '<div class="lifecycle-item"><div class="lc-title">01. PIN Auto-Routing</div><p class="lc-desc">Incoming complaints route directly by customer PIN to the mapped Service Centre and show in Owner tracking.</p></div>' +
      '<div class="lifecycle-item"><div class="lc-title">02. Technician Dispatch</div><p class="lc-desc">Centre managers assign branch technicians and mark customer site visits In Progress from one workspace.</p></div>' +
      '<div class="lifecycle-item"><div class="lc-title">03. Spares &amp; Damaged Sync</div><p class="lc-desc">Used spare parts deduct Centre/Technician good stock automatically and add damaged parts back into the return queue.</p></div>' +
      '<div class="lifecycle-item"><div class="lc-title">04. Closure &amp; Balance Update</div><p class="lc-desc">Closing the complaint adds the visit fee to Centre earnings; returning damaged parts to Warehouse settles the Centre Balance.</p></div>' +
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
      { id: 'owner', title: 'Owner / Super Admin', sub: 'Catalog, stock dispatch, resolution & balance', hint: 'LUM-OWN-001 or owner email', scope: 'Product/model catalog, factory serial batches, centres & PIN mapping, spare dispatch & damaged returns, complaint tracking, balances & reports.' },
      { id: 'centre_admin', title: 'Service Centre Manager', sub: 'Branch dispatch, field repairs, spares & balance', hint: 'LUM-SC-001 or centre email', scope: 'Receives PIN-routed complaints, assigns technicians, logs site visits, spare parts & damaged collection, closes repairs & returns damaged parts.' }
    ];
    var selectedRole = 'owner';

    renderPublicShell('#/staff-login', 'Staff Sign In',
      '<div class="login-wrap">' +
      '<div class="login-split">' +
      '<div class="card" id="login-card" style="margin-bottom:0">' +
      '<div class="crm-kicker">Direct Workspace Authentication</div>' +
      '<h2>Staff Operations Sign In</h2>' +
      '<p class="small muted">Select Owner / Super Admin or Service Centre Manager, enter your User ID or Email ID and Password, and launch your workspace.</p>' +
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
      '<div class="crm-kicker" style="color:#93C5FD;margin-bottom:6px">Role Access Scope</div>' +
      '<h3>Two Operational Portals</h3>' +
      '<p class="small" style="color:#CBD5E1">Every sign-in opens only the tools meant for that role — keeping Owner warehouse &amp; billing control separate from Service Centre field repairs.</p>' +
      '<div class="scope-list">' +
      roleDefs.map(function (r) {
        return '<div class="scope-item' + (r.id === selectedRole ? ' selected' : '') + '" data-rscope="' + r.id + '">' +
          '<div class="sc-head">' + esc(r.title) + '</div>' +
          '<div class="sc-desc">' + esc(r.scope) + '</div></div>';
      }).join('') +
      '</div></div>' +
      '<div class="scope-foot">Service Centre logins are managed under <b>Centres, PINs &amp; Dealers</b>; branch technicians are managed inside each Service Centre workspace.</div>' +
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

  function buildMobileOtpHtml(prefix, label) {
    var heading = label || 'Mobile Verification (SMS OTP)';
    return '<div id="' + prefix + '-otp-wrap" style="margin:6px 0 12px;padding:10px 12px;background:#F8FAFC;border:1px solid #CBD5E1;border-radius:8px">' +
      '<input type="hidden" id="' + prefix + '-otp-token" name="mobile_otp_token" value="">' +
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">' +
      '<span class="small" style="font-weight:600;color:#0F172A">' + esc(heading) + '</span>' +
      '<span id="' + prefix + '-otp-badge"></span>' +
      '</div>' +
      '<div id="' + prefix + '-otp-controls" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:8px">' +
      '<button type="button" class="btn secondary small" id="' + prefix + '-otp-send">Send OTP</button>' +
      '<input id="' + prefix + '-otp-code" type="text" inputmode="numeric" maxlength="6" placeholder="6-digit OTP" aria-label="6-digit OTP" style="display:none;width:170px;letter-spacing:1px;font-family:monospace;padding:7px 10px">' +
      '<button type="button" class="btn small" id="' + prefix + '-otp-verify" style="display:none">Verify OTP</button>' +
      '</div>' +
      '<div id="' + prefix + '-otp-msg" class="small" style="margin-top:6px;color:#475569">Checking SMS OTP service status…</div>' +
      '</div>';
  }

  function bindPublicMobileOtp(prefix, mobileInputId, purpose, opts) {
    var isStaff = Boolean(opts && opts.staff);
    var optionalWhenEmpty = Boolean(opts && opts.optionalWhenEmpty);
    var sendPath = isStaff ? '/api/v1/otp/send' : '/api/v1/public/otp/send';
    var verifyPath = isStaff ? '/api/v1/otp/verify' : '/api/v1/public/otp/verify';
    var wrap = document.getElementById(prefix + '-otp-wrap');
    var mobEl = document.getElementById(mobileInputId);
    var tokenEl = document.getElementById(prefix + '-otp-token');
    var badgeEl = document.getElementById(prefix + '-otp-badge');
    var controlsEl = document.getElementById(prefix + '-otp-controls');
    var sendBtn = document.getElementById(prefix + '-otp-send');
    var codeEl = document.getElementById(prefix + '-otp-code');
    var verifyBtn = document.getElementById(prefix + '-otp-verify');
    var msgEl = document.getElementById(prefix + '-otp-msg');
    var state = { required: false, verifiedMobile: '', timer: null, cooldown: 0 };

    function setMsg(text, kind) {
      if (!msgEl) return;
      msgEl.style.color = kind === 'error' ? '#B91C1C' : (kind === 'success' ? '#166534' : '#475569');
      msgEl.textContent = text || '';
    }

    function resetVerification(msg) {
      if (tokenEl) tokenEl.value = '';
      state.verifiedMobile = '';
      if (badgeEl) badgeEl.innerHTML = state.required ? badge(optionalWhenEmpty ? 'Required if Mobile Entered' : 'Required', 'amber') : '';
      if (controlsEl) controlsEl.style.display = 'flex';
      if (msg !== undefined) setMsg(msg, '');
    }

    function startCooldown(sec) {
      clearInterval(state.timer);
      state.cooldown = sec;
      if (sendBtn) {
        sendBtn.disabled = true;
        sendBtn.textContent = 'Resend (' + state.cooldown + 's)';
      }
      state.timer = setInterval(function () {
        if (wrap && !document.body.contains(wrap)) {
          clearInterval(state.timer);
          return;
        }
        state.cooldown -= 1;
        if (state.cooldown <= 0) {
          clearInterval(state.timer);
          if (sendBtn) { sendBtn.disabled = false; sendBtn.textContent = 'Resend OTP'; }
        } else if (sendBtn) {
          sendBtn.textContent = 'Resend (' + state.cooldown + 's)';
        }
      }, 1000);
    }

    if (mobEl) {
      mobEl.addEventListener('input', function () {
        var digits = String(mobEl.value || '').replace(/\D+/g, '').slice(-10);
        if (state.verifiedMobile && digits !== state.verifiedMobile) {
          resetVerification('Mobile changed — please verify the new number.');
        }
      });
    }

    if (sendBtn) {
      sendBtn.onclick = async function () {
        var mobile = mobEl ? mobEl.value.trim() : '';
        if (!mobile) { setMsg('Enter the 10-digit mobile number first.', 'error'); return; }
        sendBtn.disabled = true;
        sendBtn.textContent = 'Sending…';
        setMsg('', '');
        try {
          var r = await Api.post(sendPath, { mobile: mobile, purpose: purpose });
          if (codeEl) { codeEl.style.display = ''; codeEl.value = ''; codeEl.focus(); }
          if (verifyBtn) verifyBtn.style.display = '';
          setMsg(r.message || '6-digit OTP sent via SMS (valid for 5 minutes).', 'success');
          startCooldown(r.cooldown_seconds || 60);
        } catch (err) {
          sendBtn.disabled = false;
          sendBtn.textContent = 'Send OTP';
          setMsg(err.message || 'Could not send OTP.', 'error');
        }
      };
    }

    if (verifyBtn) {
      verifyBtn.onclick = async function () {
        var mobile = mobEl ? mobEl.value.trim() : '';
        var otp = codeEl ? codeEl.value.trim() : '';
        if (!/^\d{6}$/.test(otp)) { setMsg('Enter the 6-digit OTP code.', 'error'); return; }
        verifyBtn.disabled = true;
        verifyBtn.textContent = 'Verifying…';
        try {
          var r = await Api.post(verifyPath, { mobile: mobile, purpose: purpose, otp: otp });
          if (tokenEl) tokenEl.value = r.token || '';
          state.verifiedMobile = r.mobile || String(mobile).replace(/\D+/g, '').slice(-10);
          clearInterval(state.timer);
          if (badgeEl) badgeEl.innerHTML = badge('Verified', 'green');
          if (controlsEl) controlsEl.style.display = 'none';
          setMsg('Mobile number verified successfully.', 'success');
        } catch (err) {
          setMsg(err.message || 'Incorrect OTP.', 'error');
        } finally {
          verifyBtn.disabled = false;
          verifyBtn.textContent = 'Verify OTP';
        }
      };
    }

    Api.get('/api/v1/public/otp/status').then(function (st) {
      if (st && st.otp_required) {
        state.required = true;
        if (badgeEl && !state.verifiedMobile) badgeEl.innerHTML = badge(optionalWhenEmpty ? 'Required if Mobile Entered' : 'Required', 'amber');
        if (!state.verifiedMobile) {
          setMsg(isStaff
            ? 'Enter the 10-digit mobile number above and click Send OTP to verify.'
            : 'Enter your 10-digit mobile number above and click Send OTP.', '');
        }
      } else {
        state.required = false;
        if (badgeEl) badgeEl.innerHTML = badge('Pending Key Setup', 'grey');
        setMsg('SMS OTP is shown here, and becomes mandatory automatically once FAST2SMS_API_KEY is added in Render Environment Variables.', '');
      }
    }).catch(function () {
      if (badgeEl) badgeEl.innerHTML = badge('Unavailable', 'grey');
      setMsg('Could not check OTP server status. Redeploy the backend server to enable SMS OTP.', 'error');
    });

    return {
      getToken: function () { return tokenEl ? tokenEl.value : ''; },
      isBlocked: function () {
        if (!state.required) return false;
        var mobileVal = mobEl ? mobEl.value.trim() : '';
        if (optionalWhenEmpty && !mobileVal) return false;
        var hasTok = Boolean(tokenEl && tokenEl.value);
        if (!hasTok) {
          if (wrap) { wrap.style.display = 'block'; wrap.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
          setMsg(isStaff
            ? 'Please click Send OTP and verify this mobile number before saving.'
            : 'Please click Send OTP and verify your mobile number before submitting.', 'error');
          return true;
        }
        return false;
      }
    };
  }

  // ---------- 2. WARRANTY REGISTRATION ----------
  async function renderWarrantyForm(params) {
    params = params || {};
    renderPublicShell('#/warranty', 'Register Warranty',
      '<div class="container narrow" style="padding:0">' +
      renderFlowGuide('How Warranty Registration Works', 'Updates Serial Status & Customer Database', [
        ['Verify Serial', 'Checks the live database to confirm the serial number exists and is not already registered.'],
        ['Save Purchase Proof', 'Stores shop details, customer address, and 2 proof photos for Owner verification.'],
        ['Sync For Service', 'Marks serial as Registered so future complaints reuse these saved photos automatically.']
      ]) +
      '<div class="card">' +
      '<h2>Product Warranty Registration</h2>' +
      '<p class="small muted">Enter your product serial number to calculate exact warranty coverage and generate your QR certificate PDF.</p>' +
      '<div id="w-msg"></div>' +
      '<form id="w-form" novalidate>' +
      '<fieldset><legend>1. Product Serial Check</legend>' +
      '<div class="form-row"><div class="field"><label for="w-serial">Serial Number *</label>' +
      '<input id="w-serial" name="serial" type="text" required value="' + esc(params.serial || '') + '" placeholder="LUM-PR-BCF-261116-0005"><div class="field-error"></div></div>' +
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
      buildMobileOtpHtml('w') +
      '<div class="form-row"><div class="field"><label for="w-pin">PIN Code (6-digit) *</label><input id="w-pin" name="pin_code" type="text" required placeholder="414001" maxlength="6"><div class="field-error"></div></div>' +
      '<div id="w-pin-note" class="small muted" style="align-self:center"></div></div>' +
      '<div class="form-row"><div class="field"><label for="w-city">City / Village *</label><input id="w-city" name="city" type="text" required><div class="field-error"></div></div>' +
      '<div class="field"><label for="w-taluka">Taluka / Tehsil *</label><input id="w-taluka" name="taluka" type="text" required list="w-taluka-list" placeholder="Auto-filled from PIN"><datalist id="w-taluka-list"></datalist><div class="field-error"></div></div></div>' +
      '<div class="form-row"><div class="field"><label for="w-dist">District</label><input id="w-dist" name="district" type="text"></div>' +
      '<div class="field"><label for="w-state">State</label><input id="w-state" name="state" type="text" placeholder="Maharashtra"></div></div>' +
      '<div class="field"><label for="w-house">House / Street Address *</label><input id="w-house" name="house" type="text" required placeholder="House No, Street, Area"><div class="field-error"></div></div>' +
      '</fieldset>' +
      '<fieldset><legend>4. Two Compulsory Proof Photos</legend>' +
      '<div class="form-row cols-2">' +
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

    async function verifyWarrantySerial(silentEmpty) {
      var sn = document.getElementById('w-serial').value.trim();
      var info = document.getElementById('w-serial-info');
      var submitBtn = document.getElementById('w-submit');
      if (!sn) {
        if (submitBtn) submitBtn.disabled = false;
        if (!silentEmpty) showAlert(info, 'Please enter a serial number', 'error');
        return;
      }
      try {
        var r = await Api.get('/api/v1/public/serial/check', { serial: sn });
        var label = r.product_name + (r.range_name ? ' · ' + r.range_name : '') + ' (' + r.model_name + ')';
        if (r.registered) {
          showAlert(info, label + ' already has a registered warranty in our database. Duplicate warranty registration is not permitted.', 'error');
          if (submitBtn) submitBtn.disabled = true;
        } else if (r.enforce_seven_month_warranty_limit && r.seven_month_expired) {
          showAlert(info, 'Warranty registration closed: ' + label + ' (serial generated on ' + r.serial_mfg_date + ') exceeded the 7-month registration deadline (' + r.warranty_reg_deadline + ').', 'error');
          if (submitBtn) submitBtn.disabled = true;
        } else {
          if (submitBtn) submitBtn.disabled = false;
          var winHint = r.enforce_seven_month_warranty_limit && r.warranty_reg_deadline
            ? ' · Register within 7 months (by ' + r.warranty_reg_deadline + ')'
            : '';
          var wParts = [];
          if (r.warranty_months) wParts.push(r.warranty_months + 'm standard');
          if (r.motor_warranty_months) wParts.push(r.motor_warranty_months + 'm motor');
          if (r.electrical_warranty_months) wParts.push(r.electrical_warranty_months + 'm electrical');
          var wHint = wParts.length ? (' · ' + wParts.join(', ') + ' warranty') : '';
          showAlert(info, 'Valid unregistered unit: ' + label + wHint + winHint + '. Ready for registration.', 'success');
        }
      } catch (e) {
        if (submitBtn) submitBtn.disabled = true;
        if (!silentEmpty) showAlert(info, e.message, 'error');
      }
    }

    var wSerialTimer = null;
    var wSerialEl = document.getElementById('w-serial');
    wSerialEl.addEventListener('input', function () {
      clearTimeout(wSerialTimer);
      var submitBtn = document.getElementById('w-submit');
      if (submitBtn) submitBtn.disabled = false;
      var val = this.value.trim();
      if (val.length >= 15) {
        wSerialTimer = setTimeout(function () { verifyWarrantySerial(true); }, 350);
      }
    });
    wSerialEl.addEventListener('change', function () {
      clearTimeout(wSerialTimer);
      if (this.value.trim()) verifyWarrantySerial(true);
    });
    document.getElementById('w-check').onclick = function () { verifyWarrantySerial(false); };
    if (params.serial) verifyWarrantySerial(true);

    var wPinTimer = null;
    async function lookupWarrantyPin(pin) {
      var noteEl = document.getElementById('w-pin-note');
      if (!/^\d{6}$/.test(pin)) { if (noteEl) noteEl.innerHTML = ''; return; }
      try {
        var g = await fetchPinGeoResilient(pin);
        if (!g || !g.found) {
          if (noteEl) noteEl.innerHTML = '<span style="color:#B91C1C;font-weight:600">Warning: PIN ' + esc(pin) + ' was not found in the Indian postal directory. Please verify your PIN code.</span>';
          return;
        }
        var wCity = document.getElementById('w-city');
        var wTaluka = document.getElementById('w-taluka');
        var wDist = document.getElementById('w-dist');
        var wState = document.getElementById('w-state');
        if (g.city && wCity) { wCity.value = g.city; clearInputInvalid(wCity); }
        if (g.taluka && wTaluka) { wTaluka.value = g.taluka; clearInputInvalid(wTaluka); }
        var tl = document.getElementById('w-taluka-list');
        if (tl) {
          tl.innerHTML = (g.taluka_options || []).map(function (t) { return '<option value="' + esc(t) + '">'; }).join('');
        }
        if (g.district && wDist) { wDist.value = g.district; clearInputInvalid(wDist); }
        if (g.state && wState) { wState.value = g.state; clearInputInvalid(wState); }
        if (noteEl) {
          noteEl.innerHTML = 'PIN <b>' + esc(pin) + '</b> &rarr; ' + esc(formatPinGeoSummary(g)) +
            (g.mapped && g.centre_name ? ' · Covered by <b>' + esc(g.centre_name) + '</b>' : '');
        }
      } catch (e) {}
    }
    var wPinEl = document.getElementById('w-pin');
    wPinEl.addEventListener('input', function () {
      clearTimeout(wPinTimer);
      var pin = this.value.trim();
      if (!/^\d{6}$/.test(pin)) { var noteEl = document.getElementById('w-pin-note'); if (noteEl) noteEl.innerHTML = ''; return; }
      wPinTimer = setTimeout(function () { lookupWarrantyPin(pin); }, 200);
    });
    wPinEl.addEventListener('change', function () { clearTimeout(wPinTimer); lookupWarrantyPin(this.value.trim()); });
    wPinEl.addEventListener('blur', function () { clearTimeout(wPinTimer); lookupWarrantyPin(this.value.trim()); });

    var wOtpGuard = bindPublicMobileOtp('w', 'w-mob', 'warranty');

    var form = document.getElementById('w-form');
    form.onsubmit = async function (ev) {
      ev.preventDefault();
      if (form.dataset.submitted === '1') return;
      var msg = document.getElementById('w-msg');
      if (!validateForm(form)) { showAlert(msg, 'Please fill all required fields and attach compulsory proof photos.', 'error'); return; }
      if (wOtpGuard.isBlocked()) { showAlert(msg, 'Please verify your mobile number with SMS OTP before submitting.', 'error'); return; }
      var btn = document.getElementById('w-submit');
      btn.disabled = true; btn.textContent = 'Registering…';
      try {
        var fd = new FormData(form);
        var res = await Api.post('/api/v1/public/warranty/register', fd);
        form.dataset.submitted = '1';
        form.remove();
        var certUrl = Api.base() + '/api/v1/public/warranty/certificate/' + encodeURIComponent(res.serial_no) + '.pdf';
        msg.innerHTML = '<div class="alert-box success">' +
          '<b>Submitted — Warranty Registered!</b><br>' +
          'Serial <code class="mono">' + esc(res.serial_no) + '</code> has been submitted for Owner verification (coverage active until <b>' + esc(res.warranty.expiry_date) + '</b>).' +
          '<div class="mt" style="display:flex;gap:8px;flex-wrap:wrap">' +
          '<a class="btn small" href="' + certUrl + '" target="_blank">Download Certificate PDF</a> ' +
          '<a class="btn small secondary" href="#/track?tab=warranty&serial=' + encodeURIComponent(res.serial_no) + '">Check Warranty Status</a>' +
          '</div></div>';
        openModal('Warranty Submitted',
          '<div class="alert-box success"><b>Your warranty registration has been submitted.</b> This form is now locked to prevent duplicate submissions.</div>' +
          '<dl class="kv">' +
          '<dt>Serial Number</dt><dd><b class="mono">' + esc(res.serial_no) + '</b></dd>' +
          '<dt>Coverage Expiry</dt><dd><b>' + esc(res.warranty.expiry_date) + '</b></dd>' +
          '<dt>Verification Status</dt><dd>' + badge('Pending Owner Verification', 'amber') + '</dd>' +
          '</dl>' +
          '<div class="modal-actions">' +
          '<a class="btn small" href="' + certUrl + '" target="_blank">Download Certificate PDF</a>' +
          '<a class="btn small secondary" href="#/track?tab=warranty&serial=' + encodeURIComponent(res.serial_no) + '">Check Status</a>' +
          '<button type="button" class="btn ghost small" id="w-done-close">Done</button>' +
          '</div>'
        );
        var doneBtn = document.getElementById('w-done-close');
        if (doneBtn) doneBtn.onclick = closeModal;
        toast('Warranty registered successfully', 'success');
      } catch (e) {
        showAlert(msg, e.message, 'error');
        btn.disabled = false;
        btn.textContent = 'Complete Warranty Registration';
      }
    };
  }

  // ---------- 3. COMPLAINT REGISTRATION (Public PIN-Routed Intake) ----------
  async function renderComplaintForm(params) {
    params = params || {};
    renderPublicShell('#/complaint', 'Raise Complaint',
      '<div class="container narrow" style="padding:0">' +
      renderFlowGuide('How Service Complaint Filing Works', 'Auto-Assigns Nearest Service Centre by PIN Code', [
        ['Serial Check', 'Checks warranty status in the live database and reuses saved warranty photos if already registered.'],
        ['PIN Routing', 'Matches your 6-digit PIN code to a Service Centre and sets a 48-hour (Local) or 72-hour (Outside) target time.'],
        ['Live Tracking', 'Creates a complaint number immediately visible in both the Owner and assigned Service Centre panels.']
      ]) +
      '<div class="card">' +
      '<h2>Raise a Service Complaint</h2>' +
      '<p class="small muted">Check your serial number first. Registered warranties reuse your saved proof photos automatically; unregistered valid serials can also file a complaint by supplying Dealer details and uploading proof photos.</p>' +
      '<div id="c-msg"></div>' +
      '<form id="c-form" novalidate>' +
      '<fieldset><legend>1. Verify Serial Number</legend>' +
      '<div class="form-row"><div class="field"><label for="c-serial">Serial Number *</label><input id="c-serial" name="serial_no" type="text" required value="' + esc(params.serial || '') + '" placeholder="LUM-PR-BCF-261116-0001"><div class="field-error"></div></div>' +
      '<div class="field" style="display:flex;align-items:flex-end"><button type="button" class="btn secondary" id="c-check">Check Serial</button></div></div>' +
      '<div id="c-serial-info"></div>' +
      '<div id="c-unreg-fields" style="display:none;margin-top:12px;padding:12px;background:#FFFBEB;border:1px solid #FDE68A;border-radius:8px">' +
      '<b class="small" style="display:block;margin-bottom:8px;color:#92400E">Unregistered Valid Serial — Supply Purchase Details for Warranty Verification</b>' +
      '<div class="form-row cols-3">' +
      '<div class="field"><label for="c-dname">Dealer Name *</label><input id="c-dname" name="dealer_name" type="text"><div class="field-error"></div></div>' +
      '<div class="field"><label for="c-dloc">Dealer Location *</label><input id="c-dloc" name="dealer_location" type="text"><div class="field-error"></div></div>' +
      '<div class="field"><label for="c-pdate">Purchase Date *</label><input id="c-pdate" name="purchase_date" type="date"><div class="field-error"></div></div>' +
      '</div></div></fieldset>' +
      '<fieldset><legend id="c-proof-legend">2. Fault Details &amp; Compulsory Proof Uploads</legend>' +
      '<div class="form-row"><div class="field"><label for="c-prob">Select Problem</label><select id="c-prob" name="problem_id"><option value="">— Select reported problem —</option></select></div>' +
      '<div class="field"><label for="c-media">Fault Photo or Short Video (optional)</label><input id="c-media" name="media" type="file" accept="image/*,video/*" multiple></div></div>' +
      '<div id="c-saved-photos" style="display:none;margin-bottom:12px;padding:12px;background:#F0FDF4;border:1px solid #BBF7D0;border-radius:8px"></div>' +
      '<div class="form-row cols-2" id="c-upload-photos-row">' +
      '<div class="field file-box" id="c-photo-serial-wrap"><label for="c-photo-serial">Product Serial Number Photo *</label><input id="c-photo-serial" name="photo_serial" type="file" accept="image/*" required><div class="field-error" data-msg="Upload product serial number photo"></div></div>' +
      '<div class="field file-box" id="c-photo-card-wrap"><label for="c-photo-card">Warranty Photo / Invoice *</label><input id="c-photo-card" name="photo_card" type="file" accept="image/*" required><div class="field-error" data-msg="Upload warranty photo or invoice"></div></div>' +
      '</div>' +
      '<div class="field"><label for="c-ptext">Describe Fault *</label><textarea id="c-ptext" name="problem_text" rows="2" required placeholder="e.g. Fan humming loudly or not rotating"></textarea><div class="field-error"></div></div>' +
      '</fieldset>' +
      '<fieldset><legend>3. Service Visit Location &amp; Address</legend>' +
      '<div class="form-row"><div class="field"><label for="c-name">Customer Name *</label><input id="c-name" name="customer_name" type="text" required><div class="field-error"></div></div>' +
      '<div class="field"><label for="c-mob">Registered Mobile *</label><input id="c-mob" name="mobile" type="tel" required><div class="field-error"></div></div></div>' +
      buildMobileOtpHtml('c') +
      '<div class="form-row"><div class="field"><label for="c-pin">PIN Code (6-digit) *</label><input id="c-pin" name="pin_code" type="text" required placeholder="414001" maxlength="6"><div class="field-error"></div></div>' +
      '<div id="c-pin-preview" class="small" style="align-self:center"></div></div>' +
      '<div class="form-row"><div class="field"><label for="c-city">City / Village *</label><input id="c-city" name="city" type="text" required><div class="field-error"></div></div>' +
      '<div class="field"><label for="c-taluka">Taluka / Tehsil *</label><input id="c-taluka" name="taluka" type="text" required list="c-taluka-list" placeholder="Auto-filled from PIN"><datalist id="c-taluka-list"></datalist><div class="field-error"></div></div></div>' +
      '<div class="form-row"><div class="field"><label for="c-dist">District</label><input id="c-dist" name="district" type="text"></div>' +
      '<div class="field"><label for="c-state">State</label><input id="c-state" name="state" type="text" placeholder="Maharashtra"></div></div>' +
      '<div class="field"><label for="c-addr">House / Street Address *</label><textarea id="c-addr" name="service_address" rows="2" required placeholder="Full House/Flat No, Street, Area, Landmark for technician home visit"></textarea><div class="field-error"></div></div>' +
      '</fieldset>' +
      '<button type="submit" class="btn block" id="c-submit">Submit Complaint</button>' +
      '</form></div></div>'
    );

    async function loadProblems(pid) {
      var res = await Api.get('/api/v1/public/problems', pid ? { product_id: pid } : null);
      var sel = document.getElementById('c-prob');
      sel.innerHTML = '<option value="">— Select reported problem —</option>' +
        Api.itemsOf(res).items.map(function (p) { return '<option value="' + p.id + '">' + esc(p.label) + '</option>'; }).join('');
    }
    loadProblems(null);

    async function lookupComplaintPin(pin) {
      var preview = document.getElementById('c-pin-preview');
      if (!/^\d{6}$/.test(pin)) { if (preview) preview.innerHTML = ''; return; }
      try {
        var g = await fetchPinGeoResilient(pin);
        if (!g || !g.found) {
          if (preview) preview.innerHTML = '<div class="alert-box error" style="margin-bottom:0">Warning: PIN <b>' + esc(pin) + '</b> was not found in the Indian postal directory. Please verify the 6-digit PIN.</div>';
          return;
        }
        var cCity = document.getElementById('c-city');
        var cTaluka = document.getElementById('c-taluka');
        var cDist = document.getElementById('c-dist');
        var cState = document.getElementById('c-state');
        if (g.city && cCity) { cCity.value = g.city; clearInputInvalid(cCity); }
        if (g.taluka && cTaluka) { cTaluka.value = g.taluka; clearInputInvalid(cTaluka); }
        var ctl = document.getElementById('c-taluka-list');
        if (ctl) {
          ctl.innerHTML = (g.taluka_options || []).map(function (t) { return '<option value="' + esc(t) + '">'; }).join('');
        }
        if (g.district && cDist) { cDist.value = g.district; clearInputInvalid(cDist); }
        if (g.state && cState) { cState.value = g.state; clearInputInvalid(cState); }
        if (preview) {
          var placeLabel = formatPinGeoSummary(g);
          preview.innerHTML = g.mapped && g.centre_name
            ? '<div class="alert-box info" style="margin-bottom:0">PIN <b>' + esc(pin) + '</b> (' + esc(placeLabel) + ') auto-routes to <b>' + esc(g.centre_name) + '</b> (' + esc(g.distance_band) + ' · ' + g.sla_hours + 'h target repair time).</div>'
            : '<div class="alert-box info" style="margin-bottom:0">PIN <b>' + esc(pin) + '</b> (' + esc(placeLabel) + ') will enter the Owner assignment queue for centre mapping.</div>';
        }
      } catch (e) {}
    }

    var cPinTimer = null;
    var cPinEl = document.getElementById('c-pin');
    cPinEl.addEventListener('input', function () {
      clearTimeout(cPinTimer);
      var pin = this.value.trim();
      if (!/^\d{6}$/.test(pin)) {
        var preview = document.getElementById('c-pin-preview');
        if (preview) preview.innerHTML = '';
        return;
      }
      cPinTimer = setTimeout(function () { lookupComplaintPin(pin); }, 200);
    });
    cPinEl.addEventListener('change', function () { clearTimeout(cPinTimer); lookupComplaintPin(this.value.trim()); });
    cPinEl.addEventListener('blur', function () { clearTimeout(cPinTimer); lookupComplaintPin(this.value.trim()); });

    function setUnregisteredInputsRequired(isReq) {
      ['c-dname', 'c-dloc', 'c-pdate'].forEach(function (id) {
        var el = document.getElementById(id);
        if (!el) return;
        el.required = Boolean(isReq);
        if (!isReq) clearInputInvalid(el);
      });
    }

    function configureComplaintPhotoUploads(hasSerialPhoto, hasCardPhoto, w) {
      var savedBox = document.getElementById('c-saved-photos');
      var serialWrap = document.getElementById('c-photo-serial-wrap');
      var cardWrap = document.getElementById('c-photo-card-wrap');
      var serialInp = document.getElementById('c-photo-serial');
      var cardInp = document.getElementById('c-photo-card');
      var uploadRow = document.getElementById('c-upload-photos-row');
      var legend = document.getElementById('c-proof-legend');

      if (hasSerialPhoto || hasCardPhoto) {
        savedBox.style.display = 'block';
        savedBox.innerHTML =
          '<b class="small" style="display:block;margin-bottom:6px;color:#166534">Saved Warranty Proof Photos Fetched Automatically (Click to Inspect / Zoom)</b>' +
          (hasSerialPhoto ? renderMediaPreview(w.photo_serial_url, 'Serial Label (On File)') : '') +
          (hasCardPhoto ? renderMediaPreview(w.photo_card_url, 'Warranty / Invoice (On File)') : '');
      } else {
        savedBox.style.display = 'none';
        savedBox.innerHTML = '';
      }

      if (serialWrap && serialInp) {
        serialWrap.style.display = hasSerialPhoto ? 'none' : '';
        serialInp.required = !hasSerialPhoto;
        if (hasSerialPhoto) { serialInp.value = ''; clearInputInvalid(serialInp); }
      }
      if (cardWrap && cardInp) {
        cardWrap.style.display = hasCardPhoto ? 'none' : '';
        cardInp.required = !hasCardPhoto;
        if (hasCardPhoto) { cardInp.value = ''; clearInputInvalid(cardInp); }
      }
      if (uploadRow) {
        uploadRow.style.display = (hasSerialPhoto && hasCardPhoto) ? 'none' : '';
      }
      if (legend) {
        legend.textContent = (hasSerialPhoto && hasCardPhoto)
          ? '2. Fault Details (Saved Warranty Proof Photos Attached)'
          : '2. Fault Details & Compulsory Proof Uploads';
      }
    }

    async function checkComplaintSerial(silentEmpty) {
      var sn = document.getElementById('c-serial').value.trim();
      var info = document.getElementById('c-serial-info');
      var unregBox = document.getElementById('c-unreg-fields');
      var submitBtn = document.getElementById('c-submit');
      if (!sn) {
        if (submitBtn) submitBtn.disabled = false;
        if (!silentEmpty) showAlert(info, 'Enter serial number', 'error');
        return;
      }
      try {
        var r = await Api.get('/api/v1/public/serial/check', { serial: sn });
        if (r.product_id) loadProblems(r.product_id);
        var prodLabel = r.product_name + (r.range_name ? ' · ' + r.range_name : '') + ' (' + r.model_name + ')';

        if (r.open_complaint) {
          unregBox.style.display = 'none';
          setUnregisteredInputsRequired(false);
          configureComplaintPhotoUploads(false, false, null);
          showAlert(info, 'An open complaint (' + r.open_complaint.complaint_no + ' · ' + r.open_complaint.status.replace(/_/g, ' ') + ') already exists for this serial. Duplicate complaint is not permitted.', 'error');
          if (submitBtn) submitBtn.disabled = true;
          return;
        }

        if (r.registered && r.warranty) {
          unregBox.style.display = 'none';
          setUnregisteredInputsRequired(false);
          document.getElementById('c-name').value = r.warranty.customer_name || '';
          document.getElementById('c-mob').value = r.warranty.customer_mobile || '';
          document.getElementById('c-pin').value = r.warranty.pin_code || '';
          document.getElementById('c-city').value = r.warranty.city || '';
          document.getElementById('c-taluka').value = r.warranty.taluka || '';
          document.getElementById('c-dist').value = r.warranty.district || '';
          document.getElementById('c-state').value = r.warranty.state || '';
          document.getElementById('c-addr').value = r.warranty.house || '';
          if (r.warranty.pin_code) lookupComplaintPin(String(r.warranty.pin_code));

          var hasSerialPhoto = Boolean(r.warranty.photo_serial_url && String(r.warranty.photo_serial_url).indexOf('demo/') !== 0);
          var hasCardPhoto = Boolean(r.warranty.photo_card_url && String(r.warranty.photo_card_url).indexOf('demo/') !== 0);
          configureComplaintPhotoUploads(hasSerialPhoto, hasCardPhoto, r.warranty);

          if (r.warranty_expired) {
            showAlert(info, prodLabel + ' — Warranty has expired. Complaints can only be raised within active warranty.', 'error');
            if (submitBtn) submitBtn.disabled = true;
          } else if (!r.warranty_verified) {
            showAlert(info, prodLabel + ' — Warranty registered (Pending Owner Verification). Warranty period is hidden until verified by Owner.', 'info');
            if (submitBtn) submitBtn.disabled = false;
          } else {
            var spanTxt = r.warranty.purchase_date && r.warranty.expiry_date
              ? ('from ' + r.warranty.purchase_date + ' until ' + r.warranty.expiry_date)
              : ('until ' + (r.warranty.expiry_date || '—'));
            showAlert(info, prodLabel + ' — Verified Warranty active ' + spanTxt, 'success');
            if (submitBtn) submitBtn.disabled = false;
          }
        } else {
          unregBox.style.display = 'block';
          setUnregisteredInputsRequired(true);
          configureComplaintPhotoUploads(false, false, null);
          if (submitBtn) submitBtn.disabled = false;
          info.innerHTML = '<div class="alert-box info"><b>' + esc(prodLabel) + '</b> does not have a registered warranty yet. You can <a href="#/warranty?serial=' + encodeURIComponent(r.serial_no) + '"><b>Register Warranty first</b></a>, or fill Dealer Name, Dealer Location &amp; Purchase Date below and upload Serial &amp; Warranty photos to verify and submit.</div>';
        }
      } catch (e) {
        unregBox.style.display = 'none';
        setUnregisteredInputsRequired(false);
        configureComplaintPhotoUploads(false, false, null);
        if (submitBtn) submitBtn.disabled = true;
        if (!silentEmpty) showAlert(info, e.message, 'error');
      }
    }

    var cSerialTimer = null;
    var cSerialEl = document.getElementById('c-serial');
    cSerialEl.addEventListener('input', function () {
      clearTimeout(cSerialTimer);
      var submitBtn = document.getElementById('c-submit');
      if (submitBtn) submitBtn.disabled = false;
      var val = this.value.trim();
      if (val.length >= 15) {
        cSerialTimer = setTimeout(function () { checkComplaintSerial(true); }, 350);
      }
    });
    cSerialEl.addEventListener('change', function () {
      clearTimeout(cSerialTimer);
      if (this.value.trim()) checkComplaintSerial(true);
    });
    document.getElementById('c-check').onclick = function () { checkComplaintSerial(false); };
    if (params.serial) checkComplaintSerial(true);

    var cOtpGuard = bindPublicMobileOtp('c', 'c-mob', 'complaint');

    var form = document.getElementById('c-form');
    form.onsubmit = async function (ev) {
      ev.preventDefault();
      if (form.dataset.submitted === '1') return;
      var msg = document.getElementById('c-msg');
      if (!validateForm(form)) { showAlert(msg, 'Complete all required fields and attach any required proof photos.', 'error'); return; }
      if (cOtpGuard.isBlocked()) { showAlert(msg, 'Please verify your mobile number with SMS OTP before submitting.', 'error'); return; }
      var btn = document.getElementById('c-submit');
      btn.disabled = true; btn.textContent = 'Submitting…';
      try {
        var fd = new FormData(form);
        var res = await Api.post('/api/v1/public/complaint/register', fd);
        form.dataset.submitted = '1';
        form.remove();
        var assignTxt = res.centre_name
          ? 'Assigned automatically to <b>' + esc(res.centre_name) + '</b>.'
          : 'Placed in Owner assignment queue (PIN outside mapped list).';
        msg.innerHTML = '<div class="alert-box success"><b>Submitted — Complaint ID: <span class="mono">' + esc(res.complaint_no) + '</span></b><br>' +
          assignTxt +
          '<div class="mt" style="display:flex;gap:8px;flex-wrap:wrap"><a class="btn small" href="#/track?no=' + encodeURIComponent(res.complaint_no) + '">Track Live Status</a></div></div>';
        openModal('Complaint Submitted',
          '<div class="alert-box success"><b>Your service complaint has been registered.</b> This form is now locked to prevent duplicate submissions.</div>' +
          '<dl class="kv">' +
          '<dt>Complaint ID</dt><dd><b class="mono" style="font-size:16px">' + esc(res.complaint_no) + '</b></dd>' +
          '<dt>Assigned Centre</dt><dd>' + (res.centre_name ? '<b>' + esc(res.centre_name) + '</b>' : 'Pending Owner Assignment') + '</dd>' +
          '<dt>Status</dt><dd>' + statusBadge(res.status || 'registered') + '</dd>' +
          '</dl>' +
          '<div class="modal-actions">' +
          '<a class="btn small" href="#/track?no=' + encodeURIComponent(res.complaint_no) + '">Track Live Status</a>' +
          '<button type="button" class="btn ghost small" id="c-done-close">Done</button>' +
          '</div>'
        );
        var doneBtn = document.getElementById('c-done-close');
        if (doneBtn) doneBtn.onclick = closeModal;
        toast('Complaint ' + res.complaint_no + ' registered', 'success');
      } catch (e) {
        showAlert(msg, e.message, 'error');
        btn.disabled = false;
        btn.textContent = 'Submit Complaint';
      }
    };
  }

  // ---------- 4. UNIFIED TRACK COMPLAINT & WARRANTY ----------
  async function renderTrack(params) {
    params = params || {};
    var activeTab = params.tab === 'warranty' || (params.serial && !params.no) ? 'warranty' : 'complaint';

    renderPublicShell('#/track', 'Track Complaint & Warranty',
      '<div class="container narrow" style="padding:0">' +
      renderFlowGuide('How Live Tracking Works', 'Reads Real-Time Repair & Warranty Status from Database', [
        ['Complaint Progress', 'Shows assigned Service Centre, technician steps, spare part/replacement updates, and target repair deadline.'],
        ['Warranty Details', 'Shows exact warranty expiry dates, dealer dispatch info, and lets you download your official PDF certificate.']
      ]) +
      '<div class="card">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;margin-bottom:16px">' +
      '<div><h2 style="margin:0">Track Complaint &amp; Warranty Status</h2>' +
      '<p class="small muted mb-0">Inspect live complaint repair progress or check active warranty coverage &amp; PDF certificate.</p></div>' +
      '<div class="seg-control" role="tablist" aria-label="Tracking Mode">' +
      '<button type="button" class="' + (activeTab === 'complaint' ? 'active' : '') + '" data-tk-tab="complaint" role="tab" aria-selected="' + (activeTab === 'complaint' ? 'true' : 'false') + '">Complaint Status</button>' +
      '<button type="button" class="' + (activeTab === 'warranty' ? 'active' : '') + '" data-tk-tab="warranty" role="tab" aria-selected="' + (activeTab === 'warranty' ? 'true' : 'false') + '">Warranty Status</button>' +
      '</div></div>' +
      '<div id="tk-comp-pane" style="' + (activeTab === 'complaint' ? '' : 'display:none') + '">' +
      '<div class="form-row"><div class="field"><label for="t-no">Complaint Number *</label><input id="t-no" type="text" value="' + esc(params.no || '') + '" placeholder="e.g. LUM-CMP-PR-BCF-261225-0001"></div>' +
      '<div class="field"><label for="t-mob">Mobile (optional verification)</label><input id="t-mob" type="tel" value="' + esc(params.mobile || '') + '" placeholder="10-digit mobile"></div></div>' +
      '<button type="button" class="btn" id="t-btn">Check Complaint Status</button>' +
      '<div id="t-out" class="mt"></div>' +
      '</div>' +
      '<div id="tk-warr-pane" style="' + (activeTab === 'warranty' ? '' : 'display:none') + '">' +
      '<div class="form-row"><div class="field"><label for="tw-sn">Serial Number *</label><input id="tw-sn" type="text" value="' + esc(params.serial || '') + '" placeholder="e.g. LUM-PR-BCF-261116-0001"></div>' +
      '<div class="field"><label for="tw-mob">Customer Mobile (optional verification)</label><input id="tw-mob" type="tel" value="' + esc(params.mobile || '') + '" placeholder="10-digit mobile"></div></div>' +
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

    var trackedCompActive = false;
    var trackedWarrActive = false;

    async function runTrackComplaint(silent) {
      var out = document.getElementById('t-out');
      var noEl = document.getElementById('t-no');
      var mobEl = document.getElementById('t-mob');
      if (!out || !noEl || !mobEl) return;
      try {
        var c = await Api.get('/api/v1/public/complaint/track', {
          complaint_no: noEl.value.trim(),
          mobile: mobEl.value.trim()
        });
        trackedCompActive = true;
        var hiddenTimelineSteps = { 'SLA Updated': 1, 'Alternate Mobile': 1, 'Spares Checked': 1, 'Replacement Check': 1 };
        var visibleEvents = (c.events || []).filter(function (ev) {
          return ev && ev.step && !hiddenTimelineSteps[ev.step] && !/\bsla\b/i.test(ev.step);
        });
        var steps = visibleEvents.map(function (ev, i) {
          var cls = i === visibleEvents.length - 1 && c.status !== 'closed' ? 'current' : 'done';
          var stepName = ev.step === 'Replacement Issued' ? 'Replacement Approved' : ev.step;
          var label = stepName === 'Service Completed' ? 'Service Completed · Happy Code Sent' : stepName;
          return '<li class="' + cls + '"><div class="t-title">' + esc(label) + '</div><div class="t-date">' + esc(fmtDT(ev.created_at)) + (ev.note ? ' · ' + esc(ev.note) : '') + '</div></li>';
        }).join('');
        out.innerHTML = '<div style="border:1px solid var(--line);border-radius:8px;padding:16px;background:#FFFFFF">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">' +
          '<h3 style="margin:0" class="mono">' + esc(c.complaint_no) + '</h3>' + statusBadge(c.status) + '</div>' +
          '<dl class="kv mt">' +
          '<dt>Product / Serial</dt><dd>' + esc((c.product_name || '—') + ' — ' + (c.model_name || '—')) + ' (<span class="mono">' + esc(c.serial_no) + '</span>)</dd>' +
          '<dt>Service Centre</dt><dd>' + esc(c.centre_name || 'Pending Owner Assignment') + (c.centre_mobile ? ' · ' + esc(c.centre_mobile) : '') + '</dd>' +
          '<dt>Technician</dt><dd>' + esc(c.technician_name || 'Not assigned yet') + (c.technician_mobile ? ' · ' + esc(c.technician_mobile) : '') + '</dd>' +
          '<dt>Target Finish Time</dt><dd>' + esc(fmtDT(c.sla_deadline)) + (c.sla_overdue ? ' ' + badge('Overdue', 'red') : '') + '</dd>' +
          (c.service_report ? '<dt>Service Report</dt><dd>' + esc(c.service_report.problem_found + ' · ' + c.service_report.work_done) + '</dd>' : '') +
          '</dl>' +
          '<h4 class="mt">Progress Timeline</h4><ul class="timeline mt">' + steps + '</ul></div>';
      } catch (e) { if (!silent) showAlert(out, e.message, 'error'); }
    }

    async function runTrackWarranty(silent) {
      var out = document.getElementById('tw-out');
      var snEl = document.getElementById('tw-sn');
      var mobEl = document.getElementById('tw-mob');
      if (!out || !snEl || !mobEl) return;
      try {
        var r = await Api.get('/api/v1/public/warranty/verify', {
          serial: snEl.value.trim(),
          mobile: mobEl.value.trim()
        });
        trackedWarrActive = true;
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
      } catch (e) { if (!silent) showAlert(out, e.message, 'error'); }
    }

    document.getElementById('t-btn').onclick = function () { runTrackComplaint(false); };
    document.getElementById('tw-btn').onclick = function () { runTrackWarranty(false); };
    if (params.no) runTrackComplaint(false);
    if (params.serial) runTrackWarranty(false);
    startPanelAutoRefresh('#/track', function () {
      if (activeTab === 'complaint' && trackedCompActive) runTrackComplaint(true);
      else if (activeTab === 'warranty' && trackedWarrActive) runTrackWarranty(true);
    }, 5000);
  }

  // ---------- 7. OWNER DASHBOARD (Real Filters + Inline SVG Charts + 4-Pillar Ratings + Clickable Alerts) ----------
  async function renderOwnerDashboard() {
    renderStaffShell('#/app/dashboard', 'Owner Operations Dashboard', '<div class="loading"><div class="spinner"></div>Loading operations overview…</div>',
      '<span class="badge green" title="Automatically refreshes every 5 seconds">Auto-Refresh: 5s</span>' +
      '<button type="button" class="btn secondary small" id="d-sla-btn">Refresh</button>' +
      '<a href="#/app/complaints" class="btn small">Resolution Tracker</a>'
    );
    var body = document.getElementById('main-body');
    var [prodsRes, centresRes] = await Promise.all([
      Api.get('/api/v1/products').catch(function () { return { items: [] }; }),
      Api.get('/api/v1/centres').catch(function () { return { items: [] }; })
    ]);
    var products = Api.itemsOf(prodsRes).items;
    var centres = Api.itemsOf(centresRes).items;

    async function loadDash(silent) {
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

      var psSum = dash.purchase_sales || {};
      var cp = dash.centre_payments || {};
      var cpNet = cp.total_amount != null ? cp.total_amount : (cp.gross_total || 0);
      var cpDef = cp.defective_stock_value || 0;
      var cpTotBal = cp.total_centre_balance != null ? cp.total_centre_balance : (cpNet - cpDef);
      var cards = [
        { lbl: 'Warranty Registrations', val: dash.todays_warranty_registrations + ' / ' + dash.total_warranties, hint: 'Period / Total filtered', h: '#/app/warranties' },
        { lbl: 'New Complaints', val: dash.new_complaints, hint: 'Auto-routed by PIN to Centres', h: '#/app/complaints' },
        { lbl: 'Open at Centres', val: dash.pending_complaints, hint: 'Managed by Service Centres', h: '#/app/complaints?status=pending' },
        { lbl: 'Unmapped PIN Queue', val: dash.unassigned_complaints, hint: 'PINs needing Centre mapping', h: '#/app/complaints?status=unassigned' },
        { lbl: 'Resolved by Centres', val: dash.closed_complaints, hint: 'Happy Code / direct closures', h: '#/app/complaints?status=closed' },
        { lbl: 'Replacement Requests', val: dash.replacement_requests, hint: 'Awaiting Owner decision', h: '#/app/replacements' },
        { lbl: 'Total Centre Balance', val: 'Rs. ' + cpTotBal, hint: 'Payments Rs.' + cpNet + ' - Defective Stock Rs.' + cpDef + ' · Due Rs.' + ((cp.pending_amount || 0) + (cp.approved_amount || 0)), h: '#/app/payments' },
        { lbl: 'Warehouse / Centre Good', val: dash.warehouse_stock.good + ' / ' + dash.centre_stock.good, hint: 'Damaged Pending Return: ' + (dash.total_defective_pending_owner != null ? dash.total_defective_pending_owner : dash.centre_stock.defective) + ' · Returned: ' + (dash.total_defective_returned_owner != null ? dash.total_defective_returned_owner : (dash.centre_stock.defective_returned_owner || 0)) + ' · Warehouse Damaged: ' + dash.warehouse_stock.defective, h: '#/app/inventory' },
        { lbl: 'Purchases & Payables', val: 'Rs. ' + Math.round(Number(psSum.purchase_total || 0)).toLocaleString('en-IN'), hint: 'Bills: ' + (psSum.purchase_bills_count || 0) + ' · Debit Notes: ' + (psSum.debit_notes_count || 0) + ' · Paid Rs.' + Math.round(Number(psSum.purchase_paid || 0)).toLocaleString('en-IN') + ' · Due Rs.' + Math.round(Number(psSum.purchase_due || 0)).toLocaleString('en-IN'), h: '#/app/purchases' },
        { lbl: 'Sales & Receivables', val: 'Rs. ' + Math.round(Number(psSum.sales_total || 0)).toLocaleString('en-IN'), hint: 'Invoices: ' + (psSum.sales_invoices_count || 0) + ' · Credit Notes: ' + (psSum.credit_notes_count || 0) + ' · Received Rs.' + Math.round(Number(psSum.sales_collected || 0)).toLocaleString('en-IN') + ' · Due Rs.' + Math.round(Number(psSum.sales_due || 0)).toLocaleString('en-IN'), h: '#/app/sales' }
      ];

      var perfRows = (dash.centre_performance || []).map(function (p) {
        var b = p.rating_breakdown || {};
        return '<tr><td><button type="button" class="btn-link" data-dash-cid="' + p.centre_id + '">' + esc(p.centre_name) + '</button><div class="sub">' + esc(p.city || '') + ' · ' + (p.pins_count || 0) + ' PINs</div></td>' +
          '<td class="tnum">' + (p.arrived || 0) + '</td><td class="tnum">' + (p.in_repair || 0) + '</td><td class="tnum">' + (p.awaiting_happy_code || 0) + '</td>' +
          '<td class="tnum strong" style="color:var(--green)">' + p.closed + '</td>' +
          '<td><b>' + esc(p.rating_score) + '</b> ' + badge('Grade ' + p.rating_grade, p.rating_grade === 'A' ? 'green' : p.rating_grade === 'B' ? 'amber' : 'red') +
          '<div class="sub">Feedback ' + (b.feedback_score || 0) + '% · On-Time ' + (b.resolution_time_score || 0) + '% · Pending ' + (b.pending_complaints_score || 0) + '% · Return ' + (b.spare_parts_return_score || 0) + '%</div></td></tr>';
      }).join('');

      var alList = Api.itemsOf(alerts).items;
      var alHtml = alList.length ? alList.map(function (a) {
        return '<div class="alert-item ' + (a.is_read ? 'read' : 'unread') + '" data-aid="' + a.id + '" data-rtype="' + esc(a.related_type || '') + '" data-rid="' + esc(a.related_id || '') + '">' +
          '<div style="flex:1"><div class="strong small">' + esc(a.title) + '</div>' +
          '<div class="small muted">' + esc(a.type.replace(/_/g, ' ')) + ' · ' + fmtDT(a.created_at) + '</div></div>' +
          '<div style="display:flex;align-items:center;gap:8px">' + badge(a.is_read ? 'Reviewed' : 'Action Needed', a.is_read ? 'grey' : 'amber') +
          '<span class="btn ghost small">Open</span></div></div>';
      }).join('') : '<div class="empty small">No active system alerts.</div>';

      var sevenMonthOn = dash.enforce_seven_month_warranty_limit !== false;
      body.innerHTML =
        renderFlowGuide('How Your Owner Dashboard Connects Everything', 'Live totals from your database across stock, purchases, sales, and service centres', [
          ['Purchase & Sales Sync', 'Purchase Bills add Warehouse Good stock and Serials; Sales Invoices deduct Warehouse stock and credit Service Centres when enabled.'],
          ['Complaint & Stock Flow', 'Complaints auto-route by PIN. Spares used by centres deduct Centre Good stock and add Damaged parts waiting for return.'],
          ['Centre Balance Formula', 'Centre Balance = Earned Repair Payments minus Unreturned Damaged Stock Value. Returning damaged parts settles balance.']
        ]) +
        '<div class="policy-bar">' +
        '<div><b>7-Month Warranty Registration Filter</b>' +
        '<div class="small muted">' + (sevenMonthOn
          ? 'Active — customers can register warranties only within 7 months of serial generation date.'
          : 'Disabled — customers can register warranties for any valid serial regardless of generation age.') +
        '</div></div>' +
        '<button type="button" id="df-seven-month-btn" class="switch-pill ' + (sevenMonthOn ? 'on' : 'off') + '" data-enabled="' + (sevenMonthOn ? '1' : '0') + '">' +
        (sevenMonthOn ? 'Active (7 Months) · Click to Disable' : 'Disabled (Open) · Click to Enable') +
        '</button></div>' +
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
        '<div class="card"><h3>Centre-wise Complaint Arrival &amp; Ratings</h3><div class="table-wrap"><table><thead><tr><th>Centre &amp; PINs</th><th>Arrived</th><th>In Repair</th><th>Happy Code</th><th>Resolved</th><th>Score (40/25/20/15)</th></tr></thead><tbody>' + perfRows + '</tbody></table></div></div>' +
        '<div class="card"><h3>Operational Alerts (Click to Inspect)</h3>' + alHtml + '</div>' +
        '</div>';

      var sevenBtn = body.querySelector('#df-seven-month-btn');
      if (sevenBtn) {
        sevenBtn.onclick = async function () {
          var nextVal = sevenBtn.dataset.enabled !== '1';
          sevenBtn.disabled = true;
          try {
            await Api.put('/api/v1/settings', { enforce_seven_month_warranty_limit: nextVal ? 'true' : 'false' });
            toast('7-Month Warranty Filter ' + (nextVal ? 'Enabled' : 'Disabled'), 'success');
            loadDash();
          } catch (err) {
            toast(err.message || 'Failed to update setting', 'error');
            sevenBtn.disabled = false;
          }
        };
      }
      body.querySelectorAll('[data-nav]').forEach(function (el) { el.onclick = function () { location.hash = el.dataset.nav; }; });
      body.querySelectorAll('[data-dash-cid]').forEach(function (el) {
        el.onclick = function () { location.hash = '#/app/complaints?centre_id=' + el.dataset.dashCid; };
      });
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
          else if (rt === 'credit_note') { STATE.salesTab = 'credit_notes'; location.hash = '#/app/sales'; }
          else if (rt === 'stock_request' || rt === 'challan') location.hash = '#/app/inventory';
          else if (rt === 'backup') location.hash = '#/app/backups';
          else loadDash();
        };
      });
      } catch (e) {
        if (!silent) showAlert(body, e.message || 'Unable to load dashboard metrics.', 'error');
      }
    }

    var slaBtn = document.getElementById('d-sla-btn');
    if (slaBtn) {
      slaBtn.onclick = async function () {
        var res = await Api.post('/api/v1/admin/sla-check');
        toast('Dashboard refreshed' + (res.overdue_alerts_created ? ' · ' + res.overdue_alerts_created + ' new overdue alert(s)' : ''), 'success');
        loadDash(false);
      };
    }
    loadDash(false);
    startPanelAutoRefresh('#/app/dashboard', loadDash, 5000);
  }

  // ---------- 8. COMPLAINTS & SHARED DETAIL MODAL ----------
  async function renderComplaints(params) {
    var ws = currentWorkspace();
    var isOwner = ws.role === 'owner';
    renderStaffShell(
      '#/app/complaints',
      isOwner ? 'Centre Resolution Tracker' : 'Assigned Branch Complaints',
      '<div class="loading"><div class="spinner"></div>Loading complaints…</div>',
      '<span class="badge green" title="Automatically refreshes every 5 seconds">Auto-Refresh: 5s</span>'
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
    var curDateFrom = '';
    var curDateTo = '';

    async function loadList(silent) {
      try {
      var endpoint = ws.role === 'centre_admin' ? '/api/v1/centre/complaints' : '/api/v1/complaints';
      var q = { page_size: 200 };
      if (curStatus) q.status = curStatus;
      if (curCentre && isOwner) q.centre_id = curCentre;
      if (curProd) q.product_id = curProd;
      if (curSearch) q.search = curSearch;
      if (curDateFrom) q.date_from = curDateFrom;
      if (curDateTo) q.date_to = curDateTo;

      var [data, latestCentresRes] = await Promise.all([
        Api.get(endpoint, q),
        isOwner ? Api.get('/api/v1/centres').catch(function () { return centresRes; }) : Promise.resolve(null)
      ]);
      if (isOwner && latestCentresRes) centres = Api.itemsOf(latestCentresRes).items;
      var rows = Api.itemsOf(data).items;
      var totalMatched = data && data.total != null ? data.total : rows.length;

      var ownerHeader = '';
      if (isOwner) {
        var totalResolved = centres.reduce(function (s, ce) { return s + (ce.closed_complaints_count || 0); }, 0);
        var totalOpen = centres.reduce(function (s, ce) { return s + (ce.open_complaints_count || 0); }, 0);
        ownerHeader =
          renderFlowGuide('How Complaint Tracking Works (Owner View)', 'Complaints auto-route by PIN and update stock & balances when repaired', [
            ['PIN Auto-Routing', 'Every complaint goes straight to the matching Service Centre (Local 48h Rs.180 or Outside/Far 72h Rs.300).'],
            ['Stock & Replacement Sync', 'If a Service Centre replaces a part, Centre Good stock drops and Damaged stock rises automatically. Full replacements need Owner approval.'],
            ['Balance Recording', 'Closing a job automatically adds the service fee to Centre Balance; unmapped PINs can be assigned here.']
          ]) +
          '<div class="callout" style="margin-top:0;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px">' +
          '<div><b>PIN Auto-Routing Overview:</b> Complaints route automatically by customer PIN to the assigned Service Centre Manager (Local Rs.180 = <b>48h target</b> · Outside/Far Rs.300 = <b>72h target</b>). Currently <b class="tnum">' + totalResolved + ' resolved</b> · <b class="tnum">' + totalOpen + ' open</b>.</div>' +
          '<a href="#/app/centres" class="btn small secondary">Manage Centre PINs</a></div>' +
          '<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px">' +
          '<h3 style="margin:0">Centre-wise Complaint Arrival &amp; Resolution Summary</h3>' +
          (curCentre ? '<button type="button" class="btn ghost small" id="cs-clear-c">Show All Centres</button>' : '<span class="small muted">Click any centre to filter arrived &amp; resolved tickets</span>') +
          '</div><div class="table-wrap"><table><thead><tr><th>Service Centre</th><th>Assigned PINs</th><th>Resolved (Closed)</th><th>Arrived / Open</th><th>Total Handled</th></tr></thead><tbody>' +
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
      } else {
        ownerHeader = renderFlowGuide('How Branch Repairs Update Stock & Balance', 'Follow the 6 steps inside any complaint to keep stock & earnings synced', [
          ['Step 1-3: Assign & Inspect', 'Assign a technician, start site visit, and choose Full Replacement (waits for Owner) or repair with spare parts.'],
          ['Step 4: Spares & Damaged Parts', 'Using a spare part cuts Centre/Tech Good stock by qty and adds Damaged stock back to Centre when collected.'],
          ['Step 5-6: Report & Close', 'Save the service report and verify Happy Code (or click Close Without Happy Code) to credit your Centre Balance.']
        ]);
      }

      var centreTabs = !isOwner ? '<div class="tabs">' +
        [
          ['', 'All Branch Tickets'],
          ['centre_assigned', '1. New (Needs Tech)'],
          ['technician_assigned', '2. Tech Assigned'],
          ['in_progress', '3-4. Visit / Replacement / Spares'],
          ['service_completed', '5-6. Ready to Close'],
          ['closed', 'Closed']
        ].map(function (t) {
          return '<button type="button" class="' + (curStatus === t[0] ? 'active' : '') + '" data-cs-tab="' + t[0] + '">' + esc(t[1]) + '</button>';
        }).join('') + '</div>' : '';

      var toolbar = '<div class="card">' + centreTabs + '<div class="toolbar">' +
        '<div class="field" style="min-width:170px;flex:1.2"><label for="cs-q">Search</label><input id="cs-q" type="text" value="' + esc(curSearch) + '" placeholder="Complaint ID, Serial, Mobile, PIN"></div>' +
        '<div class="field" style="min-width:130px"><label for="cs-st">Status</label><select id="cs-st"><option value="">All Statuses</option>' +
        ['pending', 'unassigned', 'registered', 'centre_assigned', 'technician_assigned', 'in_progress', 'service_completed', 'closed', 'reopened', 'cancelled'].map(function (s) {
          return '<option value="' + s + '"' + (curStatus === s ? ' selected' : '') + '>' + s.replace(/_/g, ' ') + '</option>';
        }).join('') + '</select></div>' +
        (isOwner ? '<div class="field" style="min-width:150px"><label for="cs-c">Centre</label><select id="cs-c"><option value="">All Centres</option>' +
          centres.map(function (c) { return '<option value="' + c.id + '"' + (String(curCentre) === String(c.id) ? ' selected' : '') + '>' + esc(c.name) + '</option>'; }).join('') +
          '</select></div><div class="field" style="min-width:135px"><label for="cs-p">Product</label><select id="cs-p"><option value="">All Products</option>' +
          products.map(function (p) { return '<option value="' + p.id + '"' + (String(curProd) === String(p.id) ? ' selected' : '') + '>' + esc(p.name) + '</option>'; }).join('') +
          '</select></div>' : '') +
        '<div class="field" style="min-width:135px"><label for="cs-df">From Date</label><input id="cs-df" type="date" value="' + esc(curDateFrom) + '"></div>' +
        '<div class="field" style="min-width:135px"><label for="cs-dt">To Date</label><input id="cs-dt" type="date" value="' + esc(curDateTo) + '"></div>' +
        '<button type="button" class="btn small" id="cs-go">Filter</button>' +
        '<button type="button" class="btn ghost small" id="cs-reset">Reset</button>' +
        (isOwner ? '<button type="button" class="btn secondary small" id="cs-sync-pin">Sync Unassigned by PIN</button>' : '') +
        '</div>' +
        '<div class="small muted" style="margin-top:8px">Showing <b class="tnum">' + rows.length + '</b>' + (totalMatched > rows.length ? ' of <b class="tnum">' + totalMatched + '</b>' : '') + ' complaint(s)' +
        ((curDateFrom || curDateTo) ? ' between <b>' + esc(curDateFrom || 'start') + '</b> and <b>' + esc(curDateTo || 'today') + '</b>' : '') + '.</div>' +
        '</div>';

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

      var tbl = rows.length ? '<div class="table-wrap"><table><thead><tr><th>Date</th><th>Complaint</th><th>Customer, Address &amp; PIN</th><th>Product / Serial</th><th>Centre &amp; Technician</th><th>Target Time</th><th>Status</th><th>Action</th></tr></thead><tbody>' +
        rows.map(function (c) {
          var btnLbl = isOwner
            ? (c.centre_id ? 'Inspect' : 'Assign Centre')
            : (c.status === 'centre_assigned' ? 'Assign Tech' : c.status === 'service_completed' ? 'Verify / Close' : c.status === 'closed' ? 'View' : 'Update Repair');
          var addrLine = c.service_address || [c.house, c.area, c.city].filter(Boolean).join(', ');
          var feeAmt = c.fee_amount || ((c.distance_band === 'outside' || c.distance_band === 'far') ? 300 : 180);
          var slaHrs = c.sla_hours || (feeAmt >= 300 ? 72 : 48);
          return '<tr>' +
            '<td><b>' + fmtDate(c.created_at) + '</b><div class="sub">Via ' + esc(c.created_via) + (c.closed_at ? ' · Closed ' + fmtDate(c.closed_at) : '') + '</div></td>' +
            '<td><b class="mono">' + esc(c.complaint_no) + '</b></td>' +
            '<td><b>' + esc(c.customer_name) + '</b> · ' + esc(c.customer_mobile) + '<div class="sub">' + esc(addrLine ? addrLine + ' · ' : '') + 'PIN ' + esc(c.pin_code || '—') + '</div></td>' +
            '<td>' + esc(c.product_name || '—') + '<div class="sub mono">' + esc(c.serial_no) + '</div></td>' +
            '<td>' + esc(c.centre_name || 'Unassigned') + '<div class="sub">' + esc(c.technician_name || 'Pending branch dispatch') + '</div></td>' +
            '<td>' + (c.sla_overdue ? badge('Overdue', 'red') : badge((c.sla_remaining_hours != null ? c.sla_remaining_hours + 'h left' : slaHrs + 'h'), 'grey')) + '<div class="sub tnum">' + slaHrs + 'h · Rs.' + feeAmt + '</div></td>' +
            '<td>' + statusBadge(c.status) + '</td>' +
            '<td><button type="button" class="btn small ' + (c.status === 'service_completed' && !isOwner ? 'amber' : 'secondary') + '" data-open-cid="' + c.id + '">' + btnLbl + '</button></td></tr>';
        }).join('') + '</tbody></table></div>' : '<div class="card"><div class="empty">No complaints match your filters.</div></div>';

      body.innerHTML = ownerHeader + toolbar + unassignedBanner + tbl;
      body.querySelectorAll('[data-cs-tab]').forEach(function (b) {
        b.onclick = function () { curStatus = b.dataset.csTab; loadList(); };
      });
      function applyComplaintsFilter() {
        curSearch = body.querySelector('#cs-q').value.trim();
        curStatus = body.querySelector('#cs-st').value;
        curDateFrom = body.querySelector('#cs-df').value;
        curDateTo = body.querySelector('#cs-dt').value;
        if (isOwner) { curCentre = body.querySelector('#cs-c').value; curProd = body.querySelector('#cs-p').value; }
        loadList();
      }
      body.querySelector('#cs-go').onclick = applyComplaintsFilter;
      body.querySelector('#cs-q').addEventListener('keydown', function (ev) { if (ev.key === 'Enter') applyComplaintsFilter(); });
      body.querySelector('#cs-reset').onclick = function () {
        curSearch = ''; curStatus = ''; curCentre = ''; curProd = ''; curDateFrom = ''; curDateTo = '';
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
      } catch (e) {
        if (!silent) showAlert(body, e.message || 'Unable to load complaints.', 'error');
      }
    }
    loadList(false);
    startPanelAutoRefresh('#/app/complaints', loadList, 5000);
  }

  async function openComplaintDetail(cid, onDone) {
    var ws = currentWorkspace();
    var role = ws.role;
    var activeStep = null;
    var lastRepStatus = null;
    var autoOpenReassign = false;
    clearComplaintModalPoll();
    var m = openModal('Complaint Detail', '<div class="loading"><div class="spinner"></div>Loading complaint workflow…</div>', true);

    async function renderDetail() {
      try {
        var [c, centresRes, usersRes, partsRes, centreDashRes] = await Promise.all([
          Api.get('/api/v1/complaints/' + cid),
          role === 'owner' ? Api.get('/api/v1/centres').catch(function () { return { items: [] }; }) : Promise.resolve({ items: [] }),
          role === 'centre_admin' ? Api.get('/api/v1/centre/technicians').catch(function () { return { items: [] }; }) : Promise.resolve({ items: [] }),
          Api.get('/api/v1/stock/parts').catch(function () { return { items: [] }; }),
          role === 'centre_admin' ? Api.get('/api/v1/centre/dashboard').catch(function () { return {}; }) : Promise.resolve({})
        ]);

        var titleEl = m.querySelector('h2');
        if (titleEl) titleEl.textContent = 'Complaint Detail — ' + c.complaint_no;
        var modalBodyStart = m.querySelector('#cd-root');
        if (!modalBodyStart) {
          var headerDiv = m.firstElementChild;
          var root = document.createElement('div');
          root.id = 'cd-root';
          while (headerDiv.nextSibling) headerDiv.nextSibling.remove();
          m.appendChild(root);
          modalBodyStart = root;
        }

        var centres = Api.itemsOf(centresRes).items;
        var techs = Api.itemsOf(usersRes).items.filter(function (u) {
          return u.role === 'technician' && !u.is_blocked && (!c.centre_id || u.centre_id === c.centre_id);
        });
        var allBranchTechs = Api.itemsOf(usersRes).items.filter(function (u) {
          return u.role === 'technician' && (!c.centre_id || u.centre_id === c.centre_id);
        });

        var centreStock = c.centre_id
          ? Api.itemsOf(await Api.get('/api/v1/stock/centre/' + c.centre_id).catch(function () { return { items: [] }; })).items
          : Api.itemsOf(partsRes).items;

        var techAllocs = (centreDashRes && Array.isArray(centreDashRes.tech_allocations)) ? centreDashRes.tech_allocations : [];
        var techHeldMap = {};
        if (c.technician_id) {
          techAllocs.forEach(function (a) {
            if (Number(a.technician_id) === Number(c.technician_id)) {
              techHeldMap[a.part_id] = (techHeldMap[a.part_id] || 0) + (a.good_qty || 0);
            }
          });
        }
        centreStock = centreStock.map(function (p) {
          var tHeld = techHeldMap[p.part_id] || 0;
          var bGood = p.good_qty || 0;
          return Object.assign({}, p, { tech_held: tHeld, branch_good: bGood, total_avail: tHeld + bGood });
        });

        var hiddenDetailSteps = { 'SLA Updated': 1, 'Alternate Mobile': 1, 'Spares Checked': 1, 'Replacement Check': 1 };
        var rawEvents = (c.events || []).filter(function (ev) {
          return ev && ev.step && !hiddenDetailSteps[ev.step] && !/\bsla\b/i.test(ev.step);
        });
        var cleanEvents = [];
        var spareCount = 0;
        var firstSpareEv = null;
        var isClosedMet = false;
        for (var i = 0; i < rawEvents.length; i++) {
          var ev = rawEvents[i];
          if (isClosedMet) break;
          if (ev.step === 'Spare Part Replaced') {
            spareCount++;
            if (!firstSpareEv) firstSpareEv = ev;
            continue;
          }
          var existIdx = -1;
          for (var j = 0; j < cleanEvents.length; j++) {
            if (cleanEvents[j].step === ev.step) { existIdx = j; break; }
          }
          if (existIdx !== -1) {
            cleanEvents[existIdx] = ev;
          } else {
            cleanEvents.push(ev);
          }
          if (ev.step === 'Closed') isClosedMet = true;
        }
        if (firstSpareEv) {
          var note = spareCount > 1 ? ('Spare parts replaced (' + spareCount + ' parts logged)') : firstSpareEv.note;
          var consolidated = Object.assign({}, firstSpareEv, { note: note });
          var insertIdx = -1;
          for (var k = 0; k < cleanEvents.length; k++) {
            if (cleanEvents[k].step === 'Service Completed' || cleanEvents[k].step === 'Closed') {
              insertIdx = k;
              break;
            }
          }
          if (insertIdx !== -1) cleanEvents.splice(insertIdx, 0, consolidated);
          else cleanEvents.push(consolidated);
        }
        var eventsHtml = cleanEvents.map(function (ev) {
          var stepName = ev.step === 'Replacement Issued' ? 'Replacement Approved' : ev.step;
          var label = stepName === 'Service Completed' ? 'Service Completed · Happy Code Sent' : stepName;
          return '<li class="done"><div class="t-title">' + esc(label) + '</div><div class="t-date">' + fmtDT(ev.created_at) + ' · ' + esc(ev.actor_name) + (ev.note ? ' · ' + esc(ev.note) : '') + '</div></li>';
        }).join('');

        var partsUsedHtml = (c.part_usages || []).length
          ? c.part_usages.map(function (u) {
              var defTxt = u.defective_collected === false
                ? 'Not given to centre'
                : (u.defective_submitted_to_centre === false ? 'Defective w/ Tech' : 'Defective at Centre');
              return '<div style="margin-bottom:4px">' + badge((u.part_code ? u.part_code + ' ' : '') + (u.part_name || '') + ' x' + u.qty + ' · ' + defTxt, u.defective_submitted_to_centre === false ? 'amber' : 'green') + '</div>';
            }).join('')
          : (c.no_spare_reason
            ? badge('No spare replaced: ' + c.no_spare_reason, 'green')
            : '<span class="muted">None logged yet</span>');

        var rep = c.replacement || null;
        var repApproved = Boolean(rep && rep.status === 'issued');
        var repPending = Boolean(rep && rep.status === 'requested');
        var repRejected = Boolean(rep && rep.status === 'rejected');

        var isClosedOrCancelled = c.status === 'closed' || c.status === 'cancelled';
        var s1Done = Boolean(c.technician_id || repApproved);
        var s2Done = ['in_progress', 'service_completed', 'closed'].indexOf(c.status) !== -1 || repApproved;
        var s3Done = repApproved || c.replacement_decision === 'not_needed' || (c.part_usages || []).length > 0 || Boolean(c.no_spare_reason);
        var s4Done = repApproved || (c.part_usages || []).length > 0 || Boolean(c.no_spare_reason);
        var s5Done = Boolean(c.service_report) || ['service_completed', 'closed'].indexOf(c.status) !== -1;
        var s6Done = c.status === 'closed';
        var maxUnlockedStep = !s1Done ? 1 : !s2Done ? 2 : !s3Done ? 3 : !s4Done ? 4 : !s5Done ? 5 : 6;

        // If Owner just approved replacement while modal is open, move forward to Step 4 automatically
        if (lastRepStatus === 'requested' && rep && rep.status === 'issued' && !s5Done) {
          activeStep = 4;
          toast('Unit Replacement Approved by Owner — advanced to Step 4', 'success');
          if (onDone) onDone();
        }
        lastRepStatus = rep ? rep.status : null;

        if (!activeStep && role === 'centre_admin' && !isClosedOrCancelled) {
          activeStep = (repApproved && !s5Done) ? 4 : maxUnlockedStep;
        }
        if (activeStep && activeStep > maxUnlockedStep) activeStep = maxUnlockedStep;

        if (role === 'centre_admin' && !isClosedOrCancelled && repPending) {
          if (!complaintModalPollTimer) {
            complaintModalPollTimer = setInterval(function () {
              if (!modalRoot || !modalRoot.innerHTML || !m.isConnected) {
                clearComplaintModalPoll();
                return;
              }
              renderDetail();
            }, 5000);
          }
        } else {
          clearComplaintModalPoll();
        }

        var visitAddr = c.service_address || [c.house, c.area, c.city, c.taluka ? 'Taluka ' + c.taluka : '', c.district, c.state, c.pin_code].filter(Boolean).join(', ');
        var extraMedia = (c.media_urls || []).filter(function (u) {
          return u !== c.warranty_photo_serial_url && u !== c.warranty_photo_card_url;
        });

        var html =
          '<div id="cd-msg"></div>' +
          '<div class="grid cols-2 mb">' +
          '<div><dl class="kv">' +
          '<dt>Complaint No</dt><dd><b class="mono">' + esc(c.complaint_no) + '</b> ' + statusBadge(c.status) + '</dd>' +
          '<dt>Registered On</dt><dd><b>' + fmtDT(c.created_at) + '</b> · Via ' + esc(c.created_via) + (c.closed_at ? ' · Closed ' + fmtDT(c.closed_at) : '') + '</dd>' +
          '<dt>Target Time &amp; Fee</dt><dd class="tnum"><b>' + esc(c.sla_hours || ((c.distance_band === 'outside' || c.distance_band === 'far') ? 72 : 48)) + 'h</b> (' + esc(c.distance_band || 'local') + ' · Rs.' + esc(c.fee_amount || ((c.distance_band === 'outside' || c.distance_band === 'far') ? 300 : 180)) + ') · Due ' + fmtDT(c.sla_deadline) + (c.sla_overdue ? ' ' + badge('Overdue', 'red') : '') + '</dd>' +
          '<dt>Product / Serial</dt><dd>' + esc(c.product_name + ' — ' + c.model_name) + ' (<span class="mono">' + esc(c.serial_no) + '</span>)</dd>' +
          '<dt>Customer</dt><dd>' + esc(c.customer_name) + ' · ' + esc(c.customer_mobile) + (c.alternate_mobile ? ' (Alt: <b>' + esc(c.alternate_mobile) + '</b>)' : '') + '</dd>' +
          '<dt>Service Address</dt><dd>' + esc(visitAddr) + (c.taluka && visitAddr.toLowerCase().indexOf(String(c.taluka).toLowerCase()) === -1 ? ' · Taluka ' + esc(c.taluka) : '') + (c.pin_code && visitAddr.indexOf(c.pin_code) === -1 ? ' · PIN ' + esc(c.pin_code) : '') + '</dd>' +
          '<dt>Service Centre</dt><dd>' + esc(c.centre_name || 'Unassigned') + ' · Tech: <b>' + esc(c.technician_name || 'Unassigned') + '</b></dd>' +
          '<dt>Problem &amp; Proofs</dt><dd>' + esc(c.problem_text || '') +
          ((c.warranty_photo_serial_url || c.warranty_photo_card_url || extraMedia.length)
            ? '<div style="margin-top:6px">' +
              (c.warranty_photo_serial_url ? renderMediaPreview(c.warranty_photo_serial_url, 'Serial Label') : '') +
              (c.warranty_photo_card_url ? renderMediaPreview(c.warranty_photo_card_url, 'Warranty / Invoice') : '') +
              extraMedia.map(function (u, idx) { return renderMediaPreview(u, 'Fault Media ' + (idx + 1)); }).join('') +
              '</div>'
            : '') + '</dd>' +
          (rep ? '<dt>Unit Replacement</dt><dd>' + statusBadge(rep.status) + (rep.new_serial_no ? ' · New Serial: <b class="mono" style="color:var(--green)">' + esc(rep.new_serial_no) + '</b>' : (rep.reason ? ' · ' + esc(rep.reason) : '')) + '</dd>' : '') +
          '<dt>Spares &amp; Defectives</dt><dd>' + partsUsedHtml + '</dd>' +
          (c.service_report ? '<dt>Service Report</dt><dd>' + esc(c.service_report.problem_found + ' -> ' + c.service_report.work_done) + (c.service_report.remarks ? ' (' + esc(c.service_report.remarks) + ')' : '') + '</dd>' : '') +
          (c.status === 'closed' || c.payment || (c.part_usages && c.part_usages.length)
            ? '<dt>Centre Balance</dt><dd class="tnum"><b>Rs.' + esc(c.net_centre_payout != null ? c.net_centre_payout : c.fee_amount) + '</b> Net ' +
              '(Gross Rs.' + esc(c.gross_payout != null ? c.gross_payout : c.fee_amount) +
              ((c.spare_part_deduction || 0) > 0 ? ' · Spare Part Ded: <b style="color:var(--amber)">-Rs.' + c.spare_part_deduction + '</b>' : ' · Zero spare deduction') +
              (c.payment ? ' · Status: ' + badge(c.payment.status, c.payment.status === 'paid' ? 'green' : 'amber') : '') + ')</dd>'
            : '') +
          (c.delay_reason ? '<dt>Delay Note</dt><dd>' + esc(c.delay_reason) + '</dd>' : '') +
          '</dl></div>' +
          '<div><h4>Lifecycle Timeline</h4><ul class="timeline">' + eventsHtml + '</ul></div></div>';

        if (role === 'centre_admin') {
          if (isClosedOrCancelled) {
            html += '<div class="alert-box success"><b>Repair Completed &amp; Closed.</b> ' +
              (c.status === 'closed' ? 'Complaint closed and Centre Balance entry recorded. Pending defective parts at Centre can be returned to Owner under <b>Centre Stock &amp; Returns</b>.' : 'Ticket cancelled.') +
              '</div>';
          } else {
            var stepsDef = [
              { n: 1, lbl: 'Assign Tech', done: s1Done },
              { n: 2, lbl: 'Site Visit', done: s2Done },
              { n: 3, lbl: 'Unit Replacement', done: s3Done },
              { n: 4, lbl: 'Spares & Defective', done: s4Done },
              { n: 5, lbl: 'Service Report', done: s5Done },
              { n: 6, lbl: 'Close / Happy Code', done: s6Done }
            ];
              html += '<div class="card" style="margin-bottom:0">' +
              '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px">' +
              '<h4 style="margin:0">Guided Service Centre Workflow (6 Steps)</h4>' +
              '<span class="small muted">Complete current step to unlock next · approved replacements advance automatically</span></div>' +
              '<div class="step-bar">' +
              stepsDef.map(function (st) {
                var isLocked = st.n > maxUnlockedStep;
                var cls = 'step-btn' + (activeStep === st.n ? ' active' : '') + (st.done ? ' done' : '') + (isLocked ? ' locked' : '');
                return '<button type="button" class="' + cls + '" data-cd-step="' + st.n + '"' + (isLocked ? ' disabled aria-disabled="true" title="Complete previous step first"' : '') + '>' +
                  '<span class="st-num">Step ' + st.n + (st.done ? ' · Done' : (isLocked ? ' · Locked' : '')) + '</span>' +
                  '<span class="st-lbl">' + esc(st.lbl) + '</span></button>';
              }).join('') +
              '</div>' +
              '<div id="cd-step-body" class="step-pane"></div>' +
              '<div class="modal-actions" style="justify-content:flex-start;margin-top:12px">' +
              '<button type="button" class="btn small ghost" id="cd-delay">Log Delay Reason</button>' +
              '</div><div id="cd-subpanel" class="mt"></div></div>';
          }
        } else {
          var isUnmapped = !c.centre_id;
          var hasSlaUpdated = Boolean(c.target_time_updated) || (c.events || []).some(function (ev) { return ev.step === 'SLA Updated'; });
          var canAssignUnmapped = !isUnmapped || hasSlaUpdated;
          html += '<div class="card" style="background:#F8FAFC;margin-bottom:0"><h4>Complaint Arrival &amp; Resolution Tracking</h4>' +
            '<div class="small muted" style="margin-bottom:6px">' +
            (isUnmapped && !isClosedOrCancelled && !hasSlaUpdated
              ? '<b>Step 1 of 2 (Unmapped PIN):</b> First click <b>Update Target Time &amp; Fee</b> to confirm target hours &amp; fee. <b>Assign Unmapped Centre</b> will unlock once saved.'
              : (isUnmapped && !isClosedOrCancelled && hasSlaUpdated
                ? '<b>Step 2 of 2 Ready:</b> Target Time &amp; Fee saved — now click <b>Assign Unmapped Centre</b> below to send this complaint to a Service Centre.'
                : 'Technician dispatch, repair updates, spare usage, and closure are managed by the assigned Service Centre Manager. Owner can update target time &amp; fee band (48h/Rs.180 or 72h/Rs.300) or manage exceptions below.')) +
            '</div>' +
            '<div class="modal-actions" style="justify-content:flex-start;margin-top:8px">';
          if (!isClosedOrCancelled) {
            html += '<button type="button" class="btn small' + (isUnmapped && !hasSlaUpdated ? '' : ' secondary') + '" id="cd-sla">Update Target Time &amp; Fee</button>';
          }
          if (!c.centre_id && !isClosedOrCancelled) {
            html += '<button type="button" class="btn small' + (canAssignUnmapped ? '' : ' secondary') + '" id="cd-reassign"' +
              (canAssignUnmapped ? '' : ' disabled aria-disabled="true" title="First save Update Target Time & Fee to unlock centre assignment" style="opacity:0.5;cursor:not-allowed"') +
              '>' + (canAssignUnmapped ? 'Assign Unmapped Centre' : 'Assign Unmapped Centre (Set Target Time &amp; Fee First)') + '</button>';
          }
          if (c.status === 'service_completed') {
            html += '<button type="button" class="btn danger small" id="cd-hc-override">Emergency Override Close</button>';
          }
          if (c.status === 'closed') {
            html += '<button type="button" class="btn danger small" id="cd-reopen">Reopen Complaint</button>';
          }
          if (!isClosedOrCancelled) {
            html += '<button type="button" class="btn danger small" id="cd-cancel">Cancel Complaint</button>';
          }
          html += '</div><div id="cd-subpanel" class="mt"></div></div>';
        }

        modalBodyStart.innerHTML = html;
        var msg = modalBodyStart.querySelector('#cd-msg');
        var sub = modalBodyStart.querySelector('#cd-subpanel');

        async function afterStepSuccess(text, nextStep) {
          toast(text, 'success');
          if (nextStep) activeStep = nextStep;
          if (onDone) onDone();
          await renderDetail();
        }

        if (role === 'centre_admin' && !isClosedOrCancelled) {
          var stepBody = modalBodyStart.querySelector('#cd-step-body');
          modalBodyStart.querySelectorAll('[data-cd-step]').forEach(function (btn) {
            btn.onclick = function () {
              var target = Number(btn.dataset.cdStep);
              if (btn.disabled || target > maxUnlockedStep) return;
              activeStep = target;
              modalBodyStart.querySelectorAll('[data-cd-step]').forEach(function (b) {
                b.classList.toggle('active', Number(b.dataset.cdStep) === activeStep);
              });
              renderStepPane();
            };
          });

          function renderStepPane() {
            if (!stepBody) return;
            if (activeStep === 1) {
              var assignable = techs.length ? techs : allBranchTechs;
              if (!assignable.length) {
                stepBody.innerHTML = '<div class="alert-box error">No technicians exist in your branch yet. Add a field technician under <a href="#/app/centre-techs" class="strong">My Technicians</a> first.</div>';
                return;
              }
              stepBody.innerHTML =
                '<div class="small muted mb">Step 1: Assign a field technician from your Service Centre roster to inspect the appliance at customer address.</div>' +
                '<div class="form-row"><div class="field"><label for="at-id">Select Branch Technician *</label><select id="at-id">' +
                assignable.map(function (t) {
                  return '<option value="' + t.id + '"' + (Number(c.technician_id) === Number(t.id) ? ' selected' : '') + '>' +
                    esc(t.name + ' (' + (t.user_code || '') + (t.specialization ? ' · ' + t.specialization : '') + (t.mobile ? ' · ' + t.mobile : '') + ')') + '</option>';
                }).join('') +
                '</select></div><div class="field" style="display:flex;align-items:flex-end"><button type="button" class="btn small" id="at-go">' + (c.technician_id ? 'Update Technician' : 'Assign Technician & Continue') + '</button></div></div>';
              var atBtn = stepBody.querySelector('#at-go');
              atBtn.onclick = function () {
                runWithButtonLock(atBtn, async function () {
                  try {
                    await Api.post('/api/v1/centre/complaints/' + cid + '/assign-technician', {
                      technician_id: Number(stepBody.querySelector('#at-id').value)
                    });
                    await afterStepSuccess('Technician assigned to job', 2);
                  } catch (e) { showAlert(msg, e.message, 'error'); }
                }, 'Assigning Technician…');
              };
            } else if (activeStep === 2) {
              stepBody.innerHTML =
                '<div class="small muted mb">Step 2: Mark repair status as <b>In Progress</b> once technician reaches <b>' + esc(visitAddr) + '</b> and examines the product.</div>' +
                '<div class="form-row"><div class="field"><label for="st-note">Site Inspection Note (Optional)</label><input id="st-note" type="text" placeholder="Technician inspecting appliance at site"></div>' +
                '<div class="field" style="display:flex;align-items:flex-end;gap:8px">' +
                '<button type="button" class="btn small" id="st-go">Mark Visit In Progress</button>' +
                '</div></div>';
              var stBtn = stepBody.querySelector('#st-go');
              stBtn.onclick = function () {
                runWithButtonLock(stBtn, async function () {
                  try {
                    await Api.post('/api/v1/centre/complaints/' + cid + '/start', {
                      note: stepBody.querySelector('#st-note').value.trim() || undefined
                    });
                    await afterStepSuccess('Visit marked In Progress', 3);
                  } catch (e) { showAlert(msg, e.message, 'error'); }
                }, 'Marking In Progress…');
              };
            } else if (activeStep === 3) {
              var repHtml = '<div class="small muted mb">Step 3: Does this unit require a <b>Full Unit Replacement</b>? Select <b>No Replacement Needed</b> to go straight to Step 4, or submit a replacement request to the Owner.</div>';
              if (repApproved) {
                repHtml += '<div class="alert-box success" style="margin-bottom:10px"><b>Replacement Approved by Owner!</b> New Serial: <b class="mono">' + esc(rep.new_serial_no || 'Issued') + '</b>. You can proceed straight to Step 4 or Step 5.</div>' +
                  '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
                  '<button type="button" class="btn small" id="rep-jump-4">Go to Step 4 (Spares / Skip) &rarr;</button>' +
                  '<button type="button" class="btn small secondary" id="rep-jump-5">Continue to Step 5 (Service Report) &rarr;</button>' +
                  '</div>';
              } else if (repPending) {
                repHtml += '<div class="alert-box info" style="margin-bottom:10px"><b>Replacement Request Pending Owner Approval</b> (Reason: ' + esc(rep.reason || 'Requested') + '). Auto-refreshing every 5 seconds — once approved, workflow advances automatically to Step 4.</div>' +
                  '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
                  '<button type="button" class="btn small secondary" id="rep-refresh-now">Check Status Now</button>' +
                  '<button type="button" class="btn ghost small" id="rep-no-btn">No Replacement Needed &rarr; Go to Step 4</button>' +
                  '</div>';
              } else {
                if (repRejected) {
                  repHtml += '<div class="alert-box error" style="margin-bottom:10px"><b>Previous Replacement Rejected:</b> ' + esc(rep.decided_by || 'Owner') + ' declined replacement. Proceed to Step 4 to repair with spares, or submit a revised request.</div>';
                }
                repHtml += '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">' +
                  '<button type="button" class="btn small" id="rep-no-btn" style="position:relative;z-index:2;cursor:pointer">No Replacement Needed &rarr; Go to Step 4</button>' +
                  '<button type="button" class="btn small secondary" id="cd-req-rep">Yes — Request Full Unit Replacement</button>' +
                  '</div>' +
                  '<div id="cd-rep-panel"' + (repRejected ? '' : ' style="display:none"') + '>' +
                  '<div class="mt" style="padding:12px;background:#FFFFFF;border:1px solid var(--line);border-radius:7px">' +
                  '<div class="form-row"><div class="field"><label for="rr-r">Replacement Reason *</label><input id="rr-r" type="text" placeholder="e.g. Motor housing cracked beyond repair"></div>' +
                  '<div class="field"><label for="rr-ins">Technician Inspection Notes *</label><input id="rr-ins" type="text" placeholder="Verified unrepairable at site"></div></div>' +
                  '<div class="field"><label for="rr-ph">Inspection Photos (Optional)</label><input id="rr-ph" type="file" accept="image/*" multiple></div>' +
                  '<button type="button" class="btn small" id="rr-go">Submit Replacement Request to Owner</button></div></div>';
              }
              stepBody.innerHTML = repHtml;

              var jump4 = stepBody.querySelector('#rep-jump-4');
              if (jump4) jump4.onclick = function () {
                activeStep = 4;
                modalBodyStart.querySelectorAll('[data-cd-step]').forEach(function (b) {
                  b.classList.toggle('active', Number(b.dataset.cdStep) === 4);
                });
                renderStepPane();
              };
              var jump5 = stepBody.querySelector('#rep-jump-5');
              if (jump5) jump5.onclick = function () {
                activeStep = 5;
                modalBodyStart.querySelectorAll('[data-cd-step]').forEach(function (b) {
                  b.classList.toggle('active', Number(b.dataset.cdStep) === 5);
                });
                renderStepPane();
              };
              var refBtn = stepBody.querySelector('#rep-refresh-now');
              if (refBtn) refBtn.onclick = function () { renderDetail(); };
              var noRepBtn = stepBody.querySelector('#rep-no-btn');
              if (noRepBtn) noRepBtn.onclick = function () {
                runWithButtonLock(noRepBtn, async function () {
                  try {
                    await Api.post('/api/v1/centre/complaints/' + cid + '/replacement-decision', { needed: false });
                    await afterStepSuccess('Proceeding to Step 4 (Spares & Defective)', 4);
                  } catch (e) { showAlert(msg, e.message, 'error'); }
                }, 'Saving…');
              };
              var reqRepBtn = stepBody.querySelector('#cd-req-rep');
              if (reqRepBtn) reqRepBtn.onclick = function () {
                var panel = stepBody.querySelector('#cd-rep-panel');
                if (panel) panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
              };
              var rrGo = stepBody.querySelector('#rr-go');
              if (rrGo) rrGo.onclick = function () {
                runWithButtonLock(rrGo, async function () {
                  try {
                    var reasonVal = stepBody.querySelector('#rr-r').value.trim();
                    var inspVal = stepBody.querySelector('#rr-ins').value.trim();
                    var filesEl = stepBody.querySelector('#rr-ph');
                    if (filesEl && filesEl.files && filesEl.files.length) {
                      var fd = new FormData();
                      fd.append('complaint_id', String(cid));
                      fd.append('old_serial_no', String(c.serial_no || ''));
                      fd.append('reason', reasonVal);
                      fd.append('inspection', inspVal);
                      for (var i = 0; i < filesEl.files.length; i++) fd.append('photos', filesEl.files[i]);
                      await Api.post('/api/v1/centre/replacements', fd);
                    } else {
                      await Api.post('/api/v1/centre/replacements', {
                        complaint_id: cid,
                        old_serial_no: c.serial_no,
                        reason: reasonVal,
                        inspection: inspVal
                      });
                    }
                    await afterStepSuccess('Replacement request sent to Owner (live 5s sync active)', 3);
                  } catch (e) { showAlert(msg, e.message, 'error'); }
                }, 'Submitting Request…');
              };
            } else if (activeStep === 4) {
              var repApprovedBanner = repApproved
                ? '<div class="alert-box success" style="margin-bottom:12px">' +
                  '<b>Unit Replacement Approved by Owner!</b> New Serial: <b class="mono">' + esc(rep.new_serial_no || 'Issued') + '</b>. Spare parts are optional for full replacements.' +
                  '<div style="margin-top:8px"><button type="button" class="btn small" id="s4-to-5">Continue to Step 5 (Service Report) &rarr;</button></div>' +
                  '</div>'
                : '';
              var availParts = centreStock.filter(function (p) { return (p.total_avail || p.good_qty || 0) > 0; });
              var optParts = (availParts.length ? availParts : centreStock);
              var loggedSparesHtml = '';
              if (c.part_usages && c.part_usages.length) {
                loggedSparesHtml =
                  '<div class="alert-box info" style="margin-bottom:12px">' +
                  '<b>Already Consumed Spares (' + c.part_usages.length + '):</b> ' +
                  c.part_usages.map(function (u) {
                    var defTag = u.defective_collected === false ? 'No defective' : (u.defective_submitted_to_centre === false ? 'Defective w/ Tech' : 'Defective at Centre');
                    return '<span class="badge green mr-xs" style="margin-right:6px">' + esc((u.part_code ? u.part_code + ' ' : '') + (u.part_name || 'Part') + ' x' + u.qty + ' · ' + defTag) + '</span>';
                  }).join('') +
                  '<div class="small muted mt-xs" style="margin-top:4px">You can add more spare parts below or continue to Step 5.</div>' +
                  '</div>';
              }
              stepBody.innerHTML =
                repApprovedBanner +
                '<div class="small muted mb">Step 4: Select the spare parts used for this repair (deducts Good stock and records Defective parts given to Centre). Use the <b>+ Add Spare Part</b> button if multiple parts were used, OR confirm No Spare Part Replaced below.</div>' +
                loggedSparesHtml +
                '<div id="up-parts-list" style="margin-bottom:10px"></div>' +
                '<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:14px">' +
                '<button type="button" class="btn small secondary" id="up-add-row"><span style="font-weight:bold;font-size:14px;margin-right:4px">+</span> Add Spare Part</button>' +
                '<button type="button" class="btn small" id="up-go">Deduct Good &amp; Save Defective Entries &rarr; Step 5</button>' +
                ((c.part_usages && c.part_usages.length) ? '<button type="button" class="btn ghost small" id="up-skip-to-5">Already Logged Spares &rarr; Continue to Step 5</button>' : '') +
                '</div>' +
                '<div style="padding-top:12px;border-top:1px solid var(--line)">' +
                '<div class="small strong mb">No Spare Part Replaced?</div>' +
                '<div class="form-row"><div class="field"><label for="up-nospr-reason">Confirmation Note *</label><input id="up-nospr-reason" type="text" value="' + esc(c.no_spare_reason || '') + '" placeholder="e.g. Loose terminal re-wired / adjustment only, no part replaced"></div>' +
                '<div class="field" style="display:flex;align-items:flex-end"><button type="button" class="btn small secondary" id="up-nospr-btn">No Spare Part Replaced &rarr; Step 5</button></div></div>' +
                '</div>';

              var s4To5 = stepBody.querySelector('#s4-to-5');
              if (s4To5) {
                s4To5.onclick = function () {
                  activeStep = 5;
                  modalBodyStart.querySelectorAll('[data-cd-step]').forEach(function (b) {
                    b.classList.toggle('active', Number(b.dataset.cdStep) === 5);
                  });
                  renderStepPane();
                };
              }

              var partsListEl = stepBody.querySelector('#up-parts-list');
              function createPartRow() {
                var row = document.createElement('div');
                row.className = 'card up-part-row';
                row.style.cssText = 'padding:10px 12px;margin-bottom:10px;background:#F8FAFC;border:1px solid var(--line);border-radius:6px';
                row.innerHTML =
                  '<div class="form-row" style="margin-bottom:6px;gap:10px">' +
                  '<div class="field" style="flex:3"><label>Spare Part Consumed *</label><select class="up-row-pid">' +
                  optParts.map(function (p) {
                    return '<option value="' + p.part_id + '">' + esc((p.part_code ? p.part_code + ' ' : '') + p.part_name + ' (Tech: ' + (p.tech_held || 0) + ' · Centre Good: ' + (p.branch_good || 0) + ')') + '</option>';
                  }).join('') +
                  '</select></div>' +
                  '<div class="field" style="flex:1"><label>Quantity *</label><input class="up-row-qty" type="number" min="1" value="1"></div>' +
                  '<div class="field" style="flex:0 0 auto;display:flex;align-items:flex-end">' +
                  '<button type="button" class="btn danger small up-row-del" title="Remove part row" style="padding:6px 10px;min-height:34px">&times; Remove</button>' +
                  '</div>' +
                  '</div>' +
                  '<div class="form-row" style="margin-bottom:0">' +
                  '<label class="checkbox-row"><input class="up-row-def" type="checkbox" checked> <span><b>Defective part given to Centre</b> (cuts Good stock &amp; increases Centre Defective stock by qty)</span></label>' +
                  '</div>';
                row.querySelector('.up-row-del').onclick = function () {
                  row.remove();
                  updateRowDeleteVisibility();
                };
                partsListEl.appendChild(row);
                updateRowDeleteVisibility();
              }

              function updateRowDeleteVisibility() {
                var allRows = partsListEl.querySelectorAll('.up-part-row');
                allRows.forEach(function (r) {
                  var delBtn = r.querySelector('.up-row-del');
                  if (delBtn) delBtn.style.display = allRows.length > 1 ? 'inline-block' : 'none';
                });
              }

              // Initialize with 1 empty row
              createPartRow();

              stepBody.querySelector('#up-add-row').onclick = function () {
                createPartRow();
              };

              var skip5Btn = stepBody.querySelector('#up-skip-to-5');
              if (skip5Btn) {
                skip5Btn.onclick = function () {
                  activeStep = 5;
                  modalBodyStart.querySelectorAll('[data-cd-step]').forEach(function (b) {
                    b.classList.toggle('active', Number(b.dataset.cdStep) === 5);
                  });
                  renderStepPane();
                };
              }

              var upGo = stepBody.querySelector('#up-go');
              upGo.onclick = function () {
                runWithButtonLock(upGo, async function () {
                  try {
                    var rows = partsListEl.querySelectorAll('.up-part-row');
                    var items = [];
                    for (var i = 0; i < rows.length; i++) {
                      var pid = Number(rows[i].querySelector('.up-row-pid').value);
                      var qty = Number(rows[i].querySelector('.up-row-qty').value || 1);
                      var isDef = rows[i].querySelector('.up-row-def').checked;
                      if (pid && qty > 0) {
                        items.push({
                          part_id: pid,
                          qty: qty,
                          collect_defective: isDef,
                          submit_defective_to_centre: isDef
                        });
                      }
                    }
                    if (!items.length) {
                      showAlert(msg, 'Please select at least one spare part or confirm No Spare Part Replaced below.', 'error');
                      return;
                    }
                    await Api.post('/api/v1/centre/complaints/' + cid + '/use-parts', { parts: items });
                    await afterStepSuccess(items.length + ' spare part(s) deducted from stock & saved — Step 5 unlocked', 5);
                  } catch (e) { showAlert(msg, e.message, 'error'); }
                }, 'Deducting Stock…');
              };

              var noSprBtn = stepBody.querySelector('#up-nospr-btn');
              noSprBtn.onclick = function () {
                runWithButtonLock(noSprBtn, async function () {
                  try {
                    await Api.post('/api/v1/centre/complaints/' + cid + '/no-spare', {
                      reason: stepBody.querySelector('#up-nospr-reason').value.trim()
                    });
                    await afterStepSuccess('No spare part replacement confirmed — Step 5 unlocked', 5);
                  } catch (e) { showAlert(msg, e.message, 'error'); }
                }, 'Saving…');
              };
            } else if (activeStep === 5) {
              var srDefaultMob = c.alternate_mobile || c.customer_mobile || '';
              stepBody.innerHTML =
                '<div class="small muted mb">Step 5: Enter the field service report on behalf of the technician. Submitting this saves completion and advances to Step 6 (Close / Happy Code).</div>' +
                '<div class="form-row"><div class="field"><label for="sr-pf">Problem Found *</label><input id="sr-pf" type="text" value="' + esc(c.service_report ? c.service_report.problem_found : (repApproved ? 'Unrepairable unit — approved for full replacement' : '')) + '" placeholder="e.g. Burnt capacitor or faulty motor coil"></div>' +
                '<div class="field"><label for="sr-wd">Work Done *</label><input id="sr-wd" type="text" value="' + esc(c.service_report ? c.service_report.work_done : (repApproved ? ('Replaced unit with new serial ' + (rep.new_serial_no || '')) : '')) + '" placeholder="e.g. Replaced capacitor, tested running speed"></div></div>' +
                '<div class="form-row">' +
                (!repApproved ? '<div class="field"><label for="sr-part">Additional Spare Part Used Now (Optional)</label><select id="sr-part"><option value="">No additional part consumed</option>' +
                centreStock.map(function (p) {
                  return '<option value="' + p.part_id + '">' + esc((p.part_code ? p.part_code + ' ' : '') + p.part_name + ' (Avail: ' + p.total_avail + ')') + '</option>';
                }).join('') + '</select></div>' : '') +
                '<div class="field"><label for="sr-rem">Technician Remarks</label><input id="sr-rem" type="text" value="' + esc(c.service_report ? (c.service_report.remarks || '') : '') + '" placeholder="Verified operation at customer site"></div></div>' +
                '<div class="form-row"><div class="field"><label for="sr-hcm">Happy Code Mobile (SMS, Optional)</label><input id="sr-hcm" type="tel" value="' + esc(c.alternate_mobile || '') + '" placeholder="' + esc(srDefaultMob ? 'Default: ' + srDefaultMob : '10-digit mobile for Happy Code SMS') + '"><div class="sub">Leave blank to send the Happy Code SMS to ' + esc(srDefaultMob || 'the registered mobile') + '.</div></div></div>' +
                '<button type="button" class="btn small" id="sr-go">Submit Service Report &rarr; Step 6</button>';
              var srGo = stepBody.querySelector('#sr-go');
              srGo.onclick = function () {
                runWithButtonLock(srGo, async function () {
                  try {
                    var pf = stepBody.querySelector('#sr-pf').value.trim();
                    var wd = stepBody.querySelector('#sr-wd').value.trim();
                    if (!pf || !wd) {
                      showAlert(msg, 'Please enter both Problem Found and Work Done to submit the service report.', 'error');
                      return;
                    }
                    var partEl = stepBody.querySelector('#sr-part');
                    var pid = partEl ? partEl.value : '';
                    var hcmEl = stepBody.querySelector('#sr-hcm');
                    var hcm = hcmEl ? hcmEl.value.trim() : '';
                    var srRes = await Api.post('/api/v1/centre/complaints/' + cid + '/service-report', {
                      problem_found: pf,
                      work_done: wd,
                      remarks: stepBody.querySelector('#sr-rem').value.trim(),
                      happy_code_mobile: hcm || undefined,
                      no_spare_reason: (!c.part_usages || !c.part_usages.length) && !pid ? (c.no_spare_reason || 'Repaired without spare part replacement') : undefined,
                      parts: pid ? [{ part_id: Number(pid), qty: 1, collect_defective: true, submit_defective_to_centre: true }] : []
                    });
                    var srMsg = (srRes && srRes.happy_code_sent_to)
                      ? ('Service report saved — Happy Code sent to ' + srRes.happy_code_sent_to + ' (Step 6)')
                      : 'Service report saved — ready to close in Step 6';
                    await afterStepSuccess(srMsg, 6);
                  } catch (e) { showAlert(msg, e.message, 'error'); }
                }, 'Submitting Report…');
              };
            } else if (activeStep === 6) {
              var hcActiveMob = c.alternate_mobile || c.customer_mobile || '';
              stepBody.innerHTML =
                '<div class="callout" style="margin-top:0">Step 6: Verify the customer\'s 6-digit Happy Code (' + (c.happy_code_attempts || 0) + '/3 attempts used), OR use <b>Close Without Happy Code</b> below if a Happy Code is unavailable.' +
                (hcActiveMob ? '<div class="small" style="margin-top:4px">Current Happy Code SMS number: <b>' + esc(hcActiveMob) + '</b></div>' : '') + '</div>' +
                '<div class="form-row"><div class="field"><label for="hc-v">Customer 6-Digit Happy Code</label><input id="hc-v" type="text" maxlength="6" placeholder="e.g. 482916"></div>' +
                '<div class="field"><label for="hc-mob">Resend Happy Code to Mobile (Optional)</label><input id="hc-mob" type="tel" value="' + esc(c.alternate_mobile || '') + '" placeholder="' + esc(hcActiveMob ? 'Default: ' + hcActiveMob : '10-digit alternate mobile') + '"></div></div>' +
                '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">' +
                '<button type="button" class="btn amber small" id="hc-go">Verify Happy Code &amp; Close Job</button>' +
                '<button type="button" class="btn ghost small" id="hc-res">Resend Code</button>' +
                '</div>' +
                '<div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--line)">' +
                '<div class="small strong mb">Close Without Happy Code (Override)</div>' +
                '<div class="form-row"><div class="field"><label for="hc-ov-r">Closure Note / Reason (Optional)</label><input id="hc-ov-r" type="text" placeholder="Customer confirmed closure offline / Happy Code unavailable"></div>' +
                '<div class="field" style="display:flex;align-items:flex-end"><button type="button" class="btn danger small" id="hc-ov-go">Close Without Happy Code</button></div></div>' +
                '</div>';
              var hcGo = stepBody.querySelector('#hc-go');
              hcGo.onclick = function () {
                runWithButtonLock(hcGo, async function () {
                  try {
                    await Api.post('/api/v1/centre/complaints/' + cid + '/happy-code', {
                      code: stepBody.querySelector('#hc-v').value.trim()
                    });
                    await afterStepSuccess('Happy Code verified — Complaint closed & Centre Balance updated!');
                  } catch (e) { showAlert(msg, e.message, 'error'); }
                }, 'Verifying Code…');
              };
              var hcRes = stepBody.querySelector('#hc-res');
              hcRes.onclick = function () {
                runWithButtonLock(hcRes, async function () {
                  try {
                    var hcMobEl = stepBody.querySelector('#hc-mob');
                    var hcMob = hcMobEl ? hcMobEl.value.trim() : '';
                    var res = await Api.post('/api/v1/centre/complaints/' + cid + '/happy-code/reset', {
                      happy_code_mobile: hcMob || undefined
                    });
                    var resMsg = (res && res.happy_code_sent_to)
                      ? ('New 6-digit Happy Code sent to ' + res.happy_code_sent_to)
                      : 'New 6-digit Happy Code sent to customer';
                    await afterStepSuccess(resMsg, 6);
                  } catch (e) { showAlert(msg, e.message, 'error'); }
                }, 'Resending Code…');
              };
              var hcOvGo = stepBody.querySelector('#hc-ov-go');
              hcOvGo.onclick = function () {
                runWithButtonLock(hcOvGo, async function () {
                  try {
                    var ovReason = stepBody.querySelector('#hc-ov-r').value.trim() || 'Direct closure without Happy Code by Service Centre';
                    await Api.post('/api/v1/centre/complaints/' + cid + '/happy-code/override', {
                      reason: ovReason,
                      problem_found: c.service_report ? c.service_report.problem_found : (c.problem_text || 'Inspection completed'),
                      work_done: c.service_report ? c.service_report.work_done : ovReason
                    });
                    await afterStepSuccess('Complaint closed directly without Happy Code — Centre Balance updated!');
                  } catch (e) { showAlert(msg, e.message, 'error'); }
                }, 'Closing Complaint…');
              };
            }
          }
          renderStepPane();

          var bDelay = modalBodyStart.querySelector('#cd-delay');
          if (bDelay) bDelay.onclick = function () {
            sub.innerHTML = '<div class="form-row"><div class="field"><label>Reason for Delay *</label><input id="dl-r" type="text" placeholder="e.g. Spare motor awaited from warehouse"></div>' +
              '<div class="field" style="display:flex;align-items:flex-end"><button type="button" class="btn small" id="dl-go">Save Delay Note</button></div></div>';
            var dlGo = sub.querySelector('#dl-go');
            dlGo.onclick = function () {
              runWithButtonLock(dlGo, async function () {
                try {
                  await Api.post('/api/v1/complaints/' + cid + '/delay-reason', { reason: sub.querySelector('#dl-r').value.trim() });
                  await afterStepSuccess('Delay reason saved');
                } catch (e) { showAlert(msg, e.message, 'error'); }
              }, 'Saving Note…');
            };
          };
        } else {
          var bSla = modalBodyStart.querySelector('#cd-sla');
          if (bSla) bSla.onclick = function () {
            var curBand = c.distance_band || 'local';
            var curHours = c.sla_hours || (curBand === 'local' ? 48 : 72);
            sub.innerHTML =
              '<div class="form-row cols-3">' +
              '<div class="field"><label for="sla-band">Fee &amp; Distance Band *</label><select id="sla-band">' +
              '<option value="local"' + (curBand === 'local' ? ' selected' : '') + '>Local — Rs.180 (48h Target)</option>' +
              '<option value="outside"' + (curBand === 'outside' ? ' selected' : '') + '>Outside — Rs.300 (72h Target)</option>' +
              '<option value="far"' + (curBand === 'far' ? ' selected' : '') + '>Far — Rs.300 (72h Target)</option>' +
              '</select></div>' +
              '<div class="field"><label for="sla-hrs">Target Repair Time (Hours) *</label><input id="sla-hrs" type="number" min="1" value="' + esc(curHours) + '"></div>' +
              '<div class="field"><label for="sla-note">Update Note</label><input id="sla-note" type="text" placeholder="e.g. Verified distance band / target adjustment"></div>' +
              '</div>' +
              '<button type="button" class="btn small" id="sla-go">Save Target Time &amp; Fee</button>';
            var bandSel = sub.querySelector('#sla-band');
            var hrsInp = sub.querySelector('#sla-hrs');
            bandSel.onchange = function () {
              hrsInp.value = bandSel.value === 'local' ? '48' : '72';
            };
            var slaGo = sub.querySelector('#sla-go');
            slaGo.onclick = function () {
              runWithButtonLock(slaGo, async function () {
                try {
                  await Api.post('/api/v1/complaints/' + cid + '/sla', {
                    distance_band: bandSel.value,
                    sla_hours: Number(hrsInp.value),
                    note: sub.querySelector('#sla-note').value.trim()
                  });
                  autoOpenReassign = isUnmapped;
                  await afterStepSuccess(
                    isUnmapped
                      ? 'Target Time & Fee saved — Assign Unmapped Centre is now unlocked!'
                      : 'Target repair time & complaint fee updated'
                  );
                } catch (e) { showAlert(msg, e.message, 'error'); }
              }, 'Saving Target Time…');
            };
          };

          var bReassign = modalBodyStart.querySelector('#cd-reassign');
          if (bReassign) bReassign.onclick = function () {
            if (!canAssignUnmapped) return;
            sub.innerHTML = '<div class="form-row"><div class="field"><label for="ra-cid">Target Service Centre *</label><select id="ra-cid">' +
              centres.map(function (ce) { return '<option value="' + ce.id + '">' + esc(ce.name + ' (' + (ce.city || '') + ')') + '</option>'; }).join('') +
              '</select></div><div class="field" style="display:flex;align-items:flex-end"><button type="button" class="btn small" id="ra-go">Assign Centre</button></div></div>';
            var raGo = sub.querySelector('#ra-go');
            raGo.onclick = function () {
              runWithButtonLock(raGo, async function () {
                try {
                  await Api.post('/api/v1/complaints/' + cid + '/reassign', { centre_id: Number(sub.querySelector('#ra-cid').value) });
                  await afterStepSuccess('Service centre assigned');
                } catch (e) { showAlert(msg, e.message, 'error'); }
              }, 'Assigning Centre…');
            };
          };
          if (autoOpenReassign) {
            autoOpenReassign = false;
            if (bReassign && canAssignUnmapped) bReassign.onclick();
          }

          var bHcO = modalBodyStart.querySelector('#cd-hc-override');
          if (bHcO) bHcO.onclick = function () {
            sub.innerHTML = '<div class="form-row"><div class="field"><label>Compulsory Override Reason *</label><input id="ho-r" type="text" placeholder="Customer phone unavailable after verbal confirmation"></div>' +
              '<div class="field" style="display:flex;align-items:flex-end"><button type="button" class="btn danger small" id="ho-go">Confirm Override Close</button></div></div>';
            var hoGo = sub.querySelector('#ho-go');
            hoGo.onclick = function () {
              runWithButtonLock(hoGo, async function () {
                try {
                  await Api.post('/api/v1/complaints/' + cid + '/happy-code/override', { reason: sub.querySelector('#ho-r').value });
                  await afterStepSuccess('Complaint closed via Owner override');
                } catch (e) { showAlert(msg, e.message, 'error'); }
              }, 'Closing Complaint…');
            };
          };

          var bReopen = modalBodyStart.querySelector('#cd-reopen');
          if (bReopen) bReopen.onclick = function () {
            sub.innerHTML = '<div class="form-row"><div class="field"><label>Reopen Reason *</label><input id="ro-r" type="text" placeholder="Customer reported issue recurred"></div>' +
              '<div class="field" style="display:flex;align-items:flex-end"><button type="button" class="btn danger small" id="ro-go">Reopen Complaint</button></div></div>';
            var roGo = sub.querySelector('#ro-go');
            roGo.onclick = function () {
              runWithButtonLock(roGo, async function () {
                try {
                  await Api.post('/api/v1/complaints/' + cid + '/reopen', { reason: sub.querySelector('#ro-r').value });
                  await afterStepSuccess('Complaint reopened');
                } catch (e) { showAlert(msg, e.message, 'error'); }
              }, 'Reopening Complaint…');
            };
          };

          var bCancel = modalBodyStart.querySelector('#cd-cancel');
          if (bCancel) bCancel.onclick = function () {
            sub.innerHTML = '<div class="form-row"><div class="field"><label>Cancellation Reason *</label><input id="ca-r" type="text" placeholder="Duplicate request by customer"></div>' +
              '<div class="field" style="display:flex;align-items:flex-end"><button type="button" class="btn danger small" id="ca-go">Confirm Cancel</button></div></div>';
            var caGo = sub.querySelector('#ca-go');
            caGo.onclick = function () {
              runWithButtonLock(caGo, async function () {
                try {
                  await Api.post('/api/v1/complaints/' + cid + '/cancel', { reason: sub.querySelector('#ca-r').value });
                  await afterStepSuccess('Complaint cancelled');
                } catch (e) { showAlert(msg, e.message, 'error'); }
              }, 'Cancelling Complaint…');
            };
          };
        }
      } catch (e) { toast(e.message, 'error'); }
    }
    await renderDetail();
  }

  // ---------- 9 & 10 & 13 UNIFIED: SINGLE-PAGE INVENTORY & SERIALS (PRODUCT > RANGE > MODEL > SPARE PARTS & BATCHES) ----------
  async function renderInventoryUnified() {
    renderStaffShell('#/app/inventory', 'Inventory & Serials', '<div class="loading"><div class="spinner"></div>Loading unified inventory…</div>',
      '<span class="badge green" title="Automatically refreshes every 5 seconds">Auto-Refresh: 5s</span>'
    );
    var body = document.getElementById('main-body');

    async function load(silent) {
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

        var invTab = STATE.invTab || 'catalog';
        var tabBarHtml =
          '<div class="tabs">' +
          '<button type="button" class="' + (invTab === 'catalog' ? 'active' : '') + '" data-inv-tab="catalog">Catalog &amp; Warehouse (' + products.length + ' Products)</button>' +
          '<button type="button" class="' + (invTab === 'batches' ? 'active' : '') + '" data-inv-tab="batches">All Serial Batches &amp; Serials (' + batches.length + ' Batches)</button>' +
          '</div>';

        // Always-visible Top Breadcrumb
        var crumbHtml = tabBarHtml + '<div class="crumb-bar" id="inv-breadcrumb">' +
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

        function renderAllBatchesTable(list) {
          if (!list.length) {
            return '<div class="empty small">No serial batches created yet. Click <b>+ Batch</b> above to generate your first batch.</div>';
          }
          return '<div class="table-wrap"><table><thead><tr><th>Batch No</th><th>Product &rsaquo; Model</th><th>Mfg Date</th><th>Serial Range</th><th>Qty</th><th>Unused / Registered / Cancelled</th><th>Created</th><th>Actions</th></tr></thead><tbody>' +
            list.map(function (b) {
              return '<tr>' +
                '<td class="mono strong">' + esc(b.batch_no) + '</td>' +
                '<td><b>' + esc(b.product_name || '—') + '</b>' + (b.range_code ? ' · <span class="mono">' + esc(b.range_code) + '</span>' : '') + '<div class="sub">' + esc((b.model_code ? b.model_code + ' — ' : '') + (b.model_name || '—')) + '</div></td>' +
                '<td>' + esc(b.mfg_date || '—') + '</td>' +
                '<td class="mono small">' + esc(b.serial_range || '—') + '</td>' +
                '<td class="tnum strong">' + (b.total != null ? b.total : b.quantity || 0) + '</td>' +
                '<td class="tnum">' + (b.active || 0) + ' / ' + (b.registered || 0) + ' / ' + (b.cancelled || 0) + '</td>' +
                '<td>' + fmtDate(b.created_at) + (b.created_by ? '<div class="sub">' + esc(b.created_by) + '</div>' : '') + '</td>' +
                '<td style="display:flex;gap:6px;flex-wrap:wrap">' +
                '<button type="button" class="btn small secondary" data-pick-batch-model="' + b.model_id + '">Open Model</button>' +
                '<button type="button" class="btn ghost small" data-exp-batch="' + b.id + '">Export Factory Excel</button>' +
                '</td></tr>';
            }).join('') +
            '</tbody></table></div>';
        }

        var viewHtml = '';

        if (invTab === 'batches') {
          var batchSearch = STATE.invBatchSearch || '';
          var batchProdId = STATE.invBatchProdId || '';
          var filteredBatches = batches.filter(function (b) {
            if (batchProdId && String(b.product_id || '') !== String(batchProdId)) return false;
            if (batchSearch) {
              var q = batchSearch.toLowerCase();
              return (
                (b.batch_no || '').toLowerCase().includes(q) ||
                (b.product_name || '').toLowerCase().includes(q) ||
                (b.model_name || '').toLowerCase().includes(q) ||
                (b.model_code || '').toLowerCase().includes(q) ||
                (b.serial_range || '').toLowerCase().includes(q)
              );
            }
            return true;
          });
          viewHtml =
            '<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:12px">' +
            '<div><h3 style="margin:0">All Created Serial Batches (' + filteredBatches.length + ')</h3>' +
            '<div class="sub">Complete register of all generated serial batches across every Product, Range, and Model.</div></div>' +
            '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
            '<button type="button" class="btn amber small" id="bt-add-batch">+ Generate Batch</button>' +
            '<button type="button" class="btn secondary small" id="lvl-export-all">Export All Factory Excel</button>' +
            '</div></div>' +
            '<div class="toolbar mb">' +
            '<div class="field" style="flex:1.4;min-width:190px"><label for="bt-q">Search Batch / Model</label><input id="bt-q" value="' + esc(batchSearch) + '" placeholder="Batch No, Model Name, Code, Serial Range"></div>' +
            '<div class="field" style="min-width:160px"><label for="bt-p">Product</label><select id="bt-p"><option value="">All Products</option>' +
            products.map(function (p) { return '<option value="' + p.id + '"' + (String(batchProdId) === String(p.id) ? ' selected' : '') + '>' + esc(p.name + ' (' + p.code + ')') + '</option>'; }).join('') +
            '</select></div>' +
            '<button type="button" class="btn small" id="bt-go">Filter</button>' +
            '<button type="button" class="btn ghost small" id="bt-reset">Reset</button>' +
            '</div>' +
            renderAllBatchesTable(filteredBatches) +
            '</div>' +
            '<div class="card"><h3>Latest Generated Serial Numbers (' + serials.length + ')</h3>' +
            (serials.length ? '<div class="table-wrap"><table><thead><tr><th>Serial No</th><th>Batch</th><th>Product / Model</th><th>Status</th><th>Action</th></tr></thead><tbody>' +
              serials.slice(0, 30).map(function (s) {
                return '<tr><td class="mono strong">' + esc(s.serial_no) + '</td><td class="mono">' + esc(s.batch_no) + '</td>' +
                  '<td>' + esc((s.product_name || '—') + (s.model_name ? ' · ' + s.model_name : '')) + '</td>' +
                  '<td>' + statusBadge(s.status) + '</td>' +
                  '<td>' + (s.status === 'active' ? '<button type="button" class="btn danger small" data-cans="' + esc(s.serial_no) + '">Cancel</button>' : '—') + '</td></tr>';
              }).join('') + '</tbody></table></div>' : '<div class="empty small">No serials generated yet.</div>') +
            '</div>';
        } else if (!selProd) {
          // LEVEL 1: ALL PRODUCTS + ALREADY CREATED BATCHES + CENTRE SYNC OVERVIEW + PENDING STOCK REQUESTS
          var prodRows = products.map(function (p) {
            return '<tr>' +
              '<td><b class="mono">' + esc(p.code) + '</b></td>' +
              '<td><button type="button" class="btn ghost small" data-pick-prod="' + p.id + '" style="font-weight:700;color:var(--navy)">' + esc(p.name) + ' &rsaquo;</button></td>' +
              '<td class="tnum">' + (p.ranges_count || 0) + '</td>' +
              '<td class="tnum">' + (p.models_count || 0) + '</td>' +
              '<td>' + statusBadge(p.active ? 'active' : 'inactive') + '</td>' +
              '<td style="display:flex;gap:6px;flex-wrap:wrap">' +
              '<button type="button" class="btn small secondary" data-pick-prod="' + p.id + '">Open Ranges</button>' +
              '<button type="button" class="btn small" data-edit-p="' + p.id + '">Edit</button>' +
              '<button type="button" class="btn ghost small" data-toggle-p="' + p.id + '" data-act="' + (p.active ? '0' : '1') + '">' + (p.active ? 'Disable' : 'Enable') + '</button>' +
              '</td></tr>';
          }).join('');

          var syncRows = centreSync.map(function (cs) {
            return '<tr>' +
              '<td><b>' + esc(cs.centre_name) + '</b><div class="sub">' + esc(cs.city || '') + '</div></td>' +
              '<td class="tnum strong">' + cs.good_given_total + '</td>' +
              '<td class="tnum">' + cs.centre_good_on_hand + '</td>' +
              '<td class="tnum">' + cs.good_issued_tech_total + '</td>' +
              '<td class="tnum">' + ((cs.defective_pending_from_tech || 0) > 0 ? badge((cs.defective_pending_from_tech || 0) + ' w/ tech', 'amber') : '0') + '</td>' +
              '<td class="tnum">' + (cs.centre_defective_pending_return > 0 ? badge(cs.centre_defective_pending_return + ' pending', 'amber') : '0') + '</td>' +
              '<td class="tnum strong">' + cs.defective_received_from_centre + '</td>' +
              '</tr>';
          }).join('');

          var openReqs = reqs.filter(function (r) { return r.status === 'requested' || r.status === 'approved'; });
          var openReturns = challans.filter(function (c) { return c.type === 'return' && c.status === 'created'; });

          viewHtml =
            '<div class="card"><h3>Product Catalogue (' + products.length + ' Products)</h3>' +
            '<div class="table-wrap"><table><thead><tr><th>Code</th><th>Product Name</th><th>Ranges</th><th>Models</th><th>Status</th><th>Action</th></tr></thead><tbody>' +
            prodRows + '</tbody></table></div></div>' +
            '<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:10px">' +
            '<div><h3 style="margin:0">Already Created Serial Batches (' + batches.length + ')</h3>' +
            '<div class="sub">Direct overview of generated serial batches — click Open Model to inspect serials or Export Factory Excel.</div></div>' +
            '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
            '<button type="button" class="btn secondary small" id="inv-view-all-batches">View Full Batches &amp; Serials Tab</button>' +
            '<button type="button" class="btn small amber" id="inv-quick-batch">+ New Batch</button>' +
            '</div></div>' +
            renderAllBatchesTable(batches) +
            '</div>' +
            '<div class="card"><h3>Service Centre Spare-Part Sync (Good Given vs Damaged Accountability)</h3>' +
            '<div class="table-wrap"><table><thead><tr><th>Service Centre</th><th>Good Given to Centre</th><th>Good On Hand at Centre</th><th>Issued to Techs</th><th>Damaged w/ Tech</th><th>Damaged Pending Return</th><th>Damaged Received by Owner</th></tr></thead><tbody>' +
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
            '<div class="card" style="margin-bottom:0"><h3>Damaged Return Slips to Confirm (' + openReturns.length + ')</h3>' +
            (openReturns.length ? '<div class="table-wrap"><table><thead><tr><th>Return Slip</th><th>Centre</th><th>Part</th><th>Damaged Qty</th><th>Action</th></tr></thead><tbody>' +
              openReturns.map(function (ch) {
                return '<tr><td class="mono">' + esc(ch.challan_no) + '</td><td>' + esc(ch.centre_name) + '</td><td>' + esc(ch.part_name) + '</td><td class="tnum">' + ch.qty_defective + '</td>' +
                  '<td><button type="button" class="btn small" data-chc="' + ch.id + '">Confirm Damaged Receipt</button></td></tr>';
              }).join('') + '</tbody></table></div>' : '<div class="empty small">No pending return slips awaiting receipt.</div>') +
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
                  '<td style="display:flex;gap:6px;flex-wrap:wrap"><button type="button" class="btn small secondary" data-pick-range="' + r.id + '">Open Models</button>' +
                  '<button type="button" class="btn small" data-edit-r="' + r.id + '">Edit</button>' +
                  '<button type="button" class="btn ghost small" data-toggle-r="' + r.id + '" data-act="' + (r.active ? '0' : '1') + '">' + (r.active ? 'Disable' : 'Enable') + '</button></td></tr>';
              }).join('') + '</tbody></table></div>' : '<div class="empty small">No ranges created under this product yet. Click "+ Add Range" above.</div>') +
            '</div>' +
            '<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:10px">' +
            '<h3 style="margin:0">Predefined Customer Fault Problems (' + esc(selProd.name) + ')</h3>' +
            '<button type="button" class="btn small secondary" id="inv-add-prob">+ Add Problem</button></div>' +
            (prodProblems.length ? '<div class="table-wrap"><table><thead><tr><th>Fault Description</th><th>Status</th><th>Action</th></tr></thead><tbody>' +
              prodProblems.map(function (pr) {
                return '<tr><td><b>' + esc(pr.label) + '</b></td><td>' + statusBadge(pr.active ? 'active' : 'inactive') + '</td>' +
                  '<td style="display:flex;gap:6px;flex-wrap:wrap">' +
                  '<button type="button" class="btn small" data-edit-pr="' + pr.id + '">Edit</button>' +
                  '<button type="button" class="btn ghost small" data-toggle-pr="' + pr.id + '" data-act="' + (pr.active ? '0' : '1') + '">' + (pr.active ? 'Disable' : 'Enable') + '</button></td></tr>';
              }).join('') + '</tbody></table></div>' : '<div class="empty small">No predefined faults yet for this product.</div>') +
            '</div>';

        } else if (!selModel) {
          // LEVEL 3: MODELS UNDER SELECTED PRODUCT > RANGE
          var rangeModels = models.filter(function (m) { return m.range_id === selRange.id; });

          viewHtml =
            '<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:12px">' +
            '<div><h3 style="margin:0">Models in ' + esc(selProd.name) + ' &rsaquo; ' + esc(selRange.name) + ' (<span class="mono">' + esc(selRange.code) + '</span>)</h3>' +
            '<div class="sub">Each Model defines its own Warranty periods, quantity-only Spare Parts, and Serial Batches.</div></div>' +
            '<button type="button" class="btn small" id="lvl-add-model">+ Add Model in ' + esc(selRange.code) + '</button></div>' +
            (rangeModels.length ? '<div class="table-wrap"><table><thead><tr><th>Model Code</th><th>Model Name</th><th>Size / Colour</th><th>Warranty</th><th>Last Serial No.</th><th>Spare Parts</th><th>Batches</th><th>Finished Stock</th><th>Status</th><th>Action</th></tr></thead><tbody>' +
              rangeModels.map(function (m) {
                var wParts = [];
                if (m.warranty_months) wParts.push(m.warranty_months + 'm Std');
                if (m.motor_warranty_months) wParts.push(m.motor_warranty_months + 'm Motor');
                if (m.electrical_warranty_months) wParts.push(m.electrical_warranty_months + 'm Elec');
                var wDisplay = wParts.length ? wParts.join(' · ') : ((selProd.default_warranty_months || 24) + 'm Default');
                return '<tr><td class="mono strong">' + esc(m.code) + '</td>' +
                  '<td><button type="button" class="btn ghost small" data-pick-model="' + m.id + '" style="font-weight:700;color:var(--navy)">' + esc(m.name) + ' &rsaquo;</button></td>' +
                  '<td>' + esc((m.size || '—') + ' / ' + (m.colour || '—')) + '</td>' +
                  '<td class="small">' + esc(wDisplay) + '</td>' +
                  '<td class="mono tnum">' + String(m.last_seq || 0).padStart(6, '0') + '</td>' +
                  '<td class="tnum">' + (m.parts_count || 0) + '</td>' +
                  '<td class="tnum">' + (m.batches_count || 0) + '</td>' +
                  '<td class="tnum"><span class="small">On Hand: <b>' + (m.finished_good_qty || 0) + '</b><div class="sub">Sold: ' + (m.finished_sold_qty || 0) + ((m.finished_defective_qty || 0) > 0 ? (' · <span style="color:var(--amber)">Defective: ' + m.finished_defective_qty + '</span>') : '') + '</div></span></td>' +
                  '<td>' + statusBadge(m.active ? 'active' : 'inactive') + '</td>' +
                  '<td style="display:flex;gap:6px;flex-wrap:wrap"><button type="button" class="btn small secondary" data-pick-model="' + m.id + '">Spare Parts &amp; Batches</button>' +
                  '<button type="button" class="btn small" data-edit-m="' + m.id + '">Edit</button>' +
                  '<button type="button" class="btn ghost small" data-toggle-m="' + m.id + '" data-act="' + (m.active ? '0' : '1') + '">' + (m.active ? 'Disable' : 'Enable') + '</button></td></tr>';
              }).join('') + '</tbody></table></div>' : '<div class="empty small">No models in this range yet. Click "+ Add Model" to create one.</div>') +
            '</div>';

        } else {
          // LEVEL 4: MODEL SPARE PARTS (QUANTITY ONLY: GOOD & DAMAGED) + SERIAL BATCHES + FACTORY EXCEL EXPORT
          var modelParts = spareParts.filter(function (pt) { return pt.model_id === selModel.id; });
          var modelBatches = batches.filter(function (b) { return b.model_id === selModel.id; });
          var modelSerials = serials.filter(function (s) { return s.model_id === selModel.id; });
          var nextSeqNum = String((selModel.last_seq || 0) + 1).padStart(6, '0');

          viewHtml =
            '<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:12px">' +
            '<div><h3 style="margin:0">Spare Parts for ' + esc(selModel.name) + ' (<span class="mono">' + esc(selModel.code) + '</span>)</h3>' +
            '<div class="sub">Quantity-only per Model, per Centre (Good &amp; Damaged counts — no barcodes required).</div></div>' +
            '<button type="button" class="btn small" id="lvl-add-part">+ Spare Part</button></div>' +
            (modelParts.length ? '<div class="table-wrap"><table><thead><tr><th>Spare Part</th><th>Warehouse Good</th><th>Warehouse Damaged</th><th>Sent to Centres</th><th>Damaged Returned</th><th>Per-Centre Stock</th><th>Actions</th></tr></thead><tbody>' +
              modelParts.map(function (pt) {
                var cBadges = (pt.by_centre || []).filter(function (c) {
                  return c.good_qty > 0 || c.good_received > 0 || c.defective_qty > 0 || c.defective_returned_owner > 0;
                }).map(function (c) {
                  return '<div class="small">' + esc(c.centre_name.replace(' Service Centre', '')) + ': <b>' + c.good_qty + '</b> good' + (c.defective_qty > 0 ? ' · ' + c.defective_qty + ' damaged' : '') + '</div>';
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
                  '<button type="button" class="btn secondary small" data-restock-part="' + pt.id + '" data-pname="' + esc(pt.name) + '">+ Warehouse Good</button>' +
                  '<button type="button" class="btn ghost small" data-edit-part="' + pt.id + '">Edit</button>' +
                  '</div></td></tr>';
              }).join('') + '</tbody></table></div>' : '<div class="empty small">No spare parts created for this model yet. Click "+ Spare Part" to add one.</div>') +
            '</div>' +
            '<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:12px">' +
            '<div><h3 style="margin:0">Serial Batches &amp; Factory Excel Export (' + esc(selModel.code) + ')</h3>' +
            '<div class="sub">Serial numbers continue sequentially for the same model and manufacturing date (e.g. 000001–000500, then 000501+) and restart at <b class="mono">#000001</b> on a new date. Next today: <b class="mono">#' + nextSeqNum + '</b>.</div></div>' +
            '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
            '<button type="button" class="btn amber small" id="lvl-add-batch">+ Generate Batch</button>' +
            '<button type="button" class="btn secondary small" id="lvl-export-all">Export All Factory Excel</button>' +
            '</div></div>' +
            (modelBatches.length ? '<div class="table-wrap"><table><thead><tr><th>Batch No</th><th>Mfg Date</th><th>Serial Range</th><th>Total</th><th>Unused / Registered / Cancelled</th><th>Factory Excel</th></tr></thead><tbody>' +
              modelBatches.map(function (b) {
                return '<tr><td class="mono strong">' + esc(b.batch_no) + '</td><td>' + esc(b.mfg_date || '—') + '</td>' +
                  '<td class="mono">' + esc(b.serial_range || '—') + '</td><td class="tnum">' + b.total + '</td>' +
                  '<td class="tnum">' + b.active + ' / ' + b.registered + ' / ' + b.cancelled + '</td>' +
                  '<td><button type="button" class="btn ghost small" data-exp-batch="' + b.id + '">Export Factory Excel</button></td></tr>';
              }).join('') + '</tbody></table></div>' : '<div class="empty small">No serial batches generated for this model yet.</div>') +
            (modelSerials.length ? '<h4 class="mt">Latest Serials (' + modelSerials.length + ')</h4><div class="table-wrap"><table><thead><tr><th>Serial No</th><th>Batch</th><th>Status</th><th>Action</th></tr></thead><tbody>' +
              modelSerials.slice(0, 20).map(function (s) {
                return '<tr><td class="mono strong">' + esc(s.serial_no) + '</td><td class="mono">' + esc(s.batch_no) + '</td><td>' + statusBadge(s.status) + '</td>' +
                  '<td>' + (s.status === 'active' ? '<button type="button" class="btn danger small" data-cans="' + esc(s.serial_no) + '">Cancel</button>' : '—') + '</td></tr>';
              }).join('') + '</tbody></table></div>' : '') +
            '</div>';
        }

        var invGuide = renderFlowGuide('How Inventory, Serials & Warehouse Stock Connect', 'Changes here update Purchases, Sales, and Service Centre Stock automatically', [
          ['Catalog & Edit', 'Add or edit Products, Ranges, Models, and Spare Parts anytime. Changes reflect instantly in Purchase Bills, Sales Invoices, and Complaints.'],
          ['Serial Batches & Finished Stock', 'Purchase Bills with finished units can generate serial batches and add Finished Stock. Sales Invoices dispatch exact serial numbers to Dealers.'],
          ['Spare Part Warehouse Sync', 'Adding Warehouse Good stock or issuing parts to a Centre updates both Warehouse Good and Centre Good stock; Damaged Return Slips restore Warehouse Damaged stock.']
        ]);
        body.innerHTML = invGuide + crumbHtml + actionBarHtml + viewHtml;

        // Tab & Breadcrumb clicks
        body.querySelectorAll('[data-inv-tab]').forEach(function (b) {
          b.onclick = function () { STATE.invTab = b.dataset.invTab; load(); };
        });
        var viewBatchesBtn = body.querySelector('#inv-view-all-batches');
        if (viewBatchesBtn) viewBatchesBtn.onclick = function () { STATE.invTab = 'batches'; load(); };
        var btGo = body.querySelector('#bt-go');
        if (btGo) btGo.onclick = function () {
          STATE.invBatchSearch = (body.querySelector('#bt-q') || {}).value ? body.querySelector('#bt-q').value.trim() : '';
          STATE.invBatchProdId = (body.querySelector('#bt-p') || {}).value || '';
          load();
        };
        var btReset = body.querySelector('#bt-reset');
        if (btReset) btReset.onclick = function () { STATE.invBatchSearch = ''; STATE.invBatchProdId = ''; load(); };

        var bcRoot = body.querySelector('#bc-root');
        if (bcRoot) bcRoot.onclick = function () { STATE.invTab = 'catalog'; STATE.inv = { productId: null, rangeId: null, modelId: null }; load(); };
        var bcProd = body.querySelector('#bc-prod');
        if (bcProd) bcProd.onclick = function () { STATE.invTab = 'catalog'; STATE.inv.rangeId = null; STATE.inv.modelId = null; load(); };
        var bcRange = body.querySelector('#bc-range');
        if (bcRange) bcRange.onclick = function () { STATE.invTab = 'catalog'; STATE.inv.modelId = null; load(); };

        // Drill-down clicks
        body.querySelectorAll('[data-pick-prod]').forEach(function (b) {
          b.onclick = function () { STATE.invTab = 'catalog'; STATE.inv = { productId: Number(b.dataset.pickProd), rangeId: null, modelId: null }; load(); };
        });
        body.querySelectorAll('[data-pick-range]').forEach(function (b) {
          b.onclick = function () { STATE.invTab = 'catalog'; STATE.inv.rangeId = Number(b.dataset.pickRange); STATE.inv.modelId = null; load(); };
        });
        body.querySelectorAll('[data-pick-model]').forEach(function (b) {
          b.onclick = function () { STATE.invTab = 'catalog'; STATE.inv.modelId = Number(b.dataset.pickModel); load(); };
        });
        body.querySelectorAll('[data-pick-batch-model]').forEach(function (b) {
          b.onclick = function () {
            var mid = Number(b.dataset.pickBatchModel);
            var mod = models.find(function (x) { return x.id === mid; });
            if (mod) {
              STATE.invTab = 'catalog';
              STATE.inv = { productId: mod.product_id, rangeId: mod.range_id || null, modelId: mod.id };
              load();
            }
          };
        });

        // Toggles & Edits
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

        body.querySelectorAll('[data-edit-p]').forEach(function (b) {
          b.onclick = function () {
            var p = products.find(function (x) { return x.id === Number(b.dataset.editP); });
            if (!p) return;
            var m = openModal('Edit Product — ' + p.code,
              '<div class="form-row"><div class="field"><label for="ep-c">2-Letter Product Code *</label><input id="ep-c" maxlength="2" value="' + esc(p.code) + '" style="text-transform:uppercase"></div>' +
              '<div class="field"><label for="ep-n">Product Name *</label><input id="ep-n" value="' + esc(p.name) + '"></div></div>' +
              '<div class="callout" style="margin-top:0">Warranty durations (Standard, Motor &amp; Electrical) are configured individually on each <b>Model</b>.</div>' +
              '<div class="modal-actions"><button type="button" class="btn" id="ep-go">Save Changes</button></div>'
            );
            m.querySelector('#ep-go').onclick = async function () {
              try {
                await Api.put('/api/v1/products/' + p.id, {
                  code: m.querySelector('#ep-c').value.trim().toUpperCase(),
                  name: m.querySelector('#ep-n').value.trim()
                });
                toast('Product updated', 'success');
                closeModal(); load();
              } catch (e) { toast(e.message, 'error'); }
            };
          };
        });

        body.querySelectorAll('[data-edit-r]').forEach(function (b) {
          b.onclick = function () {
            var r = ranges.find(function (x) { return x.id === Number(b.dataset.editR); });
            if (!r) return;
            var m = openModal('Edit Range / Series — ' + r.code,
              '<div class="form-row"><div class="field"><label for="er-c">2-Letter Range Code *</label><input id="er-c" maxlength="2" value="' + esc(r.code) + '" style="text-transform:uppercase"></div>' +
              '<div class="field"><label for="er-n">Range Name *</label><input id="er-n" value="' + esc(r.name) + '"></div></div>' +
              '<div class="modal-actions"><button type="button" class="btn" id="er-go">Save Changes</button></div>'
            );
            m.querySelector('#er-go').onclick = async function () {
              try {
                await Api.put('/api/v1/ranges/' + r.id, {
                  code: m.querySelector('#er-c').value.trim().toUpperCase(),
                  name: m.querySelector('#er-n').value.trim()
                });
                toast('Range updated', 'success');
                closeModal(); load();
              } catch (e) { toast(e.message, 'error'); }
            };
          };
        });

        body.querySelectorAll('[data-edit-pr]').forEach(function (b) {
          b.onclick = function () {
            var pr = problems.find(function (x) { return x.id === Number(b.dataset.editPr); });
            if (!pr) return;
            var m = openModal('Edit Predefined Problem',
              '<div class="field"><label for="epr-l">Fault Description *</label><input id="epr-l" value="' + esc(pr.label) + '"></div>' +
              '<div class="modal-actions"><button type="button" class="btn" id="epr-go">Save Changes</button></div>'
            );
            m.querySelector('#epr-go').onclick = async function () {
              try {
                await Api.put('/api/v1/problems/' + pr.id, { label: m.querySelector('#epr-l').value.trim() });
                toast('Problem updated', 'success');
                closeModal(); load();
              } catch (e) { toast(e.message, 'error'); }
            };
          };
        });

        body.querySelectorAll('[data-edit-m]').forEach(function (b) {
          b.onclick = function () {
            var mod = models.find(function (x) { return x.id === Number(b.dataset.editM); });
            if (!mod) return;
            function rngOpts(pid, curRid) {
              return ranges.filter(function (r) { return r.product_id === pid; }).map(function (r) {
                return '<option value="' + r.id + '"' + (r.id === curRid ? ' selected' : '') + '>' + esc(r.name + ' (' + r.code + ')') + '</option>';
              }).join('');
            }
            var m = openModal('Edit Model — ' + mod.code,
              '<div class="form-row"><div class="field"><label for="em-p">Product *</label><select id="em-p">' +
              products.map(function (p) { return '<option value="' + p.id + '"' + (p.id === mod.product_id ? ' selected' : '') + '>' + esc(p.name + ' (' + p.code + ')') + '</option>'; }).join('') +
              '</select></div><div class="field"><label for="em-r">Range / Series *</label><select id="em-r">' + rngOpts(mod.product_id, mod.range_id) + '</select></div></div>' +
              '<div class="form-row"><div class="field"><label for="em-c">Model Code *</label><input id="em-c" value="' + esc(mod.code) + '" style="text-transform:uppercase"></div>' +
              '<div class="field"><label for="em-n">Model Name *</label><input id="em-n" value="' + esc(mod.name) + '"></div></div>' +
              '<div class="form-row"><div class="field"><label for="em-sz">Size</label><input id="em-sz" value="' + esc(mod.size || '') + '"></div>' +
              '<div class="field"><label for="em-cl">Colour</label><input id="em-cl" value="' + esc(mod.colour || '') + '"></div></div>' +
              '<div class="form-row cols-3">' +
              '<div class="field"><label for="em-wm">Standard Warranty (Months)</label><input id="em-wm" type="number" min="1" placeholder="e.g. 24" value="' + esc(mod.warranty_months || '') + '"></div>' +
              '<div class="field"><label for="em-mm">Motor Warranty (Months)</label><input id="em-mm" type="number" min="1" placeholder="e.g. 60" value="' + esc(mod.motor_warranty_months || '') + '"></div>' +
              '<div class="field"><label for="em-em">Electrical Warranty (Months)</label><input id="em-em" type="number" min="1" placeholder="e.g. 24" value="' + esc(mod.electrical_warranty_months || '') + '"></div>' +
              '</div>' +
              '<div class="modal-actions"><button type="button" class="btn" id="em-go">Save Changes</button></div>'
            );
            m.querySelector('#em-p').onchange = function () {
              m.querySelector('#em-r').innerHTML = rngOpts(Number(m.querySelector('#em-p').value), null);
            };
            m.querySelector('#em-go').onclick = async function () {
              try {
                var rid = m.querySelector('#em-r').value;
                var wm = m.querySelector('#em-wm').value.trim();
                var mm = m.querySelector('#em-mm').value.trim();
                var em = m.querySelector('#em-em').value.trim();
                var updated = await Api.put('/api/v1/models/' + mod.id, {
                  product_id: Number(m.querySelector('#em-p').value),
                  range_id: rid ? Number(rid) : null,
                  code: m.querySelector('#em-c').value.trim().toUpperCase(),
                  name: m.querySelector('#em-n').value.trim(),
                  size: m.querySelector('#em-sz').value.trim() || null,
                  colour: m.querySelector('#em-cl').value.trim() || null,
                  warranty_months: wm ? Number(wm) : null,
                  motor_warranty_months: mm ? Number(mm) : null,
                  electrical_warranty_months: em ? Number(em) : null
                });
                STATE.inv = { productId: updated.product_id, rangeId: updated.range_id || null, modelId: STATE.inv.modelId };
                toast('Model updated', 'success');
                closeModal(); load();
              } catch (e) { toast(e.message, 'error'); }
            };
          };
        });

        body.querySelectorAll('[data-edit-part]').forEach(function (b) {
          b.onclick = function () {
            var pt = spareParts.find(function (x) { return x.id === Number(b.dataset.editPart); });
            if (!pt) return;
            var modOpts = models.map(function (mObj) {
              return '<option value="' + mObj.id + '"' + (pt.model_id === mObj.id ? ' selected' : '') + '>' + esc((mObj.product_code || '') + ' / ' + (mObj.range_code || '') + ' — ' + mObj.name + ' (' + mObj.code + ')') + '</option>';
            }).join('');
            var m = openModal('Edit Spare Part — ' + pt.name,
              '<div class="field"><label for="ept-m">Model *</label><select id="ept-m">' + modOpts + '</select></div>' +
              '<div class="form-row"><div class="field"><label for="ept-n">Spare Part Name *</label><input id="ept-n" value="' + esc(pt.name) + '"></div>' +
              '<div class="field"><label for="ept-c">Part Code</label><input id="ept-c" value="' + esc(pt.code || '') + '" style="text-transform:uppercase"></div></div>' +
              '<div class="form-row"><div class="field"><label for="ept-g">Warehouse Good Qty</label><input id="ept-g" type="number" min="0" value="' + esc(pt.warehouse_good || 0) + '"></div>' +
              '<div class="field"><label for="ept-d">Warehouse Defective Qty</label><input id="ept-d" type="number" min="0" value="' + esc(pt.warehouse_defective || 0) + '"></div></div>' +
              '<div class="modal-actions"><button type="button" class="btn" id="ept-go">Save Changes</button></div>'
            );
            m.querySelector('#ept-go').onclick = async function () {
              try {
                await Api.put('/api/v1/inventory/parts/' + pt.id, {
                  model_id: Number(m.querySelector('#ept-m').value),
                  name: m.querySelector('#ept-n').value.trim(),
                  code: m.querySelector('#ept-c').value.trim().toUpperCase(),
                  warehouse_good: Number(m.querySelector('#ept-g').value || 0),
                  warehouse_defective: Number(m.querySelector('#ept-d').value || 0)
                });
                toast('Spare part updated', 'success');
                closeModal(); load();
              } catch (e) { toast(e.message, 'error'); }
            };
          };
        });

        // Inline Modal 1: + Product
        function openProductModal() {
          var m = openModal('Add New Product',
            '<div class="form-row"><div class="field"><label for="np-c">2-Letter Product Code *</label><input id="np-c" maxlength="2" placeholder="BL" style="text-transform:uppercase"></div>' +
            '<div class="field"><label for="np-n">Product Name *</label><input id="np-n" placeholder="Blender"></div></div>' +
            '<div class="callout" style="margin-top:0">Warranty durations (Standard, Motor &amp; Electrical) are configured per <b>Model</b> after creating the Product &amp; Range.</div>' +
            '<div class="modal-actions"><button type="button" class="btn" id="np-go">Save Product</button></div>'
          );
          m.querySelector('#np-go').onclick = async function () {
            try {
              var created = await Api.post('/api/v1/products', {
                code: m.querySelector('#np-c').value.trim().toUpperCase(),
                name: m.querySelector('#np-n').value.trim()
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
            '<div class="form-row cols-3">' +
            '<div class="field"><label for="nm-wm">Standard Warranty (Months)</label><input id="nm-wm" type="number" min="1" placeholder="e.g. 24"></div>' +
            '<div class="field"><label for="nm-mm">Motor Warranty (Months)</label><input id="nm-mm" type="number" min="1" placeholder="e.g. 60"></div>' +
            '<div class="field"><label for="nm-em">Electrical Warranty (Months)</label><input id="nm-em" type="number" min="1" placeholder="e.g. 24"></div>' +
            '</div>' +
            '<div class="modal-actions"><button type="button" class="btn" id="nm-go">Save Model</button></div>'
          );
          m.querySelector('#nm-p').onchange = function () {
            m.querySelector('#nm-r').innerHTML = rangeOptsFor(Number(m.querySelector('#nm-p').value));
          };
          m.querySelector('#nm-go').onclick = async function () {
            try {
              var wm = m.querySelector('#nm-wm').value.trim();
              var mm = m.querySelector('#nm-mm').value.trim();
              var em = m.querySelector('#nm-em').value.trim();
              var created = await Api.post('/api/v1/models', {
                product_id: Number(m.querySelector('#nm-p').value),
                range_id: Number(m.querySelector('#nm-r').value),
                code: m.querySelector('#nm-c').value.trim().toUpperCase(),
                name: m.querySelector('#nm-n').value.trim(),
                size: m.querySelector('#nm-sz').value.trim() || null,
                colour: m.querySelector('#nm-cl').value.trim() || null,
                warranty_months: wm ? Number(wm) : null,
                motor_warranty_months: mm ? Number(mm) : null,
                electrical_warranty_months: em ? Number(em) : null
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

        // Inline Modal 5: + Batch (Atomic Date-Scoped Serial Allocation)
        function openBatchModal() {
          function toYymmdd(iso) {
            var clean = String(iso || '').replace(/-/g, '');
            return clean.length >= 8 ? clean.slice(2, 8) : '';
          }
          function modelNextForDate(mod, isoDate) {
            if (!mod) return 1;
            var ymd = toYymmdd(isoDate);
            var seqs = Array.isArray(mod.sequences) ? mod.sequences : [];
            var found = seqs.find(function (s) { return s.series === mod.range_code && s.mfg_yymmdd === ymd; });
            return (found ? found.last_seq : 0) + 1;
          }
          var defaultDate = new Date().toISOString().slice(0, 10);
          var modOpts = models.map(function (m) {
            return '<option value="' + m.id + '"' + (selModel && m.id === selModel.id ? ' selected' : '') + '>' + esc(m.code + ' — ' + m.name + ' (' + (m.range_code || '') + ')') + '</option>';
          }).join('');
          var m = openModal('Generate Serial Number Batch',
            '<div class="field"><label>Model Variant *</label><select id="nb-m">' + modOpts + '</select></div>' +
            '<div class="form-row"><div class="field"><label>Quantity (1–10000) *</label><input id="nb-q" type="number" min="1" max="10000" value="50"></div>' +
            '<div class="field"><label>Manufacturing Date *</label><input id="nb-d" type="date" value="' + defaultDate + '"></div></div>' +
            '<div id="nb-seq-preview" class="callout" style="margin-top:0"></div>' +
            '<div class="modal-actions"><button type="button" class="btn amber" id="nb-go">Generate Serials</button></div>'
          );
          function refreshBatchPreview() {
            var mid = Number(m.querySelector('#nb-m').value);
            var modObj = models.find(function (x) { return x.id === mid; });
            var iso = m.querySelector('#nb-d').value;
            var qty = Math.max(1, Number(m.querySelector('#nb-q').value || 1));
            var start = modelNextForDate(modObj, iso);
            var end = start + qty - 1;
            var box = m.querySelector('#nb-seq-preview');
            if (box) {
              box.innerHTML = 'For <b>' + esc(modObj ? modObj.code : '') + '</b> on Mfg Date <b>' + esc(iso) + '</b> (<span class="mono">YYMMDD ' + esc(toYymmdd(iso)) + '</span>): allocates <b class="mono">#' + String(start).padStart(6, '0') + ' &ndash; #' + String(end).padStart(6, '0') + '</b>.';
            }
          }
          m.querySelector('#nb-m').onchange = refreshBatchPreview;
          m.querySelector('#nb-d').onchange = refreshBatchPreview;
          m.querySelector('#nb-q').oninput = refreshBatchPreview;
          refreshBatchPreview();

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

        var quickBatchBtn = body.querySelector('#inv-quick-batch');
        if (quickBatchBtn) quickBatchBtn.onclick = openBatchModal;
        var btAddBatchBtn = body.querySelector('#bt-add-batch');
        if (btAddBatchBtn) btAddBatchBtn.onclick = openBatchModal;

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
        if (!silent) showAlert(body, e.message || 'Unable to load unified inventory.', 'error');
      }
    }
    load(false);
    startPanelAutoRefresh('#/app/inventory', load, 5000);
  }

  // ---------- 11. WARRANTIES (VERIFICATION & OWNERSHIP TRANSFER) ----------
  async function renderWarranties() {
    var ws = currentWorkspace();
    var isOwner = ws.role === 'owner';
    renderStaffShell('#/app/warranties', 'Warranty Registrations & Verification', '<div class="loading"><div class="spinner"></div>Loading warranties…</div>',
      '<span class="badge green" title="Automatically refreshes every 5 seconds">Auto-Refresh: 5s</span>'
    );
    var body = document.getElementById('main-body');
    var curSearch = '';
    var curStatus = '';
    var curDateFrom = '';
    var curDateTo = '';

    async function load(silent) {
      try {
        var q = { page_size: 60 };
        if (curSearch) q.search = curSearch;
        if (curStatus) q.status = curStatus;
        if (curDateFrom) q.date_from = curDateFrom;
        if (curDateTo) q.date_to = curDateTo;
        var data = await Api.get('/api/v1/warranties', q);
        var items = Api.itemsOf(data).items;

        var toolbar = '<div class="card"><div class="toolbar">' +
          '<div class="field" style="min-width:190px;flex:1.4"><label for="w-q">Search</label><input id="w-q" type="text" value="' + esc(curSearch) + '" placeholder="Serial No, Customer, Mobile, Dealer"></div>' +
          '<div class="field" style="min-width:130px"><label for="w-st">Status</label><select id="w-st"><option value="">All Statuses</option>' +
          '<option value="active"' + (curStatus === 'active' ? ' selected' : '') + '>Active</option>' +
          '<option value="expired"' + (curStatus === 'expired' ? ' selected' : '') + '>Expired</option>' +
          '</select></div>' +
          '<div class="field" style="min-width:135px"><label for="w-df">Purchase From</label><input id="w-df" type="date" value="' + esc(curDateFrom) + '"></div>' +
          '<div class="field" style="min-width:135px"><label for="w-dt">Purchase To</label><input id="w-dt" type="date" value="' + esc(curDateTo) + '"></div>' +
          '<button type="button" class="btn small" id="w-go">Filter</button>' +
          '<button type="button" class="btn ghost small" id="w-reset">Reset</button>' +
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
              (isOwner ? '<button type="button" class="btn small" data-w-edit="' + w.id + '">Edit</button>' : '') +
              (isOwner && !w.manual_verified ? '<button type="button" class="btn small secondary" data-w-ver="' + w.id + '">Verify</button>' : '') +
              (isOwner ? '<button type="button" class="btn ghost small" data-w-tr="' + w.id + '">Transfer</button>' : '') +
              '</div></td></tr>';
          }).join('') + '</tbody></table></div>' : '<div class="card"><div class="empty">No warranties match your filters.</div></div>';

        var wGuide = renderFlowGuide('How Warranty Verification & Transfers Sync', 'Customer registrations check factory serial batches and stay synced across complaints & replacements.', [
          ['Factory Serial Check', 'Verifies serial code, model, and dealer dispatch record.'],
          ['Owner Approval & Edit', 'Owner reviews uploaded proofs, edits details if needed, and marks Verified.'],
          ['Ownership Transfer', 'If appliance is resold, transfer updates customer & complaint lookups.']
        ]);
        body.innerHTML = wGuide + toolbar + tbl;
        function applyFilters() {
          curSearch = body.querySelector('#w-q').value.trim();
          curStatus = body.querySelector('#w-st').value;
          curDateFrom = body.querySelector('#w-df').value;
          curDateTo = body.querySelector('#w-dt').value;
          load();
        }
        body.querySelector('#w-go').onclick = applyFilters;
        body.querySelector('#w-q').onkeydown = function (ev) { if (ev.key === 'Enter') applyFilters(); };
        body.querySelector('#w-reset').onclick = function () {
          curSearch = ''; curStatus = ''; curDateFrom = ''; curDateTo = '';
          load();
        };

        function openWarrantyEditModal(w) {
          var m = openModal('Edit Warranty Registration — ' + (w.serial_no || ''),
            '<div class="form-row"><div class="field"><label for="ew-cn">Customer Name *</label><input id="ew-cn" value="' + esc(w.customer_name || '') + '"></div>' +
            '<div class="field"><label for="ew-cm">Customer Mobile *</label><input id="ew-cm" type="tel" value="' + esc(w.customer_mobile || '') + '"></div></div>' +
            '<div class="form-row cols-3"><div class="field"><label for="ew-pd">Purchase Date *</label><input id="ew-pd" type="date" value="' + esc(w.purchase_date || '') + '"></div>' +
            '<div class="field"><label for="ew-inv">Customer Invoice No.</label><input id="ew-inv" value="' + esc(w.invoice_no || '') + '"></div>' +
            '<div class="field"><label for="ew-st">Warranty Status</label><select id="ew-st">' +
            '<option value="active"' + (w.status === 'active' ? ' selected' : '') + '>Active</option>' +
            '<option value="expired"' + (w.status === 'expired' ? ' selected' : '') + '>Expired</option>' +
            '<option value="void"' + (w.status === 'void' ? ' selected' : '') + '>Void</option>' +
            '</select></div></div>' +
            '<div class="form-row"><div class="field"><label for="ew-dn">Dealer / Shop Name</label><input id="ew-dn" value="' + esc(w.dealer_name || '') + '"></div>' +
            '<div class="field"><label for="ew-dc">Dealer City / Location</label><input id="ew-dc" value="' + esc(w.dealer_city || '') + '"></div></div>' +
            '<div class="form-row"><div class="field"><label for="ew-pin">Customer PIN Code</label><input id="ew-pin" maxlength="6" value="' + esc(w.pin_code || '') + '"></div>' +
            '<div class="field"><label for="ew-city">Customer City / Village</label><input id="ew-city" value="' + esc(w.city || '') + '"></div></div>' +
            '<div class="form-row cols-3"><div class="field"><label for="ew-tal">Taluka</label><input id="ew-tal" value="' + esc(w.taluka || '') + '"></div>' +
            '<div class="field"><label for="ew-dist">District</label><input id="ew-dist" value="' + esc(w.district || '') + '"></div>' +
            '<div class="field"><label for="ew-state">State</label><input id="ew-state" value="' + esc(w.state || '') + '"></div></div>' +
            '<div class="small muted mb" id="ew-pin-note"></div>' +
            '<div class="modal-actions"><button type="button" class="btn secondary" id="ew-cancel">Cancel</button><button type="button" class="btn" id="ew-save">Save Warranty Changes</button></div>',
            true
          );
          bindPinAutofill(m.querySelector('#ew-pin'), {
            city: m.querySelector('#ew-city'),
            taluka: m.querySelector('#ew-tal'),
            district: m.querySelector('#ew-dist'),
            state: m.querySelector('#ew-state')
          }, m.querySelector('#ew-pin-note'));
          m.querySelector('#ew-cancel').onclick = closeModal;
          m.querySelector('#ew-save').onclick = async function () {
            try {
              await Api.put('/api/v1/warranties/' + w.id, {
                customer_name: m.querySelector('#ew-cn').value.trim(),
                customer_mobile: m.querySelector('#ew-cm').value.trim(),
                purchase_date: m.querySelector('#ew-pd').value,
                invoice_no: m.querySelector('#ew-inv').value.trim() || null,
                status: m.querySelector('#ew-st').value,
                dealer_name: m.querySelector('#ew-dn').value.trim(),
                dealer_city: m.querySelector('#ew-dc').value.trim(),
                pin_code: m.querySelector('#ew-pin').value.trim() || null,
                city: m.querySelector('#ew-city').value.trim() || null,
                taluka: m.querySelector('#ew-tal').value.trim() || null,
                district: m.querySelector('#ew-dist').value.trim() || null,
                state: m.querySelector('#ew-state').value.trim() || null
              });
              toast('Warranty registration updated', 'success');
              closeModal();
              load();
            } catch (e) { toast(e.message, 'error'); }
          };
        }

        body.querySelectorAll('[data-w-edit]').forEach(function (b) {
          b.onclick = function () {
            var w = items.find(function (x) { return String(x.id) === String(b.dataset.wEdit); });
            if (w) openWarrantyEditModal(w);
          };
        });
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
            var dm = openModal('Warranty Details — ' + (w.serial_no || ''),
              (isOwner ? '<div style="display:flex;justify-content:flex-end;margin-bottom:8px"><button type="button" class="btn small" id="wd-edit-btn">Edit Warranty Details</button></div>' : '') +
              '<dl class="kv">' +
              '<dt>Serial No</dt><dd><b class="mono">' + esc(w.serial_no) + '</b> ' + statusBadge(w.status) + '</dd>' +
              '<dt>Product / Model</dt><dd>' + esc((w.product_name || '—') + ' — ' + (w.model_name || '—')) + '</dd>' +
              '<dt>Customer</dt><dd>' + esc(w.customer_name || '—') + ' · ' + esc(w.customer_mobile || '—') + '</dd>' +
              '<dt>Dealer &amp; Invoice</dt><dd>' + esc((w.dealer_name || '—') + (w.dealer_city ? ' (' + w.dealer_city + ')' : '')) + ' · Customer Inv ' + esc(w.invoice_no || '—') + '</dd>' +
              (w.sales_invoice_no ? '<dt>Factory Dispatch</dt><dd>Dispatched to <b>' + esc(w.dispatched_dealer_name || w.dealer_name || 'Dealer') + '</b> · Sales Inv <b class="mono">' + esc(w.sales_invoice_no) + '</b></dd>' : '') +
              '<dt>Warranty Dates</dt><dd>Purchased ' + esc(w.purchase_date || '—') + ' · Expires <b>' + esc(w.expiry_date || '—') + '</b>' +
              (w.motor_expiry_date ? ' (Motor: ' + esc(w.motor_expiry_date) + ')' : '') +
              (w.electrical_expiry_date ? ' (Elec: ' + esc(w.electrical_expiry_date) + ')' : '') + '</dd>' +
              '<dt>Verification</dt><dd>' + (w.manual_verified ? badge('Verified by ' + (w.manual_verified_by || 'Owner'), 'green') : badge('Pending Owner Review', 'amber')) + '</dd>' +
              '<dt>Uploaded Proofs</dt><dd>' +
              renderMediaPreview(w.photo_product_url, 'Product') + ' ' +
              renderMediaPreview(w.photo_serial_url, 'Serial Plate') + ' ' +
              renderMediaPreview(w.photo_card_url, 'Invoice / Card') +
              '</dd>' +
              '</dl><h4 class="mt">Ownership Transfer History</h4>' + th,
              true
            );
            var edBtn = dm.querySelector('#wd-edit-btn');
            if (edBtn) edBtn.onclick = function () { openWarrantyEditModal(w); };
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
        if (!silent) showAlert(body, e.message || 'Unable to load warranties.', 'error');
      }
    }
    load(false);
    startPanelAutoRefresh('#/app/warranties', load, 5000);
  }

  // ---------- 12. REPLACEMENTS (APPROVAL & NEW SERIAL ISSUANCE) ----------
  async function renderReplacements() {
    clearReplacementPoll();
    var ws = currentWorkspace();
    var isOwner = ws.role === 'owner';
    renderStaffShell('#/app/replacements', 'Unit Replacement Requests', '<div class="loading"><div class="spinner"></div>Loading replacement requests…</div>',
      '<span class="badge green" id="rep-live-badge" title="Automatically refreshes every 5 seconds">Auto-Refresh: 5s</span>' +
      (ws.role === 'centre_admin' ? '<button type="button" class="btn small" id="rep-new">+ Request Replacement</button>' : '')
    );
    var body = document.getElementById('main-body');
    var curStatus = '';

    async function load(silent) {
      try {
        var q = {};
        if (curStatus) q.status = curStatus;
        var data = await Api.get('/api/v1/replacements', q);
        if (location.hash.indexOf('#/app/replacements') !== 0) { clearReplacementPoll(); return; }
        var items = Api.itemsOf(data).items;

        var flowGuide = renderFlowGuide('How Unit Replacement Requests Connect Everything', 'Refreshes every 5 seconds so Service Centres and Owner see decisions right away without refreshing the page.', [
          ['Requested (Step 3)', 'Centre uploads fault reason & photos for a unit that cannot be repaired.'],
          ['Owner Approves', 'Owner approves & issues a new serial number inheriting remaining warranty.'],
          ['Auto-Moves Complaint', 'Complaint moves to Step 5 (Close Job) with zero spare parts deducted.']
        ]);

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
              '<td><div>' + esc(r.reason || '—') + '</div>' + (r.inspection ? '<div class="sub">' + esc(r.inspection) + '</div>' : '') + (r.photos && r.photos.length ? '<div style="margin-top:4px">' + r.photos.map(function (u, idx) { return renderMediaPreview(u, 'Photo ' + (idx + 1)); }).join('') + '</div>' : '') + '</td>' +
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
        if (!silent) showAlert(body, e.message || 'Unable to load replacement requests.', 'error');
      }
    }

    startPanelAutoRefresh('#/app/replacements', load, 5000);

    var reqNewBtn = document.getElementById('rep-new');
    if (reqNewBtn) reqNewBtn.onclick = async function () {
      try {
        var comps = Api.itemsOf(await Api.get('/api/v1/centre/complaints', { page_size: 200 })).items
          .filter(function (c) { return c.status !== 'closed' && c.status !== 'cancelled' && c.serial_no; });
        if (!comps.length) { toast('No open branch complaints with serial numbers available.', 'error'); return; }
        var m = openModal('Request Unit Replacement',
          '<div class="field"><label for="nr-c">Open Branch Complaint *</label><select id="nr-c">' +
          comps.map(function (c) { return '<option value="' + c.id + '" data-sn="' + esc(c.serial_no) + '">' + esc(c.complaint_no + ' — ' + c.serial_no + ' (' + c.customer_name + ')') + '</option>'; }).join('') +
          '</select></div>' +
          '<div class="field"><label for="nr-sn">Old Serial Number *</label><input id="nr-sn" class="mono" value="' + esc(comps[0].serial_no) + '" readonly></div>' +
          '<div class="field"><label for="nr-rs">Failure Reason *</label><input id="nr-rs" placeholder="e.g. Burnt stator coil unrepairable under warranty"></div>' +
          '<div class="field"><label for="nr-in">Technician Inspection Note</label><input id="nr-in" placeholder="Verified physical seal intact"></div>' +
          '<div class="field"><label for="nr-ph">Unit / Defect Photos (Optional)</label><input id="nr-ph" type="file" accept="image/*" multiple></div>' +
          '<div class="modal-actions"><button type="button" class="btn" id="nr-go">Submit Replacement Request</button></div>'
        );
        m.querySelector('#nr-c').onchange = function () {
          var opt = m.querySelector('#nr-c').selectedOptions[0];
          if (opt) m.querySelector('#nr-sn').value = opt.dataset.sn || '';
        };
        m.querySelector('#nr-go').onclick = async function () {
          try {
            var cIdVal = Number(m.querySelector('#nr-c').value);
            var oldSnVal = m.querySelector('#nr-sn').value;
            var reasonVal = m.querySelector('#nr-rs').value.trim();
            var inspVal = m.querySelector('#nr-in').value.trim();
            var filesEl = m.querySelector('#nr-ph');
            if (filesEl && filesEl.files && filesEl.files.length) {
              var fd = new FormData();
              fd.append('complaint_id', String(cIdVal));
              fd.append('old_serial_no', String(oldSnVal || ''));
              fd.append('reason', reasonVal);
              fd.append('inspection', inspVal);
              for (var i = 0; i < filesEl.files.length; i++) fd.append('photos', filesEl.files[i]);
              await Api.post('/api/v1/centre/replacements', fd);
            } else {
              await Api.post('/api/v1/centre/replacements', {
                complaint_id: cIdVal,
                old_serial_no: oldSnVal,
                reason: reasonVal,
                inspection: inspVal
              });
            }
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
    renderStaffShell('#/app/stock', 'Centre Spare Parts & Returns', '<div class="loading"><div class="spinner"></div>Loading centre stock ledger…</div>',
      '<span class="badge green" title="Automatically refreshes every 5 seconds">Auto-Refresh: 5s</span>'
    );
    var body = document.getElementById('main-body');

    async function load(silent) {
      try {
      var [partsRes, reqRes, chRes, techsRes, dashRes] = await Promise.all([
        Api.get('/api/v1/stock/parts'),
        Api.get('/api/v1/stock/requests'),
        Api.get('/api/v1/stock/challans'),
        Api.get('/api/v1/centre/technicians').catch(function () { return { items: [] }; }),
        Api.get('/api/v1/centre/dashboard').catch(function () { return {}; })
      ]);
      var parts = Api.itemsOf(partsRes).items;
      var reqs = Api.itemsOf(reqRes).items;
      var challans = Api.itemsOf(chRes).items;
      var techs = Api.itemsOf(techsRes).items.filter(function (t) { return !t.is_blocked; });
      var techAllocs = (dashRes && dashRes.tech_allocations) ? dashRes.tech_allocations : [];

      var stockGuide = renderFlowGuide('How Centre Spare Stock & Damaged Returns Sync', 'Good parts come from Owner Warehouse or Sales Bills; damaged parts go back to Owner to reduce Centre Damaged Stock Value.', [
        ['Receive Good Parts', 'Confirm Owner dispatches to add them into your Centre Good Stock.'],
        ['Use on Repairs / Techs', 'Using a good part subtracts Good Stock and adds 1 Damaged Part.'],
        ['Return Damaged to Owner', 'Send damaged parts back to Owner Warehouse to clear Centre Balance deductions.']
      ]);

      var tabs = '<div class="tabs">' +
        '<button type="button" data-st="centre" class="' + (STATE.stockTab === 'centre' ? 'active' : '') + '">Centre Stock &amp; Flow</button>' +
        '<button type="button" data-st="requests" class="' + (STATE.stockTab === 'requests' ? 'active' : '') + '">My Stock Requests (' + reqs.length + ')</button>' +
        '<button type="button" data-st="challans" class="' + (STATE.stockTab === 'challans' ? 'active' : '') + '">Return &amp; Transfer Slips (' + challans.length + ')</button>' +
        '</div>';

      var panel = '';
      if (STATE.stockTab === 'centre') {
        var cid = ws.centre_id || 1;
        var cs = Api.itemsOf(await Api.get('/api/v1/stock/centre/' + cid)).items;
        panel =
          '<div class="toolbar">' +
          '<button type="button" class="btn small" id="cs-req">+ Request Good Stock</button>' +
          '<button type="button" class="btn small amber" id="cs-ret-owner">Return Stock to Owner</button>' +
          '</div>' +
          '<div class="table-wrap"><table><thead><tr><th>Model</th><th>Spare Part</th><th>Good Received</th><th>Good On Hand</th><th>Issued to Tech</th><th>Damaged &rarr; Owner</th><th>Returned to Owner</th><th>Actions</th></tr></thead><tbody>' +
          cs.map(function (s) {
            return '<tr><td>' + esc(s.model_name || '—') + '</td><td><b>' + esc(s.part_name) + '</b></td>' +
              '<td class="tnum">' + (s.good_received || 0) + '</td><td class="tnum strong">' + s.good_qty + '</td>' +
              '<td class="tnum">' + (s.good_issued_tech || 0) + '</td>' +
              '<td class="tnum">' + (s.defective_qty > 0 ? badge(s.defective_qty + ' damaged', 'amber') : '0') + '</td>' +
              '<td class="tnum">' + (s.defective_returned_owner || 0) + '</td>' +
              '<td style="display:flex;gap:5px;flex-wrap:wrap">' +
              (s.defective_qty > 0 ? '<button type="button" class="btn small amber" data-cs-ret="' + s.part_id + '" data-dq="' + s.defective_qty + '">Return to Owner</button>' : '<span class="small muted">—</span>') +
              '</td></tr>';
          }).join('') + '</tbody></table></div>' +
          (techAllocs.length ? '<div class="card mt"><h3 style="margin-bottom:8px">Technician Held Stock &amp; Damaged Parts Pending Collection</h3>' +
            '<div class="table-wrap"><table><thead><tr><th>Technician</th><th>Spare Part</th><th>Good Held</th><th>Damaged to Collect</th><th>Damaged Handed Back</th><th>Action</th></tr></thead><tbody>' +
            techAllocs.map(function (a) {
              var pendDef = Number(a.defective_qty || 0);
              return '<tr><td><b>' + esc(a.technician_name) + '</b></td><td>' + esc(a.part_name) + '</td>' +
                '<td class="tnum strong">' + (a.good_qty || 0) + '</td>' +
                '<td class="tnum">' + (pendDef > 0 ? badge(pendDef + ' pending', 'amber') : '0') + '</td>' +
                '<td class="tnum">' + (a.defective_handed_back || 0) + '</td>' +
                '<td>' + ((pendDef > 0 || (a.good_qty || 0) > 0)
                  ? '<button type="button" class="btn small amber" data-cs-collect-tid="' + a.technician_id + '" data-cs-collect-pid="' + a.part_id + '" data-cs-collect-pn="' + esc(a.part_name) + '" data-cs-collect-tn="' + esc(a.technician_name) + '" data-cs-collect-max="' + (pendDef > 0 ? pendDef : (a.good_qty || 1)) + '">Collect Damaged</button>'
                  : '<span class="small muted">Settled</span>') + '</td></tr>';
            }).join('') + '</tbody></table></div></div>' : '');
      } else if (STATE.stockTab === 'requests') {
        panel = '<div class="table-wrap"><table><thead><tr><th>Spare Part</th><th>Qty</th><th>Status</th><th>Requested By</th><th>Action</th></tr></thead><tbody>' +
          reqs.map(function (r) {
            var act = r.status === 'dispatched' ? '<button type="button" class="btn small" data-src="' + r.id + '" data-q="' + r.qty + '">Confirm Receipt</button>' : '—';
            return '<tr><td><b>' + esc(r.part_name) + '</b></td><td class="tnum">' + r.qty + '</td><td>' + statusBadge(r.status) + '</td><td>' + esc(r.created_by) + '</td><td>' + act + '</td></tr>';
          }).join('') + '</tbody></table></div>';
      } else {
        panel = '<div class="table-wrap"><table><thead><tr><th>Slip No</th><th>Type</th><th>Spare Part</th><th>Good / Damaged</th><th>Status</th></tr></thead><tbody>' +
          challans.map(function (c) {
            return '<tr><td class="mono strong">' + esc(c.challan_no) + '</td><td>' + badge(c.type, c.type === 'return' ? 'amber' : 'navy') + '</td>' +
              '<td>' + esc(c.part_name) + '</td><td class="tnum">' + c.qty_good + ' / ' + c.qty_defective + '</td><td>' + statusBadge(c.status) + '</td></tr>';
          }).join('') + '</tbody></table></div>';
      }

      body.innerHTML = stockGuide + tabs + panel;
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

      function openReturnOwnerDialog(defaultPartId, maxDef) {
        var csByPart = {};
        (cs || []).forEach(function (row) { csByPart[Number(row.part_id)] = row; });
        var m = openModal('Return Spare Part to Owner',
          '<div class="field"><label for="ro-p">Spare Part *</label><select id="ro-p">' + parts.map(function (p) {
            var st = csByPart[Number(p.id)];
            var qtyTxt = st ? (' (Good: ' + (st.good_qty || 0) + ' | Def: ' + (st.defective_qty || 0) + ')') : '';
            return '<option value="' + p.id + '"' + (defaultPartId && Number(defaultPartId) === Number(p.id) ? ' selected' : '') + '>' + esc((p.model_name ? p.model_name + ' — ' : '') + p.name + qtyTxt) + '</option>';
          }).join('') + '</select></div>' +
          '<div class="field"><label for="ro-cond">Stock Condition *</label><select id="ro-cond" required>' +
          '<option value="" selected>-- Select Stock Condition --</option>' +
          '<option value="defective">Defective / Damaged Stock</option>' +
          '<option value="good">Good / Unused Stock (Return Challan)</option>' +
          '</select></div>' +
          '<div class="field"><label for="ro-q">Quantity to Return *</label><input id="ro-q" type="number" min="1" value="' + (maxDef || 1) + '"></div>' +
          '<div class="small muted mb" id="ro-hint">Please select whether you are returning Good or Defective stock.</div>' +
          '<div class="modal-actions"><button type="button" class="btn" id="ro-go">Submit Return to Owner</button></div>'
        );
        var condEl = m.querySelector('#ro-cond');
        var hintEl = m.querySelector('#ro-hint');
        var goBtn = m.querySelector('#ro-go');
        condEl.onchange = function () {
          if (condEl.value === 'good') {
            hintEl.textContent = 'Good / unused returns create a Return Challan (in-transit) for Owner approval into Good warehouse stock.';
            goBtn.className = 'btn';
            goBtn.textContent = 'Create Good Stock Return Challan';
          } else if (condEl.value === 'defective') {
            hintEl.textContent = 'Defective returns sync directly into Owner Defective warehouse stock.';
            goBtn.className = 'btn amber';
            goBtn.textContent = 'Return Defective to Owner';
          } else {
            hintEl.textContent = 'Please select whether you are returning Good or Defective stock.';
            goBtn.className = 'btn';
            goBtn.textContent = 'Submit Return to Owner';
          }
        };
        goBtn.onclick = async function () {
          var partId = Number(m.querySelector('#ro-p').value);
          var qty = Number(m.querySelector('#ro-q').value);
          var cond = condEl.value;
          if (cond !== 'good' && cond !== 'defective') {
            toast('Please select Stock Condition (Good or Defective)', 'error');
            condEl.focus();
            return;
          }
          try {
            if (cond === 'good') {
              await Api.post('/api/v1/centre/stock/return', { part_id: partId, qty_good: qty, qty_defective: 0 });
              toast('Good stock return challan sent to Owner for receipt', 'success');
            } else {
              await Api.post('/api/v1/centre/parts/return-owner', { part_id: partId, qty: qty });
              toast('Defective part returned and synced with Owner', 'success');
            }
            closeModal(); load();
          } catch (e) { toast(e.message, 'error'); }
        };
      }

      var csRet = body.querySelector('#cs-ret-owner');
      if (csRet) csRet.onclick = function () { openReturnOwnerDialog(); };
      body.querySelectorAll('[data-cs-ret]').forEach(function (b) { b.onclick = function () { openReturnOwnerDialog(b.dataset.csRet, b.dataset.dq); }; });

      body.querySelectorAll('[data-cs-collect-tid]').forEach(function (b) {
        b.onclick = function () {
          var m = openModal('Collect Defective Part from ' + b.dataset.csCollectTn,
            '<div class="callout" style="margin-top:0">Spare Part: <b>' + esc(b.dataset.csCollectPn) + '</b></div>' +
            '<div class="field"><label for="cdc-q">Defective Qty Collected *</label><input id="cdc-q" type="number" min="1" max="' + esc(b.dataset.csCollectMax) + '" value="' + esc(b.dataset.csCollectMax) + '"></div>' +
            '<div class="modal-actions"><button type="button" class="btn amber" id="cdc-go">Confirm Defective Received at Centre</button></div>'
          );
          m.querySelector('#cdc-go').onclick = async function () {
            try {
              await Api.post('/api/v1/centre/parts/receive-defective-tech', {
                technician_id: Number(b.dataset.csCollectTid),
                part_id: Number(b.dataset.csCollectPid),
                qty: Number(m.querySelector('#cdc-q').value)
              });
              toast('Defective spare received into Centre stock — ready to return to Owner', 'success');
              closeModal();
              load();
            } catch (e) { toast(e.message, 'error'); }
          };
        };
      });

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
      } catch (e) {
        if (!silent) showAlert(body, e.message || 'Unable to load centre stock.', 'error');
      }
    }
    load(false);
    startPanelAutoRefresh('#/app/stock', load, 5000);
  }

  // ---------- 14. CENTRES, PER-CENTRE PINS, CREDENTIALS & DEALERS ----------
  async function renderCentres() {
    renderStaffShell('#/app/centres', 'Centres, PINs & Dealers', '<div class="loading"><div class="spinner"></div>Loading network…</div>');
    var body = document.getElementById('main-body');

    function openAddPinModal(centre, centres, onDone) {
      var m = openModal('Add Serviceable PIN(s) — ' + centre.name,
        '<div class="field"><label for="cp-pins">PIN Code(s) * (6-digit, comma or space separated)</label><input id="cp-pins" type="text" placeholder="e.g. 413001, 413002"></div>' +
        '<div class="mb" id="cp-pins-note"></div>' +
        '<div class="field"><label for="cp-band">Distance Band &amp; Target Time / Visit Fee *</label><select id="cp-band">' +
        '<option value="local">Local (48h Target · Rs.180 fee)</option>' +
        '<option value="outside">Outside (72h Target · Rs.300 fee)</option>' +
        '<option value="far">Far (72h Target · Rs.300 fee)</option>' +
        '</select></div>' +
        '<label class="checkbox-row field"><input id="cp-move" type="checkbox"> <span>Move PIN(s) to <b>' + esc(centre.name) + '</b> if already assigned to another centre (syncs open complaints automatically)</span></label>' +
        '<div class="modal-actions"><button type="button" class="btn" id="cp-go">Save PIN(s) &amp; Sync Queue</button></div>'
      );
      bindMultiPinPreview(m.querySelector('#cp-pins'), m.querySelector('#cp-pins-note'));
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
      var m = openModal('Assign Centre Manager / Field Tech — ' + centreName,
        '<div class="form-row"><div class="field"><label>Full Name *</label><input id="cc-n" placeholder="e.g. Branch Manager"></div><div class="field"><label>User ID (Optional)</label><input id="cc-uc" placeholder="Auto-generated if blank"></div></div>' +
        '<div class="form-row"><div class="field"><label>Email ID *</label><input id="cc-e" type="email"></div><div class="field"><label>Mobile *</label><input id="cc-m" type="tel"></div></div>' +
        buildMobileOtpHtml('cc', 'Staff Mobile Verification (SMS OTP)') +
        '<div class="form-row"><div class="field"><label>Role *</label><select id="cc-r"><option value="centre_admin">Service Centre Manager (Portal Login)</option><option value="technician">Branch Technician (Field Roster Only)</option></select></div>' +
        '<div class="field"><label>Password (min 6 chars) *</label><input id="cc-pw" type="password"></div></div>' +
        '<div class="modal-actions"><button type="button" class="btn" id="cc-go">Save &amp; Assign to Centre</button></div>'
      );
      var ccOtp = bindPublicMobileOtp('cc', 'cc-m', 'staff', { staff: true, optionalWhenEmpty: true });
      m.querySelector('#cc-go').onclick = async function () {
        if (ccOtp.isBlocked()) return;
        try {
          var created = await Api.post('/api/v1/users', {
            name: m.querySelector('#cc-n').value,
            user_code: m.querySelector('#cc-uc').value.trim() || undefined,
            email: m.querySelector('#cc-e').value,
            mobile: m.querySelector('#cc-m').value,
            mobile_otp_token: ccOtp.getToken() || undefined,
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

      function openEditCentreModal(ce) {
        var m = openModal('Edit Service Centre — ' + ce.name,
          '<div class="form-row"><div class="field"><label for="ec-n">Centre Name *</label><input id="ec-n" value="' + esc(ce.name || '') + '"></div>' +
          '<div class="field"><label for="ec-p">Centre PIN Code</label><input id="ec-p" maxlength="6" value="' + esc(ce.pin_code || '') + '"></div></div>' +
          '<div class="form-row cols-4" style="grid-template-columns:repeat(4,1fr)"><div class="field"><label for="ec-c">City *</label><input id="ec-c" value="' + esc(ce.city || '') + '"></div>' +
          '<div class="field"><label for="ec-tal">Taluka</label><input id="ec-tal" value="' + esc(ce.taluka || '') + '"></div>' +
          '<div class="field"><label for="ec-d">District</label><input id="ec-d" value="' + esc(ce.district || '') + '"></div>' +
          '<div class="field"><label for="ec-st">State</label><input id="ec-st" value="' + esc(ce.state || 'Maharashtra') + '"></div></div>' +
          '<div class="small muted mb" id="ec-pin-note"></div>' +
          '<div class="form-row"><div class="field"><label for="ec-m">Mobile</label><input id="ec-m" value="' + esc(ce.mobile || '') + '"></div>' +
          '<div class="field"><label for="ec-e">Email</label><input id="ec-e" type="email" value="' + esc(ce.email || '') + '"></div></div>' +
          '<div class="field"><label for="ec-addr">Address</label><input id="ec-addr" value="' + esc(ce.address || '') + '"></div>' +
          '<div class="modal-actions"><button type="button" class="btn secondary" id="ec-cancel">Cancel</button><button type="button" class="btn" id="ec-go">Save Centre Changes</button></div>'
        );
        bindPinAutofill(m.querySelector('#ec-p'), {
          city: m.querySelector('#ec-c'),
          taluka: m.querySelector('#ec-tal'),
          district: m.querySelector('#ec-d'),
          state: m.querySelector('#ec-st')
        }, m.querySelector('#ec-pin-note'));
        m.querySelector('#ec-cancel').onclick = closeModal;
        m.querySelector('#ec-go').onclick = async function () {
          try {
            var nm = m.querySelector('#ec-n').value.trim();
            if (!nm) { toast('Centre name is required', 'error'); return; }
            await Api.put('/api/v1/centres/' + ce.id, {
              name: nm,
              pin_code: m.querySelector('#ec-p').value.trim() || null,
              city: m.querySelector('#ec-c').value.trim() || null,
              taluka: m.querySelector('#ec-tal').value.trim() || null,
              district: m.querySelector('#ec-d').value.trim() || null,
              state: m.querySelector('#ec-st').value.trim() || 'Maharashtra',
              mobile: m.querySelector('#ec-m').value.trim() || null,
              email: m.querySelector('#ec-e').value.trim() || null,
              address: m.querySelector('#ec-addr').value.trim() || null
            });
            toast('Service Centre updated', 'success');
            closeModal();
            load();
          } catch (e) { toast(e.message, 'error'); }
        };
      }

      function openEditDealerModal(d) {
        var m = openModal('Edit Dealer — ' + d.name,
          '<div class="form-row"><div class="field"><label for="ed-n">Dealer Name *</label><input id="ed-n" value="' + esc(d.name || '') + '"></div>' +
          '<div class="field"><label for="ed-sh">Shop Name</label><input id="ed-sh" value="' + esc(d.shop_name || '') + '"></div></div>' +
          '<div class="form-row"><div class="field"><label for="ed-p">PIN Code</label><input id="ed-p" maxlength="6" value="' + esc(d.pin_code || '') + '"></div>' +
          '<div class="field"><label for="ed-m">Mobile</label><input id="ed-m" value="' + esc(d.mobile || '') + '"></div></div>' +
          '<div class="form-row cols-4" style="grid-template-columns:repeat(4,1fr)"><div class="field"><label for="ed-c">City</label><input id="ed-c" value="' + esc(d.city || '') + '"></div>' +
          '<div class="field"><label for="ed-tal">Taluka</label><input id="ed-tal" value="' + esc(d.taluka || '') + '"></div>' +
          '<div class="field"><label for="ed-d">District</label><input id="ed-d" value="' + esc(d.district || '') + '"></div>' +
          '<div class="field"><label for="ed-st">State</label><input id="ed-st" value="' + esc(d.state || '') + '"></div></div>' +
          '<div class="small muted mb" id="ed-pin-note"></div>' +
          '<div class="field"><label for="ed-addr">Address</label><input id="ed-addr" value="' + esc(d.address || '') + '"></div>' +
          '<div class="modal-actions"><button type="button" class="btn secondary" id="ed-cancel">Cancel</button><button type="button" class="btn" id="ed-go">Save Dealer Changes</button></div>'
        );
        bindPinAutofill(m.querySelector('#ed-p'), {
          city: m.querySelector('#ed-c'),
          taluka: m.querySelector('#ed-tal'),
          district: m.querySelector('#ed-d'),
          state: m.querySelector('#ed-st')
        }, m.querySelector('#ed-pin-note'));
        m.querySelector('#ed-cancel').onclick = closeModal;
        m.querySelector('#ed-go').onclick = async function () {
          try {
            var nm = m.querySelector('#ed-n').value.trim();
            if (!nm) { toast('Dealer name is required', 'error'); return; }
            await Api.put('/api/v1/dealers/' + d.id, {
              name: nm,
              shop_name: m.querySelector('#ed-sh').value.trim() || null,
              pin_code: m.querySelector('#ed-p').value.trim() || null,
              mobile: m.querySelector('#ed-m').value.trim() || null,
              city: m.querySelector('#ed-c').value.trim() || null,
              taluka: m.querySelector('#ed-tal').value.trim() || null,
              district: m.querySelector('#ed-d').value.trim() || null,
              state: m.querySelector('#ed-st').value.trim() || null,
              address: m.querySelector('#ed-addr').value.trim() || null
            });
            toast('Dealer updated', 'success');
            closeModal();
            load();
          } catch (e) { toast(e.message, 'error'); }
        };
      }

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
          '<button type="button" class="btn small secondary" id="ce-edit">Edit Centre</button>' +
          '<button type="button" class="btn small" id="ce-add-pin">+ Add PIN(s)</button>' +
          '<button type="button" class="btn small secondary" id="ce-add-cred">+ Assign Login</button>' +
          '<button type="button" class="btn ghost small" id="ce-tog-act">' + (ce.active ? 'Deactivate Centre' : 'Activate Centre') + '</button>' +
          '</div></div>' +
          renderFlowGuide('How This Centre Syncs With Complaints, Stock & Balance', 'Every PIN, staff login, and damaged part stored here automatically drives complaint routing and Centre Balance.', [
            ['PIN Code Routing', 'Adding or moving a PIN routes open complaints in that PIN code to this centre.'],
            ['Centre Stock Held', esc(ps.good_on_hand || 0) + ' good parts & ' + esc(ps.defective_pending_owner || 0) + ' damaged parts currently tracked.'],
            ['Total Centre Balance', 'Payments minus Damaged Stock Value updates live whenever parts are returned.']
          ]) +
          '<div class="stat-grid">' +
          '<div class="stat"><div class="label">Assigned PINs</div><div class="value">' + (ce.pins_count || cePins.length) + '</div><div class="hint">Auto-routes new complaints</div></div>' +
          '<button type="button" class="stat" id="ce-kpi-open"><div class="label">Open Complaints</div><div class="value">' + (ce.open_complaints_count || 0) + '</div><div class="hint">Click to inspect resolution tracker</div></button>' +
          '<div class="stat"><div class="label">Resolved Complaints</div><div class="value">' + (ce.closed_complaints_count || 0) + '</div><div class="hint">Completed &amp; closed</div></div>' +
          '<button type="button" class="stat" id="ce-kpi-pay"><div class="label">Total Centre Balance</div><div class="value">Rs. ' + esc(ps.total_centre_balance != null ? ps.total_centre_balance : ((ps.total_amount || 0) - (ps.centre_spare_balance || 0))) + '</div><div class="hint">Payments Rs.' + esc(ps.total_amount || 0) + ' - Defective Stock Rs.' + esc(ps.centre_spare_balance || 0) + '</div></button>' +
          '</div>' +
          '<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:10px">' +
          '<h3 style="margin:0">Serviceable PIN Codes (' + cePins.length + ')</h3>' +
          '<button type="button" class="btn small" id="ce-add-pin-2">+ Add PIN(s) to Centre</button></div>' +
          (cePins.length
            ? '<div class="table-wrap"><table><thead><tr><th>PIN Code</th><th>Location (City / Taluka / District / State)</th><th>Distance Band</th><th>Open Complaints</th><th>Status</th><th>Actions</th></tr></thead><tbody>' +
              cePins.map(function (p) {
                var pinLoc = [p.city, p.taluka ? 'Taluka ' + p.taluka : '', p.district, p.state, 'India'].filter(Boolean).join(', ');
                return '<tr><td class="mono strong">' + esc(p.pin_code) + '</td>' +
                  '<td class="small">' + esc(pinLoc || '—') + '</td>' +
                  '<td><select aria-label="Distance band for PIN ' + esc(p.pin_code) + '" data-pin-band="' + p.id + '" style="width:auto;padding:5px 8px;font-size:12.5px">' +
                  '<option value="local"' + (p.distance_band === 'local' ? ' selected' : '') + '>Local (48h / Rs.180)</option>' +
                  '<option value="outside"' + (p.distance_band === 'outside' ? ' selected' : '') + '>Outside (72h / Rs.300)</option>' +
                  '<option value="far"' + (p.distance_band === 'far' ? ' selected' : '') + '>Far (72h / Rs.300)</option>' +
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
        body.querySelector('#ce-edit').onclick = function () { openEditCentreModal(ce); };
        body.querySelector('#ce-kpi-open').onclick = function () { location.hash = '#/app/complaints?centre_id=' + ce.id; };
        body.querySelector('#ce-kpi-pay').onclick = function () { location.hash = '#/app/payments'; };
        body.querySelector('#ce-add-pin').onclick = function () { openAddPinModal(ce, centres, load); };
        body.querySelector('#ce-add-pin-2').onclick = function () { openAddPinModal(ce, centres, load); };
        body.querySelector('#ce-add-cred').onclick = function () { openAssignLoginModal(ce.id, ce.name, load); };
        body.querySelector('#ce-add-cred-2').onclick = function () { openAssignLoginModal(ce.id, ce.name, load); };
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
              '<option value="local"' + (btn.dataset.pinBandVal === 'local' ? ' selected' : '') + '>Local (48h / Rs.180)</option>' +
              '<option value="outside"' + (btn.dataset.pinBandVal === 'outside' ? ' selected' : '') + '>Outside (72h / Rs.300)</option>' +
              '<option value="far"' + (btn.dataset.pinBandVal === 'far' ? ' selected' : '') + '>Far (72h / Rs.300)</option>' +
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
        renderFlowGuide('How Centres, PIN Codes & Dealers Connect', 'PIN assignments automatically route customer complaints and set branch visit fees, while dealers appear in Sales & Warranty lookup.', [
          ['Manage PIN Codes', 'Open any centre to add, move, or remove 6-digit serviceable PIN codes.'],
          ['Branch Logins', 'Create Centre Manager portal logins or assign branch technicians.'],
          ['Dealer Directory', 'Dealers added here can be billed on Sales Invoices and linked to serial warranties.']
        ]) +
        '<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:10px">' +
        '<div><h3 style="margin:0">Service Centres (' + centres.length + ')</h3><p class="small muted mb-0">Click any Service Centre name to add, move, or delete its serviceable PINs and manage branch credentials.</p></div>' +
        '<button type="button" class="btn small" id="c-add">+ Add Centre &amp; Credentials</button></div>' +
        '<div class="table-wrap"><table><thead><tr><th>Service Centre &amp; Assigned Logins</th><th>City &amp; Assigned PINs</th><th>Queue &amp; Centre Balance</th><th>Status</th><th>Action</th></tr></thead><tbody>' +
        centres.map(function (c) {
          var accts = (c.accounts || []).map(function (a) {
            return '<div class="sub"><span class="mono">' + esc(a.user_code || '') + '</span> · ' + esc(a.email) + ' · ' + (a.has_password ? 'Password Active' : 'Password Pending') + '</div>';
          }).join('') || '<div class="sub">No logins assigned yet</div>';
          var pinList = (c.pin_mappings || []).map(function (p) { return p.pin_code; });
          var pinPreview = pinList.length
            ? '<div class="sub mono">' + esc(pinList.slice(0, 4).join(', ')) + (pinList.length > 4 ? ' +' + (pinList.length - 4) + ' more' : '') + '</div>'
            : '<div class="sub">No PINs mapped</div>';
          var ps = c.payments_summary || { pending_amount: 0, total_amount: 0, centre_spare_balance: 0 };
          var cTotBal = ps.total_centre_balance != null ? ps.total_centre_balance : ((ps.total_amount || 0) - (ps.centre_spare_balance || 0));
          return '<tr><td><button type="button" class="btn-link" data-open-centre="' + c.id + '">' + esc(c.name) + '</button>' +
            '<div class="sub">' + esc(c.mobile || '') + '</div>' + accts + '</td>' +
            '<td><b>' + esc(c.city || '—') + '</b> · <span class="tnum small muted">' + (c.pins_count || pinList.length) + ' PINs</span>' + pinPreview + '</td>' +
            '<td><b>' + (c.open_complaints_count || 0) + ' open</b> · ' + (c.closed_complaints_count || 0) + ' closed' +
            '<div class="sub">Centre Balance: Rs.' + esc(cTotBal) + ' (Pay Rs.' + esc(ps.total_amount || 0) + ' - Def Rs.' + esc(ps.centre_spare_balance || 0) + ')</div></td>' +
            '<td>' + statusBadge(c.active ? 'active' : 'inactive') + '</td>' +
            '<td style="display:flex;gap:5px;flex-wrap:wrap">' +
            '<button type="button" class="btn small" data-open-centre="' + c.id + '">Manage PINs</button>' +
            '<button type="button" class="btn small secondary" data-c-edit="' + c.id + '">Edit</button>' +
            '<button type="button" class="btn small secondary" data-c-cred="' + c.id + '" data-c-name="' + esc(c.name) + '">+ Assign Login</button>' +
            '<button type="button" class="btn ghost small" data-c-tog="' + c.id + '" data-c-act="' + (c.active ? '0' : '1') + '">' + (c.active ? 'Deactivate' : 'Activate') + '</button></td></tr>';
        }).join('') +
        '</tbody></table></div></div>' +
        '<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><h3 style="margin:0">Dealer Directory (' + dealers.length + ')</h3><button type="button" class="btn small" id="dl-add">+ Add Dealer</button></div>' +
        '<div class="table-wrap"><table><thead><tr><th>Dealer Name</th><th>Shop</th><th>City / District</th><th>Mobile</th><th>Actions</th></tr></thead><tbody>' +
        dealers.map(function (d) {
          return '<tr><td><b>' + esc(d.name) + '</b></td><td>' + esc(d.shop_name || '—') + '</td><td>' + esc((d.city || '—') + ' / ' + (d.district || '—')) + '</td><td>' + esc(d.mobile || '—') + '</td>' +
            '<td><button type="button" class="btn small secondary" data-dl-edit="' + d.id + '">Edit</button></td></tr>';
        }).join('') +
        '</tbody></table></div></div>';

      body.querySelectorAll('[data-c-edit]').forEach(function (btn) {
        btn.onclick = function () {
          var c = centres.find(function (x) { return String(x.id) === String(btn.dataset.cEdit); });
          if (c) openEditCentreModal(c);
        };
      });
      body.querySelectorAll('[data-dl-edit]').forEach(function (btn) {
        btn.onclick = function () {
          var d = dealers.find(function (x) { return String(x.id) === String(btn.dataset.dlEdit); });
          if (d) openEditDealerModal(d);
        };
      });
      body.querySelectorAll('[data-open-centre]').forEach(function (btn) {
        btn.onclick = function () {
          STATE.centreDetailId = Number(btn.dataset.openCentre);
          load();
        };
      });

      body.querySelector('#c-add').onclick = function () {
        var m = openModal('Add Service Centre, PINs & Login Credentials',
          '<div class="form-row"><div class="field"><label>Centre Name *</label><input id="nc-n" placeholder="e.g. Nagpur Service Centre"></div><div class="field"><label>Centre PIN Code</label><input id="nc-p" maxlength="6" placeholder="440001"></div></div>' +
          '<div class="form-row cols-4" style="grid-template-columns:repeat(4,1fr)"><div class="field"><label>City *</label><input id="nc-c"></div><div class="field"><label>Taluka</label><input id="nc-tal" placeholder="Auto-filled"></div><div class="field"><label>District</label><input id="nc-d"></div><div class="field"><label>State</label><input id="nc-st" value="Maharashtra"></div></div>' +
          '<div class="small muted mb" id="nc-pin-note"></div>' +
          '<div class="form-row"><div class="field"><label>Centre Mobile</label><input id="nc-m" type="tel"></div><div class="field"><label>PIN Distance Band</label><select id="nc-band"><option value="local">Local (48h / Rs.180)</option><option value="outside">Outside (72h / Rs.300)</option><option value="far">Far (72h / Rs.300)</option></select></div></div>' +
          buildMobileOtpHtml('nc', 'Centre Mobile Verification (SMS OTP)') +
          '<div class="field"><label>Initial Serviceable PIN(s) (Optional)</label><input id="nc-pins" placeholder="e.g. 440001, 440002"></div>' +
          '<div class="mb" id="nc-pins-note"></div>' +
          '<fieldset><legend>Centre Manager Login Credentials</legend>' +
          '<div class="form-row"><div class="field"><label>Admin Name</label><input id="nc-an" placeholder="e.g. Nagpur Centre Admin"></div><div class="field"><label>User ID (Optional)</label><input id="nc-auc" placeholder="Auto e.g. LUM-SC-003"></div></div>' +
          '<div class="form-row"><div class="field"><label>Login Email ID *</label><input id="nc-ae" type="email" placeholder="centre.nagpur@lumovir.com"></div><div class="field"><label>Set Password (min 6 chars) *</label><input id="nc-apw" type="password" placeholder="Assign login password"></div></div>' +
          '</fieldset>' +
          '<div class="modal-actions"><button type="button" class="btn" id="nc-go">Create Centre, PINs &amp; Credentials</button></div>'
        );
        bindPinAutofill(m.querySelector('#nc-p'), {
          city: m.querySelector('#nc-c'),
          taluka: m.querySelector('#nc-tal'),
          district: m.querySelector('#nc-d'),
          state: m.querySelector('#nc-st')
        }, m.querySelector('#nc-pin-note'));
        bindMultiPinPreview(m.querySelector('#nc-pins'), m.querySelector('#nc-pins-note'));
        var ncOtp = bindPublicMobileOtp('nc', 'nc-m', 'centre', { staff: true, optionalWhenEmpty: true });
        m.querySelector('#nc-go').onclick = async function () {
          if (ncOtp.isBlocked()) return;
          try {
            var created = await Api.post('/api/v1/centres', {
              name: m.querySelector('#nc-n').value,
              city: m.querySelector('#nc-c').value,
              district: m.querySelector('#nc-d').value,
              state: m.querySelector('#nc-st').value.trim() || 'Maharashtra',
              pin_code: m.querySelector('#nc-p').value,
              pin_codes: m.querySelector('#nc-pins').value.trim(),
              distance_band: m.querySelector('#nc-band').value,
              mobile: m.querySelector('#nc-m').value,
              mobile_otp_token: ncOtp.getToken() || undefined,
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
          '<div class="form-row"><div class="field"><label>Dealer Name *</label><input id="nd-n"></div><div class="field"><label>PIN Code</label><input id="nd-p" maxlength="6" placeholder="Auto-fills City, Taluka, District & State"></div></div>' +
          '<div class="form-row cols-4" style="grid-template-columns:repeat(4,1fr)"><div class="field"><label>City *</label><input id="nd-c"></div><div class="field"><label>Taluka</label><input id="nd-tal" placeholder="Auto-filled"></div><div class="field"><label>District</label><input id="nd-d"></div><div class="field"><label>State</label><input id="nd-st"></div></div>' +
          '<div class="small muted mb" id="nd-pin-note"></div>' +
          '<div class="form-row"><div class="field"><label>Mobile</label><input id="nd-m"></div><div class="field"><label>Shop Name</label><input id="nd-sh"></div></div>' +
          '<div class="modal-actions"><button type="button" class="btn" id="nd-go">Save Dealer</button></div>'
        );
        bindPinAutofill(m.querySelector('#nd-p'), {
          city: m.querySelector('#nd-c'),
          taluka: m.querySelector('#nd-tal'),
          district: m.querySelector('#nd-d'),
          state: m.querySelector('#nd-st')
        }, m.querySelector('#nd-pin-note'));
        m.querySelector('#nd-go').onclick = async function () {
          try {
            await Api.post('/api/v1/dealers', {
              name: m.querySelector('#nd-n').value,
              pin_code: m.querySelector('#nd-p').value.trim(),
              city: m.querySelector('#nd-c').value,
              district: m.querySelector('#nd-d').value,
              state: m.querySelector('#nd-st').value.trim(),
              mobile: m.querySelector('#nd-m').value,
              shop_name: m.querySelector('#nd-sh').value.trim()
            });
            toast('Dealer added', 'success'); closeModal(); load();
          } catch (e) { toast(e.message, 'error'); }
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
      var visibleUsers = users.filter(function (u) { return u.role !== 'customer_care'; });
        body.innerHTML =
          renderFlowGuide('How Staff & Technician Accounts Sync', 'Only Owner and Service Centre Managers can sign in to this portal; field technicians are tracked for job dispatch and branch earnings.', [
            ['Owner & Centre Logins', 'Portal accounts verify against encrypted passwords saved in the database.'],
            ['Field Technician List', 'Technicians appear immediately in their assigned branch complaint and stock menus.'],
            ['Safe Access Control', 'Deactivating or blocking a user stops portal access while keeping historical records.']
          ]) +
          '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:12px">' +
          '<p class="small muted mb-0">Manage portal sign-in accounts (Owner &amp; Service Centre Managers) and branch field technician team list.</p>' +
          '<button type="button" class="btn small" id="u-add">+ Create Manager / Technician</button></div>' +
          '<div class="table-wrap"><table><thead><tr><th>User ID &amp; Name</th><th>Email ID &amp; Mobile</th><th>Role &amp; Specialization</th><th>Centre</th><th>Credentials</th><th>Actions</th></tr></thead><tbody>' +
          visibleUsers.map(function (u) {
            var accessTag = u.role === 'technician'
              ? badge('Team List Only (No Portal Login)', 'gray')
              : badge(u.role === 'owner' ? 'Owner Portal' : 'Centre Manager Portal', 'navy');
            return '<tr><td><span class="mono strong">' + esc(u.user_code || '') + '</span><div><b>' + esc(u.name) + '</b></div></td>' +
              '<td>' + esc(u.email) + '<div class="sub">' + esc(u.mobile || '—') + '</div></td>' +
              '<td>' + esc(u.role.replace(/_/g, ' ')) + (u.specialization ? '<div class="sub">' + esc(u.specialization) + (u.joining_date ? ' · Joined ' + esc(u.joining_date) : '') + '</div>' : '') + '<div style="margin-top:3px">' + accessTag + '</div></td><td>' + esc(u.centre_name || 'Global') + '</td>' +
              '<td>' + statusBadge(u.is_blocked ? 'cancelled' : 'active') + ' <div class="sub">' + (u.role === 'technician' ? 'Dispatched by Centre' : (u.has_password ? 'Password Active' : 'Password Pending')) + '</div></td>' +
              '<td style="display:flex;gap:4px;flex-wrap:wrap">' +
              '<button type="button" class="btn small secondary" data-ued="' + u.id + '">Assign / Edit</button>' +
              (u.role !== 'owner' ? '<button type="button" class="btn ghost small" data-ub="' + u.id + '" data-act="' + (u.is_blocked ? 'reactivate' : 'block') + '">' + (u.is_blocked ? 'Reactivate' : 'Block') + '</button>' : '') +
              (u.role !== 'owner' ? '<button type="button" class="btn danger small" data-udel="' + u.id + '">Delete</button>' : '') +
              '</td></tr>';
          }).join('') + '</tbody></table></div>';

      body.querySelector('#u-add').onclick = function () {
        var m = openModal('Create Service Centre Manager or Branch Technician',
          '<div class="form-row"><div class="field"><label>Full Name *</label><input id="nu-n"></div><div class="field"><label>User ID (Optional)</label><input id="nu-uc" placeholder="Auto e.g. LUM-SC-003"></div></div>' +
          '<div class="form-row"><div class="field"><label>Email ID *</label><input id="nu-e" type="email"></div><div class="field"><label>Mobile *</label><input id="nu-m" type="tel"></div></div>' +
          buildMobileOtpHtml('nu', 'Staff Mobile Verification (SMS OTP)') +
          '<div class="form-row cols-3"><div class="field"><label>Role *</label><select id="nu-r"><option value="centre_admin">Service Centre Manager (Portal Login)</option><option value="technician">Branch Technician (Team List Only)</option></select></div>' +
          '<div class="field"><label>Service Centre *</label><select id="nu-c"><option value="">Global / None</option>' + centres.map(function (c) { return '<option value="' + c.id + '">' + esc(c.name) + '</option>'; }).join('') + '</select></div>' +
          '<div class="field"><label>Password (min 6 chars) *</label><input id="nu-pw" type="password"></div></div>' +
          '<div class="form-row"><div class="field"><label>Specialization (Optional)</label><input id="nu-sp" placeholder="e.g. Ceiling Fans & Brushless Motors"></div><div class="field"><label>Joining Date (Optional)</label><input id="nu-jd" type="date"></div></div>' +
          '<div class="modal-actions"><button type="button" class="btn" id="nu-go">Save Account</button></div>'
        );
        var nuOtp = bindPublicMobileOtp('nu', 'nu-m', 'staff', { staff: true, optionalWhenEmpty: true });
        m.querySelector('#nu-go').onclick = async function () {
          if (nuOtp.isBlocked()) return;
          try {
            var created = await Api.post('/api/v1/users', {
              name: m.querySelector('#nu-n').value,
              user_code: m.querySelector('#nu-uc').value.trim() || undefined,
              email: m.querySelector('#nu-e').value,
              mobile: m.querySelector('#nu-m').value,
              mobile_otp_token: nuOtp.getToken() || undefined,
              role: m.querySelector('#nu-r').value,
              centre_id: m.querySelector('#nu-c').value || null,
              specialization: m.querySelector('#nu-sp').value.trim() || undefined,
              joining_date: m.querySelector('#nu-jd').value || undefined,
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
            '<div class="form-row"><div class="field"><label>Specialization</label><input id="eu-sp" value="' + esc(u.specialization || '') + '" placeholder="e.g. Motors & Coolers"></div><div class="field"><label>Joining Date</label><input id="eu-jd" type="date" value="' + esc(u.joining_date || '') + '"></div></div>' +
            '<div class="modal-actions"><button type="button" class="btn" id="eu-go">Save Credentials</button></div>'
          );
          m.querySelector('#eu-go').onclick = async function () {
            try {
              var payload = {
                name: m.querySelector('#eu-n').value.trim(),
                user_code: m.querySelector('#eu-uc').value.trim(),
                email: m.querySelector('#eu-e').value.trim(),
                mobile: m.querySelector('#eu-m').value.trim(),
                specialization: m.querySelector('#eu-sp').value.trim() || undefined,
                joining_date: m.querySelector('#eu-jd').value || undefined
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

  // ---------- 15. CENTRE BALANCE (OWNER <-> SERVICE CENTRES; CENTRES -> TECHNICIANS) ----------
  async function renderPayments() {
    var ws = currentWorkspace();
    var isOwner = ws.role === 'owner';
    var isCentreAdmin = ws.role === 'centre_admin';
    renderStaffShell(
      '#/app/payments',
      isOwner ? 'Centre Balance & Stock Settlement' : 'Centre Balance & Technician Settlement',
      '<div class="loading"><div class="spinner"></div>Loading centre balance…</div>',
      '<span class="badge green" title="Automatically refreshes every 5 seconds">Auto-Refresh: 5s</span>' +
      '<button type="button" class="btn secondary small" id="pay-stmt">Download Statement PDF</button>'
    );
    var body = document.getElementById('main-body');
    var centres = isOwner ? Api.itemsOf(await Api.get('/api/v1/centres').catch(function () { return { items: [] }; })).items : [];
    var curCentre = '';
    var curStatus = '';

    async function load(silent) {
      try {
        var q = { page_size: 80 };
        if (isOwner && curCentre) q.centre_id = curCentre;
        if (curStatus) q.status = curStatus;

        var data = await Api.get('/api/v1/payments', q);
        var items = Api.itemsOf(data).items;
        var summary = data.summary || {};
        var byCentre = summary.by_centre || [];
        var byTech = data.technician_summary || [];
        var history = data.payment_history || [];
        var stockParts = data.centre_stock_parts || [];
        var sumNetPay = summary.total_amount != null ? summary.total_amount : 0;
        var sumDefVal = summary.defective_stock_value != null ? summary.defective_stock_value : (summary.centre_spare_balance || 0);
        var sumTotBal = summary.total_centre_balance != null ? summary.total_centre_balance : (sumNetPay - sumDefVal);

        var flowNote = renderFlowGuide('How Centre Balance & Payments Sync', 'Live balance = Centre Payments (Rs.' + esc(sumNetPay) + ') minus Damaged Stock Value (Rs.' + esc(sumDefVal) + ') = Total Centre Balance Rs.' + esc(sumTotBal) + '.', [
          ['Earned Per Repair', 'Closing a complaint adds visit fee to Centre Payments and deducts spare cost if used.'],
          ['Damaged Parts Deduction', 'Unreturned damaged spare parts stay counted in Damaged Stock Value until returned.'],
          ['Owner Settlement', 'Paying balance or receiving returned damaged parts updates Total Centre Balance live.']
        ]);

        var topBox = isOwner
          ? '<div class="stat-grid">' +
            '<div class="stat"><div class="label">Total Paid by Owner</div><div class="value" style="color:var(--green)">Rs. ' + esc(summary.paid_amount || 0) + '</div><div class="hint tnum">' + (summary.paid_count || 0) + ' complaint(s) settled · ' + history.length + ' transaction(s)</div></div>' +
            '<div class="stat"><div class="label">Unpaid Centre Payments</div><div class="value" style="color:' + ((summary.balance_due || 0) > 0 ? 'var(--amber)' : 'var(--navy-ink)') + '">Rs. ' + esc(summary.balance_due || 0) + '</div><div class="hint tnum">' + (summary.unpaid_count || 0) + ' unpaid · Defective Stock Rs.' + esc(sumDefVal) + '</div></div>' +
            '<div class="stat"><div class="label">Total Centre Balance</div><div class="value">Rs. ' + esc(sumTotBal) + '</div><div class="hint tnum">Payments Rs.' + esc(sumNetPay) + ' - Defective Stock Rs.' + esc(sumDefVal) + '</div></div>' +
            '<div class="stat"><div class="label">Centre Stock (Good + Defective)</div><div class="value">' + esc(summary.total_stock_at_centres || 0) + ' pcs</div><div class="hint tnum">' + esc(summary.total_good_on_hand || 0) + ' Good · ' + esc(summary.total_defective_pending_owner || 0) + ' Defective · ' + esc(summary.total_defective_returned_owner || 0) + ' Returned</div></div>' +
            '</div>'
          : '<div class="stat-grid">' +
            '<div class="stat"><div class="label">Received from Owner</div><div class="value" style="color:var(--green)">Rs. ' + esc(summary.paid_amount || 0) + '</div><div class="hint tnum">' + (summary.paid_count || 0) + ' settled · Centre Payments Rs.' + esc(sumNetPay) + '</div></div>' +
            '<div class="stat"><div class="label">Total Centre Balance</div><div class="value" style="color:' + (sumTotBal < 0 ? 'var(--amber)' : 'var(--navy-ink)') + '">Rs. ' + esc(sumTotBal) + '</div><div class="hint tnum">Payments Rs.' + esc(sumNetPay) + ' - Defective Stock Rs.' + esc(sumDefVal) + ' · Due Rs.' + esc(summary.balance_due || 0) + '</div></div>' +
            '<div class="stat"><div class="label">Paid to Technicians</div><div class="value">Rs. ' + esc(summary.tech_paid_amount || 0) + '</div><div class="hint tnum">Due to Technicians: Rs.' + esc(summary.tech_pending_amount || 0) + '</div></div>' +
            '<div class="stat"><div class="label">Branch Stock (Good + Defective)</div><div class="value">' + esc(summary.total_stock_at_centres || 0) + ' pcs</div><div class="hint tnum">' + esc(summary.total_good_on_hand || 0) + ' Good · ' + esc(summary.total_defective_pending_owner || 0) + ' Defective · ' + esc(summary.total_defective_returned_owner || 0) + ' Returned</div></div>' +
            '</div>';

        var activeCentre = isOwner && curCentre
          ? byCentre.find(function (c) { return String(c.centre_id) === String(curCentre); })
          : null;

        var centreOverviewHtml = '';
        var centreReviewHtml = '';
        var techSummaryHtml = '';
        var stockTableHtml = '';
        var historyHtml = '';

        if (isOwner && !activeCentre) {
          centreOverviewHtml =
            '<div class="card"><div class="section-header" style="margin-bottom:10px"><h3>Service Centres Overview — Centre Balance &amp; Stock</h3><span class="small muted">Centre Payments &minus; Defective Stock = Total Centre Balance · click any centre to review</span></div>' +
            '<div class="table-wrap"><table><thead><tr><th>Service Centre</th><th>PINs &amp; Jobs</th><th>Defective Stock</th><th style="text-align:right">Centre Payments</th><th style="text-align:right">Total Centre Balance</th><th style="text-align:right">Paid</th><th style="text-align:right">Balance Due</th><th>Actions</th></tr></thead><tbody>' +
            (byCentre.length ? byCentre.map(function (r) {
              var rDefVal = r.defective_stock_value != null ? r.defective_stock_value : (r.centre_spare_balance || 0);
              var rTotBal = r.total_centre_balance != null ? r.total_centre_balance : ((r.net_centre_total || 0) - rDefVal);
              return '<tr>' +
                '<td><button type="button" class="btn-link" data-pay-cid="' + r.centre_id + '">' + esc(r.centre_name) + '</button>' +
                '<div class="sub">' + esc([r.city, r.district].filter(Boolean).join(', ') || '—') + '</div></td>' +
                '<td class="tnum">' + r.pins_count + ' PINs<div class="sub">' + r.open_complaints + ' open · ' + r.closed_complaints + ' closed</div></td>' +
                '<td class="tnum"><b>' + (r.defective_pending_owner || 0) + ' def pcs</b>' +
                '<div class="sub" style="color:var(--amber)">Defective Stock: Rs.' + rDefVal + '</div></td>' +
                '<td class="tnum" style="text-align:right">Rs.' + (r.net_centre_total || 0) + '<div class="sub">Gross Rs.' + (r.gross_total || 0) + '</div></td>' +
                '<td class="tnum strong" style="text-align:right">Rs.' + rTotBal + '</td>' +
                '<td class="tnum" style="text-align:right;color:var(--green)">Rs.' + (r.paid_amount || 0) + '</td>' +
                '<td class="tnum strong" style="text-align:right;color:' + ((r.balance_due || 0) > 0 ? 'var(--amber)' : 'var(--muted)') + '">Rs.' + (r.balance_due || 0) + '</td>' +
                '<td><div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">' +
                '<button type="button" class="btn small secondary" data-pay-cid="' + r.centre_id + '">Review</button>' +
                ((r.balance_due || 0) > 0 ? '<button type="button" class="btn small" data-settle-cid="' + r.centre_id + '" data-settle-name="' + esc(r.centre_name) + '" data-settle-amt="' + esc(r.balance_due) + '" data-settle-cnt="' + esc(r.unpaid_count || 0) + '">Pay Balance</button>' : '') +
                '</div></td></tr>';
            }).join('') : '<tr><td colspan="8"><div class="empty small">No service centres found.</div></td></tr>') +
            '</tbody></table></div></div>';
        }

        if (isOwner && activeCentre) {
          var acDefVal = activeCentre.defective_stock_value != null ? activeCentre.defective_stock_value : (activeCentre.centre_spare_balance || 0);
          var acTotBal = activeCentre.total_centre_balance != null ? activeCentre.total_centre_balance : ((activeCentre.net_centre_total || 0) - acDefVal);
          centreReviewHtml =
            '<div class="crumb-bar">' +
            '<button type="button" class="crumb-btn" id="pay-all-centres">All Service Centres</button>' +
            '<span class="crumb-sep">&rsaquo;</span>' +
            '<button type="button" class="crumb-btn current" aria-current="page">' + esc(activeCentre.centre_name) + ' — Centre Balance Review</button>' +
            '<span style="flex:1"></span>' +
            ((activeCentre.balance_due || 0) > 0
              ? '<button type="button" class="btn small" data-settle-cid="' + activeCentre.centre_id + '" data-settle-name="' + esc(activeCentre.centre_name) + '" data-settle-amt="' + esc(activeCentre.balance_due) + '" data-settle-cnt="' + esc(activeCentre.unpaid_count || 0) + '">Pay Balance Due (Rs.' + esc(activeCentre.balance_due) + ')</button>'
              : badge('All Centre Balance Settled', 'green')) +
            '</div>' +
            '<div class="stat-grid">' +
            '<div class="stat"><div class="label">' + esc(activeCentre.centre_name) + ' Total Centre Balance</div><div class="value">Rs. ' + esc(acTotBal) + '</div><div class="hint tnum">Centre Payments Rs.' + (activeCentre.net_centre_total || 0) + ' - Defective Stock Rs.' + acDefVal + '</div></div>' +
            '<div class="stat"><div class="label">Paid by Owner</div><div class="value" style="color:var(--green)">Rs. ' + esc(activeCentre.paid_amount || 0) + '</div><div class="hint tnum">' + activeCentre.paid_count + ' complaint(s) paid</div></div>' +
            '<div class="stat"><div class="label">Balance Due to Centre</div><div class="value" style="color:' + ((activeCentre.balance_due || 0) > 0 ? 'var(--amber)' : 'var(--navy-ink)') + '">Rs. ' + esc(activeCentre.balance_due || 0) + '</div><div class="hint tnum">' + activeCentre.pending_count + ' pending · ' + activeCentre.approved_count + ' approved</div></div>' +
            '<div class="stat"><div class="label">Defective Stock Value</div><div class="value" style="color:var(--amber)">Rs. ' + esc(acDefVal) + '</div><div class="hint tnum">' + (activeCentre.defective_pending_owner || 0) + ' defective parts pending return</div></div>' +
            '</div>';
        }

        if (stockParts.length && (activeCentre || isCentreAdmin)) {
          var visibleParts = stockParts.filter(function (sp) {
            return sp.good_qty > 0 || sp.defective_qty > 0 || sp.good_received > 0 || sp.defective_returned_owner > 0;
          });
          var showParts = visibleParts.length ? visibleParts : stockParts;
          stockTableHtml =
            '<div class="card"><div class="section-header" style="margin-bottom:10px"><h3>' +
            (activeCentre ? esc(activeCentre.centre_name) + ' — Stock Breakdown (Good + Defective)' : 'Branch Stock Summary (Good + Defective)') +
            '</h3><span class="small muted tnum">Good On Hand + Defective Pending Return = Total Physical Stock</span></div>' +
            '<div class="table-wrap"><table><thead><tr><th>Spare Part</th><th>Model</th><th style="text-align:right">Good Received</th><th style="text-align:right">Good On Hand</th><th style="text-align:right">Issued to Tech</th><th style="text-align:right">Defective Pending</th><th style="text-align:right">Total (Good+Def)</th><th style="text-align:right">Returned to Owner</th></tr></thead><tbody>' +
            showParts.map(function (sp) {
              var totOnHand = (sp.good_qty || 0) + (sp.defective_qty || 0);
              return '<tr><td><b>' + esc(sp.part_name) + '</b></td><td>' + esc(sp.model_name || '—') + '</td>' +
                '<td class="tnum" style="text-align:right">' + (sp.good_received || 0) + '</td>' +
                '<td class="tnum strong" style="text-align:right;color:var(--green)">' + (sp.good_qty || 0) + '</td>' +
                '<td class="tnum" style="text-align:right">' + (sp.good_issued_tech || 0) + '</td>' +
                '<td class="tnum" style="text-align:right">' + ((sp.defective_qty || 0) > 0 ? badge(sp.defective_qty + ' def', 'amber') : '0') + '</td>' +
                '<td class="tnum strong" style="text-align:right">' + totOnHand + '</td>' +
                '<td class="tnum" style="text-align:right">' + (sp.defective_returned_owner || 0) + '</td></tr>';
            }).join('') + '</tbody></table></div></div>';
        }

        historyHtml =
          '<div class="card"><div class="section-header" style="margin-bottom:10px"><h3>' +
          (isOwner
            ? (activeCentre ? 'Owner Payment History — ' + esc(activeCentre.centre_name) : 'Owner-to-Centre Payment History (' + history.length + ')')
            : 'Payments Received from Owner (' + history.length + ')') +
          '</h3><span class="small muted">Recorded Owner payments with transaction reference</span></div>' +
          (history.length ? '<div class="table-wrap"><table><thead><tr><th>Settlement ID</th><th>Date &amp; Time</th><th>Service Centre</th><th>Complaints Covered</th><th>Mode &amp; Ref No.</th><th style="text-align:right">Total Paid</th><th>Paid By</th></tr></thead><tbody>' +
            history.map(function (h) {
              var compList = Array.isArray(h.complaint_nos) && h.complaint_nos.length
                ? h.complaint_nos.slice(0, 3).join(', ') + (h.complaint_nos.length > 3 ? ' +' + (h.complaint_nos.length - 3) + ' more' : '')
                : '';
              return '<tr><td class="mono strong">' + esc(h.settlement_id) + '</td>' +
                '<td class="tnum small">' + fmtDT(h.paid_at) + '</td>' +
                '<td><b>' + esc(h.centre_name) + '</b></td>' +
                '<td><span class="tnum">' + (h.complaints_count || 1) + ' job(s)</span>' + (compList ? '<div class="sub mono">' + esc(compList) + '</div>' : '') + '</td>' +
                '<td><b>' + esc(h.mode) + '</b><div class="sub mono">' + esc(h.reference_id) + '</div></td>' +
                '<td class="tnum strong" style="text-align:right;color:var(--green)">Rs.' + (h.total_amount || 0) + '</td>' +
                '<td>' + esc(h.paid_by || 'Owner') + '</td></tr>';
            }).join('') + '</tbody></table></div>'
          : '<div class="empty small">No Owner-to-Centre settlements recorded yet.</div>') +
          '</div>';

        var filterBar = '<div class="card"><div class="toolbar">' +
          (isOwner ? '<div class="field"><label for="pay-centre">Service Centre</label><select id="pay-centre"><option value="">All Centres</option>' +
            centres.map(function (c) { return '<option value="' + c.id + '"' + (String(curCentre) === String(c.id) ? ' selected' : '') + '>' + esc(c.name) + '</option>'; }).join('') +
            '</select></div>' : '') +
          '<div class="field"><label for="pay-st">Owner Settlement Status</label><select id="pay-st"><option value="">All Statuses</option>' +
          ['pending', 'approved', 'paid'].map(function (st) {
            return '<option value="' + st + '"' + (curStatus === st ? ' selected' : '') + '>' + st.charAt(0).toUpperCase() + st.slice(1) + '</option>';
          }).join('') + '</select></div>' +
          '<button type="button" class="btn small" id="pay-go">Filter</button>' +
          (curCentre || curStatus ? '<button type="button" class="btn ghost small" id="pay-clear">Clear</button>' : '') +
          '</div></div>';

        var ledgerTable = '<div class="card"><div class="section-header" style="margin-bottom:10px"><h3>Complaint Centre Balance Ledger (' + items.length + ')</h3><span class="small muted">' +
          (isOwner ? 'Owner pays Centres · Defective spare cost deducted per complaint' : 'Service Centre complaint balance ledger') +
          '</span></div>' +
          (items.length ? '<div class="table-wrap"><table><thead><tr><th>Complaint &amp; Address</th><th>PIN / Band</th><th>Assigned Tech</th><th style="text-align:right">Gross Payment</th><th style="text-align:right">Spare Deduction</th><th style="text-align:right">Net Centre Balance</th><th>Owner &rarr; Centre Status</th><th>Actions</th></tr></thead><tbody>' +
            items.map(function (p) {
              var btns = [];
              if (isOwner && p.status === 'pending') {
                btns.push('<button type="button" class="btn small secondary" data-pa="' + p.id + '">Approve</button>');
                btns.push('<button type="button" class="btn small" data-pm="' + p.id + '" data-pamt="' + esc(p.net_centre_amount != null ? p.net_centre_amount : p.amount) + '">Pay Centre</button>');
              } else if (isOwner && p.status === 'approved') {
                btns.push('<button type="button" class="btn small" data-pm="' + p.id + '" data-pamt="' + esc(p.net_centre_amount != null ? p.net_centre_amount : p.amount) + '">Pay Centre</button>');
              }
              var grossAmt = p.gross_amount != null ? p.gross_amount : p.amount;
              var spareDed = p.spare_part_deduction || 0;
              var netAmt = p.net_centre_amount != null ? p.net_centre_amount : Math.max(0, grossAmt - spareDed);
              return '<tr><td><b class="mono">' + esc(p.complaint_no) + '</b><div class="sub">' + esc(p.customer_name || '') + (p.customer_address ? ' · ' + esc(p.customer_address) : '') + '</div></td>' +
                '<td><span class="mono">' + esc(p.pin_code || '—') + '</span><div class="sub">' + esc(p.distance_band || 'local') + '</div></td>' +
                '<td><b>' + esc(p.technician_name || 'Shop Counter / Direct') + '</b><div class="sub">' + esc(p.centre_name || '') + '</div></td>' +
                '<td class="tnum" style="text-align:right">Rs.' + grossAmt + '</td>' +
                '<td class="tnum" style="text-align:right;color:var(--amber)">' + (spareDed > 0 ? '-Rs.' + spareDed : 'Rs.0') + '</td>' +
                '<td class="tnum strong" style="text-align:right">Rs.' + netAmt + '</td>' +
                '<td>' + statusBadge(p.status) + (p.reference_id ? '<div class="sub mono">' + esc(p.mode + ' · ' + p.reference_id) + '</div>' : '') + '</td>' +
                '<td><div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">' + (btns.length ? btns.join('') : '<span class="small muted">' + (isOwner && p.status === 'paid' ? 'Settled' : '—') + '</span>') + '</div></td></tr>';
            }).join('') + '</tbody></table></div>' : '<div class="empty small">No balance records match your filters.</div>') +
          '</div>';

        body.innerHTML = (isOwner && activeCentre ? '' : topBox) + flowNote +
          (isOwner
            ? (activeCentre
                ? centreReviewHtml + stockTableHtml + historyHtml + filterBar + ledgerTable
                : centreOverviewHtml + historyHtml + filterBar + ledgerTable)
            : stockTableHtml + historyHtml + filterBar + ledgerTable);

        var backCentresBtn = body.querySelector('#pay-all-centres');
        if (backCentresBtn) backCentresBtn.onclick = function () { curCentre = ''; load(); };

        body.querySelector('#pay-go').onclick = function () {
          if (isOwner && body.querySelector('#pay-centre')) curCentre = body.querySelector('#pay-centre').value;
          curStatus = body.querySelector('#pay-st').value;
          load();
        };
        var clrBtn = body.querySelector('#pay-clear');
        if (clrBtn) clrBtn.onclick = function () { curCentre = ''; curStatus = ''; load(); };

        body.querySelectorAll('[data-pay-cid]').forEach(function (b) {
          b.onclick = function () {
            curCentre = b.dataset.payCid;
            load();
          };
        });

        body.querySelectorAll('[data-settle-cid]').forEach(function (b) {
          b.onclick = function () {
            var m = openModal('Pay Centre Balance — ' + b.dataset.settleName,
              '<div class="callout" style="margin-top:0">Settling <b class="tnum">' + esc(b.dataset.settleCnt) + '</b> unpaid complaint(s) totaling <b class="tnum">Rs. ' + esc(b.dataset.settleAmt) + '</b> directly to <b>' + esc(b.dataset.settleName) + '</b>.</div>' +
              '<div class="form-row"><div class="field"><label for="sc-m">Payment Mode *</label><select id="sc-m"><option>Bank Transfer</option><option>NEFT</option><option>IMPS</option><option>UPI</option></select></div>' +
              '<div class="field"><label for="sc-r">Owner Payment Ref No. *</label><input id="sc-r" placeholder="REF987654321"></div></div>' +
              '<div class="modal-actions"><button type="button" class="btn" id="sc-go">Confirm Payment to Centre</button></div>'
            );
            m.querySelector('#sc-go').onclick = async function () {
              try {
                var out = await Api.post('/api/v1/payments/centres/' + b.dataset.settleCid + '/settle', {
                  mode: m.querySelector('#sc-m').value,
                  reference_id: m.querySelector('#sc-r').value
                });
                toast('Paid Rs.' + out.total_amount + ' to ' + b.dataset.settleName, 'success');
                closeModal();
                load();
              } catch (e) { toast(e.message, 'error'); }
            };
          };
        });

        body.querySelectorAll('[data-settle-tech]').forEach(function (b) {
          b.onclick = function () {
            var m = openModal('Pay Technician Balance — ' + b.dataset.techName,
              '<div class="callout" style="margin-top:0">Technician Balance Due: <b class="tnum">Rs. ' + esc(b.dataset.techAmt) + '</b></div>' +
              '<div class="form-row"><div class="field"><label for="st-m">Payment Mode *</label><select id="st-m"><option>UPI</option><option>IMPS</option><option>Bank Transfer</option><option>Cash</option></select></div>' +
              '<div class="field"><label for="st-r">Transfer Reference / Voucher *</label><input id="st-r" placeholder="UPI-TECH-2026"></div></div>' +
              '<div class="modal-actions"><button type="button" class="btn amber" id="st-go">Confirm Technician Settlement</button></div>'
            );
            m.querySelector('#st-go').onclick = async function () {
              try {
                var out = await Api.post('/api/v1/centre/technicians/' + b.dataset.settleTech + '/settle', {
                  mode: m.querySelector('#st-m').value,
                  reference_id: m.querySelector('#st-r').value
                });
                toast('Paid Rs.' + out.total_amount + ' to ' + out.technician_name, 'success');
                closeModal();
                load();
              } catch (e) { toast(e.message, 'error'); }
            };
          };
        });

        body.querySelectorAll('[data-pa]').forEach(function (b) {
          b.onclick = async function () {
            try { await Api.post('/api/v1/payments/' + b.dataset.pa + '/approve'); toast('Payment approved', 'success'); load(); }
            catch (e) { toast(e.message, 'error'); }
          };
        });

        body.querySelectorAll('[data-pm]').forEach(function (b) {
          b.onclick = function () {
            var m = openModal('Record Centre Settlement (Rs. ' + (b.dataset.pamt || '') + ')',
              '<div class="form-row"><div class="field"><label for="pm-m">Payment Mode *</label><select id="pm-m"><option>UPI</option><option>NEFT</option><option>IMPS</option><option>Bank Transfer</option></select></div>' +
              '<div class="field"><label for="pm-r">Owner Payment Ref No. *</label><input id="pm-r" placeholder="REF432198765432"></div></div>' +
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
            var m = openModal('Pay Technician — ' + b.dataset.ptn,
              '<div class="callout" style="margin-top:0">Technician Balance Due: <b class="tnum">Rs. ' + esc(b.dataset.ptamt) + '</b></div>' +
              '<div class="form-row"><div class="field"><label for="pt-m">Payment Mode *</label><select id="pt-m"><option>UPI</option><option>IMPS</option><option>Bank Transfer</option><option>Cash</option></select></div>' +
              '<div class="field"><label for="pt-r">Transfer Reference / Voucher *</label><input id="pt-r" placeholder="UPI-TECH-1042"></div></div>' +
              '<div class="modal-actions"><button type="button" class="btn amber" id="pt-go">Confirm Technician Payment</button></div>'
            );
            m.querySelector('#pt-go').onclick = async function () {
              try {
                await Api.post('/api/v1/payments/' + b.dataset.ptp + '/mark-tech-paid', {
                  mode: m.querySelector('#pt-m').value,
                  reference_id: m.querySelector('#pt-r').value
                });
                toast('Technician payment marked paid', 'success');
                closeModal();
                load();
              } catch (e) { toast(e.message, 'error'); }
            };
          };
        });
      } catch (e) {
        if (!silent) showAlert(body, e.message || 'Unable to load payments.', 'error');
      }
    }
    var payStmtBtn = document.getElementById('pay-stmt');
    if (payStmtBtn) {
      payStmtBtn.onclick = function () {
        var cid = curCentre || ws.centre_id || (centres[0] && centres[0].id) || 1;
        var ep = ws.role === 'centre_admin' ? '/api/v1/centre/statement' : '/api/v1/payments/statement';
        Api.download(ep, { centre_id: cid, month: new Date().toISOString().slice(0, 7) });
      };
    }
    load(false);
    startPanelAutoRefresh('#/app/payments', load, 5000);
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
      renderFlowGuide('How Reports Pull Live Database Data', 'Every table below reads live records directly from your database with optional product, branch, and date filters.', [
        ['Choose Report Type', 'View complaints, warranties, warehouse/centre stock, balances, or dealer activity.'],
        ['Filter Dates & Branch', 'Narrow results by product, service centre, or date range.'],
        ['Export Anytime', 'Download spreadsheets (XLSX) or printable PDFs with live figures.']
      ]) +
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
        renderFlowGuide('How Data Backups & Safe Restore Work', 'Backups capture your entire database (products, stock, bills, complaints, and balances) so nothing is lost.', [
          ['Create Backup', 'Save an instant snapshot before big stock edits or software updates.'],
          ['Verify Integrity', 'Confirm the backup file matches its verification code cleanly.'],
          ['Download or Restore', 'Save an offline JSON copy or restore cleanly with a recorded reason.']
        ]) +
        '<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px">' +
        '<div><h3 style="margin:0">Automated Daily &amp; On-Demand Backups</h3><p class="small muted mb-0">Generate verifiable snapshots, download JSON archives, test restore integrity, and monitor backup alerts.</p></div>' +
        '<div style="display:flex;gap:8px"><button type="button" class="btn small" id="bk-run">+ Run Manual Backup</button>' +
        '<button type="button" class="btn ghost small" id="bk-fail">Simulate Failure Alert</button></div></div></div>' +
        '<div class="table-wrap"><table><thead><tr><th>Snapshot ID</th><th>Type</th><th>Size</th><th>Verification Code</th><th>Last Restore Test</th><th>Status</th><th>Actions</th></tr></thead><tbody>' +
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
    renderStaffShell('#/app/activity', 'Audit Activity Log & System Alerts', '<div class="loading"><div class="spinner"></div>Loading audit trail…</div>',
      '<span class="badge green" title="Automatically refreshes every 5 seconds">Auto-Refresh: 5s</span>'
    );
    var body = document.getElementById('main-body');
    var q = '';
    async function load(silent) {
      try {
      var data = await Api.get('/api/v1/activity-log', { search: q, page_size: 40 });
      var items = Api.itemsOf(data).items;
      body.innerHTML =
        renderFlowGuide('How the Activity Log Tracks Every Change', 'Every stock change, bill, approval, edit, and closure is automatically logged with user, date, and old/new values.', [
          ['Full Accountability', 'Shows who created, edited, approved, or closed any record.'],
          ['Before & After', 'Displays previous and updated values for sensitive actions.'],
          ['Fast Search', 'Search by staff name, complaint number, part name, or action.']
        ]) +
        '<div class="card"><div class="toolbar"><div class="field"><label>Filter Audit Trail</label><input id="al-q" value="' + esc(q) + '" placeholder="Search action, actor, or record type"></div><button type="button" class="btn small" id="al-go">Search</button></div></div>' +
        '<div class="table-wrap"><table><thead><tr><th>Timestamp</th><th>Actor</th><th>Role</th><th>Action</th><th>Details</th></tr></thead><tbody>' +
        items.map(function (a) {
          return '<tr><td class="nowrap small">' + fmtDT(a.created_at) + '</td><td><b>' + esc(a.actor_name) + '</b></td><td class="small">' + esc(String(a.actor_role || 'system').replace(/_/g, ' ')) + '</td>' +
            '<td>' + esc(a.action) + '</td><td class="small muted">' + esc([a.old_value ? 'Old: ' + a.old_value : '', a.new_value ? 'New: ' + a.new_value : ''].filter(Boolean).join(' · ') || '—') + '</td></tr>';
        }).join('') + '</tbody></table></div>';
      body.querySelector('#al-go').onclick = function () { q = body.querySelector('#al-q').value.trim(); load(false); };
      } catch (e) {
        if (!silent) showAlert(body, e.message || 'Unable to load activity log.', 'error');
      }
    }
    load(false);
    startPanelAutoRefresh('#/app/activity', load, 5000);
  }

  async function renderSettings() {
    renderStaffShell('#/app/settings', 'Settings & Notification Log', '<div class="loading"><div class="spinner"></div>Loading configuration…</div>');
    var body = document.getElementById('main-body');
    var [s, nRes, fStat] = await Promise.all([
      Api.get('/api/v1/settings'),
      Api.get('/api/v1/notifications'),
      Api.get('/api/v1/notifications/status').catch(function () { return { configured: false, otp_required: false }; })
    ]);
    var notifs = Api.itemsOf(nRes).items;
    body.innerHTML =
      renderFlowGuide('How Settings & Customer Messages Sync', 'Updating phone/email/office address immediately updates the public portal footer and customer messages.', [
        ['Public Contact Info', 'Shown on Warranty Registration, Complaint Form, and Track pages.'],
        ['Repair Time & Fees', 'Local (48h / Rs.180) and Outside/Far (72h / Rs.300) service rules.'],
        ['Message Audit Log', 'Logs SMS/WhatsApp complaint alerts and 6-digit Closing Codes sent to customers.']
      ]) +
      '<div class="grid cols-2 mb">' +
      '<div class="card" style="margin-bottom:0"><h3>Customer Care Contact Details</h3>' +
      '<div class="field"><label>Customer Care</label><input id="s-mob" value="' + esc(s.care_mobile) + '"></div>' +
      '<div class="field"><label>Email</label><input id="s-em" value="' + esc(s.email) + '"></div>' +
      '<div class="field"><label>Office Address</label><input id="s-ad" value="' + esc(s.office_address) + '"></div>' +
      '<button type="button" class="btn small" id="s-save">Save Settings</button></div>' +
      '<div class="card" style="margin-bottom:0"><h3>Repair Time, Visit Fee &amp; Login Rules</h3>' +
      '<dl class="kv mt">' +
      '<dt>Local PIN Target &amp; Fee</dt><dd class="tnum"><b>48h</b> target · <b>Rs. 180</b> branch fee</dd>' +
      '<dt>Outside / Far PIN</dt><dd class="tnum"><b>72h</b> target · <b>Rs. 300</b> branch fee</dd>' +
      '<dt>Happy Code Lock</dt><dd class="tnum"><b>3 attempts</b> max · 30 min lockout &amp; Owner alert</dd>' +
      '<dt>Staff Authentication</dt><dd>Role + User ID/Email + Encrypted Password (<a href="#/app/users">Manage Staff</a>)</dd>' +
      '<dt>Centre Rating Weights</dt><dd class="tnum">Feedback 40% · On-Time Repair 25% · Backlog 20% · Damaged Return 15%</dd>' +
      '</dl></div></div>' +
      '<div class="card mb"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">' +
      '<h3 style="margin:0">Fast2SMS WhatsApp &amp; DLT SMS</h3>' +
      (fStat && fStat.configured ? badge('Live · API Key Active', 'green') : badge('Key Not Set on Server', 'amber')) +
      '</div>' +
      '<p class="small muted">' + (fStat && fStat.configured
        ? 'Sender ID: <b>' + esc(fStat.sender_id || 'LUMOVR') + '</b> · WhatsApp Phone ID: <span class="mono">' + esc(fStat.phone_number_id || '—') + '</span> · Mobile OTP on public forms: <b>' + (fStat.otp_required ? 'Required' : 'Optional') + '</b>.'
        : 'Add <b>FAST2SMS_API_KEY</b> in your Render backend Environment variables and redeploy to activate live WhatsApp/SMS delivery and required OTP verification.') + '</p>' +
      '<div style="display:flex;gap:8px;align-items:flex-end;flex-wrap:wrap;margin-top:8px">' +
      '<div class="field" style="margin-bottom:0;min-width:190px"><label for="f2s-test-mob">Test Mobile (10-digit)</label><input id="f2s-test-mob" type="tel" maxlength="10" placeholder="9876543210"></div>' +
      '<button type="button" class="btn secondary small" id="f2s-test-wa">Send Test WhatsApp</button>' +
      '<button type="button" class="btn secondary small" id="f2s-test-sms">Send Test SMS</button>' +
      '</div>' +
      '<div id="f2s-test-msg" class="small" style="margin-top:8px"></div></div>' +
      '<div class="card"><h3>Outbound Notification Audit Log</h3>' +
      '<p class="small muted">Automated customer complaint status &amp; 6-digit Happy Code dispatches queued/logged across SMS &amp; WhatsApp channels.</p>' +
      '<div class="table-wrap"><table><thead><tr><th>Channel</th><th>Mobile</th><th>Event</th><th>Status</th><th>Message</th></tr></thead><tbody>' +
      notifs.slice(0, 20).map(function (n) {
        var stColor = (n.status === 'sent' || n.status === 'delivered' || n.status === 'read') ? 'green' : (n.status === 'failed' ? 'red' : 'grey');
        return '<tr><td class="small strong">' + esc(n.channel) + '</td><td class="mono">' + esc(n.recipient_mobile) + '</td><td>' + esc(n.event) + '</td><td>' + badge(n.status || 'logged', stColor) + '</td><td class="small">' + esc(n.message) + '</td></tr>';
      }).join('') +
      '</tbody></table></div></div>';
    body.querySelector('#s-save').onclick = async function () {
      var mobVal = body.querySelector('#s-mob').value;
      var emVal = body.querySelector('#s-em').value;
      var adVal = body.querySelector('#s-ad').value;
      await Api.put('/api/v1/settings', { care_mobile: mobVal, email: emVal, office_address: adVal });
      STATE.contact = Object.assign({}, STATE.contact, { care_mobile: mobVal, email: emVal, office_address: adVal });
      toast('Settings saved', 'success');
    };
    async function runFast2SmsTest(channel) {
      var mob = body.querySelector('#f2s-test-mob').value.trim();
      var out = body.querySelector('#f2s-test-msg');
      if (!/^\d{10}$/.test(mob)) {
        out.style.color = '#B91C1C';
        out.textContent = 'Enter a valid 10-digit Indian mobile number.';
        return;
      }
      out.style.color = '#475569';
      out.textContent = 'Sending test ' + channel.toUpperCase() + '…';
      try {
        var r = await Api.post('/api/v1/notifications/test', { channel: channel, mobile: mob });
        out.style.color = '#166534';
        out.textContent = 'Test ' + channel.toUpperCase() + ' sent! Request ID: ' + (r.result && r.result.requestId ? r.result.requestId : 'ok');
        toast('Test ' + channel.toUpperCase() + ' sent', 'success');
      } catch (err) {
        out.style.color = '#B91C1C';
        out.textContent = err.message || 'Test send failed.';
      }
    }
    body.querySelector('#f2s-test-wa').onclick = function () { runFast2SmsTest('whatsapp'); };
    body.querySelector('#f2s-test-sms').onclick = function () { runFast2SmsTest('sms'); };
  }

  // ---------- 19. CENTRE ADMIN DASHBOARD & TECHNICIANS ----------
  async function renderCentreDashboard() {
    renderStaffShell('#/app/centre-dashboard', 'Service Centre Manager Dashboard', '<div class="loading"><div class="spinner"></div>Loading branch summary…</div>',
      '<span class="badge green" title="Automatically refreshes every 5 seconds">Auto-Refresh: 5s</span>' +
      '<a href="#/app/complaints" class="btn small">Manage Branch Jobs</a>' +
      '<a href="#/app/centre-techs" class="btn secondary small">+ Add Technician</a>'
    );
    var body = document.getElementById('main-body');
    var queueFilter = 'all';
    async function load(silent) {
      try {
      var [d, cRes] = await Promise.all([Api.get('/api/v1/centre/dashboard'), Api.get('/api/v1/centre/complaints', { page_size: 200 })]);
      var allComps = Api.itemsOf(cRes).items;
      var r = d.rating || {};
      var ps = d.payout_summary || { pending_amount: 0, paid_amount: 0, pending_count: d.pending_payments || 0, approved_count: 0, paid_count: 0 };
      var techs = d.technician_workload || [];
      var lowParts = d.low_stock_parts || [];
      var ledger = d.spare_parts_ledger || [];
      var techAllocs = d.tech_allocations || [];
      var activeTechs = techs.filter(function (t) { return !t.is_blocked; });
      var centrePins = d.centre_pins || [];

      var psNet = ps.total_amount != null ? ps.total_amount : (ps.gross_total || 0);
      var psDefVal = ps.defective_stock_value != null ? ps.defective_stock_value : (d.defective_stock_value || 0);
      var psTotBal = ps.total_centre_balance != null ? ps.total_centre_balance : (d.total_centre_balance != null ? d.total_centre_balance : (psNet - psDefVal));
      body.innerHTML =
        renderFlowGuide('How Your Service Centre Dashboard Connects Everything', 'Every card below is clickable and synchronized live with Owner Warehouse, Technician Stock, and Centre Balance.', [
          ['Handle Complaints', 'Click any top card to open New, Pending, Closed complaints or Replacement requests.'],
          ['Track Branch Stock', 'Good parts used on repairs become Damaged Parts awaiting return to Owner Warehouse.'],
          ['Watch Total Balance', 'Payments earned minus Damaged Stock Value equals your Total Centre Balance.']
        ]) +
        '<div class="callout" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-top:0">' +
        '<div><b>' + esc(d.centre_name || 'Service Centre') + '</b> · Branch Operations, PIN Coverage, Spare Stock &amp; Centre Balance</div>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap"><a href="#/app/stock" class="btn small secondary">Centre Stock</a><a href="#/app/payments" class="btn small secondary">Centre Balance &amp; Statement</a></div></div>' +
        '<div class="stat-grid" style="grid-template-columns:repeat(3, 1fr)">' +
        '<button type="button" class="stat" id="cm-kpi-new"><div class="label">New Complaints</div><div class="value" style="color:' + ((d.new_complaints || 0) > 0 ? 'var(--navy)' : 'var(--navy-ink)') + '">' + (d.new_complaints || 0) + '</div><div class="hint">' + (d.unassigned_jobs || 0) + ' needing tech · Click to view</div></button>' +
        '<button type="button" class="stat" id="cm-kpi-open"><div class="label">Pending Complaints</div><div class="value" style="color:' + ((d.pending_complaints || 0) > 0 ? 'var(--amber)' : 'var(--navy-ink)') + '">' + (d.pending_complaints || 0) + '</div><div class="hint">' + (d.overdue_sla || 0) + ' target time overdue · Click to view</div></button>' +
        '<button type="button" class="stat" id="cm-kpi-closed"><div class="label">Closed Complaints</div><div class="value" style="color:var(--green)">' + (d.closed_complaints || 0) + '</div><div class="hint">Completed &amp; closed · Click to view</div></button>' +
        '<button type="button" class="stat" id="cm-kpi-rep"><div class="label">Replacement Requests</div><div class="value">' + (d.replacement_requests || 0) + '</div><div class="hint">' + (d.replacement_pending || 0) + ' pending · ' + (d.replacement_issued || 0) + ' approved · Click to view</div></button>' +
        '<button type="button" class="stat" id="cm-kpi-pay"><div class="label">Total Centre Balance</div><div class="value">Rs. ' + esc(psTotBal) + '</div><div class="hint tnum">Payments Rs.' + esc(psNet) + ' - Damaged Stock Rs.' + esc(psDefVal) + '</div></button>' +
        '<button type="button" class="stat" id="cm-kpi-def"><div class="label">Damaged Parts &rarr; Owner</div><div class="value">' + (d.total_defective_pending_owner || 0) + ' pcs</div><div class="hint">' + (d.total_defective_pending_tech || 0) + ' w/ tech · ' + (d.total_defective_returned_owner || 0) + ' returned · ' + centrePins.length + ' PINs</div></button>' +
        '</div>' +
        '<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px"><h3 style="margin:0">Branch Stock Accountability</h3><span class="small muted">Synchronized live with Owner Warehouse</span></div>' +
        '<div class="rating-pillars" style="grid-template-columns:repeat(6, 1fr)">' +
        '<div class="pillar"><div class="p-lbl">Good Received</div><div class="p-val">' + (d.total_good_received || 0) + '</div></div>' +
        '<div class="pillar"><div class="p-lbl">Issued to Tech</div><div class="p-val">' + (d.total_good_issued_tech || 0) + '</div></div>' +
        '<div class="pillar"><div class="p-lbl">Good On Hand</div><div class="p-val">' + (d.total_good_on_hand || 0) + '</div></div>' +
        '<div class="pillar"><div class="p-lbl">Damaged w/ Tech</div><div class="p-val">' + (d.total_defective_pending_tech || 0) + '</div></div>' +
        '<div class="pillar"><div class="p-lbl">Damaged &rarr; Owner</div><div class="p-val">' + (d.total_defective_pending_owner || 0) + '</div></div>' +
        '<div class="pillar"><div class="p-lbl">Returned to Owner</div><div class="p-val">' + (d.total_defective_returned_owner || 0) + '</div></div>' +
        '</div></div>' +
        '<div class="panel-row">' +
        '<div class="card" style="margin-bottom:0"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><h3 style="margin:0">Technician Dispatch &amp; Workload</h3><a href="#/app/centre-techs" class="btn small secondary">Manage Team</a></div>' +
        '<div class="table-wrap"><table><thead><tr><th>Technician</th><th>Specialization</th><th>Active / Closed</th><th>Spares Held</th><th>Tech Earnings</th><th>Status</th></tr></thead><tbody>' +
        (techs.length ? techs.map(function (t) {
          return '<tr><td><span class="mono strong">' + esc(t.user_code || '') + '</span><div><b>' + esc(t.name) + '</b></div><div class="sub">' + esc(t.mobile || '') + '</div></td>' +
            '<td>' + esc(t.specialization || 'General Service') + (t.joining_date ? '<div class="sub">Joined ' + esc(t.joining_date) + '</div>' : '') + '</td>' +
            '<td class="tnum"><b>' + t.active_jobs + '</b> active · ' + t.completed_jobs + ' closed</td>' +
            '<td class="tnum">' + (t.spares_held_qty || 0) + ' good' + ((t.pending_defective_from_tech || 0) > 0 ? '<div class="sub" style="color:var(--amber)">' + t.pending_defective_from_tech + ' damaged</div>' : '') + '</td>' +
            '<td class="tnum"><b>Rs.' + (t.earnings_total || 0) + '</b><div class="sub">Paid Rs.' + (t.earnings_paid || 0) + ' · Pend Rs.' + (t.earnings_pending || 0) + '</div></td>' +
            '<td>' + statusBadge(t.is_blocked ? 'inactive' : 'active') + '</td></tr>';
        }).join('') : '<tr><td colspan="6"><div class="empty small">No technicians added to this branch yet.</div></td></tr>') +
        '</tbody></table></div></div>' +
        '<div class="card" style="margin-bottom:0"><div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;margin-bottom:10px"><h3 style="margin:0">Branch Serviceable PINs (' + centrePins.length + ')</h3>' +
        '<button type="button" class="btn small" id="cm-add-pin">+ Add PIN(s)</button></div>' +
        '<div class="table-wrap"><table><thead><tr><th>PIN Code</th><th>Location (City / Taluka / State)</th><th>Distance Band</th><th>Open Jobs</th><th>Action</th></tr></thead><tbody>' +
        (centrePins.length ? centrePins.map(function (p) {
          var pinLoc = [p.city, p.taluka ? 'Taluka ' + p.taluka : '', p.district, p.state, 'India'].filter(Boolean).join(', ');
          return '<tr><td class="mono strong">' + esc(p.pin_code) + '</td>' +
            '<td class="small">' + esc(pinLoc || '—') + '</td>' +
            '<td><select aria-label="Distance band for PIN ' + esc(p.pin_code) + '" data-cmpin-band="' + p.id + '" style="width:auto;padding:4px 7px;font-size:12px">' +
            '<option value="local"' + (p.distance_band === 'local' ? ' selected' : '') + '>Local (48h / Rs.180)</option>' +
            '<option value="outside"' + (p.distance_band === 'outside' ? ' selected' : '') + '>Outside (72h / Rs.300)</option>' +
            '<option value="far"' + (p.distance_band === 'far' ? ' selected' : '') + '>Far (72h / Rs.300)</option></select></td>' +
            '<td class="tnum">' + (p.open_complaints_count || 0) + '</td>' +
            '<td><button type="button" class="btn danger small" data-cmpin-del="' + p.id + '" data-cmpin-code="' + esc(p.pin_code) + '">Delete</button></td></tr>';
        }).join('') : '<tr><td colspan="5"><div class="empty small">No PINs mapped to this branch yet.</div></td></tr>') +
        '</tbody></table></div></div></div>' +
        '<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;margin-bottom:10px"><h3 style="margin:0">Branch Stock &amp; Requests</h3>' +
        '<div style="display:flex;gap:6px;flex-wrap:wrap"><button type="button" class="btn small" id="cm-req-stock">+ Request Good</button><button type="button" class="btn small amber" id="cm-ret-owner">Return Damaged</button></div></div>' +
        '<div class="small muted mb">Pending Warehouse Stock Requests: <b>' + (d.pending_stock_requests || 0) + '</b></div>' +
        '<div class="table-wrap"><table><thead><tr><th>Part</th><th>Good On Hand</th><th>Damaged</th></tr></thead><tbody>' +
        (lowParts.length ? lowParts.map(function (p) {
          return '<tr><td><b>' + esc(p.part_name) + '</b>' + (p.model_name ? '<div class="sub">' + esc(p.model_name) + '</div>' : '') + '</td><td>' + badge(p.good_qty + ' left', p.good_qty === 0 ? 'red' : 'amber') + '</td><td class="tnum">' + p.defective_qty + '</td></tr>';
        }).join('') : '<tr><td colspan="3"><div class="empty small">All branch spare parts have &gt; 5 good units.</div></td></tr>') +
        '</tbody></table></div></div>' +
        '<div class="card"><h3>Branch Spare Parts Flow (Good Received · Issued to Tech · Damaged Pending / Returned)</h3>' +
        '<div class="table-wrap"><table><thead><tr><th>Model</th><th>Spare Part</th><th>Good Received</th><th>Good On Hand</th><th>Issued to Tech</th><th>Damaged &rarr; Owner</th><th>Returned to Owner</th><th>Actions</th></tr></thead><tbody>' +
        ledger.map(function (p) {
          return '<tr><td>' + esc(p.model_name || '—') + '</td><td><b>' + esc(p.part_name) + '</b></td>' +
            '<td class="tnum">' + p.good_received + '</td><td class="tnum strong">' + p.good_qty + '</td>' +
            '<td class="tnum">' + p.good_issued_tech + '</td>' +
            '<td class="tnum">' + (p.defective_qty > 0 ? badge(p.defective_qty + ' damaged', 'amber') : '0') + '</td>' +
            '<td class="tnum">' + p.defective_returned_owner + '</td>' +
            '<td style="display:flex;gap:5px;flex-wrap:wrap">' +
            (p.defective_qty > 0 ? '<button type="button" class="btn small amber" data-cmro="' + p.part_id + '" data-pn="' + esc(p.part_name) + '" data-dq="' + p.defective_qty + '">Return Damaged</button>' : '<span class="small muted">—</span>') +
            '</td></tr>';
        }).join('') + '</tbody></table></div>' +
        (techAllocs.length ? '<h4 class="mt">Technician Stock Held &amp; Damaged Parts</h4><div class="table-wrap"><table><thead><tr><th>Technician</th><th>Spare Part</th><th>Good Held</th><th>Damaged Pending</th><th>Handed Back</th><th>Action</th></tr></thead><tbody>' +
          techAllocs.map(function (a) {
            var pendDef = Number(a.defective_qty || 0);
            return '<tr><td><b>' + esc(a.technician_name) + '</b></td><td>' + esc(a.part_name) + '</td><td class="tnum strong">' + a.good_qty + '</td>' +
              '<td class="tnum">' + (pendDef > 0 ? badge(pendDef + ' pending', 'amber') : '0') + '</td><td class="tnum">' + a.defective_handed_back + '</td>' +
              '<td>' + ((pendDef > 0 || a.good_qty > 0)
                ? '<button type="button" class="btn small amber" data-cmcol-tid="' + a.technician_id + '" data-cmcol-pid="' + a.part_id + '" data-cmcol-pn="' + esc(a.part_name) + '" data-cmcol-tn="' + esc(a.technician_name) + '" data-cmcol-max="' + (pendDef > 0 ? pendDef : (a.good_qty || 1)) + '">Collect Damaged</button>'
                : '<span class="small muted">Settled</span>') + '</td></tr>';
          }).join('') + '</tbody></table></div>' : '') +
        '</div>' +
        '<div class="card"><h3>4-Pillar Monthly Rating Breakdown</h3><div class="rating-pillars">' +
        '<div class="pillar"><div class="p-lbl">Customer Feedback (40%)</div><div class="p-val">' + esc(r.feedback_score) + '%</div></div>' +
        '<div class="pillar"><div class="p-lbl">On-Time Repair (25%)</div><div class="p-val">' + esc(r.resolution_time_score) + '%</div></div>' +
        '<div class="pillar"><div class="p-lbl">Pending Backlog (20%)</div><div class="p-val">' + esc(r.pending_complaints_score) + '%</div></div>' +
        '<div class="pillar"><div class="p-lbl">Damaged Returns (15%)</div><div class="p-val">' + esc(r.spare_parts_return_score) + '%</div></div>' +
        '</div></div>' +
        '<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:12px">' +
        '<h3 style="margin:0">Branch Complaints Repair &amp; Dispatch Queue</h3>' +
        '<div class="tabs" style="margin:0;border:0;padding:0">' +
        '<button type="button" class="' + (queueFilter === 'all' ? 'active' : '') + '" data-qf="all">All (' + allComps.length + ')</button>' +
        '<button type="button" class="' + (queueFilter === 'unassigned' ? 'active' : '') + '" data-qf="unassigned">Needs Tech (' + (d.unassigned_jobs || 0) + ')</button>' +
        '<button type="button" class="' + (queueFilter === 'hc_due' ? 'active' : '') + '" data-qf="hc_due">Happy Code Due (' + allComps.filter(function (c) { return c.status === 'service_completed'; }).length + ')</button>' +
        '<button type="button" class="' + (queueFilter === 'open' ? 'active' : '') + '" data-qf="open">Open (' + d.pending_complaints + ')</button>' +
        '<button type="button" class="' + (queueFilter === 'closed' ? 'active' : '') + '" data-qf="closed">Closed (' + d.closed_complaints + ')</button>' +
        '</div></div><div class="table-wrap"><table><thead><tr><th>Complaint</th><th>Customer, Address &amp; PIN</th><th>Product</th><th>Technician</th><th>Status</th><th>Action</th></tr></thead><tbody id="cm-qbody"></tbody></table></div></div>';

      var cmAddPinBtn = body.querySelector('#cm-add-pin');
      if (cmAddPinBtn) cmAddPinBtn.onclick = function () {
        var m = openModal('Add Branch PIN Code(s)',
          '<div class="field"><label for="cmp-pins">6-Digit PIN Code(s) *</label><input id="cmp-pins" placeholder="e.g. 411005, 411006"></div>' +
          '<div class="mb" id="cmp-pins-note"></div>' +
          '<div class="field"><label for="cmp-band">Distance Band *</label><select id="cmp-band"><option value="local">Local (48h / Rs.180)</option><option value="outside">Outside (72h / Rs.300)</option><option value="far">Far (72h / Rs.300)</option></select></div>' +
          '<div class="modal-actions"><button type="button" class="btn" id="cmp-go">Save Branch PIN(s)</button></div>'
        );
        bindMultiPinPreview(m.querySelector('#cmp-pins'), m.querySelector('#cmp-pins-note'));
        m.querySelector('#cmp-go').onclick = async function () {
          try {
            var res = await Api.post('/api/v1/centre/pins', {
              pin_codes: m.querySelector('#cmp-pins').value,
              distance_band: m.querySelector('#cmp-band').value
            });
            toast('Branch PIN added' + (res.synced_complaints ? ' · synced ' + res.synced_complaints + ' complaint(s)' : ''), 'success');
            closeModal();
            load(true);
          } catch (e) { toast(e.message, 'error'); }
        };
      };
      body.querySelectorAll('[data-cmpin-band]').forEach(function (sel) {
        sel.onchange = async function () {
          try {
            var res = await Api.put('/api/v1/centre/pins/' + sel.dataset.cmpinBand, { distance_band: sel.value });
            toast('Updated PIN band' + (res.synced_complaints ? ' · synced ' + res.synced_complaints + ' complaint(s)' : ''), 'success');
            load(true);
          } catch (e) { toast(e.message, 'error'); load(true); }
        };
      });
      body.querySelectorAll('[data-cmpin-del]').forEach(function (btn) {
        btn.onclick = async function () {
          try {
            var res = await Api.del('/api/v1/centre/pins/' + btn.dataset.cmpinDel);
            toast('Removed PIN ' + btn.dataset.cmpinCode + (res.synced_complaints ? ' (' + res.synced_complaints + ' complaint(s) unassigned)' : ''), 'success');
            load(true);
          } catch (e) { toast(e.message, 'error'); }
        };
      });

      function openReturnOwnerModal(defaultPartId, maxDef) {
        var m = openModal('Return Defective Spare Part to Owner',
          '<div class="field"><label>Spare Part *</label><select id="ro-p">' + ledger.map(function (p) { return '<option value="' + p.part_id + '"' + (defaultPartId && p.part_id === defaultPartId ? ' selected' : '') + '>' + esc((p.model_name ? p.model_name + ' — ' : '') + p.part_name + ' (' + p.defective_qty + ' defective)') + '</option>'; }).join('') + '</select></div>' +
          '<div class="field"><label>Defective Qty *</label><input id="ro-q" type="number" min="1" value="' + (maxDef || 1) + '"></div>' +
          '<div class="modal-actions"><button type="button" class="btn amber" id="ro-go">Return Defective to Owner</button></div>'
        );
        m.querySelector('#ro-go').onclick = async function () {
          try {
            await Api.post('/api/v1/centre/parts/return-owner', { part_id: Number(m.querySelector('#ro-p').value), qty: Number(m.querySelector('#ro-q').value) });
            toast('Defective part returned to Owner', 'success'); closeModal(); load(true);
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
            toast('Stock request sent to Owner', 'success'); closeModal(); load(true);
          } catch (e) { toast(e.message, 'error'); }
        };
      };
      var cmRetBtn = body.querySelector('#cm-ret-owner');
      if (cmRetBtn) cmRetBtn.onclick = function () { openReturnOwnerModal(); };
      body.querySelectorAll('[data-cmro]').forEach(function (b) { b.onclick = function () { openReturnOwnerModal(Number(b.dataset.cmro), Number(b.dataset.dq || 1)); }; });

      body.querySelectorAll('[data-cmcol-tid]').forEach(function (b) {
        b.onclick = function () {
          var m = openModal('Collect Defective Part from ' + b.dataset.cmcolTn,
            '<div class="callout" style="margin-top:0">Spare Part: <b>' + esc(b.dataset.cmcolPn) + '</b></div>' +
            '<div class="field"><label for="cmcd-q">Defective Qty Collected *</label><input id="cmcd-q" type="number" min="1" max="' + esc(b.dataset.cmcolMax) + '" value="' + esc(b.dataset.cmcolMax) + '"></div>' +
            '<div class="modal-actions"><button type="button" class="btn amber" id="cmcd-go">Receive Defective into Centre Stock</button></div>'
          );
          m.querySelector('#cmcd-go').onclick = async function () {
            try {
              await Api.post('/api/v1/centre/parts/receive-defective-tech', {
                technician_id: Number(b.dataset.cmcolTid),
                part_id: Number(b.dataset.cmcolPid),
                qty: Number(m.querySelector('#cmcd-q').value)
              });
              toast('Defective part collected into Centre stock', 'success');
              closeModal();
              load(true);
            } catch (e) { toast(e.message, 'error'); }
          };
        };
      });

      function renderQueueRows() {
        var qb = document.getElementById('cm-qbody');
        if (!qb) return;
        var filtered = allComps.filter(function (c) {
          var isClosed = c.status === 'closed' || c.status === 'cancelled';
          if (queueFilter === 'unassigned') return !isClosed && !c.technician_id;
          if (queueFilter === 'hc_due') return c.status === 'service_completed';
          if (queueFilter === 'open') return !isClosed;
          if (queueFilter === 'closed') return c.status === 'closed';
          return true;
        });
        if (!filtered.length) {
          qb.innerHTML = '<tr><td colspan="6"><div class="empty small">No complaints in this view.</div></td></tr>';
          return;
        }
        filtered.sort(function (a, b) {
          var aClosed = (a.status === 'closed' || a.status === 'cancelled') ? 1 : 0;
          var bClosed = (b.status === 'closed' || b.status === 'cancelled') ? 1 : 0;
          if (aClosed !== bClosed) return aClosed - bClosed;
          var aNew = (a.status === 'centre_assigned' || a.status === 'registered' || !a.technician_id) ? 0 : 1;
          var bNew = (b.status === 'centre_assigned' || b.status === 'registered' || !b.technician_id) ? 0 : 1;
          if (aNew !== bNew) return aNew - bNew;
          return 0;
        });
        qb.innerHTML = filtered.slice(0, 30).map(function (c) {
          var actLbl = c.status === 'closed' || c.status === 'cancelled'
            ? 'View'
            : (!c.technician_id ? 'Assign Tech' : (c.status === 'service_completed' ? 'Verify / Close' : 'Update Repair'));
          var actCls = c.status === 'service_completed' ? 'amber' : (!c.technician_id ? '' : 'secondary');
          var addrLine = [c.area, c.city].filter(Boolean).join(', ');
          return '<tr><td class="mono strong">' + esc(c.complaint_no) + '</td>' +
            '<td><b>' + esc(c.customer_name) + '</b><div class="sub">' + esc(c.customer_mobile || '') + (addrLine ? ' · ' + esc(addrLine) : '') + (c.pin_code ? ' · PIN ' + esc(c.pin_code) : '') + '</div></td>' +
            '<td>' + esc((c.product_name || '') + (c.model_name ? ' · ' + c.model_name : '')) + '</td>' +
            '<td>' + esc(c.technician_name || 'Unassigned') + '</td>' +
            '<td>' + statusBadge(c.status) + '</td>' +
            '<td><button type="button" class="btn small ' + actCls + '" data-cmq="' + c.id + '">' + actLbl + '</button></td></tr>';
        }).join('');
        qb.querySelectorAll('[data-cmq]').forEach(function (btn) {
          btn.onclick = function () { openComplaintDetail(Number(btn.dataset.cmq), function () { load(true); }); };
        });
      }

      body.querySelectorAll('[data-qf]').forEach(function (btn) {
        btn.onclick = function () {
          queueFilter = btn.dataset.qf;
          body.querySelectorAll('[data-qf]').forEach(function (b) { b.classList.toggle('active', b === btn); });
          renderQueueRows();
        };
      });
      var kNew = document.getElementById('cm-kpi-new');
      if (kNew) kNew.onclick = function () { location.hash = '#/app/complaints?status=centre_assigned'; };
      var kOpen = document.getElementById('cm-kpi-open');
      if (kOpen) kOpen.onclick = function () { location.hash = '#/app/complaints?status=pending'; };
      var kClosed = document.getElementById('cm-kpi-closed');
      if (kClosed) kClosed.onclick = function () { location.hash = '#/app/complaints?status=closed'; };
      var kRep = document.getElementById('cm-kpi-rep');
      if (kRep) kRep.onclick = function () { location.hash = '#/app/replacements'; };
      var kPay = document.getElementById('cm-kpi-pay');
      if (kPay) kPay.onclick = function () { location.hash = '#/app/payments'; };
      var kDef = document.getElementById('cm-kpi-def');
      if (kDef) kDef.onclick = function () { location.hash = '#/app/stock'; };
      renderQueueRows();
      } catch (e) {
        if (!silent) showAlert(body, e.message || 'Unable to load centre dashboard.', 'error');
      }
    }
    load(false);
    startPanelAutoRefresh('#/app/centre-dashboard', load, 5000);
  }

  async function renderCentreTechs() {
    renderStaffShell('#/app/centre-techs', 'My Branch Technicians', '<div class="loading"><div class="spinner"></div>Loading technicians…</div>');
    var body = document.getElementById('main-body');
    async function load() {
      try {
        var items = Api.itemsOf(await Api.get('/api/v1/centre/technicians')).items;
        body.innerHTML =
          renderFlowGuide('How Branch Technicians Connect to Jobs, Stock & Earnings', 'Add your field technicians here so you can assign them to complaints and track spare parts in their bag.', [
            ['Assign to Complaints', 'Active technicians appear immediately in the complaint assignment dropdown.'],
            ['Track Bag Stock', 'See good spare parts and damaged parts pending collection from each technician.'],
            ['Technician Earnings', 'Jobs closed by a technician roll into their branch earnings summary.']
          ]) +
          '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:12px">' +
          '<p class="small muted mb-0">Manage your branch field team list, specialization, spare part issuance, damaged returns, and technician earnings.</p>' +
          '<button type="button" class="btn small" id="ct-add">+ Add Field Technician</button></div>' +
          '<div class="table-wrap"><table><thead><tr><th>Technician &amp; Staff ID</th><th>Specialization</th><th>Contact</th><th>Jobs</th><th>Spares / Damaged Held</th><th>Tech Earnings</th><th>Status</th><th>Action</th></tr></thead><tbody>' +
          items.map(function (t) {
            return '<tr><td><span class="mono strong">' + esc(t.user_code || '') + '</span><div><b>' + esc(t.name) + '</b></div>' + (t.joining_date ? '<div class="sub">Joined: ' + esc(t.joining_date) + '</div>' : '') + '</td>' +
              '<td>' + esc(t.specialization || 'General Service') + '</td>' +
              '<td><span class="mono">' + esc(t.mobile) + '</span><div class="sub">' + esc(t.email) + '</div></td>' +
              '<td class="tnum"><b>' + (t.active_jobs || 0) + '</b> active<div class="sub">' + (t.completed_jobs || 0) + ' closed</div></td>' +
              '<td class="tnum"><b>' + (t.spares_held_qty || 0) + '</b> good<div class="sub">' + ((t.pending_defective_from_tech || 0) > 0 ? badge(t.pending_defective_from_tech + ' damaged', 'amber') : '0 damaged') + '</div></td>' +
              '<td class="tnum"><b>Rs.' + (t.earnings_total || 0) + '</b><div class="sub">Paid Rs.' + (t.earnings_paid || 0) + ' · Pend Rs.' + (t.earnings_pending || 0) + '</div></td>' +
              '<td>' + statusBadge(t.is_blocked ? 'inactive' : 'active') + '</td>' +
              '<td style="display:flex;gap:6px;flex-wrap:wrap">' +
              ((t.earnings_pending || 0) > 0 ? '<a href="#/app/payments" class="btn amber small">Pay Balance</a>' : '') +
              (!t.is_blocked
                ? '<button type="button" class="btn danger small" data-ctd="' + t.id + '">Deactivate</button>'
                : '<button type="button" class="btn small" data-ctr="' + t.id + '">Reactivate</button>') +
              '</td></tr>';
          }).join('') + '</tbody></table></div>';

        body.querySelector('#ct-add').onclick = function () {
          var m = openModal('Add Branch Field Technician',
            '<div class="form-row"><div class="field"><label>Technician Name *</label><input id="ctn"></div><div class="field"><label>Mobile Number *</label><input id="ctm" type="tel"></div></div>' +
            buildMobileOtpHtml('ct', 'Technician Mobile Verification (SMS OTP)') +
            '<div class="form-row"><div class="field"><label>Specialization</label><input id="ctn-spec" placeholder="e.g. Ceiling Fans & Brushless Motors"></div><div class="field"><label>Joining Date</label><input id="ctn-join" type="date" value="' + new Date().toISOString().slice(0, 10) + '"></div></div>' +
            '<div class="form-row"><div class="field"><label>Email ID (Optional)</label><input id="cte" type="email" placeholder="Auto-generated if blank"></div><div class="field"><label>Reference Password (min 6 chars) *</label><input id="ctpw" type="password"></div></div>' +
            '<div class="modal-actions"><button type="button" class="btn" id="ct-go">Add Technician to Team List</button></div>'
          );
          var ctOtp = bindPublicMobileOtp('ct', 'ctm', 'technician', { staff: true });
          m.querySelector('#ct-go').onclick = async function () {
            if (ctOtp.isBlocked()) return;
            try {
              await Api.post('/api/v1/centre/technicians', {
                name: m.querySelector('#ctn').value,
                mobile: m.querySelector('#ctm').value,
                mobile_otp_token: ctOtp.getToken() || undefined,
                specialization: m.querySelector('#ctn-spec').value.trim() || undefined,
                joining_date: m.querySelector('#ctn-join').value || undefined,
                email: m.querySelector('#cte').value.trim() || undefined,
                password: m.querySelector('#ctpw').value
              });
              toast('Technician added to branch roster', 'success'); closeModal(); load();
            } catch (e) { toast(e.message, 'error'); }
          };
        };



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

  // ---------- 18. PURCHASE & VENDORS + SALES & INVOICES + CENTRE OWNER INVOICES ----------
  function fmtRs(n) {
    return 'Rs. ' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function payBadge(st) {
    if (st === 'paid') return badge('Paid', 'green');
    if (st === 'partial') return badge('Partial', 'amber');
    return badge('Unpaid', 'red');
  }
  function gstBreakdownText(row) {
    if (!row || row.gst_type === 'none' || !row.gst_total) return 'No GST';
    if (row.gst_type === 'igst') return 'IGST ' + fmtRs(row.igst_amount);
    return 'CGST ' + fmtRs(row.cgst_amount) + ' + SGST ' + fmtRs(row.sgst_amount);
  }
  function renderAttachmentBox(url, title) {
    var s = String(url || '').trim();
    if (!s) return '<span class="muted">No bill attachment uploaded</span>';
    if (/^data:application\/pdf/i.test(s) || /\.pdf(\?|$)/i.test(s)) {
      return '<a class="btn secondary small" href="' + esc(mediaSrc(s)) + '" download="' + esc((title || 'bill') + '.pdf') + '">Download Uploaded PDF</a>';
    }
    return renderMediaPreview(s, title || 'Supplier Bill');
  }

  function openVendorModal(existing, onSaved) {
    var isEdit = Boolean(existing && existing.id);
    var v = existing || {};
    var m = openModal(isEdit ? ('Edit Vendor — ' + v.name) : 'Add New Vendor / Supplier',
      '<div class="form-row">' +
      '<div class="field"><label for="vn-nm">Vendor / Company Name *</label><input id="vn-nm" value="' + esc(v.name || '') + '" placeholder="e.g. Apex Copper Windings Pvt Ltd"></div>' +
      '<div class="field"><label for="vn-gst">GSTIN</label><input id="vn-gst" maxlength="15" value="' + esc(v.gstin || '') + '" placeholder="27AABCA1234D1Z5" style="text-transform:uppercase"></div>' +
      '</div>' +
      '<div class="form-row cols-3">' +
      '<div class="field"><label for="vn-cp">Contact Person</label><input id="vn-cp" value="' + esc(v.contact_person || '') + '" placeholder="Full Name"></div>' +
      '<div class="field"><label for="vn-mb">Mobile</label><input id="vn-mb" type="tel" value="' + esc(v.mobile || '') + '" placeholder="98XXXXXXXX"></div>' +
      '<div class="field"><label for="vn-em">Email</label><input id="vn-em" type="email" value="' + esc(v.email || '') + '" placeholder="billing@vendor.com"></div>' +
      '</div>' +
      '<div class="form-row cols-3">' +
      '<div class="field"><label for="vn-pin">6-Digit PIN Code</label><input id="vn-pin" maxlength="6" value="' + esc(v.pin_code || '') + '" placeholder="411026"></div>' +
      '<div class="field"><label for="vn-ct">City / Town</label><input id="vn-ct" value="' + esc(v.city || '') + '" placeholder="Auto-filled by PIN"></div>' +
      '<div class="field"><label for="vn-tal">Taluka / Tehsil</label><input id="vn-tal" value="' + esc(v.taluka || '') + '" placeholder="Auto-filled by PIN"></div>' +
      '</div>' +
      '<div class="form-row">' +
      '<div class="field"><label for="vn-dist">District</label><input id="vn-dist" value="' + esc(v.district || '') + '" placeholder="Auto-filled by PIN"></div>' +
      '<div class="field"><label for="vn-st">State</label><input id="vn-st" value="' + esc(v.state || 'Maharashtra') + '"></div>' +
      '</div>' +
      '<div class="field"><label for="vn-addr">Address</label><input id="vn-addr" value="' + esc(v.address || '') + '" placeholder="Industrial Estate / Plot / Street"></div>' +
      '<div class="small muted mb" id="vn-pin-note"></div>' +
      '<div class="modal-actions"><button type="button" class="btn" id="vn-go">' + (isEdit ? 'Save Changes' : 'Save Vendor') + '</button></div>',
      true
    );
    bindPinAutofill(m.querySelector('#vn-pin'), {
      city: m.querySelector('#vn-ct'),
      taluka: m.querySelector('#vn-tal'),
      district: m.querySelector('#vn-dist'),
      state: m.querySelector('#vn-st')
    }, m.querySelector('#vn-pin-note'));

    m.querySelector('#vn-go').onclick = async function () {
      var payload = {
        name: m.querySelector('#vn-nm').value.trim(),
        gstin: m.querySelector('#vn-gst').value.trim().toUpperCase() || null,
        contact_person: m.querySelector('#vn-cp').value.trim() || null,
        mobile: m.querySelector('#vn-mb').value.trim() || null,
        email: m.querySelector('#vn-em').value.trim() || null,
        pin_code: m.querySelector('#vn-pin').value.trim() || null,
        city: m.querySelector('#vn-ct').value.trim() || null,
        taluka: m.querySelector('#vn-tal').value.trim() || null,
        district: m.querySelector('#vn-dist').value.trim() || null,
        state: m.querySelector('#vn-st').value.trim() || null,
        address: m.querySelector('#vn-addr').value.trim() || null
      };
      if (!payload.name) { toast('Vendor name is required', 'error'); return; }
      try {
        var saved = isEdit
          ? await Api.put('/api/v1/vendors/' + v.id, payload)
          : await Api.post('/api/v1/vendors', payload);
        toast(isEdit ? 'Vendor updated' : ('Vendor added: ' + saved.name), 'success');
        closeModal();
        if (onSaved) onSaved(saved);
      } catch (e) { toast(e.message, 'error'); }
    };
  }

  async function openPurchaseFormModal(vendorsArg, existingBill, onSaved) {
    try {
      var [ov, venRes] = await Promise.all([
        Api.get('/api/v1/inventory/overview'),
        vendorsArg ? Promise.resolve({ items: vendorsArg }) : Api.get('/api/v1/vendors')
      ]);
      var vendors = Api.itemsOf(venRes).items;
      var products = ov.products || [];
      var ranges = ov.ranges || [];
      var models = ov.models || [];
      var spareParts = ov.spare_parts || [];
      var isEdit = Boolean(existingBill && existingBill.id);
      var activeVendors = vendors.filter(function (v) { return v.active || (isEdit && Number(v.id) === Number(existingBill.vendor_id)); });
      var firstProd = products[0] || null;
      var firstRange = firstProd ? ranges.find(function (r) { return r.product_id === firstProd.id; }) : null;
      var firstModel = firstRange ? models.find(function (m) { return m.range_id === firstRange.id; }) : (models[0] || null);
      var firstPart = firstModel ? spareParts.find(function (pt) { return pt.model_id === firstModel.id; }) : (spareParts[0] || null);

      function inferProductId(it) {
        if (it.product_id) return Number(it.product_id);
        var mod = it.model_id ? models.find(function (m) { return m.id === Number(it.model_id); }) : null;
        return mod ? mod.product_id : (firstProd ? firstProd.id : null);
      }
      function inferRangeId(it) {
        if (it.range_id) return Number(it.range_id);
        var mod = it.model_id ? models.find(function (m) { return m.id === Number(it.model_id); }) : null;
        return mod ? mod.range_id : (firstRange ? firstRange.id : null);
      }

      var lines = isEdit && (existingBill.items || []).length
        ? existingBill.items.map(function (it) {
            return {
              item_type: it.item_type || (it.part_id ? 'part' : 'finished_product'),
              stock_condition: it.stock_condition === 'defective' ? 'defective' : 'good',
              product_id: inferProductId(it),
              range_id: inferRangeId(it),
              model_id: it.model_id ? Number(it.model_id) : (firstModel ? firstModel.id : null),
              part_id: it.part_id ? Number(it.part_id) : null,
              qty: Number(it.qty || 1),
              rate: Number(it.rate || 0),
              gst_percent: Number(it.gst_percent != null ? it.gst_percent : 18),
              generate_serial_batch: Boolean(it.batch_id),
              mfg_date: existingBill.bill_date || new Date().toISOString().slice(0, 10)
            };
          })
        : [{
            item_type: firstPart ? 'part' : 'finished_product',
            stock_condition: '',
            product_id: firstProd ? firstProd.id : null,
            range_id: firstRange ? firstRange.id : null,
            model_id: firstModel ? firstModel.id : null,
            part_id: firstPart ? firstPart.id : null,
            qty: 10,
            rate: 250,
            gst_percent: 18,
            generate_serial_batch: false,
            mfg_date: new Date().toISOString().slice(0, 10)
          }];

      var m = openModal(
        isEdit ? ('Edit Purchase Bill — ' + existingBill.purchase_no) : 'New Purchase Bill (Spare Parts & Finished Units)',
        '<div class="form-row cols-3">' +
        '<div class="field"><label for="npb-v">Vendor / Supplier *</label><select id="npb-v">' +
        (activeVendors.length ? activeVendors.map(function (v) {
          var sel = isEdit && Number(v.id) === Number(existingBill.vendor_id) ? ' selected' : '';
          return '<option value="' + v.id + '"' + sel + '>' + esc(v.name + (v.city ? ' (' + v.city + ')' : '')) + '</option>';
        }).join('') : '<option value="">No active vendor — add one first</option>') +
        '</select></div>' +
        '<div class="field"><label for="npb-sbn">Supplier Bill / Slip No.</label><input id="npb-sbn" value="' + esc(isEdit ? (existingBill.supplier_bill_no || '') : '') + '" placeholder="e.g. ACW/26-27/114"></div>' +
        '<div class="field"><label for="npb-date">Bill Date *</label><input id="npb-date" type="date" value="' + esc(isEdit ? existingBill.bill_date : new Date().toISOString().slice(0, 10)) + '"></div>' +
        '</div>' +
        '<div class="form-row cols-3">' +
        '<div class="field"><label for="npb-gst">GST Treatment</label><select id="npb-gst">' +
        '<option value="cgst_sgst"' + (isEdit && existingBill.gst_type === 'cgst_sgst' ? ' selected' : '') + '>CGST + SGST (Intra-State)</option>' +
        '<option value="igst"' + (isEdit && existingBill.gst_type === 'igst' ? ' selected' : '') + '>IGST (Inter-State)</option>' +
        '<option value="none"' + (isEdit && existingBill.gst_type === 'none' ? ' selected' : '') + '>No GST</option></select></div>' +
        '<div class="field"><label for="npb-file">' + (isEdit ? 'Replace Bill Photo / PDF (Optional)' : 'Bill Photo / PDF (Optional)') + '</label><input id="npb-file" type="file" accept="image/*,.pdf"></div>' +
        '<div class="field"><label for="npb-note">Notes</label><input id="npb-note" value="' + esc(isEdit ? (existingBill.notes || '') : '') + '" placeholder="Batch / inward remarks"></div>' +
        '</div>' +
        (isEdit ? '<div class="callout" style="margin-top:0;margin-bottom:10px">Editing updates Warehouse Stock &amp; Finished Stock safely. Existing serial batches matching the same model &amp; quantity are preserved; payments &amp; debit notes stay linked.</div>' : '') +
        '<div style="display:flex;justify-content:space-between;align-items:center;margin:8px 0">' +
        '<h4 style="margin:0">Bill Line Items (Product &rsaquo; Range &rsaquo; Model &rsaquo; Spare Part)</h4>' +
        '<button type="button" class="btn secondary small" id="npb-add-line">+ Add Line Item</button>' +
        '</div>' +
        '<div id="npb-lines"></div>' +
        '<div class="inv-totals-box" id="npb-totals"></div>' +
        (isEdit ? '' : (
          '<div class="card" style="background:#F8FAFC;margin-bottom:0">' +
          '<h4 style="margin-bottom:8px">Initial Payment to Vendor (Optional — Leave 0 for Unpaid)</h4>' +
          '<div class="form-row cols-3">' +
          '<div class="field"><label for="npb-pamt">Amount Paid Now (Rs.)</label><input id="npb-pamt" type="number" step="0.01" min="0" value="0"></div>' +
          '<div class="field"><label for="npb-pmode">Mode</label><select id="npb-pmode"><option value="NEFT">NEFT</option><option value="UPI">UPI</option><option value="RTGS">RTGS</option><option value="Bank Transfer">Bank Transfer</option><option value="Cheque">Cheque</option><option value="Cash">Cash</option></select></div>' +
          '<div class="field"><label for="npb-pref">Transaction Ref No.</label><input id="npb-pref" placeholder="Optional Ref No."></div>' +
          '</div></div>'
        )) +
        '<div class="modal-actions">' +
        '<button type="button" class="btn secondary" id="npb-cancel">Cancel</button>' +
        '<button type="button" class="btn" id="npb-save">' + (isEdit ? 'Save Bill Changes &amp; Sync Stock' : 'Save Purchase Bill &amp; Restock Warehouse') + '</button>' +
        '</div>',
        true
      );

      var linesEl = m.querySelector('#npb-lines');
      var totalsEl = m.querySelector('#npb-totals');

      function refreshTotals() {
        var gstType = m.querySelector('#npb-gst').value;
        var sub = 0, gst = 0;
        lines.forEach(function (ln) {
          var tax = Math.round((Number(ln.qty || 0) * Number(ln.rate || 0)) * 100) / 100;
          var pct = gstType === 'none' ? 0 : Number(ln.gst_percent || 0);
          var gAmt = Math.round(((tax * pct) / 100) * 100) / 100;
          sub += tax;
          gst += gAmt;
        });
        sub = Math.round(sub * 100) / 100;
        gst = Math.round(gst * 100) / 100;
        var grand = Math.round((sub + gst) * 100) / 100;
        var gstSubLbl = gstType === 'cgst_sgst'
          ? ('CGST ' + fmtRs(gst / 2) + ' + SGST ' + fmtRs(gst / 2))
          : (gstType === 'igst' ? ('IGST ' + fmtRs(gst)) : 'No GST');
        totalsEl.innerHTML =
          '<div class="tot-item"><div class="tot-lbl">Amount Before GST</div><div class="tot-val">' + fmtRs(sub) + '</div></div>' +
          '<div class="tot-item"><div class="tot-lbl">GST Total</div><div class="tot-val">' + fmtRs(gst) + '</div><div class="small muted">' + esc(gstSubLbl) + '</div></div>' +
          '<div class="tot-item"><div class="tot-lbl">Grand Total</div><div class="tot-val" style="color:var(--navy)">' + fmtRs(grand) + '</div></div>';
      }

      function renderLines() {
        var gstType = m.querySelector('#npb-gst').value;
        linesEl.innerHTML = lines.map(function (ln, idx) {
          var pRanges = ranges.filter(function (r) { return r.product_id === Number(ln.product_id); });
          if (!pRanges.some(function (r) { return r.id === Number(ln.range_id); })) {
            ln.range_id = pRanges[0] ? pRanges[0].id : null;
          }
          var rModels = models.filter(function (mod) { return mod.range_id === Number(ln.range_id); });
          if (!rModels.some(function (mod) { return mod.id === Number(ln.model_id); })) {
            ln.model_id = rModels[0] ? rModels[0].id : null;
          }
          var mParts = spareParts.filter(function (pt) { return pt.model_id === Number(ln.model_id); });
          if (ln.item_type === 'part' && !mParts.some(function (pt) { return pt.id === Number(ln.part_id); })) {
            ln.part_id = mParts[0] ? mParts[0].id : null;
          }
          var selModelObj = models.find(function (mod) { return mod.id === Number(ln.model_id); });
          var tax = Math.round((Number(ln.qty || 0) * Number(ln.rate || 0)) * 100) / 100;
          var pct = gstType === 'none' ? 0 : Number(ln.gst_percent || 0);
          var lineTot = Math.round((tax + (tax * pct) / 100) * 100) / 100;

          return '<div class="inv-line-card" data-lidx="' + idx + '">' +
            '<div class="inv-line-head">' +
            '<b>Line #' + (idx + 1) + '</b>' +
            '<div style="display:flex;align-items:center;gap:10px">' +
            '<span class="small strong">Item Total: ' + fmtRs(lineTot) + '</span>' +
            (lines.length > 1 ? '<button type="button" class="btn danger small" data-rm-line="' + idx + '">Remove</button>' : '') +
            '</div></div>' +
            '<div class="inv-line-grid">' +
            '<div class="field"><label>Item Type</label><select data-lf="item_type" data-idx="' + idx + '">' +
            '<option value="part"' + (ln.item_type === 'part' ? ' selected' : '') + '>Spare Part</option>' +
            '<option value="finished_product"' + (ln.item_type === 'finished_product' ? ' selected' : '') + '>Finished Product</option>' +
            '</select></div>' +
            '<div class="field"><label>Product</label><select data-lf="product_id" data-idx="' + idx + '">' +
            products.map(function (p) { return '<option value="' + p.id + '"' + (Number(ln.product_id) === p.id ? ' selected' : '') + '>' + esc(p.name) + '</option>'; }).join('') +
            '</select></div>' +
            '<div class="field"><label>Range</label><select data-lf="range_id" data-idx="' + idx + '">' +
            (pRanges.length ? pRanges.map(function (r) { return '<option value="' + r.id + '"' + (Number(ln.range_id) === r.id ? ' selected' : '') + '>' + esc(r.name + ' (' + r.code + ')') + '</option>'; }).join('') : '<option value="">No ranges</option>') +
            '</select></div>' +
            '<div class="field"><label>Model</label><select data-lf="model_id" data-idx="' + idx + '">' +
            (rModels.length ? rModels.map(function (mod) { return '<option value="' + mod.id + '"' + (Number(ln.model_id) === mod.id ? ' selected' : '') + '>' + esc(mod.name + ' (' + mod.code + ')') + '</option>'; }).join('') : '<option value="">No models</option>') +
            '</select></div>' +
            '<div class="field"><label>Stock Condition *</label><select data-lf="stock_condition" data-idx="' + idx + '" required>' +
            '<option value=""' + (!ln.stock_condition ? ' selected' : '') + '>-- Select Condition --</option>' +
            '<option value="good"' + (ln.stock_condition === 'good' ? ' selected' : '') + '>Good Stock</option>' +
            '<option value="defective"' + (ln.stock_condition === 'defective' ? ' selected' : '') + '>Defective Stock</option>' +
            '</select></div>' +
            (ln.item_type === 'part'
              ? '<div class="field span-9"><label>Spare Part (' + (ln.stock_condition === 'defective' ? 'Adds to WH Defective Stock' : (ln.stock_condition === 'good' ? 'Adds to WH Good Stock' : 'Select Stock Condition first')) + ')</label><select data-lf="part_id" data-idx="' + idx + '">' +
                (mParts.length ? mParts.map(function (pt) { return '<option value="' + pt.id + '"' + (Number(ln.part_id) === pt.id ? ' selected' : '') + '>' + esc(pt.name + ' (Good: ' + pt.warehouse_good + ' | Def: ' + (pt.warehouse_defective || 0) + ')') + '</option>'; }).join('') : '<option value="">No spare parts on this model</option>') +
                '</select></div>'
              : '<div class="field span-9"><label>Finished Units (' + esc(selModelObj ? ('Good: ' + (selModelObj.finished_good_qty || 0) + ' | Def: ' + (selModelObj.finished_defective_qty || 0)) : '') + ')</label>' +
                '<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;min-height:38px">' +
                '<label class="checkbox-row" style="font-size:12.5px"><input type="checkbox" data-lf="generate_serial_batch" data-idx="' + idx + '"' + (ln.generate_serial_batch ? ' checked' : '') + '> <span>Auto-Generate Serial Batch</span></label>' +
                (ln.generate_serial_batch ? '<input type="date" data-lf="mfg_date" data-idx="' + idx + '" value="' + esc(ln.mfg_date || new Date().toISOString().slice(0, 10)) + '" style="width:auto;padding:5px 8px">' : '') +
                '</div></div>') +
            '<div class="field span-4"><label>Qty *</label><input type="number" min="1" step="1" data-lf="qty" data-idx="' + idx + '" value="' + ln.qty + '"></div>' +
            '<div class="field span-4"><label>Rate (Rs.) *</label><input type="number" min="0" step="0.01" data-lf="rate" data-idx="' + idx + '" value="' + ln.rate + '"></div>' +
            '<div class="field span-4"><label>GST %</label><input type="number" min="0" max="40" step="0.5" data-lf="gst_percent" data-idx="' + idx + '" value="' + (gstType === 'none' ? 0 : ln.gst_percent) + '"' + (gstType === 'none' ? ' disabled' : '') + '></div>' +
            '</div></div>';
        }).join('');

        linesEl.querySelectorAll('[data-rm-line]').forEach(function (b) {
          b.onclick = function () { lines.splice(Number(b.dataset.rmLine), 1); renderLines(); refreshTotals(); };
        });
        linesEl.querySelectorAll('select[data-lf], input[type="checkbox"][data-lf], input[type="date"][data-lf]').forEach(function (el) {
          el.onchange = function () {
            var i = Number(el.dataset.idx), f = el.dataset.lf;
            if (el.type === 'checkbox') lines[i][f] = el.checked;
            else if (f === 'product_id' || f === 'range_id' || f === 'model_id' || f === 'part_id') lines[i][f] = el.value ? Number(el.value) : null;
            else lines[i][f] = el.value;
            renderLines();
            refreshTotals();
          };
        });
        linesEl.querySelectorAll('input[type="number"][data-lf]').forEach(function (el) {
          el.oninput = function () {
            var i = Number(el.dataset.idx), f = el.dataset.lf;
            lines[i][f] = Number(el.value || 0);
            var card = el.closest('.inv-line-card');
            var gstTypeNow = m.querySelector('#npb-gst').value;
            var taxNow = Math.round((Number(lines[i].qty || 0) * Number(lines[i].rate || 0)) * 100) / 100;
            var pctNow = gstTypeNow === 'none' ? 0 : Number(lines[i].gst_percent || 0);
            var totNow = Math.round((taxNow + (taxNow * pctNow) / 100) * 100) / 100;
            var lbl = card ? card.querySelector('.inv-line-head .strong') : null;
            if (lbl) lbl.textContent = 'Item Total: ' + fmtRs(totNow);
            refreshTotals();
          };
        });
      }

      m.querySelector('#npb-gst').onchange = function () { renderLines(); refreshTotals(); };
      m.querySelector('#npb-add-line').onclick = function () {
        lines.push({
          item_type: 'part',
          stock_condition: '',
          product_id: firstProd ? firstProd.id : null,
          range_id: firstRange ? firstRange.id : null,
          model_id: firstModel ? firstModel.id : null,
          part_id: firstPart ? firstPart.id : null,
          qty: 1,
          rate: 100,
          gst_percent: 18,
          generate_serial_batch: false,
          mfg_date: new Date().toISOString().slice(0, 10)
        });
        renderLines();
        refreshTotals();
      };
      m.querySelector('#npb-cancel').onclick = closeModal;

      renderLines();
      refreshTotals();

      m.querySelector('#npb-save').onclick = async function () {
        var vId = m.querySelector('#npb-v').value;
        if (!vId) { toast('Add and select a Vendor first', 'error'); return; }
        for (var k = 0; k < lines.length; k++) {
          if (lines[k].stock_condition !== 'good' && lines[k].stock_condition !== 'defective') {
            toast('Line ' + (k + 1) + ': Please select Stock Condition (Good or Defective)', 'error');
            var condSel = linesEl.querySelector('select[data-lf="stock_condition"][data-idx="' + k + '"]');
            if (condSel) condSel.focus();
            return;
          }
          if (lines[k].item_type === 'part' && !lines[k].part_id) {
            toast('Line ' + (k + 1) + ': Select a valid Spare Part', 'error');
            return;
          }
          if (lines[k].item_type === 'finished_product' && !lines[k].model_id) {
            toast('Line ' + (k + 1) + ': Select a valid Model', 'error');
            return;
          }
        }
        var pAmtEl = m.querySelector('#npb-pamt');
        var pAmt = pAmtEl ? Number(pAmtEl.value || 0) : 0;
        var payload = {
          vendor_id: Number(vId),
          supplier_bill_no: m.querySelector('#npb-sbn').value.trim() || null,
          bill_date: m.querySelector('#npb-date').value,
          gst_type: m.querySelector('#npb-gst').value,
          notes: m.querySelector('#npb-note').value.trim() || null,
          items: lines.map(function (ln) {
            return {
              item_type: ln.item_type,
              stock_condition: ln.stock_condition === 'defective' ? 'defective' : 'good',
              product_id: ln.product_id,
              range_id: ln.range_id,
              model_id: ln.model_id,
              part_id: ln.item_type === 'part' ? ln.part_id : null,
              qty: Number(ln.qty),
              rate: Number(ln.rate),
              gst_percent: Number(ln.gst_percent),
              generate_serial_batch: ln.item_type === 'finished_product' ? Boolean(ln.generate_serial_batch) : false,
              mfg_date: ln.mfg_date
            };
          })
        };
        if (!isEdit && pAmt > 0) {
          payload.initial_payment = {
            amount: pAmt,
            mode: m.querySelector('#npb-pmode').value,
            reference_id: m.querySelector('#npb-pref').value.trim() || null,
            paid_at: m.querySelector('#npb-date').value
          };
        }
        var fileInput = m.querySelector('#npb-file');
        try {
          var res;
          if (fileInput && fileInput.files && fileInput.files[0]) {
            var fd = new FormData();
            fd.append('payload', JSON.stringify(payload));
            fd.append('attachment', fileInput.files[0]);
            res = isEdit ? await Api.put('/api/v1/purchases/' + existingBill.id, fd) : await Api.post('/api/v1/purchases', fd);
          } else {
            res = isEdit ? await Api.put('/api/v1/purchases/' + existingBill.id, payload) : await Api.post('/api/v1/purchases', payload);
          }
          var batchInfo = (res.generated_batches && res.generated_batches.length)
            ? (' · Batches: ' + res.generated_batches.map(function (b) { return b.batch_no; }).join(', '))
            : '';
          var pNo = (res.purchase ? res.purchase.purchase_no : res.purchase_no) || (existingBill && existingBill.purchase_no) || '';
          toast('Purchase Bill ' + pNo + (isEdit ? ' updated & stock synced' : ' saved & stocked') + batchInfo, 'success');
          closeModal();
          if (onSaved) onSaved(res);
        } catch (e) { toast(e.message, 'error'); }
      };
    } catch (e) { toast(e.message || 'Unable to prepare purchase bill form', 'error'); }
  }

  async function openPurchaseDetailModal(id, onUpdated) {
    try {
      var bill = await Api.get('/api/v1/purchases/' + id);
      var itemRows = (bill.items || []).map(function (it, idx) {
        var title = it.item_type === 'part'
          ? (esc(it.part_name || 'Spare Part') + '<div class="sub">' + esc([it.product_name, it.range_name, it.model_name].filter(Boolean).join(' › ')) + '</div>')
          : (esc(it.model_name || it.model_code || 'Finished Unit') + '<div class="sub">' + esc([it.product_name, it.range_name].filter(Boolean).join(' › ')) + (it.batch_no ? ' · ' + badge('Batch ' + it.batch_no, 'green') : '') + '</div>');
        return '<tr><td class="tnum">' + (idx + 1) + '</td>' +
          '<td>' + badge(it.item_type === 'part' ? 'Spare Part' : 'Finished Unit', it.item_type === 'part' ? 'grey' : 'navy') + '<div class="sub">' + stockConditionBadge(it.stock_condition || 'good') + '</div></td>' +
          '<td>' + title + '</td>' +
          '<td class="tnum">' + it.qty + '</td>' +
          '<td class="tnum">' + fmtRs(it.rate) + '</td>' +
          '<td class="tnum">' + it.gst_percent + '% (' + fmtRs(it.gst_amount) + ')</td>' +
          '<td class="tnum strong">' + fmtRs(it.line_total) + '</td></tr>';
      }).join('');

      var payRows = (bill.payments || []).length ? '<div class="table-wrap mb"><table><thead><tr><th>Date</th><th>Mode</th><th>Ref No.</th><th>Recorded By</th><th>Amount</th></tr></thead><tbody>' +
        bill.payments.map(function (p) {
          return '<tr><td>' + esc(p.paid_at) + '</td><td>' + esc(p.mode) + '</td><td class="mono">' + esc(p.reference_id || '—') + '</td><td>' + esc(p.recorded_by || '—') + '</td><td class="tnum strong">' + fmtRs(p.amount) + '</td></tr>';
        }).join('') + '</tbody></table></div>' : '<div class="small muted mb">No payments recorded yet on this purchase bill.</div>';

      var payFormHtml = bill.balance_due > 0.01
        ? '<div class="card" style="background:#F8FAFC;margin-bottom:0">' +
          '<h4 style="margin-bottom:8px">Record Partial / Full Payment (Balance Due: ' + fmtRs(bill.balance_due) + ')</h4>' +
          '<div class="form-row cols-3">' +
          '<div class="field"><label for="pp-amt">Amount (Rs.) *</label><input id="pp-amt" type="number" step="0.01" min="0.01" max="' + bill.balance_due.toFixed(2) + '" value="' + bill.balance_due.toFixed(2) + '"></div>' +
          '<div class="field"><label for="pp-mode">Mode *</label><select id="pp-mode"><option value="NEFT">NEFT</option><option value="UPI">UPI</option><option value="RTGS">RTGS</option><option value="Bank Transfer">Bank Transfer</option><option value="Cheque">Cheque</option><option value="Cash">Cash</option></select></div>' +
          '<div class="field"><label for="pp-date">Payment Date</label><input id="pp-date" type="date" value="' + new Date().toISOString().slice(0, 10) + '"></div>' +
          '</div><div class="form-row">' +
          '<div class="field"><label for="pp-ref">Transaction / Cheque Ref No.</label><input id="pp-ref" placeholder="Ref / Cheque / Receipt No"></div>' +
          '<div class="field"><label for="pp-note">Note (Optional)</label><input id="pp-note" placeholder="Advance / Final settlement"></div>' +
          '</div><button type="button" class="btn small" id="pp-go">Record Vendor Payment</button></div>'
        : '<div class="callout" style="margin-bottom:0"><b>Fully Paid:</b> Full amount of ' + fmtRs(bill.grand_total) + ' has been settled against this purchase bill.</div>';

      var m = openModal('Purchase Bill — ' + bill.purchase_no,
        '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:12px">' +
        '<div>' + payBadge(bill.payment_status) + ' <span class="small muted">Bill Date: ' + esc(bill.bill_date) + (bill.supplier_bill_no ? ' · Supplier Bill: <b class="mono">' + esc(bill.supplier_bill_no) + '</b>' : '') + '</span></div>' +
        '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
        '<button type="button" class="btn small" id="pb-edit">Edit Bill</button>' +
        '<button type="button" class="btn secondary small" id="pb-pdf">Download Purchase Bill PDF</button>' +
        '</div></div>' +
        '<dl class="kv mb">' +
        '<dt>Vendor</dt><dd><b>' + esc(bill.vendor_name) + '</b>' + (bill.vendor_gstin ? ' · GSTIN <span class="mono">' + esc(bill.vendor_gstin) + '</span>' : '') + '</dd>' +
        '<dt>Contact &amp; Address</dt><dd>' + esc([bill.vendor_mobile, bill.vendor_city, bill.vendor_address].filter(Boolean).join(' · ') || '—') + '</dd>' +
        '<dt>Bill Attachment</dt><dd>' + renderAttachmentBox(bill.attachment_url, bill.purchase_no) + '</dd>' +
        (bill.notes ? '<dt>Notes</dt><dd>' + esc(bill.notes) + '</dd>' : '') +
        '</dl>' +
        '<div class="table-wrap mb"><table><thead><tr><th>#</th><th>Type</th><th>Item / Model</th><th>Qty</th><th>Rate</th><th>GST</th><th>Item Total</th></tr></thead><tbody>' + itemRows + '</tbody></table></div>' +
        '<div class="inv-totals-box">' +
        '<div class="tot-item"><div class="tot-lbl">Amount Before GST</div><div class="tot-val">' + fmtRs(bill.subtotal) + '</div><div class="small muted">' + esc(gstBreakdownText(bill)) + '</div></div>' +
        '<div class="tot-item"><div class="tot-lbl">Grand Total (Incl. GST)</div><div class="tot-val" style="color:var(--navy)">' + fmtRs(bill.grand_total) + '</div></div>' +
        '<div class="tot-item"><div class="tot-lbl">Paid / Balance Payable</div><div class="tot-val" style="color:' + (bill.balance_due > 0 ? 'var(--orange)' : 'var(--green)') + '">' + fmtRs(bill.balance_due) + '</div><div class="small muted">' + (bill.debit_notes_applied > 0 ? ('Cash Paid: ' + fmtRs(bill.cash_paid != null ? bill.cash_paid : bill.paid_amount) + ' · DN: ' + fmtRs(bill.debit_notes_applied)) : ('Paid: ' + fmtRs(bill.paid_amount))) + '</div></div>' +
        '</div>' +
        '<h4>Payment History</h4>' + payRows + payFormHtml,
        true
      );

      m.querySelector('#pb-edit').onclick = function () {
        openPurchaseFormModal(null, bill, function () {
          if (onUpdated) onUpdated();
          openPurchaseDetailModal(bill.id, onUpdated);
        });
      };
      m.querySelector('#pb-pdf').onclick = function () {
        Api.download('/api/v1/purchases/' + bill.id + '/pdf', null, bill.purchase_no + '.pdf')
          .then(function () { toast('Purchase Bill PDF downloaded', 'success'); })
          .catch(function (e) { toast(e.message, 'error'); });
      };
      var payBtn = m.querySelector('#pp-go');
      if (payBtn) {
        payBtn.onclick = async function () {
          try {
            await Api.post('/api/v1/purchases/' + bill.id + '/payments', {
              amount: Number(m.querySelector('#pp-amt').value),
              mode: m.querySelector('#pp-mode').value,
              paid_at: m.querySelector('#pp-date').value,
              reference_id: m.querySelector('#pp-ref').value.trim() || null,
              note: m.querySelector('#pp-note').value.trim() || null
            });
            toast('Vendor payment recorded', 'success');
            if (onUpdated) onUpdated();
            openPurchaseDetailModal(bill.id, onUpdated);
          } catch (e) { toast(e.message, 'error'); }
        };
      }
    } catch (e) { toast(e.message || 'Unable to load purchase bill', 'error'); }
  }

  async function openSalesFormModal(existingInvoice, onSaved) {
    try {
      var [ov, dRes, cRes] = await Promise.all([
        Api.get('/api/v1/inventory/overview'),
        Api.get('/api/v1/dealers'),
        Api.get('/api/v1/centres')
      ]);
      var allDealers = Api.itemsOf(dRes).items;
      var allCentres = Api.itemsOf(cRes).items;
      var isEdit = Boolean(existingInvoice && existingInvoice.id);
      var dealers = allDealers.filter(function (d) { return d.active !== false || (isEdit && Number(d.id) === Number(existingInvoice.dealer_id)); });
      var centres = allCentres.filter(function (c) { return c.active !== false || (isEdit && Number(c.id) === Number(existingInvoice.centre_id)); });
      var products = ov.products || [];
      var ranges = ov.ranges || [];
      var models = ov.models || [];
      var spareParts = ov.spare_parts || [];
      var firstProd = products[0] || null;
      var firstRange = firstProd ? ranges.find(function (r) { return r.product_id === firstProd.id; }) : null;
      var firstModel = firstRange ? models.find(function (mod) { return mod.range_id === firstRange.id; }) : (models[0] || null);
      var firstPart = firstModel ? spareParts.find(function (pt) { return pt.model_id === firstModel.id; }) : (spareParts[0] || null);

      function inferProductId(it) {
        if (it.product_id) return Number(it.product_id);
        var mod = it.model_id ? models.find(function (x) { return x.id === Number(it.model_id); }) : null;
        return mod ? mod.product_id : (firstProd ? firstProd.id : null);
      }
      function inferRangeId(it) {
        if (it.range_id) return Number(it.range_id);
        var mod = it.model_id ? models.find(function (x) { return x.id === Number(it.model_id); }) : null;
        return mod ? mod.range_id : (firstRange ? firstRange.id : null);
      }

      var batchCache = {};
      var lines = isEdit && (existingInvoice.items || []).length
        ? existingInvoice.items.map(function (it) {
            return {
              item_type: it.item_type || (it.part_id ? 'part' : 'finished_product'),
              stock_condition: it.stock_condition === 'defective' ? 'defective' : 'good',
              product_id: inferProductId(it),
              range_id: inferRangeId(it),
              model_id: it.model_id ? Number(it.model_id) : (firstModel ? firstModel.id : null),
              part_id: it.part_id ? Number(it.part_id) : null,
              batch_id: it.batch_id ? Number(it.batch_id) : null,
              credit_centre_stock: it.credit_centre_stock !== false,
              qty: Number(it.qty || 1),
              rate: Number(it.rate || 0),
              gst_percent: Number(it.gst_percent != null ? it.gst_percent : 18)
            };
          })
        : [{
            item_type: 'finished_product',
            stock_condition: '',
            product_id: firstProd ? firstProd.id : null,
            range_id: firstRange ? firstRange.id : null,
            model_id: firstModel ? firstModel.id : null,
            part_id: firstPart ? firstPart.id : null,
            batch_id: null,
            credit_centre_stock: true,
            qty: 2,
            rate: 2200,
            gst_percent: 18
          }];

      var initBt = isEdit ? (existingInvoice.buyer_type || 'dealer') : 'dealer';
      var initGst = isEdit ? (existingInvoice.gst_type || 'cgst_sgst') : 'cgst_sgst';
      var m = openModal(
        isEdit ? ('Edit Sales Invoice — ' + existingInvoice.invoice_no) : 'New Sales Invoice (Dealers / Service Centres / Direct Buyers)',
        '<div class="form-row cols-3">' +
        '<div class="field"><label for="nsi-bt">Buyer Type *</label><select id="nsi-bt">' +
        '<option value="dealer"' + (initBt === 'dealer' ? ' selected' : '') + '>Dealer / Distributor</option>' +
        '<option value="centre"' + (initBt === 'centre' ? ' selected' : '') + '>Service Centre</option>' +
        '<option value="direct"' + (initBt === 'direct' ? ' selected' : '') + '>Direct Customer / Counter Sale</option>' +
        '</select></div>' +
        '<div class="field" id="nsi-party-wrap"></div>' +
        '<div class="field"><label for="nsi-date">Invoice Date *</label><input id="nsi-date" type="date" value="' + esc(isEdit ? (existingInvoice.invoice_date || new Date().toISOString().slice(0, 10)) : new Date().toISOString().slice(0, 10)) + '"></div>' +
        '</div>' +
        '<div class="form-row cols-3">' +
        '<div class="field"><label for="nsi-gst">GST Treatment</label><select id="nsi-gst">' +
        '<option value="cgst_sgst"' + (initGst === 'cgst_sgst' ? ' selected' : '') + '>CGST + SGST (Intra-State)</option>' +
        '<option value="igst"' + (initGst === 'igst' ? ' selected' : '') + '>IGST (Inter-State)</option>' +
        '<option value="none"' + (initGst === 'none' ? ' selected' : '') + '>No GST</option></select></div>' +
        '<div class="field"><label for="nsi-gstin">Buyer GSTIN (Optional)</label><input id="nsi-gstin" maxlength="15" value="' + esc(isEdit ? (existingInvoice.buyer_gstin || '') : '') + '" placeholder="27AABCD1234E1Z2" style="text-transform:uppercase"></div>' +
        '<div class="field"><label for="nsi-mob">Buyer Mobile (Optional)</label><input id="nsi-mob" type="tel" value="' + esc(isEdit ? (existingInvoice.buyer_mobile || '') : '') + '" placeholder="Auto-filled for Dealer/Centre"></div>' +
        '</div>' +
        '<div class="form-row">' +
        '<div class="field"><label for="nsi-addr">Billing / Dispatch Address</label><input id="nsi-addr" value="' + esc(isEdit ? (existingInvoice.buyer_address || '') : '') + '" placeholder="Auto-filled for Dealer/Centre or enter manually"></div>' +
        '<div class="field"><label for="nsi-note">Notes / Transport Ref</label><input id="nsi-note" value="' + esc(isEdit ? (existingInvoice.notes || '') : '') + '" placeholder="Dispatch / LR / Warranty batch remarks"></div>' +
        '</div>' +
        (isEdit ? '<div class="callout" style="margin-top:0;margin-bottom:10px">Editing updates Warehouse Stock, Centre Stock, Finished Stock &amp; Serial Dispatch safely. Existing payment receipts stay linked.</div>' : '') +
        '<div style="display:flex;justify-content:space-between;align-items:center;margin:8px 0">' +
        '<h4 style="margin:0">Invoice Line Items &amp; Serial Batch Attachment</h4>' +
        '<button type="button" class="btn secondary small" id="nsi-add-line">+ Add Line Item</button>' +
        '</div>' +
        '<div id="nsi-lines"></div>' +
        '<div class="inv-totals-box" id="nsi-totals"></div>' +
        (isEdit ? '' : (
          '<div class="card" style="background:#F8FAFC;margin-bottom:0">' +
          '<h4 style="margin-bottom:8px">Initial Receipt Collected Now (Optional — Leave 0 for Credit/Unpaid)</h4>' +
          '<div class="form-row cols-3">' +
          '<div class="field"><label for="nsi-pamt">Amount Received (Rs.)</label><input id="nsi-pamt" type="number" step="0.01" min="0" value="0"></div>' +
          '<div class="field"><label for="nsi-pmode">Mode</label><select id="nsi-pmode"><option value="NEFT">NEFT</option><option value="UPI">UPI</option><option value="RTGS">RTGS</option><option value="Bank Transfer">Bank Transfer</option><option value="Cheque">Cheque</option><option value="Cash">Cash</option></select></div>' +
          '<div class="field"><label for="nsi-pref">Transaction Ref No.</label><input id="nsi-pref" placeholder="Optional Ref No."></div>' +
          '</div></div>'
        )) +
        '<div class="modal-actions">' +
        '<button type="button" class="btn secondary" id="nsi-cancel">Cancel</button>' +
        '<button type="button" class="btn" id="nsi-save">' + (isEdit ? 'Save Invoice Changes &amp; Sync Stock' : 'Create Sales Invoice') + '</button>' +
        '</div>',
        true
      );

      var btEl = m.querySelector('#nsi-bt');
      var partyWrap = m.querySelector('#nsi-party-wrap');
      var linesEl = m.querySelector('#nsi-lines');
      var totalsEl = m.querySelector('#nsi-totals');

      function renderPartyField() {
        var bt = btEl.value;
        if (bt === 'dealer') {
          var selDid = isEdit && existingInvoice.dealer_id ? Number(existingInvoice.dealer_id) : null;
          partyWrap.innerHTML = '<label for="nsi-did">Select Dealer *</label><select id="nsi-did">' +
            (dealers.length ? dealers.map(function (d) {
              var sel = selDid === d.id ? ' selected' : '';
              return '<option value="' + d.id + '"' + sel + '>' + esc(d.name + (d.city ? ' (' + d.city + ')' : '')) + '</option>';
            }).join('') : '<option value="">No dealers found</option>') +
            '</select>';
        } else if (bt === 'centre') {
          var selCid = isEdit && existingInvoice.centre_id ? Number(existingInvoice.centre_id) : null;
          partyWrap.innerHTML = '<label for="nsi-cid">Select Service Centre *</label><select id="nsi-cid">' +
            (centres.length ? centres.map(function (c) {
              var sel = selCid === c.id ? ' selected' : '';
              return '<option value="' + c.id + '"' + sel + '>' + esc(c.name + (c.city ? ' (' + c.city + ')' : '')) + '</option>';
            }).join('') : '<option value="">No centres found</option>') +
            '</select>';
        } else {
          var initBname = isEdit && existingInvoice.buyer_type === 'direct' ? (existingInvoice.buyer_name || '') : '';
          partyWrap.innerHTML = '<label for="nsi-bname">Direct Buyer Name *</label><input id="nsi-bname" value="' + esc(initBname) + '" placeholder="Customer / Retail Firm Name">';
        }
      }

      async function loadBatchesForModel(modelId) {
        if (!modelId) return [];
        if (batchCache[modelId]) return batchCache[modelId];
        try {
          var res = await Api.get('/api/v1/sales/serial-batches/' + modelId);
          batchCache[modelId] = res.batches || [];
        } catch (e) { batchCache[modelId] = []; }
        return batchCache[modelId];
      }

      function refreshTotals() {
        var gstType = m.querySelector('#nsi-gst').value;
        var sub = 0, gst = 0;
        lines.forEach(function (ln) {
          var tax = Math.round((Number(ln.qty || 0) * Number(ln.rate || 0)) * 100) / 100;
          var pct = gstType === 'none' ? 0 : Number(ln.gst_percent || 0);
          var gAmt = Math.round(((tax * pct) / 100) * 100) / 100;
          sub += tax;
          gst += gAmt;
        });
        sub = Math.round(sub * 100) / 100;
        gst = Math.round(gst * 100) / 100;
        var grand = Math.round((sub + gst) * 100) / 100;
        var gstSubLbl = gstType === 'cgst_sgst'
          ? ('CGST ' + fmtRs(gst / 2) + ' + SGST ' + fmtRs(gst / 2))
          : (gstType === 'igst' ? ('IGST ' + fmtRs(gst)) : 'No GST');
        totalsEl.innerHTML =
          '<div class="tot-item"><div class="tot-lbl">Amount Before GST</div><div class="tot-val">' + fmtRs(sub) + '</div></div>' +
          '<div class="tot-item"><div class="tot-lbl">GST Total</div><div class="tot-val">' + fmtRs(gst) + '</div><div class="small muted">' + esc(gstSubLbl) + '</div></div>' +
          '<div class="tot-item"><div class="tot-lbl">Invoice Grand Total</div><div class="tot-val" style="color:var(--navy)">' + fmtRs(grand) + '</div></div>';
      }

      async function renderLines() {
        var gstType = m.querySelector('#nsi-gst').value;
        var bt = btEl.value;
        var neededModels = Array.from(new Set(lines.filter(function (ln) { return ln.item_type === 'finished_product' && ln.model_id; }).map(function (ln) { return ln.model_id; })));
        await Promise.all(neededModels.map(loadBatchesForModel));

        linesEl.innerHTML = lines.map(function (ln, idx) {
          var pRanges = ranges.filter(function (r) { return r.product_id === Number(ln.product_id); });
          if (!pRanges.some(function (r) { return r.id === Number(ln.range_id); })) {
            ln.range_id = pRanges[0] ? pRanges[0].id : null;
          }
          var rModels = models.filter(function (mod) { return mod.range_id === Number(ln.range_id); });
          if (!rModels.some(function (mod) { return mod.id === Number(ln.model_id); })) {
            ln.model_id = rModels[0] ? rModels[0].id : null;
          }
          var mParts = spareParts.filter(function (pt) { return pt.model_id === Number(ln.model_id); });
          if (ln.item_type === 'part' && !mParts.some(function (pt) { return pt.id === Number(ln.part_id); })) {
            ln.part_id = mParts[0] ? mParts[0].id : null;
          }
          var selModelObj = models.find(function (mod) { return mod.id === Number(ln.model_id); });
          var modelBatches = (ln.model_id && batchCache[ln.model_id]) ? batchCache[ln.model_id] : [];
          var availBatches = modelBatches.filter(function (b) {
            return b.available_count > 0 || (isEdit && Number(ln.batch_id) === b.id);
          });
          var tax = Math.round((Number(ln.qty || 0) * Number(ln.rate || 0)) * 100) / 100;
          var pct = gstType === 'none' ? 0 : Number(ln.gst_percent || 0);
          var lineTot = Math.round((tax + (tax * pct) / 100) * 100) / 100;

          return '<div class="inv-line-card" data-lidx="' + idx + '">' +
            '<div class="inv-line-head">' +
            '<b>Line #' + (idx + 1) + '</b>' +
            '<div style="display:flex;align-items:center;gap:10px">' +
            '<span class="small strong">Item Total: ' + fmtRs(lineTot) + '</span>' +
            (lines.length > 1 ? '<button type="button" class="btn danger small" data-rm-line="' + idx + '">Remove</button>' : '') +
            '</div></div>' +
            '<div class="inv-line-grid">' +
            '<div class="field"><label>Item Type</label><select data-lf="item_type" data-idx="' + idx + '">' +
            '<option value="finished_product"' + (ln.item_type === 'finished_product' ? ' selected' : '') + '>Finished Product</option>' +
            '<option value="part"' + (ln.item_type === 'part' ? ' selected' : '') + '>Spare Part</option>' +
            '</select></div>' +
            '<div class="field"><label>Product</label><select data-lf="product_id" data-idx="' + idx + '">' +
            products.map(function (p) { return '<option value="' + p.id + '"' + (Number(ln.product_id) === p.id ? ' selected' : '') + '>' + esc(p.name) + '</option>'; }).join('') +
            '</select></div>' +
            '<div class="field"><label>Range</label><select data-lf="range_id" data-idx="' + idx + '">' +
            (pRanges.length ? pRanges.map(function (r) { return '<option value="' + r.id + '"' + (Number(ln.range_id) === r.id ? ' selected' : '') + '>' + esc(r.name + ' (' + r.code + ')') + '</option>'; }).join('') : '<option value="">No ranges</option>') +
            '</select></div>' +
            '<div class="field"><label>Model' + (selModelObj && ln.item_type === 'finished_product' ? (' (G: ' + (selModelObj.finished_good_qty || 0) + ' | D: ' + (selModelObj.finished_defective_qty || 0) + ')') : '') + '</label><select data-lf="model_id" data-idx="' + idx + '">' +
            (rModels.length ? rModels.map(function (mod) { return '<option value="' + mod.id + '"' + (Number(ln.model_id) === mod.id ? ' selected' : '') + '>' + esc(mod.name + ' (' + mod.code + ')') + '</option>'; }).join('') : '<option value="">No models</option>') +
            '</select></div>' +
            '<div class="field"><label>Stock Condition *</label><select data-lf="stock_condition" data-idx="' + idx + '" required>' +
            '<option value=""' + (!ln.stock_condition ? ' selected' : '') + '>-- Select Condition --</option>' +
            '<option value="good"' + (ln.stock_condition === 'good' ? ' selected' : '') + '>Good Stock</option>' +
            '<option value="defective"' + (ln.stock_condition === 'defective' ? ' selected' : '') + '>Defective Stock</option>' +
            '</select></div>' +
            (ln.item_type === 'part'
              ? '<div class="field span-9"><label>Spare Part (' + (ln.stock_condition === 'defective' ? 'Deducts WH Defective' : (ln.stock_condition === 'good' ? 'Deducts WH Good' : 'Select Stock Condition first')) + ')</label><select data-lf="part_id" data-idx="' + idx + '">' +
                (mParts.length ? mParts.map(function (pt) { return '<option value="' + pt.id + '"' + (Number(ln.part_id) === pt.id ? ' selected' : '') + '>' + esc(pt.name + ' (Good: ' + pt.warehouse_good + ' | Def: ' + (pt.warehouse_defective || 0) + ')') + '</option>'; }).join('') : '<option value="">No spare parts on this model</option>') +
                '</select>' +
                (bt === 'centre' ? '<label class="checkbox-row" style="margin-top:6px;font-size:12.5px"><input type="checkbox" data-lf="credit_centre_stock" data-idx="' + idx + '"' + (ln.credit_centre_stock !== false ? ' checked' : '') + '> <span>Credit to Service Centre ' + (ln.stock_condition === 'defective' ? 'Defective Stock' : (ln.stock_condition === 'good' ? 'Good Stock' : 'Stock (select condition)')) + '</span></label>' : '') +
                '</div>'
              : '<div class="field span-9"><label>Attach Serial Batch (' + (bt === 'dealer' ? 'Dealer Dispatch Trace' : 'Optional') + ')</label><select data-lf="batch_id" data-idx="' + idx + '">' +
                '<option value="">No Batch Attached (Count Only)</option>' +
                availBatches.map(function (b) {
                  var lbl = b.batch_no + ' — ' + b.available_count + ' avail' + (b.available_range ? ' (' + b.available_range + ')' : '');
                  return '<option value="' + b.id + '"' + (Number(ln.batch_id) === b.id ? ' selected' : '') + '>' + esc(lbl) + '</option>';
                }).join('') +
                '</select></div>') +
            '<div class="field span-4"><label>Qty *</label><input type="number" min="1" step="1" data-lf="qty" data-idx="' + idx + '" value="' + ln.qty + '"></div>' +
            '<div class="field span-4"><label>Rate (Rs.) *</label><input type="number" min="0" step="0.01" data-lf="rate" data-idx="' + idx + '" value="' + ln.rate + '"></div>' +
            '<div class="field span-4"><label>GST %</label><input type="number" min="0" max="40" step="0.5" data-lf="gst_percent" data-idx="' + idx + '" value="' + (gstType === 'none' ? 0 : ln.gst_percent) + '"' + (gstType === 'none' ? ' disabled' : '') + '></div>' +
            '</div></div>';
        }).join('');

        linesEl.querySelectorAll('[data-rm-line]').forEach(function (b) {
          b.onclick = function () { lines.splice(Number(b.dataset.rmLine), 1); renderLines(); refreshTotals(); };
        });
        linesEl.querySelectorAll('select[data-lf], input[type="checkbox"][data-lf]').forEach(function (el) {
          el.onchange = function () {
            var i = Number(el.dataset.idx), f = el.dataset.lf;
            if (el.type === 'checkbox') lines[i][f] = el.checked;
            else if (f === 'product_id' || f === 'range_id' || f === 'model_id' || f === 'part_id' || f === 'batch_id') {
              lines[i][f] = el.value ? Number(el.value) : null;
              if (f === 'product_id' || f === 'range_id' || f === 'model_id') lines[i].batch_id = null;
            } else {
              lines[i][f] = el.value;
            }
            renderLines();
            refreshTotals();
          };
        });
        linesEl.querySelectorAll('input[type="number"][data-lf]').forEach(function (el) {
          el.oninput = function () {
            var i = Number(el.dataset.idx), f = el.dataset.lf;
            lines[i][f] = Number(el.value || 0);
            var card = el.closest('.inv-line-card');
            var gstTypeNow = m.querySelector('#nsi-gst').value;
            var taxNow = Math.round((Number(lines[i].qty || 0) * Number(lines[i].rate || 0)) * 100) / 100;
            var pctNow = gstTypeNow === 'none' ? 0 : Number(lines[i].gst_percent || 0);
            var totNow = Math.round((taxNow + (taxNow * pctNow) / 100) * 100) / 100;
            var lbl = card ? card.querySelector('.inv-line-head .strong') : null;
            if (lbl) lbl.textContent = 'Item Total: ' + fmtRs(totNow);
            refreshTotals();
          };
        });
      }

      btEl.onchange = function () {
        renderPartyField();
        if (!isEdit && btEl.value === 'centre' && lines.length === 1 && lines[0].item_type === 'finished_product' && firstPart) {
          lines[0].item_type = 'part';
          lines[0].rate = 450;
        }
        renderLines();
        refreshTotals();
      };
      m.querySelector('#nsi-gst').onchange = function () { renderLines(); refreshTotals(); };
      m.querySelector('#nsi-add-line').onclick = function () {
        lines.push({
          item_type: btEl.value === 'centre' ? 'part' : 'finished_product',
          stock_condition: '',
          product_id: firstProd ? firstProd.id : null,
          range_id: firstRange ? firstRange.id : null,
          model_id: firstModel ? firstModel.id : null,
          part_id: firstPart ? firstPart.id : null,
          batch_id: null,
          credit_centre_stock: true,
          qty: 1,
          rate: 500,
          gst_percent: 18
        });
        renderLines();
        refreshTotals();
      };
      m.querySelector('#nsi-cancel').onclick = closeModal;

      renderPartyField();
      renderLines();
      refreshTotals();

      m.querySelector('#nsi-save').onclick = async function () {
        var bt = btEl.value;
        var dealerId = bt === 'dealer' ? (m.querySelector('#nsi-did') && m.querySelector('#nsi-did').value) : null;
        var centreId = bt === 'centre' ? (m.querySelector('#nsi-cid') && m.querySelector('#nsi-cid').value) : null;
        var buyerName = bt === 'direct' ? (m.querySelector('#nsi-bname') && m.querySelector('#nsi-bname').value.trim()) : null;
        if (bt === 'dealer' && !dealerId) { toast('Select a Dealer', 'error'); return; }
        if (bt === 'centre' && !centreId) { toast('Select a Service Centre', 'error'); return; }
        if (bt === 'direct' && !buyerName) { toast('Enter Direct Buyer Name', 'error'); return; }

        for (var k = 0; k < lines.length; k++) {
          if (lines[k].stock_condition !== 'good' && lines[k].stock_condition !== 'defective') {
            toast('Line ' + (k + 1) + ': Please select Stock Condition (Good or Defective)', 'error');
            var condSel = linesEl.querySelector('select[data-lf="stock_condition"][data-idx="' + k + '"]');
            if (condSel) condSel.focus();
            return;
          }
          if (lines[k].item_type === 'part' && !lines[k].part_id) {
            toast('Line ' + (k + 1) + ': Select a valid Spare Part', 'error');
            return;
          }
          if (lines[k].item_type === 'finished_product' && !lines[k].model_id) {
            toast('Line ' + (k + 1) + ': Select a valid Model', 'error');
            return;
          }
        }

        var pAmtEl = m.querySelector('#nsi-pamt');
        var pAmt = pAmtEl ? Number(pAmtEl.value || 0) : 0;
        var payload = {
          buyer_type: bt,
          dealer_id: dealerId ? Number(dealerId) : null,
          centre_id: centreId ? Number(centreId) : null,
          buyer_name: buyerName || null,
          buyer_mobile: m.querySelector('#nsi-mob').value.trim() || null,
          buyer_gstin: m.querySelector('#nsi-gstin').value.trim().toUpperCase() || null,
          buyer_address: m.querySelector('#nsi-addr').value.trim() || null,
          invoice_date: m.querySelector('#nsi-date').value,
          gst_type: m.querySelector('#nsi-gst').value,
          notes: m.querySelector('#nsi-note').value.trim() || null,
          items: lines.map(function (ln) {
            return {
              item_type: ln.item_type,
              stock_condition: ln.stock_condition === 'defective' ? 'defective' : 'good',
              product_id: ln.product_id,
              range_id: ln.range_id,
              model_id: ln.model_id,
              part_id: ln.item_type === 'part' ? ln.part_id : null,
              batch_id: ln.item_type === 'finished_product' && ln.batch_id ? Number(ln.batch_id) : null,
              credit_centre_stock: bt === 'centre' && ln.item_type === 'part' ? (ln.credit_centre_stock !== false) : false,
              qty: Number(ln.qty),
              rate: Number(ln.rate),
              gst_percent: Number(ln.gst_percent)
            };
          })
        };
        if (!isEdit && pAmt > 0) {
          payload.initial_payment = {
            amount: pAmt,
            mode: m.querySelector('#nsi-pmode').value,
            reference_id: m.querySelector('#nsi-pref').value.trim() || null,
            paid_at: m.querySelector('#nsi-date').value
          };
        }

        try {
          var res = isEdit
            ? await Api.put('/api/v1/sales/' + existingInvoice.id, payload)
            : await Api.post('/api/v1/sales', payload);
          toast('Sales Invoice ' + res.invoice_no + (isEdit ? ' updated & stock synced' : ' created'), 'success');
          closeModal();
          if (onSaved) onSaved(res);
        } catch (e) { toast(e.message, 'error'); }
      };
    } catch (e) { toast(e.message || 'Unable to prepare sales invoice form', 'error'); }
  }

  async function openSalesDetailModal(id, options) {
    var opts = options || {};
    var readOnly = Boolean(opts.readOnly);
    try {
      var inv = await Api.get('/api/v1/sales/' + id);
      var itemRows = (inv.items || []).map(function (it, idx) {
        var serials = Array.isArray(it.serial_nos) ? it.serial_nos : [];
        var serialLine = '';
        if (it.batch_no || serials.length) {
          var previewSerials = serials.length <= 5 ? serials.join(', ') : (serials.slice(0, 3).join(', ') + ' … ' + serials[serials.length - 1] + ' (' + serials.length + ' units)');
          serialLine = '<div class="sub">' + (it.batch_no ? badge('Batch ' + it.batch_no, 'green') + ' ' : '') + (previewSerials ? '<span class="mono">' + esc(previewSerials) + '</span>' : '') + '</div>';
        }
        var itemCond = it.stock_condition === 'defective' ? 'defective' : 'good';
        var title = it.item_type === 'part'
          ? (esc(it.part_name || 'Spare Part') + '<div class="sub">' + esc([it.product_name, it.range_name, it.model_name].filter(Boolean).join(' › ')) + (it.credit_centre_stock ? (' · Credited to Centre ' + (itemCond === 'defective' ? 'Defective' : 'Good') + ' Stock') : '') + '</div>')
          : (esc(it.model_name || it.model_code || 'Finished Unit') + '<div class="sub">' + esc([it.product_name, it.range_name].filter(Boolean).join(' › ')) + '</div>' + serialLine);
        return '<tr><td class="tnum">' + (idx + 1) + '</td>' +
          '<td>' + badge(it.item_type === 'part' ? 'Spare Part' : 'Finished Unit', it.item_type === 'part' ? 'grey' : 'navy') + '<div class="sub">' + stockConditionBadge(itemCond) + '</div></td>' +
          '<td>' + title + '</td>' +
          '<td class="tnum">' + it.qty + '</td>' +
          '<td class="tnum">' + fmtRs(it.rate) + '</td>' +
          '<td class="tnum">' + it.gst_percent + '% (' + fmtRs(it.gst_amount) + ')</td>' +
          '<td class="tnum strong">' + fmtRs(it.line_total) + '</td></tr>';
      }).join('');

      var payRows = (inv.payments || []).length ? '<div class="table-wrap mb"><table><thead><tr><th>Date</th><th>Mode</th><th>Ref No.</th><th>Recorded By</th><th>Amount</th></tr></thead><tbody>' +
        inv.payments.map(function (p) {
          return '<tr><td>' + esc(p.paid_at) + '</td><td>' + esc(p.mode) + '</td><td class="mono">' + esc(p.reference_id || '—') + '</td><td>' + esc(p.recorded_by || '—') + '</td><td class="tnum strong">' + fmtRs(p.amount) + '</td></tr>';
        }).join('') + '</tbody></table></div>' : '<div class="small muted mb">No payment receipts recorded yet on this invoice.</div>';

      var payFormHtml = '';
      if (!readOnly) {
        payFormHtml = inv.balance_due > 0.01
          ? '<div class="card" style="background:#F8FAFC;margin-bottom:0">' +
            '<h4 style="margin-bottom:8px">Record Partial / Full Receipt (Balance Due: ' + fmtRs(inv.balance_due) + ')</h4>' +
            '<div class="form-row cols-3">' +
            '<div class="field"><label for="sp-amt">Amount Received (Rs.) *</label><input id="sp-amt" type="number" step="0.01" min="0.01" max="' + inv.balance_due.toFixed(2) + '" value="' + inv.balance_due.toFixed(2) + '"></div>' +
            '<div class="field"><label for="sp-mode">Mode *</label><select id="sp-mode"><option value="NEFT">NEFT</option><option value="UPI">UPI</option><option value="RTGS">RTGS</option><option value="Bank Transfer">Bank Transfer</option><option value="Cheque">Cheque</option><option value="Cash">Cash</option></select></div>' +
            '<div class="field"><label for="sp-date">Receipt Date</label><input id="sp-date" type="date" value="' + new Date().toISOString().slice(0, 10) + '"></div>' +
            '</div><div class="form-row">' +
            '<div class="field"><label for="sp-ref">Transaction / Cheque Ref No.</label><input id="sp-ref" placeholder="Ref / Cheque / Receipt No"></div>' +
            '<div class="field"><label for="sp-note">Note (Optional)</label><input id="sp-note" placeholder="Installment / Final balance"></div>' +
            '</div><button type="button" class="btn small" id="sp-go">Record Payment Receipt</button></div>'
          : '<div class="callout" style="margin-bottom:0"><b>Fully Collected:</b> Full invoice amount of ' + fmtRs(inv.grand_total) + ' has been received.</div>';
      }

      var m = openModal('Tax Invoice — ' + inv.invoice_no,
        '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:12px">' +
        '<div>' + payBadge(inv.payment_status) + ' ' + badge(inv.buyer_type === 'centre' ? 'Service Centre' : inv.buyer_type === 'dealer' ? 'Dealer' : 'Direct Buyer', 'grey') +
        ' <span class="small muted">Date: ' + esc(inv.invoice_date) + '</span></div>' +
        '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
        (!readOnly ? '<button type="button" class="btn small" id="si-edit">Edit Invoice</button>' : '') +
        '<button type="button" class="btn secondary small" id="si-pdf">Download Tax Invoice PDF</button>' +
        '</div></div>' +
        '<dl class="kv mb">' +
        '<dt>Billed To</dt><dd><b>' + esc(inv.buyer_name) + '</b>' + (inv.buyer_gstin ? ' · GSTIN <span class="mono">' + esc(inv.buyer_gstin) + '</span>' : '') + '</dd>' +
        '<dt>Contact &amp; Address</dt><dd>' + esc([inv.buyer_mobile, inv.buyer_address].filter(Boolean).join(' · ') || '—') + '</dd>' +
        (inv.notes ? '<dt>Notes</dt><dd>' + esc(inv.notes) + '</dd>' : '') +
        '</dl>' +
        '<div class="table-wrap mb"><table><thead><tr><th>#</th><th>Type</th><th>Item / Serials</th><th>Qty</th><th>Rate</th><th>GST</th><th>Item Total</th></tr></thead><tbody>' + itemRows + '</tbody></table></div>' +
        '<div class="inv-totals-box">' +
        '<div class="tot-item"><div class="tot-lbl">Amount Before GST</div><div class="tot-val">' + fmtRs(inv.subtotal) + '</div><div class="small muted">' + esc(gstBreakdownText(inv)) + '</div></div>' +
        '<div class="tot-item"><div class="tot-lbl">Grand Total (Incl. GST)</div><div class="tot-val" style="color:var(--navy)">' + fmtRs(inv.grand_total) + '</div></div>' +
        '<div class="tot-item"><div class="tot-lbl">Collected / Balance Due</div><div class="tot-val" style="color:' + (inv.balance_due > 0 ? 'var(--orange)' : 'var(--green)') + '">' + fmtRs(inv.balance_due) + '</div><div class="small muted">Collected: ' + fmtRs(inv.paid_amount) + '</div></div>' +
        '</div>' +
        '<h4>Payment History</h4>' + payRows + payFormHtml,
        true
      );

      var siEditBtn = m.querySelector('#si-edit');
      if (siEditBtn) {
        siEditBtn.onclick = function () {
          openSalesFormModal(inv, function () {
            if (opts.onUpdated) opts.onUpdated();
            openSalesDetailModal(inv.id, opts);
          });
        };
      }
      m.querySelector('#si-pdf').onclick = function () {
        Api.download('/api/v1/sales/' + inv.id + '/pdf', null, inv.invoice_no + '.pdf')
          .then(function () { toast('Tax Invoice PDF downloaded', 'success'); })
          .catch(function (e) { toast(e.message, 'error'); });
      };
      var payBtn = m.querySelector('#sp-go');
      if (payBtn) {
        payBtn.onclick = async function () {
          try {
            await Api.post('/api/v1/sales/' + inv.id + '/payments', {
              amount: Number(m.querySelector('#sp-amt').value),
              mode: m.querySelector('#sp-mode').value,
              paid_at: m.querySelector('#sp-date').value,
              reference_id: m.querySelector('#sp-ref').value.trim() || null,
              note: m.querySelector('#sp-note').value.trim() || null
            });
            toast('Invoice receipt recorded', 'success');
            if (opts.onUpdated) opts.onUpdated();
            openSalesDetailModal(inv.id, opts);
          } catch (e) { toast(e.message, 'error'); }
        };
      }
    } catch (e) { toast(e.message || 'Unable to load sales invoice', 'error'); }
  }

  function noteStatusBadge(st) {
    if (st === 'cancelled') return badge('Cancelled', 'grey');
    if (st === 'rejected') return badge('Rejected', 'red');
    if (st === 'pending_approval') return badge('Pending Approval', 'amber');
    if (st === 'applied') return badge('Applied', 'blue');
    if (st === 'settled') return badge('Settled', 'blue');
    return badge('Issued', 'green');
  }
  function stockConditionBadge(cond) {
    return cond === 'good'
      ? badge('Good Stock', 'green')
      : badge('Defective Stock', 'amber');
  }

  async function openDebitNoteDetailModal(id, onUpdated) {
    try {
      var dn = await Api.get('/api/v1/debit-notes/' + id);
      var itemRows = (dn.items || []).map(function (it, idx) {
        var title = it.item_type === 'part'
          ? (esc(it.part_name || 'Spare Part') + (it.part_code ? ' <span class="mono">(' + esc(it.part_code) + ')</span>' : ''))
          : (esc(it.model_name || 'Finished Unit'));
        return '<tr><td class="tnum">' + (idx + 1) + '</td>' +
          '<td>' + badge(it.item_type === 'part' ? 'Spare Part' : 'Finished Unit', it.item_type === 'part' ? 'grey' : 'navy') + '</td>' +
          '<td>' + stockConditionBadge(it.stock_condition || dn.stock_condition) + '</td>' +
          '<td>' + title + '</td>' +
          '<td class="tnum">' + it.qty + '</td>' +
          '<td class="tnum">' + fmtRs(it.rate) + '</td>' +
          '<td class="tnum">' + it.gst_percent + '% (' + fmtRs(it.gst_amount) + ')</td>' +
          '<td class="tnum strong">' + fmtRs(it.line_total) + '</td></tr>';
      }).join('');

      var editBtnHtml = dn.status !== 'cancelled'
        ? '<button type="button" class="btn small" id="dn-edit-act">Edit Debit Note</button>'
        : '';
      var cancelBtnHtml = dn.status !== 'cancelled'
        ? '<button type="button" class="btn danger small" id="dn-cancel-act">Cancel Debit Note</button>'
        : '';

      var m = openModal('Debit Note — ' + dn.dn_no,
        '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:12px">' +
        '<div>' + noteStatusBadge(dn.status) + ' ' + (dn.update_stock === false ? badge('Financial Only', 'blue') : stockConditionBadge(dn.stock_condition)) +
        ' <span class="small muted">Date: ' + esc(dn.dn_date) + (dn.purchase_no ? ' · Bill: <b class="mono">' + esc(dn.purchase_no) + '</b>' : (dn.purchase_id ? ' · Bill #' + dn.purchase_id : '')) + '</span></div>' +
        '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
        editBtnHtml +
        '<button type="button" class="btn secondary small" id="dn-pdf-act">Download PDF</button>' +
        cancelBtnHtml +
        '</div></div>' +
        '<dl class="kv mb">' +
        '<dt>Vendor / Supplier</dt><dd><b>' + esc(dn.vendor_name || '—') + '</b>' + (dn.vendor_city ? ' · ' + esc(dn.vendor_city) : '') + (dn.vendor_mobile ? ' · ' + esc(dn.vendor_mobile) : '') + '</dd>' +
        '<dt>Stock Impact</dt><dd>' + (dn.update_stock === false ? '<b>Financial / price adjustment only</b> — no physical stock moved' : (dn.stock_condition === 'good' ? 'Deducts from <b>Warehouse Good Stock</b>' : 'Deducts from <b>Warehouse Defective / Damaged Store</b>')) + '</dd>' +
        '<dt>Reason for Return / Adjustment</dt><dd><b>' + esc(dn.reason) + '</b></dd>' +
        (dn.notes ? '<dt>Remarks / Notes</dt><dd>' + esc(dn.notes) + '</dd>' : '') +
        '<dt>Created By</dt><dd>' + esc(dn.created_by || 'Owner') + ' <span class="small muted">(' + fmtDT(dn.created_at) + ')</span></dd>' +
        '</dl>' +
        '<div class="table-wrap mb"><table><thead><tr><th>#</th><th>Type</th><th>Condition</th><th>Item / Model</th><th>Qty</th><th>Rate</th><th>GST</th><th>Item Total</th></tr></thead><tbody>' + itemRows + '</tbody></table></div>' +
        '<div class="inv-totals-box">' +
        '<div class="tot-item"><div class="tot-lbl">Amount Before GST</div><div class="tot-val">' + fmtRs(dn.subtotal) + '</div></div>' +
        '<div class="tot-item"><div class="tot-lbl">GST Total</div><div class="tot-val">' + fmtRs(dn.gst_total) + '</div></div>' +
        '<div class="tot-item"><div class="tot-lbl">Grand Total Credited/Adjusted</div><div class="tot-val" style="color:var(--navy)">' + fmtRs(dn.grand_total) + '</div></div>' +
        '</div>',
        true
      );

      var editBtn = m.querySelector('#dn-edit-act');
      if (editBtn) {
        editBtn.onclick = function () {
          openDebitNoteFormModal(null, function () {
            if (onUpdated) onUpdated();
            openDebitNoteDetailModal(dn.id, onUpdated);
          }, dn);
        };
      }
      m.querySelector('#dn-pdf-act').onclick = function () {
        Api.download('/api/v1/debit-notes/' + dn.id + '/pdf', null, dn.dn_no + '.pdf')
          .then(function () { toast('Debit Note PDF downloaded', 'success'); })
          .catch(function (e) { toast(e.message, 'error'); });
      };
      var cancelBtn = m.querySelector('#dn-cancel-act');
      if (cancelBtn) {
        cancelBtn.onclick = function () {
          openConfirmModal('Cancel Debit Note ' + dn.dn_no, 'Warehouse inventory and linked vendor bill balances will be restored. Continue?', 'Yes, Cancel Debit Note', async function () {
            try {
              await Api.post('/api/v1/debit-notes/' + dn.id + '/cancel', {});
              toast('Debit Note ' + dn.dn_no + ' cancelled', 'success');
              if (onUpdated) onUpdated();
              openDebitNoteDetailModal(dn.id, onUpdated);
            } catch (e) { toast(e.message, 'error'); }
          });
        };
      }
    } catch (e) { toast(e.message || 'Unable to load debit note', 'error'); }
  }

  async function openDebitNoteFormModal(vendorsArg, onSaved, existingDn) {
    try {
      var [ov, purRes, venRes] = await Promise.all([
        Api.get('/api/v1/inventory/overview'),
        Api.get('/api/v1/purchases'),
        vendorsArg ? Promise.resolve({ items: vendorsArg }) : Api.get('/api/v1/vendors')
      ]);
      var vendors = Api.itemsOf(venRes).items;
      var products = ov.products || [];
      var ranges = ov.ranges || [];
      var models = ov.models || [];
      var spareParts = ov.spare_parts || [];
      var allBills = Api.itemsOf(purRes).items || [];
      var isEdit = Boolean(existingDn && existingDn.id);
      var activeVendors = (vendors || []).filter(function (v) { return v.active || (isEdit && Number(v.id) === Number(existingDn.vendor_id)); });
      if (!activeVendors.length) {
        toast('Please add at least one active vendor first', 'error');
        return;
      }

      var firstProd = products[0] || null;
      var firstRange = firstProd ? ranges.find(function (r) { return r.product_id === firstProd.id; }) : null;
      var firstModel = firstRange ? models.find(function (m) { return m.range_id === firstRange.id; }) : (models[0] || null);
      var firstPart = firstModel ? spareParts.find(function (pt) { return pt.model_id === firstModel.id; }) : (spareParts[0] || null);

      function inferModProdRange(it) {
        var mod = it.model_id ? models.find(function (m) { return m.id === Number(it.model_id); }) : null;
        if (!mod && it.part_id) {
          var pt = spareParts.find(function (p) { return p.id === Number(it.part_id); });
          if (pt && pt.model_id) mod = models.find(function (m) { return m.id === Number(pt.model_id); });
        }
        return {
          product_id: it.product_id ? Number(it.product_id) : (mod ? mod.product_id : (firstProd ? firstProd.id : null)),
          range_id: it.range_id ? Number(it.range_id) : (mod ? mod.range_id : (firstRange ? firstRange.id : null)),
          model_id: mod ? mod.id : (it.model_id ? Number(it.model_id) : (firstModel ? firstModel.id : null))
        };
      }

      var initialCond = isEdit ? (existingDn.stock_condition === 'good' ? 'good' : 'defective') : '';
      var lines = isEdit && (existingDn.items || []).length
        ? existingDn.items.map(function (it) {
            var refs = inferModProdRange(it);
            return {
              item_type: it.item_type || (it.part_id ? 'part' : 'finished_product'),
              product_id: refs.product_id,
              range_id: refs.range_id,
              model_id: refs.model_id,
              part_id: it.part_id ? Number(it.part_id) : null,
              stock_condition: it.stock_condition || initialCond,
              qty: Number(it.qty || 1),
              rate: Number(it.rate || 0),
              gst_percent: Number(it.gst_percent != null ? it.gst_percent : 18)
            };
          })
        : [{
            item_type: firstPart ? 'part' : 'finished_product',
            product_id: firstProd ? firstProd.id : null,
            range_id: firstRange ? firstRange.id : null,
            model_id: firstModel ? firstModel.id : null,
            part_id: firstPart ? firstPart.id : null,
            stock_condition: initialCond,
            qty: 1,
            rate: firstPart ? 80 : 1500,
            gst_percent: 18
          }];

      var m = openModal(
        isEdit ? ('Edit Debit Note — ' + existingDn.dn_no) : 'Issue Debit Note (Vendor Returns & Dues Adjustment)',
        '<div class="form-row cols-3">' +
        '<div class="field"><label for="ndn-v">Vendor / Supplier *</label><select id="ndn-v">' +
        activeVendors.map(function (v) {
          var sel = isEdit && Number(v.id) === Number(existingDn.vendor_id) ? ' selected' : '';
          return '<option value="' + v.id + '"' + sel + '>' + esc(v.name + (v.city ? ' (' + v.city + ')' : '')) + '</option>';
        }).join('') +
        '</select></div>' +
        '<div class="field"><label for="ndn-pb">Adjust Against Purchase Bill (Optional)</label><select id="ndn-pb"><option value="">Standalone / Unlinked Debit Note</option></select></div>' +
        '<div class="field"><label for="ndn-date">Debit Note Date *</label><input id="ndn-date" type="date" value="' + esc(isEdit ? existingDn.dn_date : new Date().toISOString().slice(0, 10)) + '"></div>' +
        '</div>' +
        '<div class="form-row cols-3">' +
        '<div class="field"><label for="ndn-cond">Stock Condition *</label><select id="ndn-cond" required>' +
        '<option value=""' + (!initialCond ? ' selected' : '') + '>-- Select Stock Condition --</option>' +
        '<option value="defective"' + (initialCond === 'defective' ? ' selected' : '') + '>Damaged / Defective Stock</option>' +
        '<option value="good"' + (initialCond === 'good' ? ' selected' : '') + '>Good / Usable Stock</option>' +
        '</select></div>' +
        '<div class="field"><label for="ndn-reason">Reason for Debit Note *</label><input id="ndn-reason" value="' + esc(isEdit ? existingDn.reason : '') + '" placeholder="e.g. Defective parts / Excess good stock returned to vendor"></div>' +
        '<div class="field"><label for="ndn-note">Internal Remarks / Notes</label><input id="ndn-note" value="' + esc(isEdit ? (existingDn.notes || '') : '') + '" placeholder="Optional reference / dispatch slip"></div>' +
        '</div>' +
        '<label class="checkbox-row" style="margin:2px 0 10px;font-size:13px"><input type="checkbox" id="ndn-update-stock"' + (!isEdit || existingDn.update_stock !== false ? ' checked' : '') + '> <span><b>Update physical stock</b> (uncheck for price/tax-only adjustment)</span></label>' +
        '<div style="display:flex;justify-content:space-between;align-items:center;margin:8px 0">' +
        '<h4 style="margin:0">Returned Items &amp; Deductions</h4>' +
        '<button type="button" class="btn secondary small" id="ndn-add-line">+ Add Line Item</button>' +
        '</div>' +
        '<div id="ndn-lines"></div>' +
        '<div class="inv-totals-box" id="ndn-totals"></div>' +
        '<div class="modal-actions">' +
        '<button type="button" class="btn secondary" id="ndn-cancel">Cancel</button>' +
        '<button type="button" class="btn" id="ndn-save">' + (isEdit ? 'Save Debit Note Changes &amp; Sync Stock' : 'Issue Debit Note &amp; Adjust Stock') + '</button>' +
        '</div>',
        true
      );

      var vSelect = m.querySelector('#ndn-v');
      var pbSelect = m.querySelector('#ndn-pb');
      var condSelect = m.querySelector('#ndn-cond');
      var linesEl = m.querySelector('#ndn-lines');
      var totalsEl = m.querySelector('#ndn-totals');

      function updateBillOptions() {
        var selVId = Number(vSelect.value);
        var matching = allBills.filter(function (b) { return b.vendor_id === selVId; });
        var curPb = isEdit && existingDn.purchase_id ? String(existingDn.purchase_id) : pbSelect.value;
        pbSelect.innerHTML = '<option value="">Standalone / Unlinked Debit Note</option>' +
          matching.map(function (b) {
            var sel = String(b.id) === String(curPb) ? ' selected' : '';
            return '<option value="' + b.id + '"' + sel + '>' + esc(b.purchase_no + ' (' + b.bill_date + ') — Total ' + fmtRs(b.grand_total) + ', Due ' + fmtRs(b.balance_due)) + '</option>';
          }).join('');
      }
      vSelect.onchange = updateBillOptions;
      updateBillOptions();

      function refreshTotals() {
        var sub = 0, gst = 0;
        lines.forEach(function (ln) {
          var tax = Math.round((Number(ln.qty || 0) * Number(ln.rate || 0)) * 100) / 100;
          var pct = Number(ln.gst_percent || 0);
          var gAmt = Math.round(((tax * pct) / 100) * 100) / 100;
          sub += tax;
          gst += gAmt;
        });
        sub = Math.round(sub * 100) / 100;
        gst = Math.round(gst * 100) / 100;
        var grand = Math.round((sub + gst) * 100) / 100;
        totalsEl.innerHTML =
          '<div class="tot-item"><div class="tot-lbl">Amount Before GST</div><div class="tot-val">' + fmtRs(sub) + '</div></div>' +
          '<div class="tot-item"><div class="tot-lbl">GST Total</div><div class="tot-val">' + fmtRs(gst) + '</div></div>' +
          '<div class="tot-item"><div class="tot-lbl">Grand Total Deducted</div><div class="tot-val" style="color:var(--navy)">' + fmtRs(grand) + '</div></div>';
      }

      function renderLines() {
        var noteCond = condSelect.value;
        var partLbl = noteCond === 'good'
          ? 'Spare Part (Deducts from Warehouse Good Stock)'
          : (noteCond === 'defective' ? 'Spare Part (Deducts from Warehouse Damaged Store)' : 'Spare Part (Select Stock Condition above first)');
        linesEl.innerHTML = lines.map(function (ln, idx) {
          var pRanges = ranges.filter(function (r) { return r.product_id === Number(ln.product_id); });
          if (!pRanges.some(function (r) { return r.id === Number(ln.range_id); })) {
            ln.range_id = pRanges[0] ? pRanges[0].id : null;
          }
          var rModels = models.filter(function (mod) { return mod.range_id === Number(ln.range_id); });
          if (!rModels.some(function (mod) { return mod.id === Number(ln.model_id); })) {
            ln.model_id = rModels[0] ? rModels[0].id : null;
          }
          var mParts = spareParts.filter(function (pt) { return pt.model_id === Number(ln.model_id); });
          if (ln.item_type === 'part' && !mParts.some(function (pt) { return pt.id === Number(ln.part_id); })) {
            ln.part_id = mParts[0] ? mParts[0].id : null;
          }
          var selModel = models.find(function (mod) { return mod.id === Number(ln.model_id); });
          var tax = Math.round((Number(ln.qty || 0) * Number(ln.rate || 0)) * 100) / 100;
          var pct = Number(ln.gst_percent || 0);
          var lineTot = Math.round((tax + (tax * pct) / 100) * 100) / 100;

          return '<div class="inv-line-card" data-lidx="' + idx + '">' +
            '<div class="inv-line-head">' +
            '<b>Item #' + (idx + 1) + '</b>' +
            '<div style="display:flex;align-items:center;gap:10px">' +
            '<span class="small strong">Item Total: ' + fmtRs(lineTot) + '</span>' +
            (lines.length > 1 ? '<button type="button" class="btn danger small" data-rm-line="' + idx + '">Remove</button>' : '') +
            '</div></div>' +
            '<div class="inv-line-grid">' +
            '<div class="field"><label>Item Type</label><select data-lf="item_type" data-idx="' + idx + '">' +
            '<option value="part"' + (ln.item_type === 'part' ? ' selected' : '') + '>Spare Part</option>' +
            '<option value="finished_product"' + (ln.item_type === 'finished_product' ? ' selected' : '') + '>Finished Product</option>' +
            '</select></div>' +
            '<div class="field"><label>Product</label><select data-lf="product_id" data-idx="' + idx + '">' +
            products.map(function (p) { return '<option value="' + p.id + '"' + (Number(ln.product_id) === p.id ? ' selected' : '') + '>' + esc(p.name) + '</option>'; }).join('') +
            '</select></div>' +
            '<div class="field"><label>Range</label><select data-lf="range_id" data-idx="' + idx + '">' +
            (pRanges.length ? pRanges.map(function (r) { return '<option value="' + r.id + '"' + (Number(ln.range_id) === r.id ? ' selected' : '') + '>' + esc(r.name + ' (' + r.code + ')') + '</option>'; }).join('') : '<option value="">No ranges</option>') +
            '</select></div>' +
            '<div class="field"><label>Model</label><select data-lf="model_id" data-idx="' + idx + '">' +
            (rModels.length ? rModels.map(function (mod) { return '<option value="' + mod.id + '"' + (Number(ln.model_id) === mod.id ? ' selected' : '') + '>' + esc(mod.name + ' (' + mod.code + ')') + '</option>'; }).join('') : '<option value="">No models</option>') +
            '</select></div>' +
            (ln.item_type === 'part'
              ? '<div class="field span-6"><label>' + esc(partLbl) + '</label><select data-lf="part_id" data-idx="' + idx + '">' +
                (mParts.length ? mParts.map(function (pt) { return '<option value="' + pt.id + '"' + (Number(ln.part_id) === pt.id ? ' selected' : '') + '>' + esc(pt.name + ' (WH Good: ' + (pt.warehouse_good || 0) + ' | WH Damaged: ' + (pt.warehouse_defective || 0) + ')') + '</option>'; }).join('') : '<option value="">No parts on this model</option>') +
                '</select></div>'
              : '<div class="field span-6"><label>Finished Model Return (' + (noteCond === 'good' ? 'Deducts On Hand Good' : (noteCond === 'defective' ? 'Deducts Defective' : 'Select Stock Condition first')) + ')</label><div class="small muted" style="padding-top:8px">' +
                esc(selModel ? (selModel.name + ' — Good On Hand: ' + (selModel.finished_good_qty || 0) + ' · Defective: ' + (selModel.finished_defective_qty || 0)) : 'Returns finished unit to supplier') +
                '</div></div>') +
            '<div class="field span-2"><label>Qty *</label><input type="number" min="1" step="1" data-lf="qty" data-idx="' + idx + '" value="' + ln.qty + '"></div>' +
            '<div class="field span-2"><label>Rate (Rs.) *</label><input type="number" min="0" step="0.01" data-lf="rate" data-idx="' + idx + '" value="' + ln.rate + '"></div>' +
            '<div class="field span-2"><label>GST %</label><input type="number" min="0" max="40" step="0.5" data-lf="gst_percent" data-idx="' + idx + '" value="' + ln.gst_percent + '"></div>' +
            '</div></div>';
        }).join('');

        linesEl.querySelectorAll('[data-rm-line]').forEach(function (b) {
          b.onclick = function () { lines.splice(Number(b.dataset.rmLine), 1); renderLines(); refreshTotals(); };
        });
        linesEl.querySelectorAll('select[data-lf]').forEach(function (el) {
          el.onchange = function () {
            var i = Number(el.dataset.idx), f = el.dataset.lf;
            if (f === 'product_id' || f === 'range_id' || f === 'model_id' || f === 'part_id') lines[i][f] = el.value ? Number(el.value) : null;
            else lines[i][f] = el.value;
            renderLines();
            refreshTotals();
          };
        });
        linesEl.querySelectorAll('input[type="number"][data-lf]').forEach(function (el) {
          el.oninput = function () {
            var i = Number(el.dataset.idx), f = el.dataset.lf;
            lines[i][f] = Number(el.value || 0);
            refreshTotals();
          };
        });
      }

      condSelect.onchange = function () {
        var c = condSelect.value;
        lines.forEach(function (ln) { ln.stock_condition = c; });
        renderLines();
      };
      m.querySelector('#ndn-add-line').onclick = function () {
        lines.push({
          item_type: 'part',
          product_id: firstProd ? firstProd.id : null,
          range_id: firstRange ? firstRange.id : null,
          model_id: firstModel ? firstModel.id : null,
          part_id: firstPart ? firstPart.id : null,
          stock_condition: condSelect.value,
          qty: 1,
          rate: 100,
          gst_percent: 18
        });
        renderLines();
        refreshTotals();
      };
      m.querySelector('#ndn-cancel').onclick = closeModal;

      renderLines();
      refreshTotals();

      m.querySelector('#ndn-save').onclick = async function () {
        var vId = vSelect.value;
        if (!vId) { toast('Select a Vendor', 'error'); return; }
        var reason = m.querySelector('#ndn-reason').value.trim();
        if (!reason) { toast('Reason for Debit Note is required', 'error'); return; }
        for (var k = 0; k < lines.length; k++) {
          if (lines[k].item_type === 'part' && !lines[k].part_id) {
            toast('Line ' + (k + 1) + ': Select a valid Spare Part', 'error');
            return;
          }
          if (lines[k].qty <= 0) {
            toast('Line ' + (k + 1) + ': Quantity must be greater than 0', 'error');
            return;
          }
        }
        var updStock = Boolean(m.querySelector('#ndn-update-stock').checked);
        if (updStock && condSelect.value !== 'good' && condSelect.value !== 'defective') {
          toast('Please select Stock Condition (Good or Defective)', 'error');
          condSelect.focus();
          return;
        }
        var noteCond = condSelect.value === 'good' ? 'good' : 'defective';
        var payload = {
          vendor_id: Number(vId),
          purchase_id: pbSelect.value ? Number(pbSelect.value) : null,
          dn_date: m.querySelector('#ndn-date').value,
          stock_condition: noteCond,
          update_stock: Boolean(m.querySelector('#ndn-update-stock').checked),
          reason: reason,
          notes: m.querySelector('#ndn-note').value.trim() || null,
          items: lines.map(function (ln) {
            return {
              item_type: ln.item_type,
              product_id: ln.product_id,
              range_id: ln.range_id,
              model_id: ln.model_id,
              part_id: ln.item_type === 'part' ? ln.part_id : null,
              stock_condition: noteCond,
              qty: Number(ln.qty),
              rate: Number(ln.rate),
              gst_percent: Number(ln.gst_percent)
            };
          })
        };

        try {
          var res = isEdit
            ? await Api.put('/api/v1/debit-notes/' + existingDn.id, payload)
            : await Api.post('/api/v1/debit-notes', payload);
          toast('Debit Note ' + res.dn_no + (isEdit ? ' updated & stock synced' : ' issued successfully') + ' (' + fmtRs(res.grand_total) + ')', 'success');
          closeModal();
          if (onSaved) onSaved(res);
        } catch (e) { toast(e.message, 'error'); }
      };
    } catch (e) { toast(e.message || 'Unable to prepare debit note modal', 'error'); }
  }
  function openNewDebitNoteModal(vendors, onSaved) {
    return openDebitNoteFormModal(vendors, onSaved, null);
  }

  async function openCreditNoteDetailModal(id, options) {
    var opts = options || {};
    var readOnly = Boolean(opts.readOnly);
    var ws = currentWorkspace();
    var isOwner = ws.role === 'owner';
    var isCentre = ws.role === 'centre_admin';
    try {
      var cn = await Api.get('/api/v1/credit-notes/' + id);
      var itemRows = (cn.items || []).map(function (it, idx) {
        var title = it.item_type === 'part'
          ? (esc(it.part_name || 'Spare Part') + (it.part_code ? ' <span class="mono">(' + esc(it.part_code) + ')</span>' : ''))
          : (esc(it.model_name || 'Finished Unit'));
        return '<tr><td class="tnum">' + (idx + 1) + '</td>' +
          '<td>' + badge(it.item_type === 'part' ? 'Spare Part' : 'Finished Unit', it.item_type === 'part' ? 'grey' : 'navy') + '</td>' +
          '<td>' + stockConditionBadge(it.stock_condition || cn.stock_condition) + '</td>' +
          '<td>' + title + '</td>' +
          '<td class="tnum">' + it.qty + '</td>' +
          '<td class="tnum">' + fmtRs(it.rate) + '</td>' +
          '<td class="tnum">' + it.gst_percent + '% (' + fmtRs(it.gst_amount) + ')</td>' +
          '<td class="tnum strong">' + fmtRs(it.line_total) + '</td></tr>';
      }).join('');

      var canEdit = !readOnly && (
        (isOwner && cn.status !== 'cancelled' && cn.status !== 'rejected') ||
        (isCentre && cn.status === 'pending_approval')
      );
      var canApprove = !readOnly && isOwner && cn.status === 'pending_approval';
      var canCancel = !readOnly && (
        (isOwner && cn.status !== 'cancelled' && cn.status !== 'rejected') ||
        (isCentre && cn.status === 'pending_approval')
      );

      var actionBtns = [];
      if (canApprove) {
        actionBtns.push('<button type="button" class="btn small" id="cn-approve-act">Approve &amp; Sync Stock</button>');
        actionBtns.push('<button type="button" class="btn danger small" id="cn-reject-act">Reject</button>');
      }
      if (canEdit) {
        actionBtns.push('<button type="button" class="btn secondary small" id="cn-edit-act">' + (isCentre ? 'Edit Request' : 'Edit') + '</button>');
      }
      actionBtns.push('<button type="button" class="btn secondary small" id="cn-pdf-act">Download PDF</button>');
      if (canCancel) {
        actionBtns.push('<button type="button" class="btn danger small" id="cn-cancel-act">' + (isCentre ? 'Cancel Request' : 'Cancel Credit Note') + '</button>');
      }

      var m = openModal('Credit Note — ' + cn.cn_no,
        '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:12px">' +
        '<div>' + noteStatusBadge(cn.status) + ' ' + (cn.update_stock === false ? badge('Financial Only', 'blue') : stockConditionBadge(cn.stock_condition)) + ' ' + badge(cn.recipient_type === 'centre' ? 'Service Centre' : 'Dealer', 'grey') +
        ' <span class="small muted">Date: ' + esc(cn.cn_date) + '</span></div>' +
        '<div style="display:flex;gap:6px;flex-wrap:wrap">' + actionBtns.join('') + '</div></div>' +
        '<dl class="kv mb">' +
        '<dt>Credited To</dt><dd><b>' + esc(cn.recipient_name || '—') + '</b>' + (cn.recipient_mobile ? ' · ' + esc(cn.recipient_mobile) : '') + '</dd>' +
        '<dt>Stock Impact</dt><dd>' + (cn.update_stock === false
          ? '<b>Financial / price adjustment only</b> — no physical stock moved'
          : (cn.stock_condition === 'good'
            ? 'Updates <b>Good Stock</b>' + (cn.recipient_type === 'centre' ? ' (Centre Good &rarr; Owner Warehouse Good)' : ' (+Warehouse Good)')
            : 'Updates <b>Defective Stock</b>' + (cn.recipient_type === 'centre' ? ' (Centre Defective &rarr; Owner Warehouse Defective)' : ' (+Warehouse Defective)'))) +
        (cn.update_stock !== false && cn.status === 'pending_approval' ? ' <i>(applied upon Owner approval)</i>' : '') + '</dd>' +
        '<dt>Reason for Credit Note</dt><dd><b>' + esc(cn.reason) + '</b></dd>' +
        (cn.notes ? '<dt>Remarks / Notes</dt><dd>' + esc(cn.notes) + '</dd>' : '') +
        '<dt>' + (cn.requested_by_role === 'centre_admin' ? 'Requested By' : 'Issued By') + '</dt><dd>' + esc(cn.created_by || 'Owner') + ' <span class="small muted">(' + fmtDT(cn.created_at) + ')</span></dd>' +
        (cn.approved_by ? '<dt>' + (cn.status === 'rejected' ? 'Rejected By' : 'Approved By') + '</dt><dd>' + esc(cn.approved_by) + (cn.approved_at ? ' <span class="small muted">(' + fmtDT(cn.approved_at) + ')</span>' : '') + '</dd>' : '') +
        (cn.rejected_reason ? '<dt>Rejection Reason</dt><dd style="color:var(--red)">' + esc(cn.rejected_reason) + '</dd>' : '') +
        '</dl>' +
        '<div class="table-wrap mb"><table><thead><tr><th>#</th><th>Type</th><th>Condition</th><th>Item / Model</th><th>Qty</th><th>Rate</th><th>GST</th><th>Item Total</th></tr></thead><tbody>' + itemRows + '</tbody></table></div>' +
        '<div class="inv-totals-box">' +
        '<div class="tot-item"><div class="tot-lbl">Amount Before GST</div><div class="tot-val">' + fmtRs(cn.subtotal) + '</div></div>' +
        '<div class="tot-item"><div class="tot-lbl">GST Total</div><div class="tot-val">' + fmtRs(cn.gst_total) + '</div></div>' +
        '<div class="tot-item"><div class="tot-lbl">Grand Total Credited</div><div class="tot-val" style="color:var(--navy)">' + fmtRs(cn.grand_total) + '</div></div>' +
        '</div>',
        true
      );

      var approveBtn = m.querySelector('#cn-approve-act');
      if (approveBtn) {
        approveBtn.onclick = async function () {
          try {
            await Api.post('/api/v1/credit-notes/' + cn.id + '/approve', {});
            toast('Credit Note ' + cn.cn_no + ' approved & stock updated!', 'success');
            if (opts.onUpdated) opts.onUpdated();
            openCreditNoteDetailModal(cn.id, opts);
          } catch (e) { toast(e.message, 'error'); }
        };
      }
      var rejectBtn = m.querySelector('#cn-reject-act');
      if (rejectBtn) {
        rejectBtn.onclick = function () {
          var rm = openModal('Reject Credit Note ' + cn.cn_no,
            '<div class="field"><label for="cnr-why">Rejection Reason *</label><input id="cnr-why" placeholder="e.g. Quantity mismatch with physical dispatch"></div>' +
            '<div class="modal-actions"><button type="button" class="btn secondary" id="cnr-no">Cancel</button><button type="button" class="btn danger" id="cnr-go">Confirm Reject</button></div>'
          );
          rm.querySelector('#cnr-no').onclick = function () { openCreditNoteDetailModal(cn.id, opts); };
          rm.querySelector('#cnr-go').onclick = async function () {
            try {
              var why = rm.querySelector('#cnr-why').value.trim() || 'Rejected by Owner';
              await Api.post('/api/v1/credit-notes/' + cn.id + '/reject', { reason: why });
              toast('Credit Note ' + cn.cn_no + ' rejected', 'success');
              if (opts.onUpdated) opts.onUpdated();
              openCreditNoteDetailModal(cn.id, opts);
            } catch (e) { toast(e.message, 'error'); }
          };
        };
      }
      var editBtn = m.querySelector('#cn-edit-act');
      if (editBtn) {
        editBtn.onclick = function () {
          openCreditNoteFormModal({
            mode: 'edit',
            role: ws.role,
            existing: cn,
            onSaved: function () {
              if (opts.onUpdated) opts.onUpdated();
              openCreditNoteDetailModal(cn.id, opts);
            }
          });
        };
      }
      m.querySelector('#cn-pdf-act').onclick = function () {
        Api.download('/api/v1/credit-notes/' + cn.id + '/pdf', null, cn.cn_no + '.pdf')
          .then(function () { toast('Credit Note PDF downloaded', 'success'); })
          .catch(function (e) { toast(e.message, 'error'); });
      };
      var cancelBtn = m.querySelector('#cn-cancel-act');
      if (cancelBtn) {
        cancelBtn.onclick = function () {
          openConfirmModal('Cancel Credit Note ' + cn.cn_no, 'Are you sure you want to cancel Credit Note ' + cn.cn_no + '? Any applied stock adjustments will be reversed.', 'Yes, Cancel Credit Note', async function () {
            try {
              await Api.post('/api/v1/credit-notes/' + cn.id + '/cancel', {});
              toast('Credit Note ' + cn.cn_no + ' cancelled', 'success');
              if (opts.onUpdated) opts.onUpdated();
              openCreditNoteDetailModal(cn.id, opts);
            } catch (e) { toast(e.message, 'error'); }
          });
        };
      }
    } catch (e) { toast(e.message || 'Unable to load credit note', 'error'); }
  }

  async function openCreditNoteFormModal(options) {
    var opts = typeof options === 'function' ? { mode: 'create', onSaved: options } : (options || {});
    var ws = currentWorkspace();
    var role = opts.role || ws.role;
    var isCentre = role === 'centre_admin';
    var existing = opts.existing || null;
    var isEdit = opts.mode === 'edit' || Boolean(existing && existing.id);
    try {
      var products = [], ranges = [], models = [], spareParts = [], dealers = [], centres = [];
      if (isCentre) {
        var [pRes, rRes, mRes, spRes] = await Promise.all([
          Api.get('/api/v1/products'),
          Api.get('/api/v1/ranges'),
          Api.get('/api/v1/models'),
          Api.get('/api/v1/stock/parts')
        ]);
        products = Api.itemsOf(pRes).items;
        ranges = Api.itemsOf(rRes).items;
        models = Api.itemsOf(mRes).items;
        spareParts = Api.itemsOf(spRes).items.map(function (pt) {
          return Object.assign({}, pt, { id: pt.id || pt.part_id });
        });
        centres = ws.centre_id ? [{ id: ws.centre_id, name: ws.centre_name || ('Service Centre #' + ws.centre_id), city: '' }] : [];
      } else {
        var [ov, dRes, cRes] = await Promise.all([
          Api.get('/api/v1/inventory/overview'),
          Api.get('/api/v1/dealers'),
          Api.get('/api/v1/centres')
        ]);
        products = ov.products || [];
        ranges = ov.ranges || [];
        models = ov.models || [];
        spareParts = ov.spare_parts || [];
        dealers = Api.itemsOf(dRes).items.filter(function (d) { return d.active !== false; });
        centres = Api.itemsOf(cRes).items.filter(function (c) { return c.active !== false; });
      }

      var firstProd = products[0] || null;
      var firstRange = firstProd ? ranges.find(function (r) { return r.product_id === firstProd.id; }) : null;
      var firstModel = firstRange ? models.find(function (m) { return m.range_id === firstRange.id; }) : (models[0] || null);
      var firstPart = firstModel ? spareParts.find(function (pt) { return pt.model_id === firstModel.id; }) : (spareParts[0] || null);

      function inferModProdRange(it) {
        var mod = it.model_id ? models.find(function (m) { return m.id === Number(it.model_id); }) : null;
        if (!mod && it.part_id) {
          var pt = spareParts.find(function (p) { return p.id === Number(it.part_id); });
          if (pt && pt.model_id) mod = models.find(function (m) { return m.id === Number(pt.model_id); });
        }
        return {
          product_id: it.product_id ? Number(it.product_id) : (mod ? mod.product_id : (firstProd ? firstProd.id : null)),
          range_id: it.range_id ? Number(it.range_id) : (mod ? mod.range_id : (firstRange ? firstRange.id : null)),
          model_id: mod ? mod.id : (it.model_id ? Number(it.model_id) : (firstModel ? firstModel.id : null))
        };
      }

      var initialCond = isEdit ? (existing.stock_condition === 'good' ? 'good' : 'defective') : '';
      var initialRt = isCentre ? 'centre' : ((isEdit && existing.recipient_type) ? existing.recipient_type : 'centre');
      var lines = isEdit && (existing.items || []).length
        ? existing.items.map(function (it) {
            var refs = inferModProdRange(it);
            return {
              item_type: it.item_type || (it.part_id ? 'part' : 'finished_product'),
              product_id: refs.product_id,
              range_id: refs.range_id,
              model_id: refs.model_id,
              part_id: it.part_id ? Number(it.part_id) : null,
              stock_condition: it.stock_condition || initialCond,
              qty: Number(it.qty || 1),
              rate: Number(it.rate || 0),
              gst_percent: Number(it.gst_percent != null ? it.gst_percent : 18)
            };
          })
        : [{
            item_type: firstPart ? 'part' : 'finished_product',
            product_id: firstProd ? firstProd.id : null,
            range_id: firstRange ? firstRange.id : null,
            model_id: firstModel ? firstModel.id : null,
            part_id: firstPart ? firstPart.id : null,
            stock_condition: initialCond,
            qty: 1,
            rate: firstPart ? 80 : 1500,
            gst_percent: 18
          }];

      var modalTitle = isCentre
        ? (isEdit ? ('Edit Credit Note Request — ' + existing.cn_no) : 'Request Credit Note (Pending Owner Approval)')
        : (isEdit ? ('Edit Credit Note — ' + existing.cn_no) : 'Issue Credit Note (Service Centre / Dealer Credit Adjustment)');

      var m = openModal(modalTitle,
        (isCentre ? '<div class="callout" style="margin-top:0;margin-bottom:10px">Submit this Credit Note request to <b>Owner HQ</b>. Stock balances update automatically once Owner approves it.</div>' : '') +
        '<div class="form-row cols-3">' +
        '<div class="field"><label for="ncn-rt">Recipient Type *</label><select id="ncn-rt"' + (isCentre ? ' disabled' : '') + '>' +
        '<option value="centre"' + (initialRt === 'centre' ? ' selected' : '') + '>Service Centre</option>' +
        (!isCentre ? '<option value="dealer"' + (initialRt === 'dealer' ? ' selected' : '') + '>Dealer / Distributor</option>' : '') +
        '</select></div>' +
        '<div class="field" id="ncn-party-wrap"></div>' +
        '<div class="field"><label for="ncn-date">Credit Note Date *</label><input id="ncn-date" type="date" value="' + esc(isEdit ? existing.cn_date : new Date().toISOString().slice(0, 10)) + '"></div>' +
        '</div>' +
        '<div class="form-row cols-3">' +
        '<div class="field"><label for="ncn-cond">Stock Condition *</label><select id="ncn-cond" required>' +
        '<option value=""' + (!initialCond ? ' selected' : '') + '>-- Select Stock Condition --</option>' +
        '<option value="defective"' + (initialCond === 'defective' ? ' selected' : '') + '>Damaged / Defective Stock</option>' +
        '<option value="good"' + (initialCond === 'good' ? ' selected' : '') + '>Good / Usable Stock</option>' +
        '</select></div>' +
        '<div class="field"><label for="ncn-reason">Reason for Credit Note *</label><input id="ncn-reason" value="' + esc(isEdit ? existing.reason : '') + '" placeholder="e.g. Defective parts return credit / Unused good stock return"></div>' +
        '<div class="field"><label for="ncn-note">Remarks / Notes</label><input id="ncn-note" value="' + esc(isEdit ? (existing.notes || '') : '') + '" placeholder="Optional audit / approval remarks"></div>' +
        '</div>' +
        '<label class="checkbox-row" style="margin:2px 0 10px;font-size:13px"><input type="checkbox" id="ncn-update-stock"' + (!isEdit || existing.update_stock !== false ? ' checked' : '') + '> <span><b>Update physical stock</b> (uncheck for price/tax-only adjustment)</span></label>' +
        '<div style="display:flex;justify-content:space-between;align-items:center;margin:8px 0">' +
        '<h4 style="margin:0">Items Credited &amp; Adjustments</h4>' +
        '<button type="button" class="btn secondary small" id="ncn-add-line">+ Add Line Item</button>' +
        '</div>' +
        '<div id="ncn-lines"></div>' +
        '<div class="inv-totals-box" id="ncn-totals"></div>' +
        '<div class="modal-actions">' +
        '<button type="button" class="btn secondary" id="ncn-cancel">Cancel</button>' +
        '<button type="button" class="btn" id="ncn-save">' + (isCentre ? (isEdit ? 'Save Pending Request' : 'Submit Request to Owner') : (isEdit ? 'Save Changes &amp; Sync Stock' : 'Issue Credit Note')) + '</button>' +
        '</div>',
        true
      );

      var rtSelect = m.querySelector('#ncn-rt');
      var condSelect = m.querySelector('#ncn-cond');
      var partyWrap = m.querySelector('#ncn-party-wrap');
      var linesEl = m.querySelector('#ncn-lines');
      var totalsEl = m.querySelector('#ncn-totals');

      function renderPartySelect() {
        var rt = rtSelect.value;
        var selId = isCentre ? ws.centre_id : (isEdit ? existing.recipient_id : null);
        if (rt === 'centre') {
          partyWrap.innerHTML = '<label for="ncn-cid">Select Service Centre *</label><select id="ncn-cid"' + (isCentre ? ' disabled' : '') + '>' +
            (centres.length ? centres.map(function (c) {
              var s = selId && Number(c.id) === Number(selId) ? ' selected' : '';
              return '<option value="' + c.id + '"' + s + '>' + esc(c.name + (c.city ? ' (' + c.city + ')' : '')) + '</option>';
            }).join('') : '<option value="">No centres found</option>') +
            '</select>';
        } else {
          partyWrap.innerHTML = '<label for="ncn-did">Select Dealer *</label><select id="ncn-did">' +
            (dealers.length ? dealers.map(function (d) {
              var s = selId && Number(d.id) === Number(selId) ? ' selected' : '';
              return '<option value="' + d.id + '"' + s + '>' + esc(d.name + (d.city ? ' (' + d.city + ')' : '')) + '</option>';
            }).join('') : '<option value="">No dealers found</option>') +
            '</select>';
        }
      }
      rtSelect.onchange = function () { renderPartySelect(); renderLines(); };
      renderPartySelect();

      function refreshTotals() {
        var sub = 0, gst = 0;
        lines.forEach(function (ln) {
          var tax = Math.round((Number(ln.qty || 0) * Number(ln.rate || 0)) * 100) / 100;
          var pct = Number(ln.gst_percent || 0);
          var gAmt = Math.round(((tax * pct) / 100) * 100) / 100;
          sub += tax;
          gst += gAmt;
        });
        sub = Math.round(sub * 100) / 100;
        gst = Math.round(gst * 100) / 100;
        var grand = Math.round((sub + gst) * 100) / 100;
        totalsEl.innerHTML =
          '<div class="tot-item"><div class="tot-lbl">Amount Before GST</div><div class="tot-val">' + fmtRs(sub) + '</div></div>' +
          '<div class="tot-item"><div class="tot-lbl">GST Total</div><div class="tot-val">' + fmtRs(gst) + '</div></div>' +
          '<div class="tot-item"><div class="tot-lbl">Grand Total Credited</div><div class="tot-val" style="color:var(--navy)">' + fmtRs(grand) + '</div></div>';
      }

      function renderLines() {
        var noteCond = condSelect.value;
        var partLbl = noteCond === 'good'
          ? ('Spare Part (Returned as Good Stock' + (rtSelect.value === 'centre' ? ': Centre Good -> WH Good' : ' -> WH Good') + ')')
          : (noteCond === 'defective' ? ('Spare Part (Returned as Damaged Stock' + (rtSelect.value === 'centre' ? ': Centre Defective -> WH Defective' : ' -> WH Defective') + ')') : 'Spare Part (Select Stock Condition above first)');
        linesEl.innerHTML = lines.map(function (ln, idx) {
          var pRanges = ranges.filter(function (r) { return r.product_id === Number(ln.product_id); });
          if (!pRanges.some(function (r) { return r.id === Number(ln.range_id); })) {
            ln.range_id = pRanges[0] ? pRanges[0].id : null;
          }
          var rModels = models.filter(function (mod) { return mod.range_id === Number(ln.range_id); });
          if (!rModels.some(function (mod) { return mod.id === Number(ln.model_id); })) {
            ln.model_id = rModels[0] ? rModels[0].id : null;
          }
          var mParts = spareParts.filter(function (pt) { return pt.model_id === Number(ln.model_id); });
          if (ln.item_type === 'part' && !mParts.some(function (pt) { return pt.id === Number(ln.part_id); })) {
            ln.part_id = mParts[0] ? mParts[0].id : null;
          }
          var selModel = models.find(function (mod) { return mod.id === Number(ln.model_id); });
          var tax = Math.round((Number(ln.qty || 0) * Number(ln.rate || 0)) * 100) / 100;
          var pct = Number(ln.gst_percent || 0);
          var lineTot = Math.round((tax + (tax * pct) / 100) * 100) / 100;

          return '<div class="inv-line-card" data-lidx="' + idx + '">' +
            '<div class="inv-line-head">' +
            '<b>Item #' + (idx + 1) + '</b>' +
            '<div style="display:flex;align-items:center;gap:10px">' +
            '<span class="small strong">Item Total: ' + fmtRs(lineTot) + '</span>' +
            (lines.length > 1 ? '<button type="button" class="btn danger small" data-rm-line="' + idx + '">Remove</button>' : '') +
            '</div></div>' +
            '<div class="inv-line-grid">' +
            '<div class="field"><label>Item Type</label><select data-lf="item_type" data-idx="' + idx + '">' +
            '<option value="part"' + (ln.item_type === 'part' ? ' selected' : '') + '>Spare Part</option>' +
            '<option value="finished_product"' + (ln.item_type === 'finished_product' ? ' selected' : '') + '>Finished Product</option>' +
            '</select></div>' +
            '<div class="field"><label>Product</label><select data-lf="product_id" data-idx="' + idx + '">' +
            products.map(function (p) { return '<option value="' + p.id + '"' + (Number(ln.product_id) === p.id ? ' selected' : '') + '>' + esc(p.name) + '</option>'; }).join('') +
            '</select></div>' +
            '<div class="field"><label>Range</label><select data-lf="range_id" data-idx="' + idx + '">' +
            (pRanges.length ? pRanges.map(function (r) { return '<option value="' + r.id + '"' + (Number(ln.range_id) === r.id ? ' selected' : '') + '>' + esc(r.name + ' (' + r.code + ')') + '</option>'; }).join('') : '<option value="">No ranges</option>') +
            '</select></div>' +
            '<div class="field"><label>Model</label><select data-lf="model_id" data-idx="' + idx + '">' +
            (rModels.length ? rModels.map(function (mod) { return '<option value="' + mod.id + '"' + (Number(ln.model_id) === mod.id ? ' selected' : '') + '>' + esc(mod.name + ' (' + mod.code + ')') + '</option>'; }).join('') : '<option value="">No models</option>') +
            '</select></div>' +
            (ln.item_type === 'part'
              ? '<div class="field span-6"><label>' + esc(partLbl) + '</label><select data-lf="part_id" data-idx="' + idx + '">' +
                (mParts.length ? mParts.map(function (pt) {
                  var stkTxt = (pt.warehouse_good != null) ? (' (WH Good: ' + pt.warehouse_good + ' | WH Damaged: ' + (pt.warehouse_defective || 0) + ')') : '';
                  return '<option value="' + pt.id + '"' + (Number(ln.part_id) === pt.id ? ' selected' : '') + '>' + esc(pt.name + stkTxt) + '</option>';
                }).join('') : '<option value="">No parts on this model</option>') +
                '</select></div>'
              : '<div class="field span-6"><label>Finished Model Return (' + (noteCond === 'good' ? 'Adds Good On Hand' : (noteCond === 'defective' ? 'Adds Defective Stock' : 'Select Stock Condition first')) + ')</label><div class="small muted" style="padding-top:8px">' +
                esc(selModel ? (selModel.name + (selModel.finished_good_qty != null ? (' — Good: ' + (selModel.finished_good_qty || 0) + ' · Defective: ' + (selModel.finished_defective_qty || 0)) : '')) : 'Model return') +
                '</div></div>') +
            '<div class="field span-2"><label>Qty *</label><input type="number" min="1" step="1" data-lf="qty" data-idx="' + idx + '" value="' + ln.qty + '"></div>' +
            '<div class="field span-2"><label>Rate (Rs.) *</label><input type="number" min="0" step="0.01" data-lf="rate" data-idx="' + idx + '" value="' + ln.rate + '"></div>' +
            '<div class="field span-2"><label>GST %</label><input type="number" min="0" max="40" step="0.5" data-lf="gst_percent" data-idx="' + idx + '" value="' + ln.gst_percent + '"></div>' +
            '</div></div>';
        }).join('');

        linesEl.querySelectorAll('[data-rm-line]').forEach(function (b) {
          b.onclick = function () { lines.splice(Number(b.dataset.rmLine), 1); renderLines(); refreshTotals(); };
        });
        linesEl.querySelectorAll('select[data-lf]').forEach(function (el) {
          el.onchange = function () {
            var i = Number(el.dataset.idx), f = el.dataset.lf;
            if (f === 'product_id' || f === 'range_id' || f === 'model_id' || f === 'part_id') lines[i][f] = el.value ? Number(el.value) : null;
            else lines[i][f] = el.value;
            renderLines();
            refreshTotals();
          };
        });
        linesEl.querySelectorAll('input[type="number"][data-lf]').forEach(function (el) {
          el.oninput = function () {
            var i = Number(el.dataset.idx), f = el.dataset.lf;
            lines[i][f] = Number(el.value || 0);
            refreshTotals();
          };
        });
      }

      condSelect.onchange = function () {
        var c = condSelect.value;
        lines.forEach(function (ln) { ln.stock_condition = c; });
        renderLines();
      };
      m.querySelector('#ncn-add-line').onclick = function () {
        lines.push({
          item_type: 'part',
          product_id: firstProd ? firstProd.id : null,
          range_id: firstRange ? firstRange.id : null,
          model_id: firstModel ? firstModel.id : null,
          part_id: firstPart ? firstPart.id : null,
          stock_condition: condSelect.value,
          qty: 1,
          rate: 100,
          gst_percent: 18
        });
        renderLines();
        refreshTotals();
      };
      m.querySelector('#ncn-cancel').onclick = closeModal;

      renderLines();
      refreshTotals();

      m.querySelector('#ncn-save').onclick = async function () {
        var rt = isCentre ? 'centre' : rtSelect.value;
        var partyEl = rt === 'centre' ? m.querySelector('#ncn-cid') : m.querySelector('#ncn-did');
        var partyId = isCentre ? ws.centre_id : (partyEl ? partyEl.value : null);
        if (!partyId) { toast('Select a valid recipient party', 'error'); return; }
        var reason = m.querySelector('#ncn-reason').value.trim();
        if (!reason) { toast('Reason for Credit Note is required', 'error'); return; }
        for (var k = 0; k < lines.length; k++) {
          if (lines[k].item_type === 'part' && !lines[k].part_id) {
            toast('Line ' + (k + 1) + ': Select a valid Spare Part', 'error');
            return;
          }
          if (lines[k].qty <= 0) {
            toast('Line ' + (k + 1) + ': Quantity must be greater than 0', 'error');
            return;
          }
        }
        var updStock = Boolean(m.querySelector('#ncn-update-stock').checked);
        if (updStock && condSelect.value !== 'good' && condSelect.value !== 'defective') {
          toast('Please select Stock Condition (Good or Defective)', 'error');
          condSelect.focus();
          return;
        }
        var noteCond = condSelect.value === 'good' ? 'good' : 'defective';
        var payload = {
          recipient_type: rt,
          recipient_id: Number(partyId),
          cn_date: m.querySelector('#ncn-date').value,
          stock_condition: noteCond,
          update_stock: Boolean(m.querySelector('#ncn-update-stock').checked),
          reason: reason,
          notes: m.querySelector('#ncn-note').value.trim() || null,
          items: lines.map(function (ln) {
            return {
              item_type: ln.item_type,
              product_id: ln.product_id,
              range_id: ln.range_id,
              model_id: ln.model_id,
              part_id: ln.item_type === 'part' ? ln.part_id : null,
              stock_condition: noteCond,
              qty: Number(ln.qty),
              rate: Number(ln.rate),
              gst_percent: Number(ln.gst_percent)
            };
          })
        };

        try {
          var res = isEdit
            ? await Api.put('/api/v1/credit-notes/' + existing.id, payload)
            : await Api.post('/api/v1/credit-notes', payload);
          toast(
            isCentre
              ? ('Credit Note request ' + res.cn_no + (isEdit ? ' updated' : ' sent to Owner for approval'))
              : ('Credit Note ' + res.cn_no + (isEdit ? ' updated & stock synced' : ' issued successfully') + ' (' + fmtRs(res.grand_total) + ')'),
            'success'
          );
          closeModal();
          if (opts.onSaved) opts.onSaved(res);
        } catch (e) { toast(e.message, 'error'); }
      };
    } catch (e) { toast(e.message || 'Unable to prepare credit note modal', 'error'); }
  }
  function openNewCreditNoteModal(onSaved) {
    return openCreditNoteFormModal({ mode: 'create', role: currentWorkspace().role, onSaved: onSaved });
  }

  async function renderPurchases() {
    renderStaffShell('#/app/purchases', 'Purchases & Debit Notes', '<div class="loading"><div class="spinner"></div>Loading purchases &amp; vendors…</div>',
      '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">' +
      '<span class="badge green" title="Automatically refreshes every 5 seconds">Auto-Refresh: 5s</span>' +
      '<button type="button" class="btn secondary small" id="pur-new-vendor">+ Add Vendor</button>' +
      '<button type="button" class="btn secondary small" id="pur-new-debit-note">+ New Debit Note</button>' +
      '<button type="button" class="btn small" id="pur-new-bill">+ New Purchase Bill</button>' +
      '</div>'
    );
    var body = document.getElementById('main-body');
    var curTab = 'bills';
    var fSearch = '';
    var fVendor = '';
    var fStatus = '';
    var fFrom = '';
    var fTo = '';
    var dnSearch = '';
    var dnVendor = '';
    var dnStatus = '';
    var vSearch = '';

    function openNewPurchaseModal(vendors) {
      openPurchaseFormModal(vendors, null, function () { load(); });
    }

    async function load(silent) {
      try {
        var q = {};
        if (fSearch) q.search = fSearch;
        if (fVendor) q.vendor_id = fVendor;
        if (fStatus) q.payment_status = fStatus;
        if (fFrom) q.date_from = fFrom;
        if (fTo) q.date_to = fTo;
        var vq = vSearch ? { search: vSearch } : {};
        var dnQ = {};
        if (dnSearch) dnQ.search = dnSearch;
        if (dnVendor) dnQ.vendor_id = dnVendor;
        if (dnStatus) dnQ.status = dnStatus;

        var [purRes, venRes, dnRes] = await Promise.all([
          Api.get('/api/v1/purchases', q),
          Api.get('/api/v1/vendors', vq),
          Api.get('/api/v1/debit-notes', dnQ)
        ]);
        var bills = Api.itemsOf(purRes).items;
        var vendors = Api.itemsOf(venRes).items;
        var debitNotes = Api.itemsOf(dnRes).items;
        var sum = purRes.summary || {};

        var topVendorsBtn = document.getElementById('pur-new-vendor');
        if (topVendorsBtn) topVendorsBtn.onclick = function () { openVendorModal(null, function () { load(); }); };
        var topDebitBtn = document.getElementById('pur-new-debit-note');
        if (topDebitBtn) topDebitBtn.onclick = function () {
          openNewDebitNoteModal(vendors, function () {
            curTab = 'debit_notes';
            load();
          });
        };
        var topBillBtn = document.getElementById('pur-new-bill');
        if (topBillBtn) topBillBtn.onclick = function () { openNewPurchaseModal(vendors); };

        var kpis = '<div class="stat-grid">' +
          '<div class="stat"><div class="label">Purchase Bills</div><div class="value">' + (sum.filtered_count != null ? sum.filtered_count : bills.length) + '</div><div class="hint">' + (sum.vendors_count || 0) + ' active vendors</div></div>' +
          '<div class="stat"><div class="label">Total Purchased</div><div class="value">' + fmtRs(sum.filtered_total || 0) + '</div><div class="hint">Across shown bills</div></div>' +
          '<div class="stat"><div class="label">Debit Notes (Returns)</div><div class="value" style="color:var(--navy)">' + debitNotes.length + '</div><div class="hint">' + fmtRs(sum.debit_notes_total || 0) + ' vendor adjustments</div></div>' +
          '<div class="stat"><div class="label">Paid to Vendors</div><div class="value" style="color:var(--green)">' + fmtRs(sum.filtered_paid || 0) + '</div><div class="hint">' + ((sum.filtered_dn_applied || 0) > 0 ? ('Cash ' + fmtRs(sum.filtered_cash_paid || 0) + ' · DN ' + fmtRs(sum.filtered_dn_applied || 0)) : 'Settled payments') + '</div></div>' +
          '<div class="stat"><div class="label">Balance Payable</div><div class="value" style="color:' + ((sum.filtered_due || 0) > 0 ? 'var(--orange)' : 'var(--green)') + '">' + fmtRs(sum.filtered_due || 0) + '</div><div class="hint">Open vendor dues</div></div>' +
          '</div>';

        var tabsHtml = '<div class="tabs">' +
          '<button type="button" class="' + (curTab === 'bills' ? 'active' : '') + '" data-ptab="bills">Purchase Bills (' + bills.length + ')</button>' +
          '<button type="button" class="' + (curTab === 'debit_notes' ? 'active' : '') + '" data-ptab="debit_notes">Debit Notes / Vendor Returns (' + debitNotes.length + ')</button>' +
          '<button type="button" class="' + (curTab === 'vendors' ? 'active' : '') + '" data-ptab="vendors">Vendors Directory (' + vendors.length + ')</button>' +
          '</div>';

        var contentHtml = '';
        if (curTab === 'bills') {
          contentHtml = '<div class="card"><div class="toolbar">' +
            '<div class="field" style="flex:1.4"><label for="pb-q">Search</label><input id="pb-q" value="' + esc(fSearch) + '" placeholder="Purchase No, Vendor, Supplier Bill, Part/Model"></div>' +
            '<div class="field"><label for="pb-v">Vendor</label><select id="pb-v"><option value="">All Vendors</option>' +
            vendors.map(function (v) { return '<option value="' + v.id + '"' + (String(fVendor) === String(v.id) ? ' selected' : '') + '>' + esc(v.name) + '</option>'; }).join('') +
            '</select></div>' +
            '<div class="field"><label for="pb-st">Payment Status</label><select id="pb-st"><option value="">All</option>' +
            '<option value="unpaid"' + (fStatus === 'unpaid' ? ' selected' : '') + '>Unpaid</option>' +
            '<option value="partial"' + (fStatus === 'partial' ? ' selected' : '') + '>Partial</option>' +
            '<option value="paid"' + (fStatus === 'paid' ? ' selected' : '') + '>Paid</option>' +
            '</select></div>' +
            '<div class="field"><label for="pb-df">From</label><input id="pb-df" type="date" value="' + esc(fFrom) + '"></div>' +
            '<div class="field"><label for="pb-dt">To</label><input id="pb-dt" type="date" value="' + esc(fTo) + '"></div>' +
            '<button type="button" class="btn small" id="pb-go">Filter</button>' +
            '<button type="button" class="btn ghost small" id="pb-reset">Reset</button>' +
            '</div>' +
            (bills.length ? '<div class="table-wrap"><table><thead><tr><th>Purchase No</th><th>Vendor &amp; Supplier Bill</th><th>Items Summary</th><th>GST &amp; Grand Total</th><th>Paid / Payable</th><th>Status</th><th>Actions</th></tr></thead><tbody>' +
              bills.map(function (b) {
                var bItems = b.items || [];
                var hasDefB = bItems.some(function (it) { return it.stock_condition === 'defective'; });
                var hasGoodB = bItems.some(function (it) { return it.stock_condition !== 'defective'; });
                var condTagB = hasDefB ? (' ' + badge(hasGoodB ? 'Mixed G/D' : 'Defective', 'amber')) : '';
                var itemSummary = bItems.slice(0, 2).map(function (it) {
                  return (it.part_name || it.model_name || it.model_code || 'Item') + ' × ' + it.qty + (it.batch_no ? ' [' + it.batch_no + ']' : '');
                }).join(', ') + (bItems.length > 2 ? (' +' + (bItems.length - 2) + ' more') : '');
                return '<tr>' +
                  '<td><b class="mono">' + esc(b.purchase_no) + '</b><div class="sub">' + esc(b.bill_date) + '</div></td>' +
                  '<td><b>' + esc(b.vendor_name) + '</b><div class="sub">' + esc(b.supplier_bill_no ? ('Bill ' + b.supplier_bill_no) : (b.vendor_city || '—')) + '</div></td>' +
                  '<td><div>' + esc(itemSummary || '—') + condTagB + '</div><div class="sub">' + (b.total_qty || 0) + ' total units</div></td>' +
                  '<td class="tnum"><b>' + fmtRs(b.grand_total) + '</b><div class="sub">' + esc(gstBreakdownText(b)) + '</div></td>' +
                  '<td class="tnum"><div style="color:var(--green)">' + (b.debit_notes_applied > 0 ? ('Cash: ' + fmtRs(b.cash_paid != null ? b.cash_paid : b.paid_amount)) : ('Paid: ' + fmtRs(b.paid_amount))) + '</div>' + (b.debit_notes_applied > 0 ? ('<div class="sub">DN: ' + fmtRs(b.debit_notes_applied) + '</div>') : '') + '<div class="sub">Due: <b>' + fmtRs(b.balance_due) + '</b></div></td>' +
                  '<td>' + payBadge(b.payment_status) + '</td>' +
                  '<td><div style="display:flex;gap:6px;flex-wrap:wrap">' +
                  '<button type="button" class="btn secondary small" data-pb-view="' + b.id + '">Inspect / Pay</button>' +
                  '<button type="button" class="btn small" data-pb-edit="' + b.id + '">Edit</button>' +
                  '<button type="button" class="btn ghost small" data-pb-pdf="' + b.id + '" data-no="' + esc(b.purchase_no) + '">PDF</button>' +
                  '</div></td></tr>';
              }).join('') + '</tbody></table></div>' : '<div class="empty">No purchase bills match your filters. Click "+ New Purchase Bill" to record one.</div>') +
            '</div>';
        } else if (curTab === 'debit_notes') {
          contentHtml = '<div class="card"><div class="toolbar">' +
            '<div class="field" style="flex:1.4"><label for="dn-q">Search Debit Notes</label><input id="dn-q" value="' + esc(dnSearch) + '" placeholder="DN No, Vendor, Reason"></div>' +
            '<div class="field"><label for="dn-v">Vendor</label><select id="dn-v"><option value="">All Vendors</option>' +
            vendors.map(function (v) { return '<option value="' + v.id + '"' + (String(dnVendor) === String(v.id) ? ' selected' : '') + '>' + esc(v.name) + '</option>'; }).join('') +
            '</select></div>' +
            '<div class="field"><label for="dn-st">Status</label><select id="dn-st"><option value="">All</option>' +
            '<option value="issued"' + (dnStatus === 'issued' ? ' selected' : '') + '>Issued</option>' +
            '<option value="cancelled"' + (dnStatus === 'cancelled' ? ' selected' : '') + '>Cancelled</option>' +
            '</select></div>' +
            '<button type="button" class="btn small" id="dn-go">Filter</button>' +
            '<button type="button" class="btn ghost small" id="dn-reset">Reset</button>' +
            '</div>' +
            (debitNotes.length ? '<div class="table-wrap"><table><thead><tr><th>DN No &amp; Date</th><th>Vendor &amp; Bill Ref</th><th>Condition &amp; Reason</th><th>Items Summary</th><th>Subtotal &amp; GST</th><th>Grand Total</th><th>Status</th><th>Actions</th></tr></thead><tbody>' +
              debitNotes.map(function (d) {
                var itemSummary = (d.items || []).map(function (it) {
                  return (it.part_name || it.model_name || 'Item') + ' × ' + it.qty;
                }).join(', ');
                return '<tr>' +
                  '<td><b class="mono">' + esc(d.dn_no) + '</b><div class="sub">' + esc(d.dn_date) + '</div></td>' +
                  '<td><b>' + esc(d.vendor_name || '—') + '</b><div class="sub">' + esc(d.purchase_no ? ('Bill ' + d.purchase_no) : (d.purchase_id ? ('Bill ID #' + d.purchase_id) : (d.vendor_city || '—'))) + '</div></td>' +
                  '<td>' + (d.update_stock === false ? badge('Financial Only', 'blue') : stockConditionBadge(d.stock_condition)) + ' <span style="margin-left:4px">' + esc(d.reason) + '</span>' + (d.notes ? '<div class="sub">' + esc(d.notes) + '</div>' : '') + '</td>' +
                  '<td>' + esc(itemSummary || '—') + '</td>' +
                  '<td class="tnum">' + fmtRs(d.subtotal) + '<div class="sub">+ GST ' + fmtRs(d.gst_total) + '</div></td>' +
                  '<td class="tnum"><b>' + fmtRs(d.grand_total) + '</b></td>' +
                  '<td>' + noteStatusBadge(d.status) + '</td>' +
                  '<td><div style="display:flex;gap:6px;flex-wrap:wrap">' +
                  '<button type="button" class="btn secondary small" data-dn-view="' + d.id + '">Inspect</button>' +
                  (d.status !== 'cancelled' ? '<button type="button" class="btn small" data-dn-edit="' + d.id + '">Edit</button>' : '') +
                  '<button type="button" class="btn ghost small" data-dn-pdf="' + d.id + '" data-no="' + esc(d.dn_no) + '">PDF</button>' +
                  (d.status !== 'cancelled' ? '<button type="button" class="btn danger small" data-dn-cancel="' + d.id + '">Cancel</button>' : '') +
                  '</div></td></tr>';
              }).join('') + '</tbody></table></div>' : '<div class="empty">No debit notes found. Click "+ New Debit Note" to record a return or deduction.</div>') +
            '</div>';
        } else {
          contentHtml = '<div class="card"><div class="toolbar">' +
            '<div class="field" style="flex:1.5"><label for="vn-q">Search Vendors</label><input id="vn-q" value="' + esc(vSearch) + '" placeholder="Name, GSTIN, City, Taluka, PIN"></div>' +
            '<button type="button" class="btn small" id="vn-go">Search</button>' +
            '<button type="button" class="btn secondary small" id="vn-add-in">+ Add Vendor</button>' +
            '</div>' +
            (vendors.length ? '<div class="table-wrap"><table><thead><tr><th>Vendor Name</th><th>GSTIN</th><th>Contact &amp; Mobile</th><th>Location</th><th>Status</th><th>Actions</th></tr></thead><tbody>' +
              vendors.map(function (v) {
                return '<tr><td><b>' + esc(v.name) + '</b><div class="sub">' + esc(v.address || '—') + '</div></td>' +
                  '<td class="mono">' + esc(v.gstin || '—') + '</td>' +
                  '<td>' + esc(v.contact_person || '—') + '<div class="sub">' + esc(v.mobile || '—') + '</div></td>' +
                  '<td>' + esc([v.city, v.taluka ? 'Taluka ' + v.taluka : '', v.district].filter(Boolean).join(', ') || '—') + '<div class="sub">PIN ' + esc(v.pin_code || '—') + '</div></td>' +
                  '<td>' + statusBadge(v.active ? 'active' : 'inactive') + '</td>' +
                  '<td><div style="display:flex;gap:6px">' +
                  '<button type="button" class="btn secondary small" data-v-edit="' + v.id + '">Edit</button>' +
                  '<button type="button" class="btn ghost small" data-v-tog="' + v.id + '" data-act="' + (v.active ? '0' : '1') + '">' + (v.active ? 'Disable' : 'Enable') + '</button>' +
                  '</div></td></tr>';
              }).join('') + '</tbody></table></div>' : '<div class="empty">No vendors found.</div>') +
            '</div>';
        }

        var pGuide = renderFlowGuide('How Purchases & Vendor Debit Notes Sync', 'Purchase Bills restock your Warehouse immediately and Debit Notes return Good or Defective stock back to vendors while updating bill dues.', [
          ['Purchase Bills', 'Adding spare parts or finished units increases Warehouse Stock; edit bills anytime cleanly.'],
          ['Vendor Payments', 'Record partial or full payments to vendors and download GST Purchase Bill PDFs anytime.'],
          ['Debit Notes (Returns)', 'Choose Good or Defective stock to return to vendors, adjust linked bills, or edit entries anytime.']
        ]);
        body.innerHTML = pGuide + kpis + tabsHtml + contentHtml;
        body.querySelectorAll('[data-ptab]').forEach(function (t) {
          t.onclick = function () { curTab = t.dataset.ptab; load(); };
        });

        if (curTab === 'bills') {
          var applyF = function () {
            fSearch = body.querySelector('#pb-q').value.trim();
            fVendor = body.querySelector('#pb-v').value;
            fStatus = body.querySelector('#pb-st').value;
            fFrom = body.querySelector('#pb-df').value;
            fTo = body.querySelector('#pb-dt').value;
            load();
          };
          body.querySelector('#pb-go').onclick = applyF;
          body.querySelector('#pb-q').onkeydown = function (ev) { if (ev.key === 'Enter') applyF(); };
          body.querySelector('#pb-reset').onclick = function () { fSearch = ''; fVendor = ''; fStatus = ''; fFrom = ''; fTo = ''; load(); };
          body.querySelectorAll('[data-pb-view]').forEach(function (b) {
            b.onclick = function () { openPurchaseDetailModal(Number(b.dataset.pbView), load); };
          });
          body.querySelectorAll('[data-pb-edit]').forEach(function (b) {
            b.onclick = function () {
              var bill = bills.find(function (x) { return String(x.id) === String(b.dataset.pbEdit); });
              if (bill) openPurchaseFormModal(vendors, bill, function () { load(); });
            };
          });
          body.querySelectorAll('[data-pb-pdf]').forEach(function (b) {
            b.onclick = function () {
              Api.download('/api/v1/purchases/' + b.dataset.pbPdf + '/pdf', null, (b.dataset.no || 'purchase') + '.pdf')
                .then(function () { toast('Purchase Bill PDF downloaded', 'success'); })
                .catch(function (e) { toast(e.message, 'error'); });
            };
          });
        } else if (curTab === 'debit_notes') {
          var applyDnF = function () {
            dnSearch = body.querySelector('#dn-q').value.trim();
            dnVendor = body.querySelector('#dn-v').value;
            dnStatus = body.querySelector('#dn-st').value;
            load();
          };
          body.querySelector('#dn-go').onclick = applyDnF;
          body.querySelector('#dn-q').onkeydown = function (ev) { if (ev.key === 'Enter') applyDnF(); };
          body.querySelector('#dn-reset').onclick = function () { dnSearch = ''; dnVendor = ''; dnStatus = ''; load(); };
          body.querySelectorAll('[data-dn-view]').forEach(function (b) {
            b.onclick = function () { openDebitNoteDetailModal(Number(b.dataset.dnView), load); };
          });
          body.querySelectorAll('[data-dn-edit]').forEach(function (b) {
            b.onclick = function () {
              var dn = debitNotes.find(function (x) { return String(x.id) === String(b.dataset.dnEdit); });
              if (dn) openDebitNoteFormModal(vendors, function () { load(); }, dn);
            };
          });
          body.querySelectorAll('[data-dn-pdf]').forEach(function (b) {
            b.onclick = function () {
              Api.download('/api/v1/debit-notes/' + b.dataset.dnPdf + '/pdf', null, (b.dataset.no || 'debit-note') + '.pdf')
                .then(function () { toast('Debit Note PDF downloaded', 'success'); })
                .catch(function (e) { toast(e.message, 'error'); });
            };
          });
          body.querySelectorAll('[data-dn-cancel]').forEach(function (b) {
            b.onclick = function () {
              openConfirmModal('Cancel Debit Note', 'Are you sure you want to cancel this Debit Note? Warehouse stock and vendor bill balances will be restored.', 'Yes, Cancel Debit Note', async function () {
                try {
                  await Api.post('/api/v1/debit-notes/' + b.dataset.dnCancel + '/cancel', {});
                  toast('Debit Note cancelled', 'success');
                  closeModal();
                  load();
                } catch (e) { toast(e.message, 'error'); }
              });
            };
          });
        } else {
          body.querySelector('#vn-go').onclick = function () { vSearch = body.querySelector('#vn-q').value.trim(); load(); };
          body.querySelector('#vn-add-in').onclick = function () { openVendorModal(null, function () { load(); }); };
          body.querySelectorAll('[data-v-edit]').forEach(function (b) {
            b.onclick = function () {
              var v = vendors.find(function (x) { return String(x.id) === String(b.dataset.vEdit); });
              if (v) openVendorModal(v, function () { load(); });
            };
          });
          body.querySelectorAll('[data-v-tog]').forEach(function (b) {
            b.onclick = async function () {
              await Api.put('/api/v1/vendors/' + b.dataset.vTog, { active: b.dataset.act === '1' });
              toast('Vendor status updated', 'success');
              load();
            };
          });
        }
      } catch (e) {
        if (!silent) showAlert(body, e.message || 'Unable to load purchases.', 'error');
      }
    }
    load(false);
    startPanelAutoRefresh('#/app/purchases', load, 5000);
  }

  async function renderSales() {
    renderStaffShell('#/app/sales', 'Sales & Credit Notes', '<div class="loading"><div class="spinner"></div>Loading sales &amp; invoices…</div>',
      '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">' +
      '<span class="badge green" title="Automatically refreshes every 5 seconds">Auto-Refresh: 5s</span>' +
      '<button type="button" class="btn secondary small" id="sal-new-cn-btn">+ New Credit Note</button>' +
      '<button type="button" class="btn small" id="sal-new-btn">+ New Sales Invoice</button>' +
      '</div>'
    );
    var body = document.getElementById('main-body');
    var curTab = STATE.salesTab === 'credit_notes' ? 'credit_notes' : 'invoices';
    STATE.salesTab = 'invoices';
    var fSearch = '';
    var fBuyerType = '';
    var fStatus = '';
    var fFrom = '';
    var fTo = '';
    var cnSearch = '';
    var cnRecipientType = '';
    var cnStatus = '';

    function openNewSalesModal() {
      openSalesFormModal(null, function () { load(); });
    }

    async function load(silent) {
      try {
        var q = {};
        if (fSearch) q.search = fSearch;
        if (fBuyerType) q.buyer_type = fBuyerType;
        if (fStatus) q.payment_status = fStatus;
        if (fFrom) q.date_from = fFrom;
        if (fTo) q.date_to = fTo;
        var cnQ = {};
        if (cnSearch) cnQ.search = cnSearch;
        if (cnRecipientType) cnQ.recipient_type = cnRecipientType;
        if (cnStatus) cnQ.status = cnStatus;

        var [res, cnRes] = await Promise.all([
          Api.get('/api/v1/sales', q),
          Api.get('/api/v1/credit-notes', cnQ)
        ]);
        var invoices = Api.itemsOf(res).items;
        var creditNotes = Api.itemsOf(cnRes).items;
        var sum = res.summary || {};

        var topBtn = document.getElementById('sal-new-btn');
        if (topBtn) topBtn.onclick = openNewSalesModal;
        var topCnBtn = document.getElementById('sal-new-cn-btn');
        if (topCnBtn) topCnBtn.onclick = function () {
          openNewCreditNoteModal(function () {
            curTab = 'credit_notes';
            load();
          });
        };

        var kpis = '<div class="stat-grid">' +
          '<div class="stat"><div class="label">Sales Invoices</div><div class="value">' + (sum.filtered_count != null ? sum.filtered_count : invoices.length) + '</div><div class="hint">' + (sum.dealer_dispatched_units || 0) + ' finished units billed</div></div>' +
          '<div class="stat"><div class="label">Total Billed</div><div class="value">' + fmtRs(sum.filtered_total || 0) + '</div><div class="hint">Incl. GST across shown invoices</div></div>' +
          '<div class="stat"><div class="label">Credit Notes (Returns)</div><div class="value" style="color:var(--navy)">' + creditNotes.length + '</div><div class="hint">' + fmtRs(sum.credit_notes_total || 0) + ' centre &amp; dealer credits</div></div>' +
          '<div class="stat"><div class="label">Collected</div><div class="value" style="color:var(--green)">' + fmtRs(sum.filtered_collected || 0) + '</div><div class="hint">Payments received</div></div>' +
          '<div class="stat"><div class="label">Balance Receivable</div><div class="value" style="color:' + ((sum.filtered_due || 0) > 0 ? 'var(--orange)' : 'var(--green)') + '">' + fmtRs(sum.filtered_due || 0) + '</div><div class="hint">' + ((sum.dealer_credit_notes_applied || 0) > 0 ? ('After ' + fmtRs(sum.dealer_credit_notes_applied) + ' dealer CN') : 'Pending collections') + '</div></div>' +
          '</div>';

        var tabsHtml = '<div class="tabs">' +
          '<button type="button" class="' + (curTab === 'invoices' ? 'active' : '') + '" data-stab="invoices">Sales Invoices (' + invoices.length + ')</button>' +
          '<button type="button" class="' + (curTab === 'credit_notes' ? 'active' : '') + '" data-stab="credit_notes">Credit Notes / Returns (' + creditNotes.length + ')</button>' +
          '</div>';

        var contentHtml = '';
        if (curTab === 'invoices') {
          contentHtml = '<div class="card"><div class="toolbar">' +
            '<div class="field" style="flex:1.4"><label for="si-q">Search</label><input id="si-q" value="' + esc(fSearch) + '" placeholder="Invoice No, Buyer, Serial, Batch, Model/Part"></div>' +
            '<div class="field"><label for="si-bt">Buyer Type</label><select id="si-bt"><option value="">All Buyers</option>' +
            '<option value="dealer"' + (fBuyerType === 'dealer' ? ' selected' : '') + '>Dealer</option>' +
            '<option value="centre"' + (fBuyerType === 'centre' ? ' selected' : '') + '>Service Centre</option>' +
            '<option value="direct"' + (fBuyerType === 'direct' ? ' selected' : '') + '>Direct Buyer</option>' +
            '</select></div>' +
            '<div class="field"><label for="si-st">Payment Status</label><select id="si-st"><option value="">All</option>' +
            '<option value="unpaid"' + (fStatus === 'unpaid' ? ' selected' : '') + '>Unpaid</option>' +
            '<option value="partial"' + (fStatus === 'partial' ? ' selected' : '') + '>Partial</option>' +
            '<option value="paid"' + (fStatus === 'paid' ? ' selected' : '') + '>Paid</option>' +
            '</select></div>' +
            '<div class="field"><label for="si-df">From</label><input id="si-df" type="date" value="' + esc(fFrom) + '"></div>' +
            '<div class="field"><label for="si-dt">To</label><input id="si-dt" type="date" value="' + esc(fTo) + '"></div>' +
            '<button type="button" class="btn small" id="si-go">Filter</button>' +
            '<button type="button" class="btn ghost small" id="si-reset">Reset</button>' +
            '</div>' +
            (invoices.length ? '<div class="table-wrap"><table><thead><tr><th>Invoice No &amp; Date</th><th>Buyer</th><th>Items &amp; Attached Batches</th><th>GST &amp; Grand Total</th><th>Collected / Due</th><th>Status</th><th>Actions</th></tr></thead><tbody>' +
              invoices.map(function (inv) {
                var sItems = inv.items || [];
                var hasDefS = sItems.some(function (it) { return it.stock_condition === 'defective'; });
                var hasGoodS = sItems.some(function (it) { return it.stock_condition !== 'defective'; });
                var condTagS = hasDefS ? (' ' + badge(hasGoodS ? 'Mixed G/D' : 'Defective', 'amber')) : '';
                var itemSummary = sItems.slice(0, 2).map(function (it) {
                  return (it.part_name || it.model_name || it.model_code || 'Item') + ' × ' + it.qty + (it.batch_no ? ' [' + it.batch_no + ']' : '');
                }).join(', ') + (sItems.length > 2 ? (' +' + (sItems.length - 2) + ' more') : '');
                return '<tr>' +
                  '<td><b class="mono">' + esc(inv.invoice_no) + '</b><div class="sub">' + esc(inv.invoice_date) + '</div></td>' +
                  '<td><b>' + esc(inv.buyer_name) + '</b><div class="sub">' + badge(inv.buyer_type === 'centre' ? 'Service Centre' : inv.buyer_type === 'dealer' ? 'Dealer' : 'Direct', 'grey') + ' ' + esc(inv.buyer_mobile || '') + '</div></td>' +
                  '<td><div>' + esc(itemSummary || '—') + condTagS + '</div><div class="sub">' + (inv.total_qty || 0) + ' qty' + (inv.attached_serials_count ? ' · ' + inv.attached_serials_count + ' serials attached' : '') + '</div></td>' +
                  '<td class="tnum"><b>' + fmtRs(inv.grand_total) + '</b><div class="sub">' + esc(gstBreakdownText(inv)) + '</div></td>' +
                  '<td class="tnum"><div style="color:var(--green)">Received: ' + fmtRs(inv.paid_amount) + '</div><div class="sub">Due: <b>' + fmtRs(inv.balance_due) + '</b></div></td>' +
                  '<td>' + payBadge(inv.payment_status) + '</td>' +
                  '<td><div style="display:flex;gap:6px;flex-wrap:wrap">' +
                  '<button type="button" class="btn secondary small" data-si-view="' + inv.id + '">Inspect / Collect</button>' +
                  '<button type="button" class="btn small" data-si-edit="' + inv.id + '">Edit</button>' +
                  '<button type="button" class="btn ghost small" data-si-pdf="' + inv.id + '" data-no="' + esc(inv.invoice_no) + '">PDF</button>' +
                  '</div></td></tr>';
              }).join('') + '</tbody></table></div>' : '<div class="empty">No sales invoices match your filters. Click "+ New Sales Invoice" to raise one.</div>') +
            '</div>';
        } else {
          var pendingCnCount = creditNotes.filter(function (c) { return c.status === 'pending_approval'; }).length;
          contentHtml = '<div class="card">' +
            (pendingCnCount > 0 ? '<div class="callout" style="margin-top:0;margin-bottom:10px"><b>' + pendingCnCount + ' Credit Note Request(s) from Service Centres awaiting Owner approval.</b> Click <b>Approve</b> to sync stock and settle credit, or <b>Reject</b> with a reason.</div>' : '') +
            '<div class="toolbar">' +
            '<div class="field" style="flex:1.4"><label for="cn-q">Search Credit Notes</label><input id="cn-q" value="' + esc(cnSearch) + '" placeholder="CN No, Recipient, Reason, Item"></div>' +
            '<div class="field"><label for="cn-rt">Recipient Type</label><select id="cn-rt"><option value="">All Recipients</option>' +
            '<option value="centre"' + (cnRecipientType === 'centre' ? ' selected' : '') + '>Service Centre</option>' +
            '<option value="dealer"' + (cnRecipientType === 'dealer' ? ' selected' : '') + '>Dealer / Distributor</option>' +
            '</select></div>' +
            '<div class="field"><label for="cn-st">Status</label><select id="cn-st"><option value="">All</option>' +
            '<option value="pending_approval"' + (cnStatus === 'pending_approval' ? ' selected' : '') + '>Pending Approval</option>' +
            '<option value="issued"' + (cnStatus === 'issued' ? ' selected' : '') + '>Issued</option>' +
            '<option value="rejected"' + (cnStatus === 'rejected' ? ' selected' : '') + '>Rejected</option>' +
            '<option value="cancelled"' + (cnStatus === 'cancelled' ? ' selected' : '') + '>Cancelled</option>' +
            '</select></div>' +
            '<button type="button" class="btn small" id="cn-go">Filter</button>' +
            '<button type="button" class="btn ghost small" id="cn-reset">Reset</button>' +
            '</div>' +
            (creditNotes.length ? '<div class="table-wrap"><table><thead><tr><th>Credit Note No &amp; Date</th><th>Credited To</th><th>Condition, Reason &amp; Items</th><th>Credit Value</th><th>Status</th><th>Actions</th></tr></thead><tbody>' +
              creditNotes.map(function (c) {
                var itemSummary = (c.items || []).slice(0, 2).map(function (it) {
                  return (it.part_name || it.model_name || 'Item') + ' × ' + it.qty;
                }).join(', ') + ((c.items || []).length > 2 ? (' +' + (c.items.length - 2) + ' more') : '');
                return '<tr>' +
                  '<td><b class="mono">' + esc(c.cn_no) + '</b><div class="sub">' + esc(c.cn_date) + '</div></td>' +
                  '<td><b>' + esc(c.recipient_name || '—') + '</b><div class="sub">' + badge(c.recipient_type === 'centre' ? 'Service Centre' : 'Dealer', 'grey') + '</div></td>' +
                  '<td><div>' + (c.update_stock === false ? badge('Financial Only', 'blue') : stockConditionBadge(c.stock_condition)) + ' <span style="margin-left:4px">' + esc(c.reason) + '</span></div><div class="sub">' + esc(itemSummary || '—') + '</div></td>' +
                  '<td class="tnum"><b>' + fmtRs(c.grand_total) + '</b></td>' +
                  '<td>' + noteStatusBadge(c.status) + '</td>' +
                  '<td><div style="display:flex;gap:6px;flex-wrap:wrap">' +
                  (c.status === 'pending_approval' ? '<button type="button" class="btn small" data-cn-approve="' + c.id + '">Approve</button><button type="button" class="btn danger small" data-cn-reject="' + c.id + '">Reject</button>' : '') +
                  '<button type="button" class="btn secondary small" data-cn-view="' + c.id + '">Inspect</button>' +
                  (c.status !== 'cancelled' && c.status !== 'rejected' ? '<button type="button" class="btn small" data-cn-edit="' + c.id + '">Edit</button>' : '') +
                  '<button type="button" class="btn ghost small" data-cn-pdf="' + c.id + '" data-no="' + esc(c.cn_no) + '">PDF</button>' +
                  (c.status !== 'cancelled' && c.status !== 'rejected' ? '<button type="button" class="btn danger small" data-cn-cancel="' + c.id + '">Cancel</button>' : '') +
                  '</div></td></tr>';
              }).join('') + '</tbody></table></div>' : '<div class="empty">No credit notes found. Click "+ New Credit Note" to issue a return or credit adjustment.</div>') +
            '</div>';
        }

        var sGuide = renderFlowGuide('How Sales Invoices & Credit Notes Sync', 'Dispatching stock reduces Warehouse inventory, links dealer serials for warranty lookup, and Credit Notes sync Good or Defective stock.', [
          ['Tax Invoices', 'Select Dealers, Service Centres, or Direct Customers; attach Serial Batches for warranty tracking.'],
          ['Centre Stock Sync', 'Parts billed to a Service Centre can automatically add to that Centre\'s Good Stock.'],
          ['Credit Notes (Good / Defective)', 'Approve Service Centre Credit Note requests or issue Good/Defective return notes anytime.']
        ]);
        body.innerHTML = sGuide + kpis + tabsHtml + contentHtml;
        body.querySelectorAll('[data-stab]').forEach(function (t) {
          t.onclick = function () { curTab = t.dataset.stab; load(); };
        });

        if (curTab === 'invoices') {
          var applyF = function () {
            fSearch = body.querySelector('#si-q').value.trim();
            fBuyerType = body.querySelector('#si-bt').value;
            fStatus = body.querySelector('#si-st').value;
            fFrom = body.querySelector('#si-df').value;
            fTo = body.querySelector('#si-dt').value;
            load();
          };
          body.querySelector('#si-go').onclick = applyF;
          body.querySelector('#si-q').onkeydown = function (ev) { if (ev.key === 'Enter') applyF(); };
          body.querySelector('#si-reset').onclick = function () { fSearch = ''; fBuyerType = ''; fStatus = ''; fFrom = ''; fTo = ''; load(); };
          body.querySelectorAll('[data-si-view]').forEach(function (b) {
            b.onclick = function () { openSalesDetailModal(Number(b.dataset.siView), { readOnly: false, onUpdated: load }); };
          });
          body.querySelectorAll('[data-si-edit]').forEach(function (b) {
            b.onclick = function () {
              var inv = invoices.find(function (x) { return String(x.id) === String(b.dataset.siEdit); });
              if (inv) openSalesFormModal(inv, function () { load(); });
            };
          });
          body.querySelectorAll('[data-si-pdf]').forEach(function (b) {
            b.onclick = function () {
              Api.download('/api/v1/sales/' + b.dataset.siPdf + '/pdf', null, (b.dataset.no || 'invoice') + '.pdf')
                .then(function () { toast('Tax Invoice PDF downloaded', 'success'); })
                .catch(function (e) { toast(e.message, 'error'); });
            };
          });
        } else {
          var applyCnF = function () {
            cnSearch = body.querySelector('#cn-q').value.trim();
            cnRecipientType = body.querySelector('#cn-rt').value;
            cnStatus = body.querySelector('#cn-st').value;
            load();
          };
          body.querySelector('#cn-go').onclick = applyCnF;
          body.querySelector('#cn-q').onkeydown = function (ev) { if (ev.key === 'Enter') applyCnF(); };
          body.querySelector('#cn-reset').onclick = function () { cnSearch = ''; cnRecipientType = ''; cnStatus = ''; load(); };
          body.querySelectorAll('[data-cn-approve]').forEach(function (b) {
            b.onclick = async function () {
              try {
                await Api.post('/api/v1/credit-notes/' + b.dataset.cnApprove + '/approve', {});
                toast('Credit Note approved & stock updated!', 'success');
                load();
              } catch (e) { toast(e.message, 'error'); }
            };
          });
          body.querySelectorAll('[data-cn-reject]').forEach(function (b) {
            b.onclick = function () {
              var rm = openModal('Reject Credit Note Request',
                '<div class="field"><label for="cn-rj-r">Rejection Reason *</label><input id="cn-rj-r" placeholder="e.g. Discrepancy in returned qty"></div>' +
                '<div class="modal-actions"><button type="button" class="btn secondary" id="cn-rj-no">Cancel</button><button type="button" class="btn danger" id="cn-rj-go">Confirm Reject</button></div>'
              );
              rm.querySelector('#cn-rj-no').onclick = closeModal;
              rm.querySelector('#cn-rj-go').onclick = async function () {
                try {
                  var why = rm.querySelector('#cn-rj-r').value.trim() || 'Rejected by Owner';
                  await Api.post('/api/v1/credit-notes/' + b.dataset.cnReject + '/reject', { reason: why });
                  toast('Credit Note request rejected', 'success');
                  closeModal();
                  load();
                } catch (e) { toast(e.message, 'error'); }
              };
            };
          });
          body.querySelectorAll('[data-cn-view]').forEach(function (b) {
            b.onclick = function () { openCreditNoteDetailModal(Number(b.dataset.cnView), { readOnly: false, onUpdated: load }); };
          });
          body.querySelectorAll('[data-cn-edit]').forEach(function (b) {
            b.onclick = function () {
              var cn = creditNotes.find(function (x) { return String(x.id) === String(b.dataset.cnEdit); });
              if (cn) openCreditNoteFormModal({ mode: 'edit', role: 'owner', existing: cn, onSaved: load });
            };
          });
          body.querySelectorAll('[data-cn-pdf]').forEach(function (b) {
            b.onclick = function () {
              Api.download('/api/v1/credit-notes/' + b.dataset.cnPdf + '/pdf', null, (b.dataset.no || 'credit-note') + '.pdf')
                .then(function () { toast('Credit Note PDF downloaded', 'success'); })
                .catch(function (e) { toast(e.message, 'error'); });
            };
          });
          body.querySelectorAll('[data-cn-cancel]').forEach(function (b) {
            b.onclick = function () {
              openConfirmModal('Cancel Credit Note', 'Are you sure you want to cancel this Credit Note? Warehouse stock adjustments will be reversed.', 'Yes, Cancel Credit Note', async function () {
                try {
                  await Api.post('/api/v1/credit-notes/' + b.dataset.cnCancel + '/cancel', {});
                  toast('Credit Note cancelled', 'success');
                  closeModal();
                  load();
                } catch (e) { toast(e.message, 'error'); }
              });
            };
          });
        }
      } catch (e) {
        if (!silent) showAlert(body, e.message || 'Unable to load sales invoices.', 'error');
      }
    }
    load(false);
    startPanelAutoRefresh('#/app/sales', load, 5000);
  }

  async function renderCentreInvoices() {
    renderStaffShell('#/app/centre-invoices', 'HQ Invoices & Credit Notes', '<div class="loading"><div class="spinner"></div>Loading invoices and credit notes from LUMOVIR HQ…</div>',
      '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">' +
      '<span class="badge green" title="Automatically refreshes every 5 seconds">Auto-Refresh: 5s</span>' +
      '<button type="button" class="btn small" id="ci-new-cn-btn">+ Request Credit Note</button>' +
      '</div>'
    );
    var body = document.getElementById('main-body');
    var curTab = 'invoices';
    var fSearch = '';
    var fStatus = '';
    var cnSearch = '';
    var cnStatus = '';

    async function load(silent) {
      try {
        var q = {};
        if (fSearch) q.search = fSearch;
        if (fStatus) q.payment_status = fStatus;
        var cnQ = {};
        if (cnSearch) cnQ.search = cnSearch;
        if (cnStatus) cnQ.status = cnStatus;

        var [res, cnRes] = await Promise.all([
          Api.get('/api/v1/centre/invoices', q),
          Api.get('/api/v1/credit-notes', cnQ)
        ]);
        var invoices = Api.itemsOf(res).items;
        var creditNotes = Api.itemsOf(cnRes).items;
        var sum = res.summary || {};

        function launchCentreCnModal(existing) {
          openCreditNoteFormModal({
            mode: existing ? 'edit' : 'create',
            role: 'centre_admin',
            existing: existing || null,
            onSaved: function () {
              curTab = 'credit_notes';
              load(true);
            }
          });
        }
        var topCnBtn = document.getElementById('ci-new-cn-btn');
        if (topCnBtn) topCnBtn.onclick = function () { launchCentreCnModal(null); };

        var note = renderFlowGuide('How HQ Invoices & Credit Notes Sync', 'Inspect GST bills from HQ and request Good or Defective Credit Notes (synced to stock as soon as Owner approves).', [
          ['Spare Part Invoices', 'Covers spare parts billed to your branch (automatically added to Centre Good Stock when credited).'],
          ['Request Credit Notes', 'Submit Good or Defective stock return Credit Notes to Owner HQ and edit pending requests anytime.'],
          ['Stock Updates on Approval', 'Once Owner approves a Credit Note, Centre & Warehouse Good/Defective counts adjust automatically.']
        ]);
        var kpis = '<div class="stat-grid">' +
          '<div class="stat"><div class="label">Total Invoices</div><div class="value">' + (sum.total_invoices != null ? sum.total_invoices : invoices.length) + '</div><div class="hint">Billed by Owner HQ</div></div>' +
          '<div class="stat"><div class="label">Total Billed</div><div class="value">' + fmtRs(sum.total_billed || 0) + '</div><div class="hint">Incl. GST</div></div>' +
          '<div class="stat"><div class="label">Credit Notes</div><div class="value" style="color:var(--navy)">' + creditNotes.length + '</div><div class="hint">' + creditNotes.filter(function (c) { return c.status === 'pending_approval'; }).length + ' pending Owner approval</div></div>' +
          '<div class="stat"><div class="label">Paid</div><div class="value" style="color:var(--green)">' + fmtRs(sum.total_paid || 0) + '</div><div class="hint">Settled with HQ</div></div>' +
          '<div class="stat"><div class="label">Balance Due</div><div class="value" style="color:' + ((sum.balance_due || 0) > 0 ? 'var(--orange)' : 'var(--green)') + '">' + fmtRs(sum.balance_due || 0) + '</div><div class="hint">Remaining payable</div></div>' +
          '</div>';

        var tabsHtml = '<div class="tabs">' +
          '<button type="button" class="' + (curTab === 'invoices' ? 'active' : '') + '" data-citab="invoices">Invoices from HQ (' + invoices.length + ')</button>' +
          '<button type="button" class="' + (curTab === 'credit_notes' ? 'active' : '') + '" data-citab="credit_notes">Credit Notes &amp; Requests (' + creditNotes.length + ')</button>' +
          '</div>';

        var contentHtml = '';
        if (curTab === 'invoices') {
          contentHtml = '<div class="card"><div class="toolbar">' +
            '<div class="field" style="flex:1.5"><label for="ci-q">Search Invoices</label><input id="ci-q" value="' + esc(fSearch) + '" placeholder="Invoice No, Spare Part, Model"></div>' +
            '<div class="field"><label for="ci-st">Status</label><select id="ci-st"><option value="">All</option>' +
            '<option value="unpaid"' + (fStatus === 'unpaid' ? ' selected' : '') + '>Unpaid</option>' +
            '<option value="partial"' + (fStatus === 'partial' ? ' selected' : '') + '>Partial</option>' +
            '<option value="paid"' + (fStatus === 'paid' ? ' selected' : '') + '>Paid</option>' +
            '</select></div>' +
            '<button type="button" class="btn small" id="ci-go">Filter</button>' +
            '<button type="button" class="btn ghost small" id="ci-reset">Reset</button>' +
            '</div>' +
            (invoices.length ? '<div class="table-wrap"><table><thead><tr><th>Invoice No &amp; Date</th><th>Items Billed</th><th>GST &amp; Grand Total</th><th>Paid / Balance</th><th>Status</th><th>Actions</th></tr></thead><tbody>' +
              invoices.map(function (inv) {
                var itemSummary = (inv.items || []).map(function (it) {
                  return (it.part_name || it.model_name || 'Item') + ' × ' + it.qty;
                }).join(', ');
                return '<tr>' +
                  '<td><b class="mono">' + esc(inv.invoice_no) + '</b><div class="sub">' + esc(inv.invoice_date) + '</div></td>' +
                  '<td>' + esc(itemSummary || '—') + '</td>' +
                  '<td class="tnum"><b>' + fmtRs(inv.grand_total) + '</b><div class="sub">' + esc(gstBreakdownText(inv)) + '</div></td>' +
                  '<td class="tnum"><div style="color:var(--green)">Paid: ' + fmtRs(inv.paid_amount) + '</div><div class="sub">Due: <b>' + fmtRs(inv.balance_due) + '</b></div></td>' +
                  '<td>' + payBadge(inv.payment_status) + '</td>' +
                  '<td><div style="display:flex;gap:6px">' +
                  '<button type="button" class="btn secondary small" data-ci-view="' + inv.id + '">Inspect</button>' +
                  '<button type="button" class="btn ghost small" data-ci-pdf="' + inv.id + '" data-no="' + esc(inv.invoice_no) + '">PDF</button>' +
                  '</div></td></tr>';
              }).join('') + '</tbody></table></div>' : '<div class="empty">No purchase invoices billed to your Service Centre yet.</div>') +
            '</div>';
        } else {
          contentHtml = '<div class="card"><div class="toolbar">' +
            '<div class="field" style="flex:1.5"><label for="cicn-q">Search Credit Notes</label><input id="cicn-q" value="' + esc(cnSearch) + '" placeholder="CN No, Reason, Part"></div>' +
            '<div class="field"><label for="cicn-st">Status</label><select id="cicn-st"><option value="">All</option>' +
            '<option value="pending_approval"' + (cnStatus === 'pending_approval' ? ' selected' : '') + '>Pending Approval</option>' +
            '<option value="issued"' + (cnStatus === 'issued' ? ' selected' : '') + '>Approved / Issued</option>' +
            '<option value="rejected"' + (cnStatus === 'rejected' ? ' selected' : '') + '>Rejected</option>' +
            '<option value="cancelled"' + (cnStatus === 'cancelled' ? ' selected' : '') + '>Cancelled</option>' +
            '</select></div>' +
            '<button type="button" class="btn small" id="cicn-go">Filter</button>' +
            '<button type="button" class="btn ghost small" id="cicn-reset">Reset</button>' +
            '<button type="button" class="btn small" id="cicn-new-btn">+ Request Credit Note</button>' +
            '</div>' +
            (creditNotes.length ? '<div class="table-wrap"><table><thead><tr><th>CN No &amp; Date</th><th>Condition &amp; Reason</th><th>Items Credited</th><th>GST &amp; Grand Total</th><th>Status</th><th>Actions</th></tr></thead><tbody>' +
              creditNotes.map(function (c) {
                var itemSummary = (c.items || []).map(function (it) {
                  return (it.part_name || it.model_name || 'Item') + ' × ' + it.qty;
                }).join(', ');
                return '<tr>' +
                  '<td><b class="mono">' + esc(c.cn_no) + '</b><div class="sub">' + esc(c.cn_date) + '</div></td>' +
                  '<td>' + (c.update_stock === false ? badge('Financial Only', 'blue') : stockConditionBadge(c.stock_condition)) + ' <span style="margin-left:4px">' + esc(c.reason) + '</span>' + (c.rejected_reason ? '<div class="sub" style="color:var(--red)">Rejected: ' + esc(c.rejected_reason) + '</div>' : (c.notes ? '<div class="sub">' + esc(c.notes) + '</div>' : '')) + '</td>' +
                  '<td>' + esc(itemSummary || '—') + '</td>' +
                  '<td class="tnum"><b>' + fmtRs(c.grand_total) + '</b><div class="sub">' + fmtRs(c.subtotal) + ' + GST ' + fmtRs(c.gst_total) + '</div></td>' +
                  '<td>' + noteStatusBadge(c.status) + '</td>' +
                  '<td><div style="display:flex;gap:6px;flex-wrap:wrap">' +
                  '<button type="button" class="btn secondary small" data-cicn-view="' + c.id + '">Inspect</button>' +
                  (c.status === 'pending_approval' ? '<button type="button" class="btn small" data-cicn-edit="' + c.id + '">Edit</button>' : '') +
                  '<button type="button" class="btn ghost small" data-cicn-pdf="' + c.id + '" data-no="' + esc(c.cn_no) + '">PDF</button>' +
                  '</div></td></tr>';
              }).join('') + '</tbody></table></div>' : '<div class="empty">No credit notes or requests yet. Click "+ Request Credit Note" to submit one to Owner.</div>') +
            '</div>';
        }

        body.innerHTML = note + kpis + tabsHtml + contentHtml;
        body.querySelectorAll('[data-citab]').forEach(function (t) {
          t.onclick = function () { curTab = t.dataset.citab; load(); };
        });

        if (curTab === 'invoices') {
          body.querySelector('#ci-go').onclick = function () {
            fSearch = body.querySelector('#ci-q').value.trim();
            fStatus = body.querySelector('#ci-st').value;
            load();
          };
          body.querySelector('#ci-reset').onclick = function () { fSearch = ''; fStatus = ''; load(); };
          body.querySelectorAll('[data-ci-view]').forEach(function (b) {
            b.onclick = function () { openSalesDetailModal(Number(b.dataset.ciView), { readOnly: true }); };
          });
          body.querySelectorAll('[data-ci-pdf]').forEach(function (b) {
            b.onclick = function () {
              Api.download('/api/v1/sales/' + b.dataset.ciPdf + '/pdf', null, (b.dataset.no || 'invoice') + '.pdf')
                .then(function () { toast('Tax Invoice PDF downloaded', 'success'); })
                .catch(function (e) { toast(e.message, 'error'); });
            };
          });
        } else {
          var newCnInTab = body.querySelector('#cicn-new-btn');
          if (newCnInTab) newCnInTab.onclick = function () { launchCentreCnModal(null); };
          body.querySelector('#cicn-go').onclick = function () {
            cnSearch = body.querySelector('#cicn-q').value.trim();
            cnStatus = body.querySelector('#cicn-st').value;
            load();
          };
          body.querySelector('#cicn-reset').onclick = function () { cnSearch = ''; cnStatus = ''; load(); };
          body.querySelectorAll('[data-cicn-view]').forEach(function (b) {
            b.onclick = function () { openCreditNoteDetailModal(Number(b.dataset.cicnView), { readOnly: false, onUpdated: load }); };
          });
          body.querySelectorAll('[data-cicn-edit]').forEach(function (b) {
            b.onclick = function () {
              var cn = creditNotes.find(function (x) { return String(x.id) === String(b.dataset.cicnEdit); });
              if (cn) launchCentreCnModal(cn);
            };
          });
          body.querySelectorAll('[data-cicn-pdf]').forEach(function (b) {
            b.onclick = function () {
              Api.download('/api/v1/credit-notes/' + b.dataset.cicnPdf + '/pdf', null, (b.dataset.no || 'credit-note') + '.pdf')
                .then(function () { toast('Credit Note PDF downloaded', 'success'); })
                .catch(function (e) { toast(e.message, 'error'); });
            };
          });
        }
      } catch (e) {
        if (!silent) showAlert(body, e.message || 'Unable to load invoices.', 'error');
      }
    }
    load(false);
    startPanelAutoRefresh('#/app/centre-invoices', load, 5000);
  }

  // ---------- Router (Owner & Service Centre Manager Portals Only) ----------
  async function route() {
    clearPanelPoll();
    clearComplaintModalPoll();
    closeLightbox();
    closeModal();
    Api.get('/api/v1/public/settings/contact').then(function (c) {
      if (c) {
        STATE.contact = c;
        var fc = document.getElementById('f-care');
        var fe = document.getElementById('f-email');
        if (fc && c.care_mobile) fc.textContent = c.care_mobile;
        if (fe && c.email) fe.textContent = c.email;
      }
    }).catch(function () {});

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
    if (!Api.getToken() || !u || (u.role !== 'owner' && u.role !== 'centre_admin')) {
      location.hash = '#/staff-login';
      return renderStaffLogin();
    }
    if (!STATE.lastMeCheck || (Date.now() - STATE.lastMeCheck) > 60000) {
      STATE.lastMeCheck = Date.now();
      Api.get('/api/v1/auth/me').then(function (me) {
        if (me && me.role) {
          Api.setSession(Api.getToken(), me);
        }
      }).catch(function (meErr) {
        if (meErr && (meErr.status === 401 || meErr.status === 403)) {
          Api.clearSession();
          toast(meErr.message || 'Session expired. Please sign in again.', 'error');
          location.hash = '#/staff-login';
          renderStaffLogin();
        }
      });
    }
    if (path === '#/app' || path === '#/app/tech-jobs' || path === '#/app/care') {
      location.hash = roleHome(u.role);
      return;
    }

    var r = u.role;
    var ownerOnly = ['#/app/dashboard', '#/app/stock-panel', '#/app/inventory', '#/app/products', '#/app/serials', '#/app/warranties', '#/app/purchases', '#/app/sales', '#/app/centres', '#/app/users', '#/app/reports', '#/app/backups', '#/app/activity', '#/app/settings'];
    if (ownerOnly.indexOf(path) !== -1 && r !== 'owner') {
      location.hash = roleHome(r);
      return;
    }
    if ((path === '#/app/centre-dashboard' || path === '#/app/centre-techs' || path === '#/app/centre-invoices') && r !== 'centre_admin') {
      location.hash = roleHome(r);
      return;
    }

    if (path === '#/app/dashboard') return renderOwnerDashboard();
    if (path === '#/app/complaints') return renderComplaints(params);
    if (path === '#/app/stock-panel') return renderStockPanel();
    if (path === '#/app/inventory' || (r === 'owner' && (path === '#/app/products' || path === '#/app/serials' || path === '#/app/stock'))) {
      return renderInventoryUnified();
    }
    if (path === '#/app/warranties') return renderWarranties();
    if (path === '#/app/purchases') return renderPurchases();
    if (path === '#/app/sales') return renderSales();
    if (path === '#/app/replacements') return renderReplacements();
    if (path === '#/app/stock') return renderStock();
    if (path === '#/app/stock-ledger') return renderStockLedger();
    if (path === '#/app/centres') return renderCentres();
    if (path === '#/app/users') return renderUsers();
    if (path === '#/app/payments') return renderPayments();
    if (path === '#/app/centre-invoices') return renderCentreInvoices();
    if (path === '#/app/reports') return renderReports();
    if (path === '#/app/backups') return renderBackups();
    if (path === '#/app/activity') return renderActivity();
    if (path === '#/app/settings') return renderSettings();
    if (path === '#/app/centre-dashboard') return renderCentreDashboard();
    if (path === '#/app/centre-techs') return renderCentreTechs();
    return renderHome();
  }

  // ---------- Unified Owner Stock Panel ----------
  function stockDocTypeLabel(t) {
    var map = {
      purchase_bill: 'Purchase Bill',
      sales_invoice: 'Sales Invoice',
      debit_note: 'Debit Note (Vendor)',
      credit_note: 'Credit Note (Return)',
      centre_dispatch_challan: 'Sent to Centre',
      centre_return_challan: 'Return from Centre',
      job_usage: 'Fitted on Job',
      warehouse_entry: 'Warehouse Entry',
      oem_claim: 'OEM Claim'
    };
    return map[t] || String(t || '').replace(/_/g, ' ');
  }

  async function openStockItemHistoryModal(itemType, itemId, onReloadPanel) {
    try {
      var hFrom = '';
      var hTo = '';
      var hCentre = '';
      var activeTab = itemType === 'part' ? 'locations' : 'documents';
      var initialData = await Api.get('/api/v1/erp/stock-panel/item/' + encodeURIComponent(itemType) + '/' + encodeURIComponent(itemId));
      var it = initialData.item;
      var centresList = initialData.centres_list || [];
      var curData = initialData;

      var kpis = '<div class="stat-grid sp-kpi-grid-5" style="margin-bottom:14px">' +
        '<div class="stat"><div class="label">Warehouse Good</div><div class="value" style="color:var(--green)">' + it.wh_good + '</div><div class="hint">' + esc(it.unit) + ' ready to sell/dispatch</div></div>' +
        '<div class="stat"><div class="label">Warehouse Defective</div><div class="value" style="color:' + (it.wh_defective > 0 ? 'var(--orange)' : 'var(--navy)') + '">' + it.wh_defective + '</div><div class="hint">Defective at HQ</div></div>' +
        (it.item_type === 'part'
          ? '<div class="stat"><div class="label">At Centres (G / D)</div><div class="value" style="color:var(--navy)">' + it.centres_good + ' <span style="font-size:14px;color:var(--orange)">/ ' + it.centres_defective + '</span></div><div class="hint">Total sent: ' + it.dispatched_to_centres_qty + ' · Ret: ' + it.returned_from_centres_qty + '</div></div>' +
            '<div class="stat"><div class="label">With Techs (G / D)</div><div class="value" style="color:var(--navy)">' + it.techs_good + ' <span style="font-size:14px;color:var(--orange)">/ ' + it.techs_defective + '</span></div><div class="hint">Used on jobs: ' + it.used_on_jobs_qty + '</div></div>'
          : '<div class="stat"><div class="label">Purchased (G / D)</div><div class="value" style="color:var(--navy)">' + it.purchased_good + ' <span style="font-size:14px;color:var(--orange)">/ ' + it.purchased_defective + '</span></div><div class="hint">From Purchase Bills</div></div>' +
            '<div class="stat"><div class="label">Sold (G / D)</div><div class="value" style="color:var(--green)">' + it.sold_good + ' <span style="font-size:14px;color:var(--orange)">/ ' + it.sold_defective + '</span></div><div class="hint">From Sales Invoices</div></div>') +
        '<div class="stat"><div class="label">In-Transit / Claims</div><div class="value">' + it.in_transit_qty + '</div><div class="hint">Est. Value: ' + fmtRs(it.estimated_value) + '</div></div>' +
        '</div>';

      var m = openModal(
        (it.item_type === 'part' ? 'Spare Part Stock & History — ' : 'Finished Product Stock & History — ') + it.name,
        '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px">' +
        '<div>' + badge(it.item_type === 'part' ? 'Spare Part' : 'Finished Product', it.item_type === 'part' ? 'grey' : 'navy') +
        ' <span class="mono strong">' + esc(it.code) + '</span>' +
        ' <span class="small muted">· ' + esc([it.product_name, it.range_name, it.item_type === 'part' ? it.model_name : ''].filter(Boolean).join(' › ')) + '</span></div>' +
        '<div class="small muted">Latest Good Rate: <b>' + fmtRs(it.unit_rate) + '</b></div>' +
        '</div>' +
        kpis +
        '<div class="tabs" id="sih-tabs"></div>' +
        '<div id="sih-body"></div>' +
        '<div class="modal-actions">' +
        '<button type="button" class="btn secondary" id="sih-close">Close</button>' +
        '</div>',
        true
      );

      var tabsEl = m.querySelector('#sih-tabs');
      var bodyEl = m.querySelector('#sih-body');
      m.querySelector('#sih-close').onclick = closeModal;

      function renderTabsHeader() {
        var locs = curData.locations || {};
        var centresCount = (locs.centres || []).length;
        var docsCount = (curData.documents || []).length;
        var ledgerCount = (curData.ledger || []).length;
        tabsEl.innerHTML =
          (it.item_type === 'part' ? '<button type="button" class="' + (activeTab === 'locations' ? 'active' : '') + '" data-siht="locations">By Centre &amp; Technician (' + centresCount + ')</button>' : '') +
          '<button type="button" class="' + (activeTab === 'documents' ? 'active' : '') + '" data-siht="documents">Movement &amp; Document History (' + docsCount + ')</button>' +
          '<button type="button" class="' + (activeTab === 'ledger' ? 'active' : '') + '" data-siht="ledger">Stock Ledger (' + ledgerCount + ')</button>';
        tabsEl.querySelectorAll('[data-siht]').forEach(function (b) {
          b.onclick = function () { activeTab = b.dataset.siht; renderTab(); };
        });
      }

      async function reloadFiltered() {
        var q = {};
        if (hFrom) q.from_date = hFrom;
        if (hTo) q.to_date = hTo;
        if (hCentre) q.centre_id = hCentre;
        try {
          curData = await Api.get('/api/v1/erp/stock-panel/item/' + encodeURIComponent(itemType) + '/' + encodeURIComponent(itemId), q);
          renderTab();
        } catch (err) {
          toast(err.message || 'Unable to filter item history', 'error');
        }
      }

      function buildHistoryFilterBarHtml() {
        var hasFlt = Boolean(hFrom || hTo || hCentre);
        var centreOpts = '<option value="">All Centres</option>' + centresList.map(function (c) {
          return '<option value="' + c.id + '"' + (String(hCentre) === String(c.id) ? ' selected' : '') + '>' + esc(c.name + (c.city ? ' (' + c.city + ')' : '')) + '</option>';
        }).join('');
        return '<div class="toolbar" style="margin-bottom:10px;gap:8px;flex-wrap:wrap">' +
          '<div class="field" style="min-width:140px;margin-bottom:0"><label for="sih-from">From Date</label><input id="sih-from" type="date" value="' + esc(hFrom) + '"></div>' +
          '<div class="field" style="min-width:140px;margin-bottom:0"><label for="sih-to">To Date</label><input id="sih-to" type="date" value="' + esc(hTo) + '"></div>' +
          '<div class="field" style="min-width:190px;flex:1;margin-bottom:0"><label for="sih-centre">Service Centre</label><select id="sih-centre">' + centreOpts + '</select></div>' +
          '<button type="button" class="btn small" id="sih-apply" style="align-self:flex-end">Filter</button>' +
          (hasFlt ? '<button type="button" class="btn ghost small" id="sih-reset" style="align-self:flex-end">Reset</button>' : '') +
          '</div>';
      }

      function bindHistoryFilterBar() {
        var applyBtn = bodyEl.querySelector('#sih-apply');
        var resetBtn = bodyEl.querySelector('#sih-reset');
        var fromEl = bodyEl.querySelector('#sih-from');
        var toEl = bodyEl.querySelector('#sih-to');
        var ctrEl = bodyEl.querySelector('#sih-centre');
        var applyFn = function () {
          hFrom = fromEl ? fromEl.value : '';
          hTo = toEl ? toEl.value : '';
          hCentre = ctrEl ? ctrEl.value : '';
          if (hFrom && hTo && hFrom > hTo) {
            toast('From Date cannot be after To Date', 'error');
            return;
          }
          reloadFiltered();
        };
        if (applyBtn) applyBtn.onclick = applyFn;
        if (fromEl) fromEl.onchange = applyFn;
        if (toEl) toEl.onchange = applyFn;
        if (ctrEl) ctrEl.onchange = applyFn;
        if (resetBtn) resetBtn.onclick = function () {
          hFrom = ''; hTo = ''; hCentre = '';
          reloadFiltered();
        };
      }

      function renderTab() {
        renderTabsHeader();
        var locs = curData.locations || {};
        var centres = locs.centres || [];
        var techs = locs.technicians || [];
        var inTransit = locs.in_transit_challans || [];
        var docs = curData.documents || [];
        var ledger = curData.ledger || [];

        if (activeTab === 'locations') {
          var cRows = centres.map(function (c) {
            return '<tr>' +
              '<td><b>' + esc(c.centre_name) + '</b><div class="sub">' + esc(c.city || '—') + '</div></td>' +
              '<td class="tnum">' + c.sent_qty + (c.sent_defective_qty > 0 ? '<div class="sub">G: ' + c.sent_good_qty + ' · D: ' + c.sent_defective_qty + '</div>' : '') + '</td>' +
              '<td class="tnum" style="color:var(--green);font-weight:700">' + c.good_qty + '</td>' +
              '<td class="tnum" style="color:' + (c.defective_qty > 0 ? 'var(--orange);font-weight:700' : 'inherit') + '">' + c.defective_qty + '</td>' +
              '<td class="tnum">' + c.used_on_jobs_qty + '</td>' +
              '<td class="tnum">' + (c.returned_good_qty + c.returned_defective_qty) + '<div class="sub">G: ' + c.returned_good_qty + ' · D: ' + c.returned_defective_qty + '</div></td>' +
              '</tr>';
          }).join('');
          var tRows = techs.map(function (t) {
            return '<tr>' +
              '<td><b>' + esc(t.technician_name) + '</b></td>' +
              '<td>' + esc(t.centre_name) + '</td>' +
              '<td class="tnum" style="color:var(--green);font-weight:700">' + t.good_qty + '</td>' +
              '<td class="tnum" style="color:' + (t.defective_qty > 0 ? 'var(--orange);font-weight:700' : 'inherit') + '">' + t.defective_qty + '</td>' +
              '<td class="tnum">' + t.good_received + '</td>' +
              '<td class="tnum">' + t.defective_handed_back + '</td>' +
              '</tr>';
          }).join('');
          var itHtml = inTransit.length
            ? '<h4 style="margin-top:14px">In-Transit Challans</h4><div class="table-wrap"><table><thead><tr><th>Challan</th><th>Type</th><th>Centre</th><th>Good</th><th>Defective</th><th>Status</th></tr></thead><tbody>' +
              inTransit.map(function (c) {
                return '<tr><td class="mono strong">' + esc(c.challan_no) + '</td><td>' + badge(c.type === 'return' ? 'Return' : 'Dispatch', c.type === 'return' ? 'amber' : 'blue') + '</td><td>' + esc(c.centre_name) + '</td><td class="tnum">' + c.qty_good + '</td><td class="tnum">' + c.qty_defective + '</td><td>' + badge(c.status, 'grey') + '</td></tr>';
              }).join('') + '</tbody></table></div>'
            : '';

          bodyEl.innerHTML =
            '<div class="small muted mb">Shows every Service Centre, total quantity ever sent to it (Challans + Centre Sales Invoices), current Good &amp; Defective stock held, fitted on jobs, and returned.</div>' +
            '<h4 style="margin-top:4px">Service Centres Breakdown</h4>' +
            (centres.length ? '<div class="table-wrap mb"><table><thead><tr><th>Service Centre</th><th>Total Sent</th><th>Good On Hand</th><th>Defective On Hand</th><th>Used on Jobs</th><th>Returned to HQ</th></tr></thead><tbody>' + cRows + '</tbody></table></div>' : '<div class="empty">No service centres configured.</div>') +
            '<h4 style="margin-top:12px">Technician Stock Holdings</h4>' +
            (techs.length ? '<div class="table-wrap"><table><thead><tr><th>Technician</th><th>Centre</th><th>Good On Hand</th><th>Defective On Hand</th><th>Total Received</th><th>Def. Handed Back</th></tr></thead><tbody>' + tRows + '</tbody></table></div>' : '<div class="small muted">No technician currently holds this spare part.</div>') +
            itHtml;
        } else if (activeTab === 'documents') {
          var docRows = docs.map(function (d) {
            var condBadge = d.stock_condition === 'mixed' ? badge('Mixed G/D', 'blue') : stockConditionBadge(d.stock_condition);
            var canOpen = (d.doc_type === 'purchase_bill' || d.doc_type === 'sales_invoice' || d.doc_type === 'debit_note' || d.doc_type === 'credit_note') && d.doc_id;
            var docLink = canOpen
              ? '<button type="button" class="btn ghost small" style="padding:2px 6px;font-family:monospace" data-open-doc="' + esc(d.doc_type) + '" data-doc-id="' + d.doc_id + '">' + esc(d.doc_no) + '</button>'
              : '<span class="mono strong">' + esc(d.doc_no) + '</span>';
            var dirColor = d.direction === 'in' ? 'var(--green)' : (d.direction === 'out' ? 'var(--orange)' : 'var(--navy)');
            var dirSign = d.direction === 'in' ? '+' : (d.direction === 'out' ? '−' : '⇄ ');
            return '<tr>' +
              '<td style="white-space:nowrap">' + esc(d.date) + '</td>' +
              '<td style="white-space:nowrap">' + badge(stockDocTypeLabel(d.doc_type), d.direction === 'in' ? 'green' : (d.direction === 'transfer' ? 'blue' : 'grey')) + '</td>' +
              '<td style="white-space:nowrap">' + docLink + '</td>' +
              '<td>' + esc(d.party) + (d.notes ? '<div class="sub">' + esc(d.notes) + '</div>' : '') + '</td>' +
              '<td style="white-space:nowrap">' + condBadge + '</td>' +
              '<td class="tnum" style="white-space:nowrap;color:' + dirColor + ';font-weight:700">' + dirSign + d.qty + '</td>' +
              '<td class="tnum" style="white-space:nowrap">' + (d.amount != null ? fmtRs(d.amount) : '—') + '</td>' +
              '<td style="white-space:nowrap">' + badge(d.status, 'grey') + '</td>' +
              '</tr>';
          }).join('');
          bodyEl.innerHTML =
            '<div class="small muted mb">Filter movement history by date range or Service Centre. Note: HQ-only entries (Purchase Bills, Vendor Debit Notes, OEM Claims) appear when Service Centre is set to All Centres.</div>' +
            buildHistoryFilterBarHtml() +
            (docs.length ? '<div class="table-wrap"><table class="sp-doc-table"><thead><tr><th>Date</th><th>Document</th><th>Voucher No</th><th>Party / Location</th><th>Condition</th><th>Qty</th><th>Amount</th><th>Status</th></tr></thead><tbody>' + docRows + '</tbody></table></div>' : '<div class="empty">No document history matches the selected filters.</div>');
          bindHistoryFilterBar();

          bodyEl.querySelectorAll('[data-open-doc]').forEach(function (btn) {
            btn.onclick = function () {
              var dt = btn.dataset.openDoc;
              var did = Number(btn.dataset.docId);
              if (dt === 'purchase_bill') openPurchaseDetailModal(did, onReloadPanel);
              else if (dt === 'sales_invoice') openSalesDetailModal(did, { readOnly: false, onUpdated: onReloadPanel });
              else if (dt === 'debit_note') openDebitNoteDetailModal(did, onReloadPanel);
              else if (dt === 'credit_note') openCreditNoteDetailModal(did, onReloadPanel);
            };
          });
        } else {
          var lRows = ledger.map(function (e) {
            var qColor = e.qty_change > 0 ? 'var(--green)' : 'var(--orange)';
            return '<tr>' +
              '<td style="white-space:nowrap">' + esc(e.posting_date) + '</td>' +
              '<td class="mono">' + esc(e.warehouse) + (e.centre_name ? '<div class="sub">' + esc(e.centre_name) + '</div>' : (e.technician_name ? '<div class="sub">' + esc(e.technician_name) + '</div>' : '')) + '</td>' +
              '<td>' + stockConditionBadge(e.stock_condition) + '</td>' +
              '<td class="tnum" style="color:' + qColor + ';font-weight:700">' + (e.qty_change > 0 ? '+' : '') + e.qty_change + '</td>' +
              '<td class="tnum">' + fmtRs(e.valuation_rate || 0) + '</td>' +
              '<td><b>' + esc(String(e.voucher_type || '').replace(/_/g, ' ')) + '</b><div class="sub mono">' + esc(e.voucher_no || '') + '</div></td>' +
              '<td>' + esc(e.notes || '—') + '</td>' +
              '</tr>';
          }).join('');
          bodyEl.innerHTML =
            buildHistoryFilterBarHtml() +
            (ledger.length
              ? '<div class="table-wrap"><table><thead><tr><th>Date</th><th>Warehouse / Bucket</th><th>Condition</th><th>Qty Change</th><th>Rate</th><th>Voucher</th><th>Notes</th></tr></thead><tbody>' + lRows + '</tbody></table></div>'
              : '<div class="empty">No stock ledger entries match the selected filters.</div>');
          bindHistoryFilterBar();
        }
      }

      renderTab();
    } catch (e) { toast(e.message || 'Unable to load item stock history', 'error'); }
  }

  function renderStockPanel() {
    var fSearch = '';
    var fType = 'all';
    var fProduct = '';
    var fRange = '';
    var fModel = '';
    var fFilter = 'all';
    var productsCache = [];
    var rangesCache = [];
    var modelsCache = [];

    renderStaffShell(
      '#/app/stock-panel',
      'Stock Panel — Availability & History',
      '<div class="loading"><div class="spinner"></div>Loading unified stock availability…</div>',
      '<button type="button" class="btn secondary small" id="sp-goto-pur">+ Purchase Bill</button>' +
      '<button type="button" class="btn small" id="sp-goto-sal">+ Sales Invoice</button>'
    );
    var body = document.getElementById('main-body');

    var gotoPur = document.getElementById('sp-goto-pur');
    if (gotoPur) gotoPur.onclick = function () { openPurchaseFormModal(null, null, function () { load(true); }); };
    var gotoSal = document.getElementById('sp-goto-sal');
    if (gotoSal) gotoSal.onclick = function () { openSalesFormModal(null, function () { load(true); }); };

    async function load(forceRefresh) {
      // Do not wipe search box or open dropdowns during background auto-refresh
      if (!forceRefresh) {
        var active = document.activeElement;
        if (active && body && body.contains(active) && (active.tagName === 'INPUT' || active.tagName === 'SELECT')) {
          return;
        }
      }
      try {
        var q = {};
        if (fType && fType !== 'all') q.item_type = fType;
        if (fProduct) q.product_id = fProduct;
        if (fRange) q.range_id = fRange;
        if (fModel) q.model_id = fModel;
        if (fFilter && fFilter !== 'all') q.filter = fFilter;
        if (fSearch) q.search = fSearch;

        var needsCatalog = !productsCache.length || !rangesCache.length || !modelsCache.length;
        var [data, prodRes, rangeRes, modelRes] = await Promise.all([
          Api.get('/api/v1/erp/stock-panel', q),
          needsCatalog ? Api.get('/api/v1/products').catch(function () { return { items: [] }; }) : Promise.resolve({ items: productsCache }),
          needsCatalog ? Api.get('/api/v1/ranges').catch(function () { return { items: [] }; }) : Promise.resolve({ items: rangesCache }),
          needsCatalog ? Api.get('/api/v1/models').catch(function () { return { items: [] }; }) : Promise.resolve({ items: modelsCache })
        ]);
        if (needsCatalog) {
          productsCache = Api.itemsOf(prodRes).items || [];
          rangesCache = Api.itemsOf(rangeRes).items || [];
          modelsCache = Api.itemsOf(modelRes).items || [];
        }
        var sum = data.summary || {};
        var items = data.items || [];

        var visibleRanges = fProduct
          ? rangesCache.filter(function (rg) { return String(rg.product_id) === String(fProduct); })
          : rangesCache;
        if (fRange && !visibleRanges.some(function (rg) { return String(rg.id) === String(fRange); })) {
          fRange = '';
        }
        var visibleModels = modelsCache.filter(function (mod) {
          if (fRange && String(mod.range_id) !== String(fRange)) return false;
          if (!fRange && fProduct && String(mod.product_id) !== String(fProduct)) return false;
          return true;
        });
        if (fModel && !visibleModels.some(function (mod) { return String(mod.id) === String(fModel); })) {
          fModel = '';
        }

        var guide = renderFlowGuide('How Stock Availability Stays Synchronized', 'Every Purchase Bill, Sales Invoice, Centre Dispatch/Return, Debit Note, and Credit Note updates Good and Defective buckets live.', [
          ['Cascading Drill-Down', 'Select Product → Range → Model to instantly view all spare parts and finished units under that exact model.'],
          ['Click Any Item', 'Click a Spare Part or Finished Model row to inspect exact quantities sent to each Service Centre and filter movement history by date or centre.'],
          ['Real-Time Valuation', 'Totals combine Owner Warehouse, all Service Centres, Technicians, and In-Transit Challans/OEM Claims.']
        ]);

        var defValHint = sum.defective_valuation_mode === 'full' ? 'Includes defective stock' : (sum.defective_valuation_mode === 'scrap' ? 'Defective valued at scrap rate' : 'Excludes defective stock');
        var kpis = '<div class="stat-grid sp-kpi-grid-3">' +
          '<div class="stat"><div class="label">Total SKUs</div><div class="value">' + (sum.total_skus || 0) + '</div><div class="hint">' + (sum.spare_parts_count || 0) + ' parts · ' + (sum.finished_models_count || 0) + ' models</div></div>' +
          '<div class="stat"><div class="label">Warehouse Good</div><div class="value" style="color:var(--green)">' + (sum.wh_good_total || 0) + '</div><div class="hint">Ready to sell / dispatch</div></div>' +
          '<div class="stat"><div class="label">Warehouse Defective</div><div class="value" style="color:' + ((sum.wh_defective_total || 0) > 0 ? 'var(--orange)' : 'var(--navy)') + '">' + (sum.wh_defective_total || 0) + '</div><div class="hint">Pending repair / OEM claim</div></div>' +
          '<div class="stat"><div class="label">At Centres (G / D)</div><div class="value" style="color:var(--navy)">' + (sum.centres_good_total || 0) + ' <span style="font-size:14px;color:var(--orange)">/ ' + (sum.centres_defective_total || 0) + '</span></div><div class="hint">With Technicians: ' + (sum.techs_good_total || 0) + ' G / ' + (sum.techs_defective_total || 0) + ' D</div></div>' +
          '<div class="stat"><div class="label">In-Transit &amp; Claims</div><div class="value">' + (sum.in_transit_total || 0) + '</div><div class="hint">' + (sum.low_stock_count || 0) + ' low stock alerts</div></div>' +
          '<div class="stat"><div class="label">Est. Stock Value</div><div class="value" style="color:var(--navy)">' + fmtRs(sum.estimated_value_total || 0) + '</div><div class="hint">' + defValHint + '</div></div>' +
          '</div>';

        var rowsHtml = items.map(function (r) {
          var sub = [r.product_name, r.range_name, r.item_type === 'part' ? r.model_name : ''].filter(Boolean).join(' › ');
          var alertBadges = '';
          if (r.is_low_stock) alertBadges += ' ' + badge('Low', 'red');
          if (r.total_defective > 0) alertBadges += ' ' + badge(r.total_defective + ' Def', 'amber');
          var serialInfo = r.serial_summary ? ('<div class="sub">Serials: ' + r.serial_summary.available + ' avail / ' + r.serial_summary.sold + ' sold</div>') : '';
          return '<tr style="cursor:pointer" data-sp-row="' + esc(r.item_type) + '" data-sp-id="' + r.item_id + '">' +
            '<td><b class="mono">' + esc(r.code) + '</b><div>' + badge(r.item_type === 'part' ? 'Spare Part' : 'Finished', r.item_type === 'part' ? 'grey' : 'navy') + '</div></td>' +
            '<td><b>' + esc(r.name) + '</b>' + alertBadges + '<div class="sub">' + esc(sub || '—') + '</div>' + serialInfo + '</td>' +
            '<td class="tnum" style="color:var(--green);font-weight:700">' + r.wh_good + '</td>' +
            '<td class="tnum" style="color:' + (r.wh_defective > 0 ? 'var(--orange);font-weight:700' : 'var(--muted)') + '">' + r.wh_defective + '</td>' +
            '<td class="tnum">' + (r.item_type === 'part' ? ('<b>' + r.centres_good + '</b> <span class="muted">/</span> <span style="color:' + (r.centres_defective > 0 ? 'var(--orange);font-weight:700' : 'var(--muted)') + '">' + r.centres_defective + '</span>') : '—') + '</td>' +
            '<td class="tnum">' + (r.item_type === 'part' ? (r.techs_good + ' <span class="muted">/</span> ' + r.techs_defective) : '—') + '</td>' +
            '<td class="tnum">' + (r.in_transit_qty || 0) + '</td>' +
            '<td class="tnum strong">' + r.total_qty + '<div class="sub">G:' + r.total_good + ' D:' + r.total_defective + '</div></td>' +
            '<td class="tnum">' + fmtRs(r.estimated_value) + '<div class="sub">' + (r.unit_rate > 0 ? ('@ ' + fmtRs(r.unit_rate)) : 'No bill rate') + '</div></td>' +
            '<td><button type="button" class="btn secondary small" data-sp-open="' + esc(r.item_type) + '" data-sp-id="' + r.item_id + '">History</button></td>' +
            '</tr>';
        }).join('');

        var hasActiveFilter = Boolean(fSearch || fProduct || fRange || fModel || (fType && fType !== 'all') || (fFilter && fFilter !== 'all'));
        body.innerHTML = guide + kpis +
          '<div class="card">' +
          '<div class="form-row cols-3" style="margin-bottom:10px">' +
          '<div class="field"><label for="sp-prod">1. Product</label><select id="sp-prod"><option value="">All Products</option>' +
          productsCache.map(function (p) { return '<option value="' + p.id + '"' + (String(fProduct) === String(p.id) ? ' selected' : '') + '>' + esc(p.name) + '</option>'; }).join('') +
          '</select></div>' +
          '<div class="field"><label for="sp-range">2. Range</label><select id="sp-range"><option value="">All Ranges</option>' +
          visibleRanges.map(function (rg) { return '<option value="' + rg.id + '"' + (String(fRange) === String(rg.id) ? ' selected' : '') + '>' + esc(rg.name + (rg.code ? ' (' + rg.code + ')' : '')) + '</option>'; }).join('') +
          '</select></div>' +
          '<div class="field"><label for="sp-model">3. Model (shows all its sub-parts)</label><select id="sp-model"><option value="">All Models</option>' +
          visibleModels.map(function (mod) { return '<option value="' + mod.id + '"' + (String(fModel) === String(mod.id) ? ' selected' : '') + '>' + esc(mod.name + (mod.code ? ' (' + mod.code + ')' : '')) + '</option>'; }).join('') +
          '</select></div>' +
          '</div>' +
          '<div class="toolbar">' +
          '<div class="field" style="flex:1.5"><label for="sp-q">Search Item / Code / Model</label><input id="sp-q" value="' + esc(fSearch) + '" placeholder="e.g. CAP-25, Capacitor, Breeze, Prime"></div>' +
          '<div class="field"><label for="sp-type">Item Type</label><select id="sp-type">' +
          '<option value="all"' + (fType === 'all' ? ' selected' : '') + '>All Items</option>' +
          '<option value="part"' + (fType === 'part' ? ' selected' : '') + '>Spare Parts Only</option>' +
          '<option value="finished_product"' + (fType === 'finished_product' ? ' selected' : '') + '>Finished Products Only</option>' +
          '</select></div>' +
          '<div class="field"><label for="sp-flt">Quick Filter</label><select id="sp-flt">' +
          '<option value="all"' + (fFilter === 'all' ? ' selected' : '') + '>All Availability</option>' +
          '<option value="low_stock"' + (fFilter === 'low_stock' ? ' selected' : '') + '>Low Stock (≤ ' + (sum.low_stock_threshold || 5) + ')</option>' +
          '<option value="has_defective"' + (fFilter === 'has_defective' ? ' selected' : '') + '>Has Defective Stock</option>' +
          '<option value="at_centres"' + (fFilter === 'at_centres' ? ' selected' : '') + '>Held at Centres</option>' +
          '</select></div>' +
          '<button type="button" class="btn small" id="sp-apply">Filter</button>' +
          '<button type="button" class="btn ghost small" id="sp-reset">Reset</button>' +
          '</div>' +
          (hasActiveFilter ? '<div class="small muted" style="margin-bottom:8px">Showing <b>' + items.length + '</b> matching item' + (items.length === 1 ? '' : 's') + '.</div>' : '') +
          (items.length
            ? '<div class="table-wrap"><table><thead><tr><th>Code &amp; Type</th><th>Item Name &amp; Hierarchy</th><th>WH Good</th><th>WH Def.</th><th>Centres (G / D)</th><th>Techs (G / D)</th><th>In-Transit</th><th>Total Stock</th><th>Est. Value</th><th>Details</th></tr></thead><tbody>' + rowsHtml + '</tbody></table></div>'
            : '<div class="empty">No items match your current filter.</div>') +
          '</div>';

        var applyFn = function () {
          fSearch = body.querySelector('#sp-q').value.trim();
          fType = body.querySelector('#sp-type').value;
          fProduct = body.querySelector('#sp-prod').value;
          fRange = body.querySelector('#sp-range').value;
          fModel = body.querySelector('#sp-model').value;
          fFilter = body.querySelector('#sp-flt').value;
          load(true);
        };
        body.querySelector('#sp-prod').onchange = function () {
          fProduct = body.querySelector('#sp-prod').value;
          fRange = '';
          fModel = '';
          fSearch = body.querySelector('#sp-q').value.trim();
          fType = body.querySelector('#sp-type').value;
          fFilter = body.querySelector('#sp-flt').value;
          load(true);
        };
        body.querySelector('#sp-range').onchange = function () {
          fRange = body.querySelector('#sp-range').value;
          fModel = '';
          fSearch = body.querySelector('#sp-q').value.trim();
          fType = body.querySelector('#sp-type').value;
          fFilter = body.querySelector('#sp-flt').value;
          load(true);
        };
        body.querySelector('#sp-model').onchange = applyFn;
        body.querySelector('#sp-apply').onclick = applyFn;
        body.querySelector('#sp-q').onkeydown = function (ev) { if (ev.key === 'Enter') applyFn(); };
        body.querySelector('#sp-type').onchange = applyFn;
        body.querySelector('#sp-flt').onchange = applyFn;
        body.querySelector('#sp-reset').onclick = function () {
          fSearch = ''; fType = 'all'; fProduct = ''; fRange = ''; fModel = ''; fFilter = 'all'; load(true);
        };

        body.querySelectorAll('[data-sp-row]').forEach(function (tr) {
          tr.onclick = function (ev) {
            if (ev.target && ev.target.closest('button')) return;
            openStockItemHistoryModal(tr.dataset.spRow, Number(tr.dataset.spId), function () { load(true); });
          };
        });
        body.querySelectorAll('[data-sp-open]').forEach(function (btn) {
          btn.onclick = function (ev) {
            ev.stopPropagation();
            openStockItemHistoryModal(btn.dataset.spOpen, Number(btn.dataset.spId), function () { load(true); });
          };
        });
      } catch (e) {
        body.innerHTML = '<div class="empty">' + esc(e.message || 'Unable to load Stock Panel') + '</div>';
      }
    }

    load(true);
    startPanelAutoRefresh('#/app/stock-panel', function () { load(false); }, 5000);
  }

  // ---------- Stock Ledger, Reconciliation, OEM Claims & Batch QC ----------
  function renderStockLedger() {
    var ws = currentWorkspace();
    var isOwner = ws.role === 'owner';
    var activeTab = 'ledger';
    renderStaffShell(
      '#/app/stock-ledger',
      isOwner ? 'Stock Ledger & Reconcile' : 'My Stock Ledger',
      '<div class="loading"><div class="spinner"></div>Loading stock ledger…</div>',
      '<button type="button" class="btn secondary small" id="sl-refresh-btn">Refresh</button>'
    );
    var body = document.getElementById('main-body');
    var refBtn = document.getElementById('sl-refresh-btn');
    if (refBtn) refBtn.onclick = function () { load(); };

    var whFilter = '';
    var condFilter = '';
    var voucherFilter = '';

    function fmtWarehouse(w) {
      return String(w || '').replace(/_/g, ' ').replace(/\b\w/g, function (m) { return m.toUpperCase(); });
    }

    async function load() {
      try {
        var reqs = [
          Api.get('/api/v1/erp/stock-ledger', {
            warehouse: whFilter,
            stock_condition: condFilter,
            voucher_type: voucherFilter,
            limit: 150
          }),
          Api.get('/api/v1/erp/defective-ageing')
        ];
        if (isOwner) {
          reqs.push(Api.get('/api/v1/erp/reconciliation'));
          reqs.push(Api.get('/api/v1/erp/supplier-claims'));
          reqs.push(Api.get('/api/v1/erp/batch-receipts'));
          reqs.push(Api.get('/api/v1/vendors'));
          reqs.push(Api.get('/api/v1/stock/parts'));
          reqs.push(Api.get('/api/v1/serials/batches'));
        }
        var results = await Promise.all(reqs);
        var ledger = results[0] || { total: 0, items: [] };
        var ageing = results[1] || { total_qty: 0, buckets: { '0-7d': 0, '8-30d': 0, '>30d': 0 }, items: [] };
        var rec = isOwner ? results[2] : null;
        var claims = isOwner ? (results[3] && results[3].items || []) : [];
        var receipts = isOwner ? (results[4] && results[4].items || []) : [];
        var vendors = isOwner ? (results[5] && results[5].items || []) : [];
        var parts = isOwner ? (results[6] && results[6].items || []) : [];
        var batches = isOwner ? (results[7] && results[7].items || []) : [];

        var tabsHtml = isOwner
          ? '<div class="tabs" style="margin-bottom:14px">' +
            '<button type="button" class="tab ' + (activeTab === 'ledger' ? 'active' : '') + '" data-tab="ledger">Stock Ledger (' + esc(ledger.total) + ')</button>' +
            '<button type="button" class="tab ' + (activeTab === 'reconcile' ? 'active' : '') + '" data-tab="reconcile">Reconciliation &amp; Ageing</button>' +
            '<button type="button" class="tab ' + (activeTab === 'claims' ? 'active' : '') + '" data-tab="claims">OEM Claims (' + esc(claims.length) + ')</button>' +
            '<button type="button" class="tab ' + (activeTab === 'qc' ? 'active' : '') + '" data-tab="qc">Batch Receipt QC (' + esc(receipts.length) + ')</button>' +
            '</div>'
          : '<div class="tabs" style="margin-bottom:14px">' +
            '<button type="button" class="tab ' + (activeTab === 'ledger' ? 'active' : '') + '" data-tab="ledger">Movement Ledger (' + esc(ledger.total) + ')</button>' +
            '<button type="button" class="tab ' + (activeTab === 'ageing' ? 'active' : '') + '" data-tab="ageing">Pending Defective Ageing (' + esc(ageing.total_qty) + ')</button>' +
            '</div>';

        var contentHtml = '';
        if (activeTab === 'ledger') {
          var whOpts = ['', 'owner_good', 'owner_defective', 'owner_quarantine', 'owner_scrap', 'in_transit', 'oem_claim_transit', 'centre_good', 'centre_defective', 'tech_good', 'tech_defective', 'customer_sold', 'customer_fitted', 'vendor_external', 'opening_balance'];
          contentHtml =
            '<div class="card"><div class="toolbar" style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:12px">' +
            '<select id="sl-wh-filter" class="input" style="max-width:200px">' +
            whOpts.map(function (w) { return '<option value="' + esc(w) + '"' + (whFilter === w ? ' selected' : '') + '>' + (w ? esc(fmtWarehouse(w)) : 'All Locations') + '</option>'; }).join('') +
            '</select>' +
            '<select id="sl-cond-filter" class="input" style="max-width:160px">' +
            ['', 'good', 'defective', 'quarantine', 'in_transit', 'scrap'].map(function (c) { return '<option value="' + esc(c) + '"' + (condFilter === c ? ' selected' : '') + '>' + (c ? esc(fmtWarehouse(c)) : 'All Conditions') + '</option>'; }).join('') +
            '</select>' +
            '<input type="text" id="sl-voucher-filter" class="input" style="max-width:220px" placeholder="Filter voucher type…" value="' + esc(voucherFilter) + '">' +
            '<button type="button" class="btn secondary small" id="sl-apply-filter">Apply</button>' +
            '</div>' +
            '<div class="table-wrap"><table class="table"><thead><tr><th>Date</th><th>Voucher</th><th>Item</th><th>Location</th><th>Condition</th><th class="num">Qty Δ</th><th class="num">Value Δ</th><th>Notes / Actor</th></tr></thead><tbody>' +
            (ledger.items.length
              ? ledger.items.map(function (e) {
                  var itemLbl = e.item_type === 'part' ? ((e.part_code ? e.part_code + ' · ' : '') + (e.part_name || ('Part #' + e.part_id))) : (e.model_name || ('Model #' + e.model_id));
                  var locLbl = fmtWarehouse(e.warehouse) + (e.centre_name ? ' (' + e.centre_name + ')' : '') + (e.technician_name ? ' (' + e.technician_name + ')' : '');
                  var qColor = e.qty_change > 0 ? '#047857' : '#B91C1C';
                  return '<tr><td>' + esc(e.posting_date) + '</td><td><b>' + esc(e.voucher_no || ('#' + (e.voucher_id || '-'))) + '</b><div class="small muted">' + esc(fmtWarehouse(e.voucher_type)) + '</div></td><td>' + esc(itemLbl) + (e.serial_no ? '<div class="small muted">SN: ' + esc(e.serial_no) + '</div>' : '') + '</td><td>' + esc(locLbl) + '</td><td><span class="badge">' + esc(e.stock_condition) + '</span></td><td class="num" style="font-weight:700;color:' + qColor + '">' + (e.qty_change > 0 ? '+' : '') + esc(e.qty_change) + '</td><td class="num">₹' + esc(e.stock_value_change) + '</td><td><div class="small">' + esc(e.notes || '') + '</div><div class="small muted">' + esc(e.actor_name || '') + '</div></td></tr>';
                }).join('')
              : '<tr><td colspan="8" class="muted" style="text-align:center;padding:20px">No stock ledger entries recorded yet.' + (isOwner ? ' Use "Backfill Opening Balances" under Reconciliation to seed existing stock.' : '') + '</td></tr>') +
            '</tbody></table></div></div>';
        } else if (activeTab === 'reconcile' && isOwner && rec) {
          var s = rec.summary;
          var dupEntries = Object.keys(rec.duplicates || {}).reduce(function (acc, k) {
            var arr = rec.duplicates[k] || [];
            return arr.length ? acc.concat([{ type: k, values: arr }]) : acc;
          }, []);
          var hasExceptions =
            (rec.orphan_complaints && rec.orphan_complaints.length) ||
            (rec.negative_stock && rec.negative_stock.length) ||
            dupEntries.length ||
            (rec.in_transit_challans && rec.in_transit_challans.length);
          contentHtml =
            '<div class="kpi-grid" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin-bottom:14px">' +
            '<div class="card"><div class="small muted">Ledger Status</div><div style="font-size:20px;font-weight:700;color:' + (s.is_clean ? '#047857' : '#B91C1C') + '">' + (s.is_clean ? 'Balanced' : 'Attention Needed') + '</div><div class="small muted">' + (s.is_clean ? 'All integrity checks pass' : esc((s.stock_mismatches + s.negative_stock_rows + s.duplicate_identifiers + s.orphan_complaints) + ' integrity issue(s)')) + '</div></div>' +
            '<div class="card"><div class="small muted">Stock Mismatches</div><div style="font-size:20px;font-weight:700">' + esc(s.stock_mismatches) + '</div><div class="small muted">Legacy un-backfilled: ' + esc(s.unbackfilled_legacy_buckets) + '</div></div>' +
            '<div class="card"><div class="small muted">In-Transit Challans</div><div style="font-size:20px;font-weight:700">' + esc(s.in_transit_challans) + '</div><div class="small muted">Open OEM claims: ' + esc(s.open_oem_claims) + '</div></div>' +
            '<div class="card"><div class="small muted">Net Receivable</div><div style="font-size:20px;font-weight:700">₹' + esc(rec.receivables.net_receivable) + '</div><div class="small muted">Billed ₹' + esc(rec.receivables.gross_billed) + ' · Paid ₹' + esc(rec.receivables.payments_received) + (rec.receivables.dealer_credit_notes > 0 ? ' · CN ₹' + esc(rec.receivables.dealer_credit_notes) : '') + '</div></div>' +
            '<div class="card"><div class="small muted">Net Payable</div><div style="font-size:20px;font-weight:700">₹' + esc(rec.payables.net_payable) + '</div><div class="small muted">Billed ₹' + esc(rec.payables.gross_purchased) + ' · Paid ₹' + esc(rec.payables.payments_made) + (rec.payables.debit_notes > 0 ? ' · DN ₹' + esc(rec.payables.debit_notes) : '') + '</div></div>' +
            '</div>' +
            '<div class="card" style="margin-bottom:14px"><div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap"><div><b>Opening Stock Ledger Backfill</b><div class="small muted">' + (s.unbackfilled_legacy_buckets === 0 ? 'All active warehouse, centre, and technician buckets are represented in the stock ledger.' : 'Creates auditable opening entries for pre-existing warehouse, centre, and technician stock buckets without altering live counts.') + '</div></div><button type="button" class="btn small" id="sl-backfill-btn">Backfill Opening Balances</button></div></div>' +
            (hasExceptions
              ? '<div class="card" style="margin-bottom:14px"><h3>Reconciliation Exceptions &amp; Open Transfers</h3><div style="display:grid;gap:10px">' +
                (rec.orphan_complaints && rec.orphan_complaints.length
                  ? '<div><div class="small" style="font-weight:700;color:#B91C1C;margin-bottom:4px">Orphan Complaints (' + esc(rec.orphan_complaints.length) + ')</div><div class="table-wrap"><table class="table"><thead><tr><th>Complaint No</th><th>Missing Link</th></tr></thead><tbody>' +
                    rec.orphan_complaints.map(function (o) {
                      var miss = [];
                      if (o.missing_serial) miss.push('Serial missing');
                      if (o.missing_customer) miss.push('Customer missing');
                      return '<tr><td><b>' + esc(o.complaint_no) + '</b></td><td>' + esc(miss.join(', ')) + '</td></tr>';
                    }).join('') +
                    '</tbody></table></div></div>'
                  : '') +
                (rec.negative_stock && rec.negative_stock.length
                  ? '<div><div class="small" style="font-weight:700;color:#B91C1C;margin-bottom:4px">Negative Stock (' + esc(rec.negative_stock.length) + ')</div><div class="table-wrap"><table class="table"><thead><tr><th>Location</th><th>Item</th><th>Condition</th><th class="num">Qty</th></tr></thead><tbody>' +
                    rec.negative_stock.map(function (n) {
                      return '<tr><td>' + esc(fmtWarehouse(n.location)) + '</td><td>' + esc(n.item) + '</td><td>' + esc(n.condition) + '</td><td class="num" style="color:#B91C1C;font-weight:700">' + esc(n.qty) + '</td></tr>';
                    }).join('') +
                    '</tbody></table></div></div>'
                  : '') +
                (dupEntries.length
                  ? '<div><div class="small" style="font-weight:700;color:#B91C1C;margin-bottom:4px">Duplicate Identifiers</div>' +
                    dupEntries.map(function (d) { return '<div class="small"><b>' + esc(fmtWarehouse(d.type)) + ':</b> ' + esc(d.values.join(', ')) + '</div>'; }).join('') +
                    '</div>'
                  : '') +
                (rec.in_transit_challans && rec.in_transit_challans.length
                  ? '<div><div class="small" style="font-weight:700;color:#92400E;margin-bottom:4px">Open In-Transit Challans (' + esc(rec.in_transit_challans.length) + ')</div><div class="table-wrap"><table class="table"><thead><tr><th>Challan No</th><th>Type</th><th>Status</th><th class="num">Good</th><th class="num">Defective</th><th class="num">Age (d)</th></tr></thead><tbody>' +
                    rec.in_transit_challans.map(function (ch) {
                      return '<tr><td><b>' + esc(ch.challan_no) + '</b></td><td>' + esc(fmtWarehouse(ch.type)) + '</td><td><span class="badge">' + esc(ch.status) + '</span></td><td class="num">' + esc(ch.qty_good) + '</td><td class="num">' + esc(ch.qty_defective) + '</td><td class="num">' + esc(ch.age_days) + '</td></tr>';
                    }).join('') +
                    '</tbody></table></div></div>'
                  : '') +
                '</div></div>'
              : '') +
            (rec.stock_mismatches.length
              ? '<div class="card" style="margin-bottom:14px"><h3>Stock Ledger Mismatches</h3><div class="table-wrap"><table class="table"><thead><tr><th>Warehouse</th><th>Item</th><th class="num">Snapshot</th><th class="num">Ledger</th><th class="num">Delta</th></tr></thead><tbody>' +
                rec.stock_mismatches.map(function (m) {
                  return '<tr><td>' + esc(fmtWarehouse(m.warehouse)) + '</td><td>' + esc(m.item_label) + '</td><td class="num">' + esc(m.snapshot_qty) + '</td><td class="num">' + esc(m.ledger_qty) + '</td><td class="num" style="color:#B91C1C;font-weight:700">' + esc(m.delta) + '</td></tr>';
                }).join('') +
                '</tbody></table></div></div>'
              : '') +
            '<div class="card"><h3>Defective Custody Ageing (Total: ' + esc(ageing.total_qty) + ')</h3>' +
            '<div class="small muted" style="margin-bottom:10px">0–7 days: <b>' + esc(ageing.buckets['0-7d']) + '</b> · 8–30 days: <b>' + esc(ageing.buckets['8-30d']) + '</b> · &gt;30 days: <b>' + esc(ageing.buckets['>30d']) + '</b></div>' +
            '<div class="table-wrap"><table class="table"><thead><tr><th>Custodian</th><th>Item</th><th class="num">Pending Qty</th><th class="num">Age (days)</th><th>Bucket</th></tr></thead><tbody>' +
            (ageing.items.length
              ? ageing.items.map(function (a) {
                  return '<tr><td>' + esc(a.custodian_name) + '<div class="small muted">' + esc(fmtWarehouse(a.custodian_type)) + '</div></td><td>' + esc(a.item_name) + '</td><td class="num">' + esc(a.qty) + '</td><td class="num">' + esc(a.oldest_age_days) + '</td><td><span class="badge">' + esc(a.ageing_bucket) + '</span></td></tr>';
                }).join('')
              : '<tr><td colspan="5" class="muted" style="text-align:center;padding:16px">No pending defective stock in custody.</td></tr>') +
            '</tbody></table></div></div>';
        } else if (activeTab === 'ageing') {
          contentHtml =
            '<div class="card"><h3>Pending Defective Custody Ageing (Total: ' + esc(ageing.total_qty) + ')</h3>' +
            '<div class="small muted" style="margin-bottom:10px">0–7 days: <b>' + esc(ageing.buckets['0-7d']) + '</b> · 8–30 days: <b>' + esc(ageing.buckets['8-30d']) + '</b> · &gt;30 days: <b>' + esc(ageing.buckets['>30d']) + '</b></div>' +
            '<div class="table-wrap"><table class="table"><thead><tr><th>Custodian</th><th>Item</th><th class="num">Pending Qty</th><th class="num">Age (days)</th><th>Bucket</th></tr></thead><tbody>' +
            (ageing.items.length
              ? ageing.items.map(function (a) {
                  return '<tr><td>' + esc(a.custodian_name) + '<div class="small muted">' + esc(fmtWarehouse(a.custodian_type)) + '</div></td><td>' + esc(a.item_name) + '</td><td class="num">' + esc(a.qty) + '</td><td class="num">' + esc(a.oldest_age_days) + '</td><td><span class="badge">' + esc(a.ageing_bucket) + '</span></td></tr>';
                }).join('')
              : '<tr><td colspan="5" class="muted" style="text-align:center;padding:16px">No pending defective stock held at your centre.</td></tr>') +
            '</tbody></table></div></div>';
        } else if (activeTab === 'claims' && isOwner) {
          contentHtml =
            '<div class="card" style="margin-bottom:14px"><h3>Dispatch Defective Claim to Supplier / OEM</h3>' +
            '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;align-items:end">' +
            '<div><label class="small muted">Vendor / OEM</label><select id="oc-vendor" class="input">' + vendors.map(function (v) { return '<option value="' + esc(v.id) + '">' + esc(v.name) + '</option>'; }).join('') + '</select></div>' +
            '<div><label class="small muted">Spare Part</label><select id="oc-part" class="input">' + parts.map(function (p) { return '<option value="' + esc(p.id) + '">' + esc((p.code ? p.code + ' · ' : '') + p.name) + '</option>'; }).join('') + '</select></div>' +
            '<div><label class="small muted">Qty Sent</label><input id="oc-qty" type="number" min="1" value="1" class="input"></div>' +
            '<div><label class="small muted">Challan / Dispatch Ref</label><input id="oc-ref" type="text" class="input" placeholder="Optional"></div>' +
            '<div><button type="button" class="btn small" id="oc-create-btn">Create OEM Claim</button></div>' +
            '</div></div>' +
            '<div class="card"><h3>Supplier / OEM Claims</h3><div class="table-wrap"><table class="table"><thead><tr><th>Claim No</th><th>Vendor</th><th>Item</th><th class="num">Sent</th><th class="num">Settled</th><th class="num">Pending</th><th>Status</th><th>Action</th></tr></thead><tbody>' +
            (claims.length
              ? claims.map(function (c) {
                  var itemLbl = c.item_type === 'part' ? (c.part_name || ('Part #' + c.part_id)) : (c.model_name || ('Model #' + c.model_id));
                  return '<tr><td><b>' + esc(c.claim_no) + '</b><div class="small muted">' + esc(c.dispatch_date) + '</div></td><td>' + esc(c.vendor_name || '-') + '</td><td>' + esc(itemLbl) + '</td><td class="num">' + esc(c.qty_sent) + '</td><td class="num">' + esc(c.qty_settled) + '</td><td class="num">' + esc(c.qty_pending) + '</td><td><span class="badge">' + esc(c.status) + '</span></td><td>' + (c.qty_pending > 0 ? '<button type="button" class="btn secondary small" data-oc-settle="' + esc(c.id) + '" data-oc-max="' + esc(c.qty_pending) + '">Record Outcome</button>' : '<span class="small muted">Closed</span>') + '</td></tr>';
                }).join('')
              : '<tr><td colspan="8" class="muted" style="text-align:center;padding:18px">No supplier claims created yet.</td></tr>') +
            '</tbody></table></div></div>';
        } else if (activeTab === 'qc' && isOwner) {
          contentHtml =
            '<div class="card" style="margin-bottom:14px"><h3>Verify OEM Batch Serial Receipt (QC)</h3>' +
            '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px">' +
            '<div><label class="small muted">Serial Batch</label><select id="qc-batch" class="input">' + batches.map(function (b) { return '<option value="' + esc(b.id) + '">' + esc(b.batch_no + ' (' + b.quantity + ' units)') + '</option>'; }).join('') + '</select></div>' +
            '<div><label class="small muted">Accepted Serials (comma/newline)</label><textarea id="qc-accepted" class="input" rows="2" placeholder="LUM-..."></textarea></div>' +
            '<div><label class="small muted">Rejected / Quarantine Serials</label><textarea id="qc-rejected" class="input" rows="2" placeholder="Optional"></textarea></div>' +
            '</div><div style="margin-top:10px"><button type="button" class="btn small" id="qc-verify-btn">Submit QC Receipt</button></div></div>' +
            '<div class="card"><h3>Recent Batch Receipts</h3><div class="table-wrap"><table class="table"><thead><tr><th>Receipt No</th><th>Batch</th><th>Model</th><th class="num">Accepted</th><th class="num">Rejected</th><th class="num">Missing</th><th>Inspector</th></tr></thead><tbody>' +
            (receipts.length
              ? receipts.map(function (r) {
                  return '<tr><td><b>' + esc(r.receipt_no) + '</b></td><td>' + esc(r.batch_no || ('#' + r.batch_id)) + '</td><td>' + esc(r.model_name || '-') + '</td><td class="num">' + esc(r.accepted_serials.length) + '</td><td class="num">' + esc(r.rejected_serials.length) + '</td><td class="num">' + esc(r.missing_serials.length) + '</td><td>' + esc(r.inspected_by) + '</td></tr>';
                }).join('')
              : '<tr><td colspan="7" class="muted" style="text-align:center;padding:18px">No batch QC receipts logged yet.</td></tr>') +
            '</tbody></table></div></div>';
        }

        body.innerHTML = tabsHtml + contentHtml;

        body.querySelectorAll('.tab[data-tab]').forEach(function (btn) {
          btn.onclick = function () { activeTab = btn.getAttribute('data-tab'); load(); };
        });
        var applyBtn = document.getElementById('sl-apply-filter');
        if (applyBtn) {
          applyBtn.onclick = function () {
            whFilter = (document.getElementById('sl-wh-filter') || {}).value || '';
            condFilter = (document.getElementById('sl-cond-filter') || {}).value || '';
            voucherFilter = ((document.getElementById('sl-voucher-filter') || {}).value || '').trim();
            load();
          };
        }
        var bfBtn = document.getElementById('sl-backfill-btn');
        if (bfBtn) {
          bfBtn.onclick = async function () {
            bfBtn.disabled = true;
            try {
              var out = await Api.post('/api/v1/erp/reconciliation/backfill-opening', {});
              toast('Backfilled ' + out.created_buckets + ' stock bucket(s) into ledger', 'success');
              load();
            } catch (e) { toast(e.message || 'Backfill failed', 'error'); bfBtn.disabled = false; }
          };
        }
        var ocBtn = document.getElementById('oc-create-btn');
        if (ocBtn) {
          ocBtn.onclick = async function () {
            var vendorId = Number((document.getElementById('oc-vendor') || {}).value);
            var partId = Number((document.getElementById('oc-part') || {}).value);
            var qty = Number((document.getElementById('oc-qty') || {}).value);
            var ref = ((document.getElementById('oc-ref') || {}).value || '').trim();
            try {
              await Api.post('/api/v1/erp/supplier-claims', { vendor_id: vendorId, item_type: 'part', part_id: partId, qty_sent: qty, challan_ref: ref || null }, { headers: { 'X-Idempotency-Key': 'oc-' + Date.now() + '-' + partId + '-' + qty } });
              toast('Supplier/OEM claim dispatched', 'success');
              load();
            } catch (e) { toast(e.message || 'Could not create claim', 'error'); }
          };
        }
        body.querySelectorAll('[data-oc-settle]').forEach(function (btn) {
          btn.onclick = function () {
            var cid = Number(btn.getAttribute('data-oc-settle'));
            var maxQ = Number(btn.getAttribute('data-oc-max'));
            openModal('Record OEM Claim Outcome',
              '<div style="display:grid;gap:10px">' +
              '<div><label class="small muted">Outcome</label><select id="ocm-outcome" class="input"><option value="replaced">Replaced (returns to Owner Good)</option><option value="repaired">Repaired (returns to Owner Good)</option><option value="credited">Credited (financial settlement)</option><option value="rejected">Rejected (moves to Quarantine)</option><option value="scrapped">Scrapped</option></select></div>' +
              '<div><label class="small muted">Qty (max ' + esc(maxQ) + ')</label><input id="ocm-qty" type="number" min="1" max="' + esc(maxQ) + '" value="' + esc(maxQ) + '" class="input"></div>' +
              '<div><label class="small muted">Reference / Debit Note ID (optional)</label><input id="ocm-ref" type="text" class="input"></div>' +
              '</div>',
              '<button type="button" class="btn secondary" data-close-modal>Cancel</button><button type="button" class="btn" id="ocm-save">Save Outcome</button>'
            );
            var saveBtn = document.getElementById('ocm-save');
            if (saveBtn) saveBtn.onclick = async function () {
              try {
                await Api.post('/api/v1/erp/supplier-claims/' + cid + '/outcome', {
                  outcome: (document.getElementById('ocm-outcome') || {}).value,
                  qty: Number((document.getElementById('ocm-qty') || {}).value),
                  reference_no: ((document.getElementById('ocm-ref') || {}).value || '').trim() || null
                });
                closeModal();
                toast('Claim outcome recorded', 'success');
                load();
              } catch (e) { toast(e.message || 'Outcome failed', 'error'); }
            };
          };
        });
        var qcBtn = document.getElementById('qc-verify-btn');
        if (qcBtn) {
          qcBtn.onclick = async function () {
            var batchId = Number((document.getElementById('qc-batch') || {}).value);
            var parseList = function (id) {
              return (((document.getElementById(id) || {}).value) || '').split(/[\s,;]+/).map(function (x) { return x.trim(); }).filter(Boolean);
            };
            try {
              var out = await Api.post('/api/v1/erp/batches/' + batchId + '/verify-receipt', {
                accepted_serials: parseList('qc-accepted'),
                rejected_serials: parseList('qc-rejected')
              });
              toast('QC Receipt saved: ' + out.summary.accepted_count + ' accepted, ' + out.summary.rejected_count + ' quarantined', 'success');
              load();
            } catch (e) { toast(e.message || 'Batch QC verification failed', 'error'); }
          };
        }
      } catch (e) {
        body.innerHTML = '<div class="card"><div class="error">' + esc(e.message || 'Unable to load stock ledger') + '</div></div>';
      }
    }
    load();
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
