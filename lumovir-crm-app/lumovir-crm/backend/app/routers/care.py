"""Customer Care endpoints: serial search, manual warranty, manual complaint."""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from .. import models
from ..complaint_logic import register_complaint
from ..database import get_db
from ..deps import CurrentUser, require_role
from ..routers.public import do_warranty_register, ComplaintRegister
from ..utils import model_to_dict, complaint_to_dict

router = APIRouter(prefix="/api/v1/care", tags=["care"])
Care = Depends(require_role("customer_care", "owner"))


@router.get("/search")
def care_search(serial: str, user: CurrentUser = Care, db: Session = Depends(get_db)):
    s = db.query(models.Serial).filter_by(serial_no=serial).first()
    if not s:
        raise HTTPException(404, "Serial not found")
    w = db.query(models.Warranty).filter_by(serial_id=s.id).first()
    complaints = db.query(models.Complaint).filter_by(serial_id=s.id).all()
    cust = db.query(models.Customer).filter_by(id=w.customer_id).first() if w else None
    return {"serial": model_to_dict(s), "warranty": model_to_dict(w),
            "customer": model_to_dict(cust),
            "complaints": [complaint_to_dict(c, db) for c in complaints]}


@router.post("/warranty")
async def care_warranty(body: dict, user: CurrentUser = Care, db: Session = Depends(get_db)):
    warranty, serial = do_warranty_register(db, body)
    return {"warranty": model_to_dict(warranty), "serial_no": serial.serial_no}


@router.post("/complaint")
def care_complaint(body: ComplaintRegister, user: CurrentUser = Care, db: Session = Depends(get_db)):
    c = register_complaint(db, serial_no=body.serial, customer_name=body.customer_name,
                           mobile=body.mobile, house=body.house, area=body.area, city=body.city,
                           district=body.district, state=body.state, pin_code=body.pin_code,
                           problem_id=body.problem_id, problem_text=body.problem_text,
                           created_via="phone", actor_name=user.name)
    return {"complaint_no": c.complaint_no, "status": c.status, "centre_id": c.centre_id, "id": c.id}
