// LUMOVIR CRM — frontend configuration
// API base URL. Default is the local FastAPI backend.
// ── How to override at deploy (Vercel) ──────────────────────────────
// Vercel serves only static files, so there is no server-side env at
// runtime. Set the URL in ONE of these ways (first match wins):
//   1. Edit the fallback below before deploying, e.g.
//      window.LUMOVIR_API_URL = 'https://lumovir-api.onrender.com';
//   2. Add a query param once, e.g. https://lumovir.vercel.app/?api=https://lumovir-api.onrender.com
//      (the value is remembered in localStorage for later visits).
//   3. In the browser console / a bookmark: localStorage.setItem('lumovir_api_url', '<url>').
// For local development leave the default http://localhost:8000.
(function () {
  var FALLBACK = window.location.origin;
  var stored = null, param = null;
  try { stored = localStorage.getItem('lumovir_api_url'); } catch (e) {}
  if (stored === 'http://localhost:8000') stored = null;
  try { param = new URLSearchParams(window.location.search).get('api'); } catch (e) {}
  if (param) { try { localStorage.setItem('lumovir_api_url', param); } catch (e) {} }
  window.LUMOVIR_API_URL = (param || stored || FALLBACK).replace(/\/$/, '');
  // Demo flag: the backend runs in demo mode (OTP codes are shown on
  // screen because no SMS/WhatsApp gateway is connected).
  window.LUMOVIR_DEMO_MODE = true;
})();
