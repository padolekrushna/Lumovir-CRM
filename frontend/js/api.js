// LUMOVIR CRM — Authenticated API client (in-memory JWT session)
(function () {
  'use strict';
  var MEM_TOKEN = null;
  var MEM_USER = null;

  function base() { return (window.LUMOVIR_API_URL || window.location.origin || '').replace(/\/$/, ''); }

  function getToken() { return MEM_TOKEN; }
  function getUser() { return MEM_USER; }
  function setSession(token, user) {
    MEM_TOKEN = token || null;
    MEM_USER = user || null;
  }
  function clearSession() {
    MEM_TOKEN = null;
    MEM_USER = null;
  }

  function ApiError(status, detail, extra) {
    var err = new Error(detail || ('Request failed (HTTP ' + status + ')'));
    err.status = status; err.detail = detail; err.extra = extra || null;
    return err;
  }

  function parseDetail(data) {
    if (!data) return null;
    if (typeof data === 'string') {
      var trimmed = data.trim();
      if (/^<!doctype\s+html/i.test(trimmed) || /^<html[\s>]/i.test(trimmed)) {
        var preMatch = /<pre[^>]*>([\s\S]*?)<\/pre>/i.exec(trimmed);
        var cleanMsg = preMatch ? preMatch[1].replace(/<[^>]+>/g, '').trim() : '';
        if (/^Cannot\s+(GET|POST|PUT|PATCH|DELETE)\s+\/api\//i.test(cleanMsg)) {
          return 'The connected backend server does not have this endpoint yet (' + cleanMsg + '). Please redeploy the latest backend server.';
        }
        return cleanMsg || 'Server returned an unexpected HTML error page.';
      }
      return data;
    }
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
      res = await fetch(base() + path, Object.assign({ cache: 'no-store' }, opts, { headers: headers }));
    } catch (e) {
      throw new ApiError(0, 'Unable to connect to the LUMOVIR server. Please retry.');
    }
    var ct = res.headers.get('content-type') || '';
    var data = null;
    if (ct.indexOf('application/json') !== -1) { try { data = await res.json(); } catch (e) { data = null; } }
    else if (opts.expectBlob) { data = await res.blob(); }
    else { try { data = await res.text(); } catch (e) { data = null; } }

    var isAuthCall = path.indexOf('/api/v1/auth/') === 0;
    if (res.status === 401 && !isAuthCall) {
      clearSession();
      if (window.LumovirApp && window.LumovirApp.onUnauthorized) {
        window.LumovirApp.onUnauthorized(path);
      }
      throw new ApiError(401, parseDetail(data) || 'Please sign in to continue.', data);
    }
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
  function post(path, body, opts) { return request(path, Object.assign({ method: 'POST', body: body }, opts || {})); }
  function put(path, body, opts) { return request(path, Object.assign({ method: 'PUT', body: body }, opts || {})); }
  function del(path) { return request(path, { method: 'DELETE' }); }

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
    catch (e) { throw new ApiError(0, 'Unable to connect to the LUMOVIR server.'); }
    if (!res.ok) {
      var d = null; try { d = await res.json(); } catch (e) {}
      if (res.status === 401) {
        clearSession();
        if (window.LumovirApp && window.LumovirApp.onUnauthorized) window.LumovirApp.onUnauthorized(path);
      }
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
