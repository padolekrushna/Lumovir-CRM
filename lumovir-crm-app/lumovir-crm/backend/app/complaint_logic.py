"""Shared complaint business logic used by public / care / centre /
technician / owner routers so rules are enforced identically everywhere."""
from datetime import date, datetime
from fastapi import HTTPException
from sqlalchemy.orm import Session
from . import models
from .services import sla as sla_svc, happy_code as hc
from .services.notifications import notify_customer
from .services.payments import create_payment_on_closure
from .utils import next_complaint_no, log_activity

OPEN_STATUSES = ["registered", "centre_assigned", "technician_assigned",
                 "in_progress", "service_completed", "reopened"]


def find_serial_or_404(db, serial_no):
    serial = db.query(models.Serial).filter_by(serial_no=serial_no).first()
    if not serial:
        raise HTTPException(404, f"Serial {serial_no} not found")
    return serial


def register_complaint(db: Session, *, serial_no, customer_name, mobile,
                       house=None, area=None, city=None, district=None,
                       state=None, pin_code=None, problem_id=None,
                       problem_text=None, created_via="website", actor_name="Customer"):
    """Checks in order: serial -> warranty active -> duplicate open -> create."""
    serial = find_serial_or_404(db, serial_no)
    if serial.status == "cancelled":
        raise HTTPException(409, "Serial is cancelled")
    warranty = db.query(models.Warranty).filter_by(serial_id=serial.id).first()
    if not warranty:
        raise HTTPException(409, "No warranty registered for this serial")
    if warranty.status != "active" or warranty.expiry_date < date.today():
        raise HTTPException(409, "Warranty has expired — no new complaint can be registered")
    existing = db.query(models.Complaint).filter(
        models.Complaint.serial_id == serial.id,
        models.Complaint.status.in_(OPEN_STATUSES)).first()
    if existing:
        raise HTTPException(409, {
            "detail": "An open complaint already exists for this serial",
            "code": "DUPLICATE_COMPLAINT",
            "existing_complaint_no": existing.complaint_no,
            "existing_status": existing.status})
    customer = db.query(models.Customer).filter_by(mobile=mobile).first()
    if not customer:
        customer = models.Customer(name=customer_name or "Customer", mobile=mobile,
                                   house=house, area=area, city=city, district=district,
                                   state=state, pin_code=pin_code)
        db.add(customer)
        db.flush()
    centre_id, band = None, "local"
    # PIN may come from the request or from the customer's stored address
    # (a returning customer does not retype it). The mapping lookup must use
    # the effective PIN, otherwise a valid mapped PIN silently becomes "unassigned".
    effective_pin = pin_code or customer.pin_code
    if effective_pin:
        mapping = db.query(models.PinMapping).filter_by(pin_code=effective_pin, active=True).first()
        if mapping:
            centre_id, band = mapping.centre_id, mapping.distance_band
    now = datetime.utcnow()
    hours = sla_svc.sla_hours_for_band(band)
    complaint = models.Complaint(
        complaint_no=next_complaint_no(db), serial_id=serial.id, warranty_id=warranty.id,
        customer_id=customer.id, centre_id=centre_id, problem_id=problem_id,
        problem_text=problem_text, status="centre_assigned" if centre_id else "registered",
        sla_deadline=now + __import__("datetime").timedelta(hours=hours), sla_hours=hours,
        distance_band=band, house=house or customer.house, area=area or customer.area,
        city=city or customer.city, district=district or customer.district,
        state=state or customer.state, pin_code=pin_code or customer.pin_code,
        created_at=now, created_via=created_via)
    db.add(complaint)
    db.flush()
    db.add(models.ComplaintEvent(complaint_id=complaint.id, step="Registered",
                                 note="Complaint registered", actor_name=actor_name))
    if centre_id:
        db.add(models.ComplaintEvent(complaint_id=complaint.id, step="Centre Assigned",
                                     note="Centre auto-assigned from PIN mapping", actor_name="System"))
    else:
        db.add(models.Alert(type="unassigned", title=f"Unassigned complaint {complaint.complaint_no}",
                            related_type="complaint", related_id=complaint.id))
    db.commit()
    notify_customer(db, complaint, "Registered",
                    f"Your complaint {complaint.complaint_no} is registered with LUMOVIR.")
    log_activity(db, actor_name, "customer" if created_via == "website" else "staff",
                 f"Complaint {complaint.complaint_no} registered",
                 related_type="complaint", related_id=complaint.id)
    return complaint


def submit_service_report(db: Session, complaint, *, problem_found, work_done,
                          remarks=None, completion_datetime=None, entered_by="", entered_by_role="",
                          parts=None):
    """Compulsory before completion. Sets service_completed + generates Happy Code."""
    if complaint.status in ("closed", "cancelled"):
        raise HTTPException(409, "Complaint is already closed/cancelled")
    existing = db.query(models.ServiceReport).filter_by(complaint_id=complaint.id).first()
    if existing:
        existing.problem_found = problem_found
        existing.work_done = work_done
        existing.remarks = remarks
        existing.completion_datetime = completion_datetime or datetime.utcnow()
        existing.entered_by = entered_by
        existing.entered_by_role = entered_by_role
    else:
        db.add(models.ServiceReport(
            complaint_id=complaint.id, problem_found=problem_found, work_done=work_done,
            remarks=remarks, completion_datetime=completion_datetime or datetime.utcnow(),
            entered_by=entered_by, entered_by_role=entered_by_role))
    # Parts usage (optional) — auto-reduce centre Good stock
    if parts:
        from .services.stock_logic import use_part_on_job
        for item in parts:
            use_part_on_job(db, complaint, item.get("part_id"), item.get("qty", 1), entered_by)
    complaint.status = "service_completed"
    db.add(models.ComplaintEvent(complaint_id=complaint.id, step="Service Completed",
                                 note=work_done or "", actor_name=entered_by))
    db.commit()
    code = hc.generate_for(complaint, db)
    notify_customer(db, complaint, "Service Completed",
                    f"Service completed for {complaint.complaint_no}. Your Happy Code has been sent to your mobile.")
    log_activity(db, entered_by, entered_by_role, f"Service report submitted for {complaint.complaint_no}",
                 related_type="complaint", related_id=complaint.id)
    return complaint, code


def verify_happy_code_and_close(db: Session, complaint, code: str, actor_name, actor_role):
    """Shared verify: wrong attempts -> lockout + alert; correct -> closed + payment."""
    ok, msg = hc.verify(complaint, code)
    db.commit()
    if not ok:
        if complaint.happy_code_attempts >= 3 and complaint.happy_code_blocked_until:
            db.add(models.Alert(type="happy_code_failure",
                                title=f"Happy Code failure on {complaint.complaint_no}",
                                related_type="complaint", related_id=complaint.id))
            db.commit()
        raise HTTPException(400, msg)
    complaint.status = "closed"
    complaint.closed_at = datetime.utcnow()
    db.add(models.ComplaintEvent(complaint_id=complaint.id, step="Closed",
                                 note="Happy Code verified", actor_name=actor_name))
    db.commit()
    payment = create_payment_on_closure(db, complaint)
    notify_customer(db, complaint, "Closed",
                    f"Your complaint {complaint.complaint_no} is closed. Thank you for choosing LUMOVIR.")
    log_activity(db, actor_name, actor_role, f"Happy Code verified, complaint {complaint.complaint_no} closed",
                 related_type="complaint", related_id=complaint.id)
    return complaint, payment


def run_sla_check(db: Session):
    """Create sla_overrun alerts for overdue open complaints. Returns count."""
    overdue = db.query(models.Complaint).filter(
        models.Complaint.status.in_(OPEN_STATUSES),
        models.Complaint.sla_deadline < datetime.utcnow()).all()
    n = 0
    for c in overdue:
        existing = db.query(models.Alert).filter_by(type="sla_overrun", related_id=c.id).first()
        if not existing:
            db.add(models.Alert(type="sla_overrun",
                                title=f"SLA overrun: {c.complaint_no}",
                                related_type="complaint", related_id=c.id))
            n += 1
    db.commit()
    return n
