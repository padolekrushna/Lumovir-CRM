"""Auth, RBAC, complaint lifecycle, SLA, Happy Code, stock, payments,
serial uniqueness, duplicate-complaint and warranty-expiry tests."""
from datetime import date, timedelta
import pyotp
from app import models
from conftest import (staff_login, owner_token, customer_token, auth_headers,
                      make_warranty_and_complaint)


# ---------- Auth ----------
def test_health(client):
    assert client.get("/health").json()["status"] == "ok"
    assert client.get("/api/v1/health").json()["status"] == "ok"


def test_staff_login_otp_flow(client, db_session):
    tok = staff_login(client, "care@lumovir.demo")
    assert tok
    r = client.get("/api/v1/auth/me", headers=auth_headers(tok))
    assert r.json()["role"] == "customer_care"


def test_staff_login_wrong_password(client):
    r = client.post("/api/v1/auth/staff/login",
                    json={"identifier": "care@lumovir.demo", "password": "wrong"})
    assert r.status_code == 401


def test_staff_login_wrong_otp(client):
    client.post("/api/v1/auth/staff/login",
                json={"identifier": "care@lumovir.demo", "password": "Demo@1234"})
    r = client.post("/api/v1/auth/staff/verify-otp",
                    json={"identifier": "care@lumovir.demo", "otp": "000000"})
    assert r.status_code == 401


def test_owner_requires_totp(client):
    r = client.post("/api/v1/auth/staff/login",
                    json={"identifier": "owner@lumovir.demo", "password": "Demo@1234"})
    otp = r.json()["demo_otp"]
    r2 = client.post("/api/v1/auth/staff/verify-otp",
                     json={"identifier": "owner@lumovir.demo", "otp": otp})
    assert r2.status_code == 401  # no TOTP supplied


def test_owner_totp_success(client, db_session):
    owner = db_session.query(models.StaffUser).filter_by(email="owner@lumovir.demo").first()
    tok = staff_login(client, "owner@lumovir.demo", totp=pyotp.TOTP(owner.totp_secret).now())
    assert tok


def test_customer_otp_flow(client):
    tok = customer_token(client, "9876500010")
    r = client.get("/api/v1/portal/complaints", headers=auth_headers(tok))
    assert r.status_code == 200
    assert any(c["complaint_no"] == "LUM-CMP-2027-00142" for c in r.json()["items"])


def test_unauthenticated_denied(client):
    assert client.get("/api/v1/complaints").status_code == 401


# ---------- RBAC ----------
def test_centre_a_cannot_read_centre_b_complaint(client, db_session):
    no, cid, _ = make_warranty_and_complaint(client, db_session)  # Ahilyanagar (414001)
    pune = staff_login(client, "centre.pune@lumovir.demo")
    r = client.get(f"/api/v1/complaints/{cid}", headers=auth_headers(pune))
    assert r.status_code == 403


def test_centre_cannot_approve_payment_or_replacement(client, db_session):
    owner = owner_token(client, db_session)
    centre = staff_login(client, "centre.ahilyanagar@lumovir.demo")
    # seeded closed complaint has a pending payment
    pay = db_session.query(models.Payment).filter_by(status="pending").first()
    assert pay is not None
    r = client.post(f"/api/v1/payments/{pay.id}/approve", headers=auth_headers(centre))
    assert r.status_code == 403
    # centre cannot approve replacement either (endpoint is owner-only)
    r = client.post("/api/v1/replacements/999/approve", headers=auth_headers(centre))
    assert r.status_code == 403


def test_centre_cannot_delete_technician(client, db_session):
    centre = staff_login(client, "centre.ahilyanagar@lumovir.demo")
    tech = db_session.query(models.StaffUser).filter_by(email="tech.suresh@lumovir.demo").first()
    # No DELETE endpoint for technicians exists at all; a DELETE on the
    # technicians collection must not succeed.
    r = client.request("DELETE", f"/api/v1/centre/technicians/{tech.id}",
                       headers=auth_headers(centre))
    assert r.status_code in (404, 405)


def test_customer_cannot_see_admin_endpoints(client):
    tok = customer_token(client, "9876500010")
    assert client.get("/api/v1/activity-log", headers=auth_headers(tok)).status_code == 403
    assert client.get("/api/v1/payments", headers=auth_headers(tok)).status_code == 403


def test_centre_cannot_export_reports(client, db_session):
    centre = staff_login(client, "centre.ahilyanagar@lumovir.demo")
    r = client.get("/api/v1/reports/complaints?format=xlsx", headers=auth_headers(centre))
    assert r.status_code == 403


# ---------- Complaint lifecycle ----------
def test_complaint_lifecycle_end_to_end(client, db_session):
    no, cid, serial = make_warranty_and_complaint(client, db_session)
    owner = owner_token(client, db_session)
    centre = staff_login(client, "centre.ahilyanagar@lumovir.demo")
    tech = staff_login(client, "tech.suresh@lumovir.demo")
    # assign technician (centre)
    tech_user = db_session.query(models.StaffUser).filter_by(email="tech.suresh@lumovir.demo").first()
    r = client.post(f"/api/v1/centre/complaints/{cid}/assign-technician",
                    json={"technician_id": tech_user.id}, headers=auth_headers(centre))
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "technician_assigned"
    # service report (technician) -> service_completed + happy code generated
    r = client.post(f"/api/v1/technician/jobs/{cid}/service-report",
                    json={"problem_found": "Faulty capacitor", "work_done": "Capacitor replaced",
                          "remarks": "OK"}, headers=auth_headers(tech))
    assert r.status_code == 200, r.text
    assert r.json()["complaint"]["status"] == "service_completed"
    # happy code must NOT be in the technician response (attempts/blocked
    # metadata fields are fine; the code itself and its hash must not appear)
    assert '"happy_code":' not in r.text
    assert "happy_code_hash" not in r.text
    # portal shows the code (demo-labelled)
    cust = customer_token(client, "9876500010")
    r = client.get(f"/api/v1/portal/happy-code/{cid}", headers=auth_headers(cust))
    assert r.status_code == 200, r.text
    code = r.json()["happy_code"]
    # verify via technician -> closed + payment pending (local = 180)
    r = client.post(f"/api/v1/technician/jobs/{cid}/happy-code",
                    json={"code": code}, headers=auth_headers(tech))
    assert r.status_code == 200, r.text
    assert r.json()["complaint"]["status"] == "closed"
    assert r.json()["payment"]["amount"] == 180
    assert r.json()["payment"]["status"] == "pending"
    # owner approves then marks paid
    pay_id = r.json()["payment"]["id"]
    r = client.post(f"/api/v1/payments/{pay_id}/approve", headers=auth_headers(owner))
    assert r.status_code == 200
    r = client.post(f"/api/v1/payments/{pay_id}/mark-paid",
                    json={"mode": "UPI", "reference_id": "OWNER-ENTERED-REF-1"},
                    headers=auth_headers(owner))
    assert r.status_code == 200
    assert r.json()["status"] == "paid"


def test_duplicate_complaint_blocked_409(client, db_session):
    no, cid, serial = make_warranty_and_complaint(client, db_session)
    r = client.post("/api/v1/public/complaint/register", json={
        "serial": serial, "mobile": "9876500010", "problem_text": "Fan not working",
        "pin_code": "414001"})
    assert r.status_code == 409
    assert r.json()["detail"]["existing_complaint_no"] == no


def test_warranty_expiry_blocks_complaint(client, db_session):
    owner = owner_token(client, db_session)
    model = db_session.query(models.Model).filter_by(code="BCF").first()
    r = client.post("/api/v1/serials/generate",
                    json={"model_id": model.id, "series": "PR", "quantity": 1, "mfg_date": "2026-11-16"},
                    headers=auth_headers(owner))
    serial = r.json()["serials"][0]
    dealer = db_session.query(models.Dealer).filter_by(name="Patil Electronics").first()
    # purchase 2020 -> expired 2022
    r = client.post("/api/v1/public/warranty/register", json={
        "serial": serial, "customer_name": "Old Customer", "mobile": "9876500099",
        "city": "Ahilyanagar", "district": "Ahilyanagar", "pin_code": "414001",
        "dealer_id": dealer.id, "purchase_date": "2020-01-01",
        "photo_product_url": "demo/p.jpg", "photo_serial_url": "demo/s.jpg",
        "photo_card_url": "demo/c.jpg"})
    assert r.status_code == 200, r.text
    r = client.post("/api/v1/public/complaint/register", json={
        "serial": serial, "mobile": "9876500099", "problem_text": "Dead", "pin_code": "414001"})
    assert r.status_code == 409
    assert "expired" in str(r.json()).lower()


def test_sla_math(client, db_session):
    # local PIN 414001 -> 72h
    no, cid, _ = make_warranty_and_complaint(client, db_session, pin="414001")
    c = db_session.query(models.Complaint).filter_by(id=cid).first()
    assert c.sla_hours == 72
    assert (c.sla_deadline - c.created_at).total_seconds() == 72 * 3600
    # outside PIN 411002 -> 96h (different mobile to avoid duplicate-customer confusion)
    no2, cid2, _ = make_warranty_and_complaint(client, db_session, mobile="9876500020", pin="411002")
    c2 = db_session.query(models.Complaint).filter_by(id=cid2).first()
    assert c2.sla_hours == 96
    assert c2.distance_band == "outside"


def test_unmapped_pin_unassigned(client, db_session):
    no, cid, _ = make_warranty_and_complaint(client, db_session, mobile="9876500030", pin="413001")
    c = db_session.query(models.Complaint).filter_by(id=cid).first()
    assert c.centre_id is None
    assert c.status == "registered"
    owner = owner_token(client, db_session)
    r = client.get("/api/v1/complaints/unassigned", headers=auth_headers(owner))
    assert any(x["complaint_no"] == no for x in r.json()["items"])


# ---------- Happy Code ----------
def _to_service_completed(client, db_session):
    no, cid, _ = make_warranty_and_complaint(client, db_session)
    centre = staff_login(client, "centre.ahilyanagar@lumovir.demo")
    tech = staff_login(client, "tech.suresh@lumovir.demo")
    tech_user = db_session.query(models.StaffUser).filter_by(email="tech.suresh@lumovir.demo").first()
    client.post(f"/api/v1/centre/complaints/{cid}/assign-technician",
                json={"technician_id": tech_user.id}, headers=auth_headers(centre))
    client.post(f"/api/v1/technician/jobs/{cid}/service-report",
                json={"problem_found": "x", "work_done": "y"}, headers=auth_headers(tech))
    return cid, tech


def test_happy_code_lockout_and_owner_override(client, db_session):
    cid, tech = _to_service_completed(client, db_session)
    for i in range(3):
        r = client.post(f"/api/v1/technician/jobs/{cid}/happy-code",
                        json={"code": "000000"}, headers=auth_headers(tech))
        assert r.status_code == 400, r.text
    c = db_session.query(models.Complaint).filter_by(id=cid).first()
    assert c.happy_code_blocked_until is not None
    # owner override closes it (reason compulsory)
    owner = owner_token(client, db_session)
    r = client.post(f"/api/v1/complaints/{cid}/happy-code/override",
                    json={"reason": "Customer unreachable, verified by phone"},
                    headers=auth_headers(owner))
    assert r.status_code == 200, r.text
    assert r.json()["complaint"]["status"] == "closed"


def test_happy_code_reset_clears_lockout(client, db_session):
    cid, tech = _to_service_completed(client, db_session)
    for _ in range(3):
        client.post(f"/api/v1/technician/jobs/{cid}/happy-code",
                    json={"code": "000000"}, headers=auth_headers(tech))
    owner = owner_token(client, db_session)
    r = client.post(f"/api/v1/complaints/{cid}/happy-code/reset", headers=auth_headers(owner))
    assert r.status_code == 200
    cust = customer_token(client, "9876500010")
    r = client.get(f"/api/v1/portal/happy-code/{cid}", headers=auth_headers(cust))
    code = r.json()["happy_code"]
    r = client.post(f"/api/v1/technician/jobs/{cid}/happy-code",
                    json={"code": code}, headers=auth_headers(tech))
    assert r.status_code == 200
    assert r.json()["complaint"]["status"] == "closed"


def test_alternate_mobile_flow(client, db_session):
    cid, tech = _to_service_completed(client, db_session)
    r = client.post(f"/api/v1/technician/jobs/{cid}/alternate-mobile",
                    json={"alternate_mobile": "9876500099"}, headers=auth_headers(tech))
    assert r.status_code == 200, r.text
    assert r.json()["alternate_mobile"] == "9876500099"
    c = db_session.query(models.Complaint).filter_by(id=cid).first()
    cust = db_session.query(models.Customer).filter_by(id=c.customer_id).first()
    assert cust.mobile == "9876500010"  # original unchanged


# ---------- Stock ----------
def test_stock_flow(client, db_session):
    owner = owner_token(client, db_session)
    centre = staff_login(client, "centre.ahilyanagar@lumovir.demo")
    part = db_session.query(models.Part).filter_by(code="CAP-25").first()
    centre_obj = db_session.query(models.Centre).filter_by(city="Ahilyanagar").first()
    wh_before = db_session.query(models.WarehouseStock).filter_by(part_id=part.id).first().good_qty
    cs_before = db_session.query(models.CentreStock).filter_by(
        centre_id=centre_obj.id, part_id=part.id).first().good_qty
    # request -> approve -> dispatch -> receipt
    r = client.post("/api/v1/centre/stock/request",
                    json={"part_id": part.id, "qty": 5}, headers=auth_headers(centre))
    assert r.status_code == 200, r.text
    rid = r.json()["id"]
    r = client.post(f"/api/v1/stock/requests/{rid}/approve", headers=auth_headers(owner))
    assert r.status_code == 200, r.text
    assert r.json()["challan"]["challan_no"].startswith("LUM-CH-")
    r = client.post(f"/api/v1/stock/requests/{rid}/dispatch", headers=auth_headers(owner))
    assert r.status_code == 200
    wh_after = db_session.query(models.WarehouseStock).filter_by(part_id=part.id).first().good_qty
    assert wh_after == wh_before - 5
    r = client.post(f"/api/v1/stock/requests/{rid}/confirm-receipt",
                    json={"received_qty": 5}, headers=auth_headers(centre))
    assert r.status_code == 200, r.text
    cs_after = db_session.query(models.CentreStock).filter_by(
        centre_id=centre_obj.id, part_id=part.id).first().good_qty
    assert cs_after == cs_before + 5
    # usage on a job reduces centre stock
    no, cid, _ = make_warranty_and_complaint(client, db_session, mobile="9876500040")
    r = client.post(f"/api/v1/centre/complaints/{cid}/use-parts",
                    json={"part_id": part.id, "qty": 2}, headers=auth_headers(centre))
    assert r.status_code == 200, r.text
    cs_used = db_session.query(models.CentreStock).filter_by(
        centre_id=centre_obj.id, part_id=part.id).first().good_qty
    assert cs_used == cs_after - 2
    # insufficient stock -> 400
    r = client.post(f"/api/v1/centre/complaints/{cid}/use-parts",
                    json={"part_id": part.id, "qty": 99999}, headers=auth_headers(centre))
    assert r.status_code == 400
    # return: centre stock down, warehouse up after confirm
    r = client.post("/api/v1/centre/stock/return",
                    json={"part_id": part.id, "qty_good": 1, "qty_defective": 0},
                    headers=auth_headers(centre))
    assert r.status_code == 200, r.text
    challan_id = r.json()["id"]
    r = client.post(f"/api/v1/stock/challans/{challan_id}/confirm", headers=auth_headers(owner))
    assert r.status_code == 200
    wh_final = db_session.query(models.WarehouseStock).filter_by(part_id=part.id).first().good_qty
    assert wh_final == wh_after + 1


# ---------- Payments ----------
def test_payment_rules_no_second_on_reopen(client, db_session):
    no, cid, _ = make_warranty_and_complaint(client, db_session)
    centre = staff_login(client, "centre.ahilyanagar@lumovir.demo")
    tech = staff_login(client, "tech.suresh@lumovir.demo")
    tech_user = db_session.query(models.StaffUser).filter_by(email="tech.suresh@lumovir.demo").first()
    client.post(f"/api/v1/centre/complaints/{cid}/assign-technician",
                json={"technician_id": tech_user.id}, headers=auth_headers(centre))
    client.post(f"/api/v1/technician/jobs/{cid}/service-report",
                json={"problem_found": "x", "work_done": "y"}, headers=auth_headers(tech))
    cust = customer_token(client, "9876500010")
    code = client.get(f"/api/v1/portal/happy-code/{cid}", headers=auth_headers(cust)).json()["happy_code"]
    r = client.post(f"/api/v1/technician/jobs/{cid}/happy-code",
                    json={"code": code}, headers=auth_headers(tech))
    assert r.json()["payment"]["amount"] == 180
    # reopen + service again -> NO second payment
    owner = owner_token(client, db_session)
    r = client.post(f"/api/v1/complaints/{cid}/reopen",
                    json={"reason": "Issue recurred"}, headers=auth_headers(owner))
    assert r.status_code == 200
    client.post(f"/api/v1/technician/jobs/{cid}/service-report",
                json={"problem_found": "x2", "work_done": "y2"}, headers=auth_headers(tech))
    code = client.get(f"/api/v1/portal/happy-code/{cid}", headers=auth_headers(cust)).json()["happy_code"]
    r = client.post(f"/api/v1/technician/jobs/{cid}/happy-code",
                    json={"code": code}, headers=auth_headers(tech))
    assert r.status_code == 200
    assert db_session.query(models.Payment).filter_by(complaint_id=cid).count() == 1


def test_payment_rates_outside_300(client, db_session):
    no, cid, _ = make_warranty_and_complaint(client, db_session, mobile="9876500050", pin="411002")
    centre_pune = staff_login(client, "centre.pune@lumovir.demo")
    # assign a Pune technician first (create one via owner)
    owner = owner_token(client, db_session)
    pune_centre = db_session.query(models.Centre).filter_by(city="Pune").first()
    r = client.post("/api/v1/users", json={
        "name": "Pune Tech", "email": "tech.pune@lumovir.demo", "mobile": "9876500051",
        "password": "Demo@1234", "role": "technician", "centre_id": pune_centre.id},
        headers=auth_headers(owner))
    assert r.status_code == 200, r.text
    tech_tok = staff_login(client, "tech.pune@lumovir.demo")
    r = client.post(f"/api/v1/centre/complaints/{cid}/assign-technician",
                    json={"technician_id": r.json()["id"]}, headers=auth_headers(centre_pune))
    assert r.status_code == 200, r.text
    r = client.post(f"/api/v1/technician/jobs/{cid}/service-report",
                    json={"problem_found": "x", "work_done": "y"}, headers=auth_headers(tech_tok))
    assert r.status_code == 200, r.text
    cust = customer_token(client, "9876500050")
    code = client.get(f"/api/v1/portal/happy-code/{cid}", headers=auth_headers(cust)).json()["happy_code"]
    r = client.post(f"/api/v1/technician/jobs/{cid}/happy-code",
                    json={"code": code}, headers=auth_headers(tech_tok))
    assert r.status_code == 200, r.text
    assert r.json()["payment"]["amount"] == 300  # outside band


# ---------- Serials / misc ----------
def test_serial_uniqueness_and_format(client, db_session):
    owner = owner_token(client, db_session)
    model = db_session.query(models.Model).filter_by(code="BCF").first()
    r = client.post("/api/v1/serials/generate",
                    json={"model_id": model.id, "series": "PR", "quantity": 3, "mfg_date": "2026-11-16"},
                    headers=auth_headers(owner))
    assert r.status_code == 200
    serials = r.json()["serials"]
    assert len(set(serials)) == 3
    assert all(s.startswith("LUM-PR-BCF-261116-") for s in serials)
    # sequence never restarts: next batch continues
    r2 = client.post("/api/v1/serials/generate",
                     json={"model_id": model.id, "series": "PR", "quantity": 1, "mfg_date": "2026-11-16"},
                     headers=auth_headers(owner))
    assert r2.json()["serials"][0] not in serials


def test_serial_cancel_blocked_with_warranty(client, db_session):
    owner = owner_token(client, db_session)
    r = client.post("/api/v1/serials/LUM-PR-BCF-261116-0001/cancel",
                    json={"reason": "test"}, headers=auth_headers(owner))
    assert r.status_code == 409


def test_worked_example_seed(client, db_session):
    c = db_session.query(models.Complaint).filter_by(complaint_no="LUM-CMP-2027-00142").first()
    assert c is not None and c.status == "closed"
    pay = db_session.query(models.Payment).filter_by(complaint_id=c.id).first()
    assert pay and pay.amount == 180 and pay.status == "pending"
    fb = db_session.query(models.Feedback).filter_by(complaint_id=c.id).first()
    assert fb and fb.stars == 5


def test_owner_dashboard_counters(client, db_session):
    owner = owner_token(client, db_session)
    r = client.get("/api/v1/dashboard/owner", headers=auth_headers(owner))
    assert r.status_code == 200, r.text
    for key in ("todays_warranty_registrations", "new_complaints", "pending_complaints",
                "closed_complaints", "district_wise_complaints", "centre_performance",
                "replacement_requests", "warehouse_stock", "centre_stock", "centre_payments",
                "customer_feedback", "failed_notifications", "unassigned_complaints"):
        assert key in r.json(), f"missing counter {key}"


def test_reports_and_rating(client, db_session):
    owner = owner_token(client, db_session)
    centre_obj = db_session.query(models.Centre).filter_by(city="Ahilyanagar").first()
    r = client.get("/api/v1/reports/complaints?format=json", headers=auth_headers(owner))
    assert r.status_code == 200
    r = client.get("/api/v1/reports/complaints?format=xlsx", headers=auth_headers(owner))
    assert r.status_code == 200
    r = client.get(f"/api/v1/reports/centre-rating?centre_id={centre_obj.id}&month=2026-11",
                   headers=auth_headers(owner))
    assert r.status_code == 200
    assert r.json()["grade"] in ("A", "B", "C")
    assert 0 <= r.json()["score"] <= 100


def test_certificate_pdf(client, db_session):
    r = client.get("/api/v1/public/warranty/certificate/LUM-PR-BCF-261116-0001.pdf")
    assert r.status_code == 200
    assert r.headers["content-type"] == "application/pdf"
    assert r.content[:4] == b"%PDF"


def test_replacement_flow_owner_only(client, db_session):
    owner = owner_token(client, db_session)
    centre = staff_login(client, "centre.ahilyanagar@lumovir.demo")
    no, cid, serial = make_warranty_and_complaint(client, db_session, mobile="9876500060")
    r = client.post("/api/v1/centre/replacements",
                    json={"complaint_id": cid, "old_serial_no": serial, "reason": "Motor burnt",
                          "inspection": "Burnt smell"}, headers=auth_headers(centre))
    assert r.status_code == 200, r.text
    rid = r.json()["id"]
    # centre cannot approve its own replacement
    r = client.post(f"/api/v1/replacements/{rid}/approve", headers=auth_headers(centre))
    assert r.status_code == 403
    r = client.post(f"/api/v1/replacements/{rid}/approve", headers=auth_headers(owner))
    assert r.status_code == 200, r.text
    assert r.json()["new_serial_no"].startswith("LUM-PR-BCF-")
    assert r.json()["replacement"]["status"] == "issued"


def test_sla_check_endpoint(client, db_session):
    owner = owner_token(client, db_session)
    r = client.post("/api/v1/admin/sla-check", headers=auth_headers(owner))
    assert r.status_code == 200
    assert "overdue_alerts_created" in r.json()
