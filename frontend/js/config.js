// LUMOVIR CRM — runtime frontend configuration
(function () {
  var host = window.location.hostname || '';
  var isStaticHost = /(^|\.)(vercel\.app|netlify\.app|pages\.dev|github\.io)$/i.test(host);
  var PROD_BACKEND = 'https://lumovir-backend.onrender.com';
  var FALLBACK = (!isStaticHost && window.location.origin && /^https?:/.test(window.location.origin))
    ? window.location.origin
    : PROD_BACKEND;
  var stored = null, param = null;
  try { stored = localStorage.getItem('lumovir_api_url'); } catch (e) {}
  if (stored === 'http://localhost:8000') stored = null;

  try {
    var sp = new URLSearchParams(window.location.search);
    param = sp.get('api') || sp.get('backend');
    if (param === 'cloud' || param === 'prod') {
      param = PROD_BACKEND;
      localStorage.setItem('lumovir_api_url', PROD_BACKEND);
    } else if (param === 'local') {
      param = window.location.origin;
      localStorage.setItem('lumovir_api_url', window.location.origin);
    } else if (param === 'reset') {
      localStorage.removeItem('lumovir_api_url');
      param = null;
      stored = null;
    } else if (param && /^https?:\/\//i.test(param)) {
      localStorage.setItem('lumovir_api_url', param);
    }
  } catch (e) {}

  window.PROD_CLOUD_BACKEND = PROD_BACKEND;
  window.LUMOVIR_API_URL = (param || stored || FALLBACK).replace(/\/$/, '');

  window.setBackendTarget = function (target) {
    if (target === 'cloud' || target === 'prod') {
      localStorage.setItem('lumovir_api_url', PROD_BACKEND);
    } else if (target === 'local') {
      localStorage.setItem('lumovir_api_url', window.location.origin);
    } else {
      localStorage.removeItem('lumovir_api_url');
    }
    window.location.reload();
  };

  window.isUsingCloudBackend = function () {
    return window.LUMOVIR_API_URL.indexOf('onrender.com') !== -1;
  };
})();

