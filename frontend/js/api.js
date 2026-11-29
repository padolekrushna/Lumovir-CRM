// LUMOVIR CRM — API layer. Single place for all HTTP calls.
// JWT is kept in localStorage; a 401 sends the user back to login.
(function () {
  'use strict';
  var TOKEN_KEY = 'lumovir_token';
  var USER_KEY = 'lumovir_user';

  function base() { return (window.LUMOVIR_API_URL || window.location.origin || '').replace(/\/$/, ''); }

  function getToken() { try { return localStorage.getItem(TOKEN_KEY); } catch (e) { return null; } }
  function getUser() { try { return JSON.parse(localStorage.getItem(USER_KEY) || 'null'); } catch (e) { return null; } }
  function setSession(token, user) {
    try {
      if (token) localStorage.setItem(TOKEN_KEY, token); else localStorage.removeItem(TOKEN_KEY);
      if (user) localStorage.setItem(USER_KEY, JSON.stringify(user)); else localStorage.removeItem(USER_KEY);
    } catch (e) {}
  }
  function clearSession() { setSession(null, null); }

  // ApiError carries the HTTP status and the server's detail message.
  function ApiError(status, detail, extra) {
    var err = new Error(detail || ('Request failed (HTTP ' + status + ')'));
    err.status = status; err.detail = detail; err.extra = extra || null;
    return err;
  }

  function parseDetail(data) {
    if (!data) return null;
    if (typeof data === 'string') return data;
    if (data.detail) return typeof data.detail === 'string' ? data.detail : JSON.stringify(data.detail);
    return null;
  }

  async function request(path, opts) {
    opts = opts || {};
    var headers = {};
    var isForm = opts.body instanceof FormData;
    if (!isForm && opts.body !== undefined && typeof opts.body !== 'string') {
      headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(opts.body);
    }
    var token = getToken();
    if (token) headers['Authorization'] = 'Bearer ' + token;
    if (opts.headers) Object.assign(headers, opts.headers);
    var res;
    try {
      res = await fetch(base() + path, Object.assign({}, opts, { headers: headers }));
    } catch (e) {
      throw new ApiError(0, 'Cannot reach the server at ' + base() + '. Check that the backend is running and the API URL is correct.');
    }
    if (res.status === 401) {
      clearSession();
      if (window.LumovirApp && window.LumovirApp.onUnauthorized) window.LumovirApp.onUnauthorized();
      throw new ApiError(401, 'Your session has expired. Please log in again.');
    }
    var ct = res.headers.get('content-type') || '';
    var data = null;
    if (ct.indexOf('application/json') !== -1) { try { data = await res.json(); } catch (e) { data = null; } }
    else if (opts.expectBlob) { data = await res.blob(); }
    else { try { data = await res.text(); } catch (e) { data = null; } }
    if (!res.ok) throw new ApiError(res.status, parseDetail(data) || ('Request failed (HTTP ' + res.status + ')'), data);
    return data;
  }

  function get(path, params) {
    if (params) {
      var q = new URLSearchParams();
      Object.keys(params).forEach(function (k) {
        var v = params[k];
        if (v !== undefined && v !== null && v !== '') q.append(k, v);
      });
      var s = q.toString(); if (s) path += (path.indexOf('?') === -1 ? '?' : '&') + s;
    }
    return request(path, { method: 'GET' });
  }
  function post(path, body) { return request(path, { method: 'POST', body: body }); }
  function put(path, body) { return request(path, { method: 'PUT', body: body }); }
  function del(path) { return request(path, { method: 'DELETE' }); }

  // Download a file (PDF / Excel) returned by the API.
  async function download(path, params, filename) {
    if (params) {
      var q = new URLSearchParams();
      Object.keys(params).forEach(function (k) {
        var v = params[k];
        if (v !== undefined && v !== null && v !== '') q.append(k, v);
      });
      var s = q.toString(); if (s) path += (path.indexOf('?') === -1 ? '?' : '&') + s;
    }
    var headers = {};
    var token = getToken();
    if (token) headers['Authorization'] = 'Bearer ' + token;
    var res;
    try { res = await fetch(base() + path, { headers: headers }); }
    catch (e) { throw new ApiError(0, 'Cannot reach the server at ' + base() + '.'); }
    if (res.status === 401) { clearSession(); if (window.LumovirApp) window.LumovirApp.onUnauthorized(); throw new ApiError(401, 'Your session has expired. Please log in again.'); }
    if (!res.ok) {
      var d = null; try { d = await res.json(); } catch (e) {}
      throw new ApiError(res.status, parseDetail(d) || ('Download failed (HTTP ' + res.status + ')'), d);
    }
    var blob = await res.blob();
    var cd = res.headers.get('content-disposition') || '';
    var m = /filename[^;=\n]*=((['"]).*?\2|[^;\n]*)/.exec(cd);
    var name = filename || (m ? m[1].replace(/['"]/g, '') : 'lumovir-download');
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 1000);
    return name;
  }

  // Normalise list responses: {items, total, page, page_size} or a bare array.
  function itemsOf(data) {
    if (Array.isArray(data)) return { items: data, total: data.length };
    if (data && Array.isArray(data.items)) return { items: data.items, total: data.total != null ? data.total : data.items.length };
    return { items: [], total: 0 };
  }

  window.LumovirApi = {
    base: base, get: get, post: post, put: put, del: del, download: download,
    itemsOf: itemsOf, ApiError: ApiError,
    getToken: getToken, getUser: getUser, setSession: setSession, clearSession: clearSession
  };
})();
