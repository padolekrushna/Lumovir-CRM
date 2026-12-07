// LUMOVIR CRM — runtime frontend configuration
(function () {
  var isLocal = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
  var PROD_BACKEND = 'https://lumovir-backend.onrender.com';
  var FALLBACK = isLocal ? window.location.origin : PROD_BACKEND;
  var stored = null, param = null;
  try { stored = localStorage.getItem('lumovir_api_url'); } catch (e) {}
  if (stored === 'http://localhost:8000') stored = null;
  try { param = new URLSearchParams(window.location.search).get('api'); } catch (e) {}
  if (param) { try { localStorage.setItem('lumovir_api_url', param); } catch (e) {} }
  window.LUMOVIR_API_URL = (param || stored || FALLBACK).replace(/\/$/, '');
})();
