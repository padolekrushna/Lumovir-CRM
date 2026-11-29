"""Public (no auth) endpoints + shared warranty-registration logic."""
import os
from datetime import date, datetime
from dateutil.relativedelta import relativedelta
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session
from .. import models
from ..complaint_logic import register_complaint
from ..database import get_db
from ..services.certificates import certificate_pdf_bytes
from ..utils import model_to_dict, log_activity

router = APIRouter(prefix="/api/v1/public", tags=["public"])
UPLOAD_DIR = os.environ.get("UPLOAD_DIR", "./uploads")


class ComplaintRegister(BaseModel):
    serial: str
    mobile: str
    customer_name: str | None = None
    house: str | None = None
    area: str | None = None
    city: str | None = None
    district: str | None = None
    state: str | None = None
    pin_code: str | None = None
    problem_id: int | None = None
    problem_text: str | None = None
    created_via: str = "website"


def warranty_expiry(model, product, purchase_date: date):
    """Model override wins over product default. Mixer: motor 5y / electrical 2y."""
    months = model.warranty_months if model and model.warranty_months else product.default_warranty_months
    expiry = purchase_date + relativedelta(months=months)
    motor = electrical = None
    if model and model.motor_warranty_months:
        motor = purchase_date + relativedelta(months=model.motor_warranty_months)
    elif product and product.motor_warranty_months:
        motor = purchase_date + relativedelta(months=product.motor_warranty_months)
    if model and model.electrical_warranty_months:
        electrical = purchase_date + relativedelta(months=model.electrical_warranty_months)
    elif product and product.electrical_warranty_months:
        electrical = purchase_date + relativedelta(months=product.electrical_warranty_months)
    return expiry, motor, electrical


def do_warranty_register(db: Session, data: dict, files: dict | None = None):
    serial_no = data.get("serial") or data.get("serial_no")
    serial = db.query(models.Serial).filter_by(serial_no=serial_no).first()
    if not serial:
        raise HTTPException(404, f"Serial {serial_no} not found")
    if serial.status == "cancelled":
        raise HTTPException(409, "Serial is cancelled")
    if db.query(models.Warranty).filter_by(serial_id=serial.id).first():
        raise HTTPException(409, "This serial is already registered (one active warranty per serial)")
    model = db.query(models.Model).filter_by(id=serial.model_id).first()
    product = db.query(models.Product).filter_by(id=model.product_id).first() if model else None
    try:
        purchase_date = date.fromisoformat(str(data.get("purchase_date")))
    except Exception:
        raise HTTPException(400, "purchase_date (YYYY-MM-DD) is required")
    expiry, motor_exp, elec_exp = warranty_expiry(model, product, purchase_date)
    # 3 photos compulsory (URLs or uploaded files)
    photo_urls = {}
    for key in ("photo_product_url", "photo_serial_url", "photo_card_url"):
        v = data.get(key)
        if files and key in files:
            v = files[key]
        photo_urls[key] = v
    if not all(photo_urls.values()):
        raise HTTPException(400, "3 photos are compulsory: product photo, serial-label photo, warranty-card/invoice photo")
    dealer = None
    dealer_id = data.get("dealer_id")
    if dealer_id:
        dealer = db.query(models.Dealer).filter_by(id=dealer_id).first()
    elif data.get("dealer_name"):
        dealer = db.query(models.Dealer).filter_by(name=data["dealer_name"]).first()
        if not dealer:
            dealer = models.Dealer(name=data["dealer_name"], city=data.get("city"),
                                   district=data.get("district"), pin_code=data.get("pin_code"),
                                   mobile=data.get("dealer_mobile"))
            db.add(dealer)
            db.flush()
    if not dealer:
        raise HTTPException(400, "dealer is required")
    customer = db.query(models.Customer).filter_by(mobile=data.get("mobile")).first()
    if not customer:
        customer = models.Customer(name=data.get("customer_name") or data.get("name") or "Customer",
                                   mobile=data.get("mobile"), house=data.get("house"),
                                   area=data.get("area"), city=data.get("city"),
                                   district=data.get("district"), state=data.get("state"),
                                   pin_code=data.get("pin_code"))
        db.add(customer)
        db.flush()
    warranty = models.Warranty(
        serial_id=serial.id, customer_id=customer.id, dealer_id=dealer.id,
        purchase_date=purchase_date, invoice_no=data.get("invoice_no"),
        expiry_date=expiry, motor_expiry_date=motor_exp, electrical_expiry_date=elec_exp,
        photo_product_url=photo_urls["photo_product_url"],
        photo_serial_url=photo_urls["photo_serial_url"],
        photo_card_url=photo_urls["photo_card_url"], status="active")
    db.add(warranty)
    serial.status = "registered"
    db.commit()
    log_activity(db, customer.name, "customer", f"Warranty registered for {serial_no}",
                 related_type="warranty", related_id=warranty.id)
    return warranty, serial


@router.post("/warranty/register")
async def warranty_register(request: Request, db: Session = Depends(get_db)):
    """Accepts JSON or multipart form (3 photos -> local fallback files in dev,
    Supabase Storage `lumovir-uploads` when configured — see README)."""
    ct = request.headers.get("content-type", "")
    data, files = {}, {}
    if "multipart/form-data" in ct:
        form = await request.form()
        for k, v in form.multi_items():
            if hasattr(v, "read"):
                os.makedirs(UPLOAD_DIR, exist_ok=True)
                path = os.path.join(UPLOAD_DIR, v.filename or f"{k}.jpg")
                with open(path, "wb") as f:
                    f.write(await v.read())
                files[k] = path
            else:
                data[k] = v
    else:
        data = await request.json()
    warranty, serial = do_warranty_register(db, data, files)
    return {"warranty": model_to_dict(warranty), "serial_no": serial.serial_no}


@router.get("/warranty/verify")
def warranty_verify(serial: str, mobile: str, db: Session = Depends(get_db)):
    s = db.query(models.Serial).filter_by(serial_no=serial).first()
    if not s:
        raise HTTPException(404, "Serial not found")
    w = db.query(models.Warranty).filter_by(serial_id=s.id).first()
    if not w:
        raise HTTPException(404, "No warranty for this serial")
    cust = db.query(models.Customer).filter_by(id=w.customer_id).first()
    if cust and cust.mobile != mobile:
        raise HTTPException(403, "Mobile does not match this warranty")
    model = db.query(models.Model).filter_by(id=s.model_id).first()
    return {"serial_no": serial, "warranty": model_to_dict(w),
            "model": model_to_dict(model), "customer_name": cust.name if cust else None,
            "valid": w.status == "active" and w.expiry_date >= date.today()}


@router.get("/warranty/certificate/{serial}.pdf")
def warranty_certificate(serial: str, db: Session = Depends(get_db)):
    s = db.query(models.Serial).filter_by(serial_no=serial).first()
    if not s:
        raise HTTPException(404, "Serial not found")
    w = db.query(models.Warranty).filter_by(serial_id=s.id).first()
    if not w:
        raise HTTPException(404, "No warranty for this serial")
    model = db.query(models.Model).filter_by(id=s.model_id).first()
    product = db.query(models.Product).filter_by(id=model.product_id).first() if model else None
    cust = db.query(models.Customer).filter_by(id=w.customer_id).first()
    dealer = db.query(models.Dealer).filter_by(id=w.dealer_id).first() if w.dealer_id else None
    pdf = certificate_pdf_bytes(w, s, model, product, cust, dealer)
    return StreamingResponse(iter([pdf]), media_type="application/pdf",
                             headers={"Content-Disposition": f"attachment; filename=warranty-{serial}.pdf"})


@router.post("/complaint/register")
def complaint_register(body: ComplaintRegister, db: Session = Depends(get_db)):
    c = register_complaint(db, serial_no=body.serial, customer_name=body.customer_name,
                           mobile=body.mobile, house=body.house, area=body.area, city=body.city,
                           district=body.district, state=body.state, pin_code=body.pin_code,
                           problem_id=body.problem_id, problem_text=body.problem_text,
                           created_via=body.created_via)
    return {"complaint_no": c.complaint_no, "status": c.status, "centre_id": c.centre_id,
            "sla_hours": c.sla_hours,
            "sla_deadline": c.sla_deadline.isoformat() if c.sla_deadline else None,
            "id": c.id}


@router.get("/complaint/track")
def complaint_track(complaint_no: str, mobile: str, db: Session = Depends(get_db)):
    c = db.query(models.Complaint).filter_by(complaint_no=complaint_no).first()
    if not c:
        raise HTTPException(404, "Complaint not found")
    cust = db.query(models.Customer).filter_by(id=c.customer_id).first()
    if cust and cust.mobile != mobile:
        raise HTTPException(403, "Mobile does not match this complaint")
    from ..utils import complaint_to_dict
    return complaint_to_dict(c, db)


@router.get("/serial/check")
def serial_check(serial: str, db: Session = Depends(get_db)):
    s = db.query(models.Serial).filter_by(serial_no=serial).first()
    if not s:
        raise HTTPException(404, "Serial not found")
    model = db.query(models.Model).filter_by(id=s.model_id).first()
    w = db.query(models.Warranty).filter_by(serial_id=s.id).first()
    return {"serial_no": s.serial_no, "status": s.status, "model": model_to_dict(model),
            "registered": bool(w), "warranty_status": w.status if w else None}


@router.get("/dealers/search")
def dealers_search(q: str = "", db: Session = Depends(get_db)):
    rows = db.query(models.Dealer).filter(models.Dealer.name.ilike(f"%{q}%")).limit(20).all()
    return {"items": [model_to_dict(d) for d in rows]}


@router.get("/problems")
def problems(product_id: int | None = None, db: Session = Depends(get_db)):
    query = db.query(models.Problem).filter_by(active=True)
    if product_id:
        query = query.filter_by(product_id=product_id)
    return {"items": [model_to_dict(p) for p in query.all()]}


@router.get("/settings/contact")
def contact_settings(db: Session = Depends(get_db)):
    rows = db.query(models.Setting).all()
    return {r.key: r.value for r in rows}
