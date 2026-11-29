"""Customer portal (role=customer, mobile+OTP JWT). View-only except feedback.
Customers CANNOT see internal admin remarks — events only expose step/note."""
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session
from .. import models
from ..database import get_db
from ..deps import CurrentUser, require_role
from ..services import happy_code as hc
from ..services.certificates import certificate_pdf_bytes
from ..utils import model_to_dict, complaint_to_dict

router = APIRouter(prefix="/api/v1/portal", tags=["portal"])
Cust = Depends(require_role("customer"))


def _my_customer(db, mobile):
    cust = db.query(models.Customer).filter_by(mobile=mobile).first()
    if not cust:
        raise HTTPException(404, "No customer record for this mobile")
    return cust


@router.get("/warranties")
def portal_warranties(user: CurrentUser = Cust, db: Session = Depends(get_db)):
    cust = _my_customer(db, user.mobile)
    rows = db.query(models.Warranty).filter_by(customer_id=cust.id).all()
    out = []
    for w in rows:
        d = model_to_dict(w)
        serial = db.query(models.Serial).filter_by(id=w.serial_id).first()
        d["serial_no"] = serial.serial_no if serial else None
        out.append(d)
    return {"items": out}


@router.get("/complaints")
def portal_complaints(user: CurrentUser = Cust, db: Session = Depends(get_db)):
    cust = _my_customer(db, user.mobile)
    rows = db.query(models.Complaint).filter_by(customer_id=cust.id).order_by(
        models.Complaint.created_at.desc()).all()
    return {"items": [complaint_to_dict(c, db) for c in rows]}


@router.get("/complaints/{cid}")
def portal_complaint(cid: int, user: CurrentUser = Cust, db: Session = Depends(get_db)):
    cust = _my_customer(db, user.mobile)
    c = db.query(models.Complaint).filter_by(id=cid, customer_id=cust.id).first()
    if not c:
        raise HTTPException(404, "Complaint not found")
    return complaint_to_dict(c, db)


@router.get("/happy-code/{complaint_id}")
def portal_happy_code(complaint_id: int, user: CurrentUser = Cust, db: Session = Depends(get_db)):
    cust = _my_customer(db, user.mobile)
    c = db.query(models.Complaint).filter_by(id=complaint_id, customer_id=cust.id).first()
    if not c:
        raise HTTPException(404, "Complaint not found")
    code = hc.plain_code(c.id)
    if not code:
        raise HTTPException(404, "No Happy Code generated yet for this complaint")
    return {"complaint_no": c.complaint_no, "happy_code": code,
            "note": "Demo — shown here because SMS/WhatsApp is not connected. Share this code with the technician only after service is complete."}


@router.post("/feedback")
def portal_feedback(body: dict, user: CurrentUser = Cust, db: Session = Depends(get_db)):
    cust = _my_customer(db, user.mobile)
    stars = body.get("stars")
    if not isinstance(stars, int) or not 1 <= stars <= 5:
        raise HTTPException(400, "stars must be 1–5")
    c = db.query(models.Complaint).filter_by(id=body.get("complaint_id"), customer_id=cust.id).first()
    if not c:
        raise HTTPException(404, "Complaint not found")
    fb = models.Feedback(complaint_id=c.id, centre_id=c.centre_id or 0, stars=stars,
                         comment=body.get("comment"), source="portal")
    db.add(fb)
    db.commit()
    return model_to_dict(fb)


@router.get("/certificate/{serial}.pdf")
def portal_certificate(serial: str, user: CurrentUser = Cust, db: Session = Depends(get_db)):
    cust = _my_customer(db, user.mobile)
    s = db.query(models.Serial).filter_by(serial_no=serial).first()
    if not s:
        raise HTTPException(404, "Serial not found")
    w = db.query(models.Warranty).filter_by(serial_id=s.id, customer_id=cust.id).first()
    if not w:
        raise HTTPException(404, "No warranty for this serial under your mobile")
    model = db.query(models.Model).filter_by(id=s.model_id).first()
    product = db.query(models.Product).filter_by(id=model.product_id).first() if model else None
    dealer = db.query(models.Dealer).filter_by(id=w.dealer_id).first() if w.dealer_id else None
    pdf = certificate_pdf_bytes(w, s, model, product, cust, dealer)
    return StreamingResponse(iter([pdf]), media_type="application/pdf",
                             headers={"Content-Disposition": f"attachment; filename=warranty-{serial}.pdf"})
