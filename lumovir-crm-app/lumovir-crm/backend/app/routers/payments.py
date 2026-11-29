"""Payments: owner approve / mark-paid; centre-scoped list; monthly statement PDF."""
from datetime import datetime
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session
from .. import models
from ..database import get_db
from ..deps import CurrentUser, require_role, owner_only
from ..services.certificates import simple_table_pdf
from ..utils import model_to_dict, paginate, log_activity

router = APIRouter(prefix="/api/v1/payments", tags=["payments"])
Staff = Depends(require_role("owner", "centre_admin"))


@router.get("")
def list_payments(centre_id: int | None = None, status: str | None = None,
                  page: int = 1, page_size: int = 20,
                  user: CurrentUser = Staff, db: Session = Depends(get_db)):
    q = db.query(models.Payment)
    if user.role == "centre_admin":
        q = q.filter_by(centre_id=user.centre_id)
    elif centre_id:
        q = q.filter_by(centre_id=centre_id)
    if status:
        q = q.filter_by(status=status)
    return paginate(q.order_by(models.Payment.id.desc()), page, page_size)


@router.get("/{pid}")
def get_payment(pid: int, user: CurrentUser = Staff, db: Session = Depends(get_db)):
    p = db.query(models.Payment).filter_by(id=pid).first()
    if not p:
        raise HTTPException(404, "Payment not found")
    if user.role == "centre_admin" and p.centre_id != user.centre_id:
        raise HTTPException(403, "Cross-centre access is not allowed")
    return model_to_dict(p)


@router.post("/{pid}/approve")
def approve_payment(pid: int, user: CurrentUser = Depends(owner_only), db: Session = Depends(get_db)):
    p = db.query(models.Payment).filter_by(id=pid).first()
    if not p:
        raise HTTPException(404, "Payment not found")
    if p.status != "pending":
        raise HTTPException(409, f"Payment already {p.status}")
    p.status = "approved"
    p.approved_by = user.name
    db.commit()
    log_activity(db, user.name, user.role, f"Payment {pid} approved", related_type="payment", related_id=pid)
    return model_to_dict(p)


@router.post("/{pid}/mark-paid")
def mark_paid(pid: int, body: dict, user: CurrentUser = Depends(owner_only), db: Session = Depends(get_db)):
    p = db.query(models.Payment).filter_by(id=pid).first()
    if not p:
        raise HTTPException(404, "Payment not found")
    if p.status != "approved":
        raise HTTPException(409, f"Payment must be approved before marking paid (currently {p.status})")
    if not body.get("mode") or not body.get("reference_id"):
        raise HTTPException(400, "mode and reference_id are required (reference is owner-entered, never invented)")
    p.status = "paid"
    p.mode = body["mode"]
    p.reference_id = body["reference_id"]
    p.paid_by = user.name
    db.commit()
    log_activity(db, user.name, user.role, f"Payment {pid} marked paid via {body['mode']}",
                 related_type="payment", related_id=pid)
    return model_to_dict(p)


@router.get("/statement")
def payment_statement(centre_id: int, month: str, user: CurrentUser = Staff, db: Session = Depends(get_db)):
    if user.role == "centre_admin" and user.centre_id != centre_id:
        raise HTTPException(403, "Cross-centre access is not allowed")
    rows = db.query(models.Payment).filter_by(centre_id=centre_id).all()
    pdf = simple_table_pdf(f"LUMOVIR Payment Statement — Centre {centre_id} — {month}",
                           ["complaint_id", "amount", "status", "mode", "reference"],
                           [[p.complaint_id, p.amount, p.status, p.mode or "", p.reference_id or ""] for p in rows])
    return StreamingResponse(iter([pdf]), media_type="application/pdf",
                             headers={"Content-Disposition": f"attachment; filename=statement-{centre_id}-{month}.pdf"})
