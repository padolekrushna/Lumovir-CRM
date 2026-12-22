# LUMOVIR — Warranty & Service Management CRM

Full working application for LUMOVIR (ceiling fans + home appliances, India), built from the
28-section SRD v1.0. **Frontend:** plain HTML/CSS/JavaScript (Vercel). **Backend:** FastAPI +
Python (Render). **Database:** Supabase Postgres. No real WhatsApp/SMS sending anywhere
(notifications are logged in-app only, labelled "Demo — not connected"). No real payment
gateway — payments are manual records (Pending → Approved → Paid).

> **Status (26 Nov 2026):** built and verified end-to-end against real PostgreSQL 16
> (local) — 32/32 pytest tests + 38/38 live API checks, and the frontend owner dashboard
> rendered against the live backend with zero JS errors. **Not yet deployed** — ram has not
> supplied Supabase credentials, so nothing has run against a live Supabase project or on
> Vercel/Render yet. See "What still needs ram" below.

## Layout

```
lumovir-crm/
├── frontend/            # Vercel static site (index.html + css/ + js/ + vercel.json)
│   └── js/config.js     # API base URL — set with ?api=<backend-url> or edit the fallback
├── backend/             # FastAPI app (app/) + tests/ + render.yaml + Dockerfile
├── supabase/
│   ├── schema.sql       # 33 tables — run FIRST in the Supabase SQL editor
│   ├── seed.sql         # Demo data + worked example — run SECOND, once
│   └── storage.sql      # Bucket lumovir-uploads + policies — run THIRD
├── .env.example         # Copy to .env, fill in your own values (never commit a real .env)
└── README.md            # This file
```

## Quick start (local)

```bash
# 1. Database — needs PostgreSQL 16 (or a Supabase project)
createdb lumovir_test
psql -d lumovir_test -f supabase/schema.sql
psql -d lumovir_test -f supabase/seed.sql

# 2. Backend
cd backend
python -m venv .venv && .venv/bin/pip install -r requirements.txt
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/lumovir_test \
  DEMO_MODE=true JWT_SECRET=demo-secret-local-only \
  .venv/bin/uvicorn app.main:app --port 8000
# API docs: http://localhost:8000/docs

# 3. Frontend (any static server)
cd ../frontend && python3 -m http.server 3000
# Open http://localhost:3000/?api=http://localhost:8000
```

## Deploy

1. **Supabase:** create a project, then run `supabase/schema.sql`, `supabase/seed.sql`,
   `supabase/storage.sql` in that order in the SQL editor (Dashboard → SQL Editor).
   Copy the project URL + anon/service keys and the Postgres connection string.
2. **Render:** create a Web Service from `backend/` (or use `backend/render.yaml` —
   Blueprint). Set env vars from `.env.example` (`DATABASE_URL` = Supabase connection
   string, `JWT_SECRET` = long random secret, `DEMO_MODE=true`, `FRONTEND_URL` = Vercel URL).
3. **Vercel:** import `frontend/` as a static project. After deploy, open the site once as
   `https://<your-app>.vercel.app/?api=https://<your-render-service>.onrender.com`
   — the URL is remembered in localStorage for later visits. (Or edit the fallback in
   `frontend/js/config.js` before deploying.)

## Demo credentials (DEMO ONLY — change before production)

| Role | Login | Password / code |
|---|---|---|
| Owner | `owner@lumovir.demo` | `Demo@1234` + OTP (shown on screen) + TOTP (seeded secret `JBSWY3DPEHPK3PXP`) |
| Centre Admin — Ahilyanagar | `centre.ahilyanagar@lumovir.demo` | `Demo@1234` + OTP |
| Centre Admin — Pune | `centre.pune@lumovir.demo` | `Demo@1234` + OTP |
| Technician — Suresh Jadhav | `tech.suresh@lumovir.demo` | `Demo@1234` + OTP |
| Customer Care | `care@lumovir.demo` | `Demo@1234` + OTP |
| Customer portal | mobile `9876500010` | OTP shown on screen (no SMS gateway) |

Dealer has **no login** (record only) — enforced.

## Worked example (seeded — try it end to end)

Ramesh Patil, mobile `9876500010`, Ahilyanagar, PIN `414001`. Product: LUMOVIR PRIME Ceiling
Fan, serial `LUM-PR-BCF-261116-0001` (batch B-1042, mfg 16 Nov 2026), dealer Patil Electronics.
Warranty 20 Nov 2026 → 19 Nov 2028. Complaint `LUM-CMP-2027-00142` ("Fan not working",
capacitor replaced, Happy Code verified, closed), ₹180 payment Pending, 5-star feedback.
PIN `413001` is deliberately unmapped — register a warranty/complaint with it to see the
Owner "Unassigned" flow.

## Business rules (enforced in the backend)

- Serials: unique, one active warranty per serial; one open complaint per serial (409 on
  duplicate); cancelled serials cannot take complaints.
- Warranty: fans 2y, mixer motor 5y / electrical 2y, induction 1y, rod/iron 2y from purchase.
- PIN mapping decides the service centre; unmapped PIN → Owner "Unassigned" queue.
- SLA: local 72h, outside/far 96h from registration; SLA timer does **not** reset on reopen.
- Happy Code: 6 digits, issued only after the service report; max 3 wrong attempts, then
  blocked (owner override with a compulsory reason).
- Payments: one per complaint, auto-created on closure — Pending → Approved → Paid;
  amount local ₹180 / outside+far ₹300; centre cannot approve or mark paid.
- Centre rating (monthly): Feedback 40% / Resolution 25% / Pending 20% / Returns 15%;
  grades A 90–100 / B 75–89 / C <75.
- RBAC: owner sees all; centre admin/technician only their own centre (unassigned records
  are owner-only); customer care has its own desk; portal customers see only their own
  complaints. Cross-centre reads are denied (403).

## What was verified (26 Nov 2026, local PostgreSQL 16)

- `supabase/schema.sql` + `seed.sql` apply cleanly (33 tables; seed: 11 sample complaints
  covering 8 statuses, one alert of each of the 7 types).
- pytest: **32 passed, 0 failed** (SQLite; auth, RBAC denials, complaint lifecycle, SLA,
  Happy Code lockout, stock movements, payment rules, serial uniqueness, duplicate block).
- Live API e2e (38 checks, all pass): owner login OTP+TOTP → dashboard 13 counters →
  serial batch → warranty → complaint auto-assigned to centre (PIN 414001) → SLA 72h →
  unmapped-PIN unassigned flow → cross-centre read 403 → centre assigns technician →
  service report with part (centre stock reduced) → portal OTP → Happy Code shown →
  wrong code rejected → correct code closes → ₹180 payment Pending → approve → mark paid
  with reference → statement PDF → 5-star feedback → reopen (no second payment) →
  centre cannot approve payment / read activity log (403).
- Frontend↔backend: all 86 frontend API calls mapped to real backend routes (122 routes);
  owner dashboard rendered in jsdom against the live backend — 13 stat cards with real
  values, centre rating + alerts panels, **zero JS errors**.

## Known limitations (honest list)

- **No live Supabase/Vercel/Render run yet** — needs ram's Supabase project + keys.
- Happy Code plain code lives in backend process memory only (hash is in the DB); a server
  restart loses the displayable code (verification still works via the hash). Customer OTPs
  are in-memory too. For production, move both to the database.
- `seed.sql` is only partly idempotent: run it once in a fresh project. Rows without a
  unique key (events, notifications, alerts, activity log) would duplicate on a second run.
- `storage.sql` needs Supabase's `storage` schema — it will not run on plain Postgres.
- Sample payments in seed data are labelled "Demo sample — no real payment"; never present
  them as real transactions.
- Schema uses TIMESTAMPTZ; the app normalises naive datetimes at comparison sites
  (`as_naive()` in `backend/app/utils.py`) — keep that pattern if you add datetime logic.
- All demo passwords are `Demo@1234` (bcrypt hash in `seed.sql`). Change before production....

## Exclusions (deliberately NOT built — per SRD)

Product catalogue, FAQ, IVR, GST invoice, paid-service module, out-of-warranty charges,
warranty expiry reminders, visit tracking/scheduling, complaint priority, technician rating,
combined payment statement, "Repairable" stock status.
