"""Technician endpoints: assigned jobs only."""
from datetime import datetime
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session
from .. import models
from ..complaint_logic import submit_service_report, verify_happy_code_and_close
from ..database import get_db
from ..deps import CurrentUser, require_role, assert_complaint_access
from ..services.stock_logic import use_part_on_job
from ..utils import model_to_dict, complaint_to_dict

router = APIRouter(prefix="/api/v1/technician", tags=["technician"])
Tech = Depends(require_role("technician"))


class ServiceReportIn(BaseModel):
    problem_found: str
    work_done: str
    remarks: str | None = None
    completion_datetime: str | None = None
    parts: list[dict] | None = None


def _job(cid, user, db):
    c = db.query(models.Complaint).filter_by(id=cid).first()
    if not c:
        raise HTTPException(404, "Job not found")
    assert_complaint_access(user, c)
    return c


@router.get("/jobs")
def jobs(user: CurrentUser = Tech, db: Session = Depends(get_db)):
    rows = db.query(models.Complaint).filter_by(technician_id=user.id).order_by(
        models.Complaint.created_at.desc()).all()
    return {"items": [complaint_to_dict(c, db) for c in rows], "total": len(rows)}


@router.get("/jobs/{cid}")
def job_detail(cid: int, user: CurrentUser = Tech, db: Session = Depends(get_db)):
    return complaint_to_dict(_job(cid, user, db), db)


@router.post("/jobs/{cid}/service-report")
def tech_service_report(cid: int, body: ServiceReportIn, user: CurrentUser = Tech,
                        db: Session = Depends(get_db)):
    c = _job(cid, user, db)
    comp, code = submit_service_report(
        db, c, problem_found=body.problem_found, work_done=body.work_done,
        remarks=body.remarks,
        completion_datetime=datetime.fromisoformat(body.completion_datetime) if body.completion_datetime else None,
        entered_by=user.name, entered_by_role="technician", parts=body.parts)
    return {"complaint": complaint_to_dict(comp, db), "happy_code_generated": True,
            "note": "Happy Code is sent to the customer only — never shown to the technician"}


@router.post("/jobs/{cid}/use-parts")
def tech_use_parts(cid: int, body: dict, user: CurrentUser = Tech, db: Session = Depends(get_db)):
    c = _job(cid, user, db)
    use_part_on_job(db, c, body.get("part_id"), body.get("qty", 1), user.name)
    db.commit()
    return {"ok": True}


@router.post("/jobs/{cid}/happy-code")
def tech_happy_code(cid: int, body: dict, user: CurrentUser = Tech, db: Session = Depends(get_db)):
    c = _job(cid, user, db)
    complaint, payment = verify_happy_code_and_close(db, c, str(body.get("code", "")), user.name, user.role)
    return {"complaint": complaint_to_dict(complaint, db),
            "payment": model_to_dict(payment) if payment else None}


@router.post("/jobs/{cid}/alternate-mobile")
def tech_alternate_mobile(cid: int, body: dict, user: CurrentUser = Tech, db: Session = Depends(get_db)):
    c = _job(cid, user, db)
    mobile = body.get("alternate_mobile")
    if not mobile:
        raise HTTPException(400, "alternate_mobile is required")
    c.alternate_mobile = mobile
    db.add(models.ComplaintEvent(complaint_id=c.id, step="Alternate Mobile",
                                 note=f"Alternate mobile set: {mobile} (original mobile unchanged)",
                                 actor_name=user.name))
    db.commit()
    return complaint_to_dict(c, db)
