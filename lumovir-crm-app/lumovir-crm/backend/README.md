# LUMOVIR CRM — Backend (FastAPI)

## Run locally
```bash
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env   # fill JWT_SECRET, DATABASE_URL (Supabase pooler), FRONTEND_URL
uvicorn app.main:app --reload
```
API: http://localhost:8000 — health at `GET /health` and `GET /api/v1/health`.
Docs: http://localhost:8000/docs

## Database
`DATABASE_URL` env; default local SQLite `./lumovir_test.db` (tests only).
In production set `DATABASE_URL` to the Supabase Postgres pooler URL.
Models in `app/models.py` mirror `supabase/schema.sql` table/column names
exactly, using generic types (JSON not JSONB, String not enums) so the same
code runs on Postgres and SQLite.

On startup the app creates tables (`Base.metadata.create_all`) and, when
`DEMO_MODE=true` and `SEED_DEMO=true` and no staff users exist, seeds the
demo data from `app/seed.py` (products, models, centres, PIN mappings,
dealers, parts, demo staff, worked example LUM-CMP-2027-00142). The owner
TOTP secret is printed once at seed time — add it to an authenticator app.

## Demo credentials (all password `Demo@1234`)
| Role | Login |
|---|---|
| Owner (+TOTP 2FA) | owner@lumovir.demo |
| Centre Admin — Ahilyanagar | centre.ahilyanagar@lumovir.demo |
| Centre Admin — Pune | centre.pune@lumovir.demo |
| Technician — Suresh Jadhav | tech.suresh@lumovir.demo |
| Customer Care | care@lumovir.demo |
| Customer portal | mobile 9876500010 + demo OTP shown on screen |

Staff login is two-step: `POST /api/v1/auth/staff/login` returns a 6-digit
OTP (in demo mode only, labelled "Demo — no SMS sent"); then
`POST /api/v1/auth/staff/verify-otp` with the OTP (+ `totp_code` for owner)
returns a JWT (HS256, 8h). OTPs are stored hashed, 10-min expiry.
**Never return OTPs when `DEMO_MODE=false`.**

## Notifications / payments
No real WhatsApp/SMS anywhere: `app/services/notifications.py` has a
provider interface with a `DemoProvider` that only logs to the
`notifications` table with status `demo_not_connected`. No real payment
gateway; payment `reference_id` is owner-entered, never invented.

## Tests
```bash
python -m pytest tests/ -v
```
Fresh SQLite DB per test (tmp_path), seeded with demo data. Covers auth +
OTP + owner TOTP, RBAC denials, complaint lifecycle, SLA 72/96, Happy Code
lockout + override + reset, stock request→approve→dispatch→receipt→usage→
return, payment rules (one per complaint, no second on reopen, 180/300),
serial uniqueness, duplicate-complaint 409, warranty-expiry block,
replacement flow, reports/rating, certificate PDF.

## Render deploy
`render.yaml` defines the web service: `pip install -r requirements.txt`,
start `uvicorn app.main:app --host 0.0.0.0 --port $PORT`. Set env vars
`DATABASE_URL`, `JWT_SECRET`, `FRONTEND_URL`, `DEMO_MODE=false` in Render.
A `Dockerfile` is included as an alternative.
