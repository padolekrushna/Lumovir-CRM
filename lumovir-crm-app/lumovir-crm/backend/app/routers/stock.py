"""Stock: warehouse, requests, challans, discrepancies. Owner approves /
dispatches; centre confirms receipt. Only Good stock is issued to centres."""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from .. import models
from ..database import get_db
from ..deps import CurrentUser, require_role, owner_only, assert_centre_access
from ..services.stock_logic import get_warehouse_stock, get_centre_stock
from ..utils import model_to_dict, paginate, log_activity, next_challan_no

router = APIRouter(prefix="/api/v1/stock", tags=["stock"])
Staff = Depends(require_role("owner", "centre_admin"))
Owner = Depends(owner_only)


@router.get("/warehouse")
def warehouse_stock(user: CurrentUser = Staff, db: Session = Depends(get_db)):
    out = []
    for s in db.query(models.WarehouseStock).all():
        part = db.query(models.Part).filter_by(id=s.part_id).first()
        out.append({"part_id": s.part_id, "part_code": part.code if part else None,
                    "part_name": part.name if part else None,
                    "good_qty": s.good_qty, "defective_qty": s.defective_qty})
    return {"items": out}


@router.post("/warehouse/purchase")
def warehouse_purchase(body: dict, user: CurrentUser = Owner, db: Session = Depends(get_db)):
    part = db.query(models.Part).filter_by(id=body.get("part_id")).first()
    if not part:
        raise HTTPException(404, "Part not found")
    stock = get_warehouse_stock(db, part.id)
    stock.good_qty += body.get("qty_good", 0)
    stock.defective_qty += body.get("qty_defective", 0)
    db.add(models.WarehousePurchase(part_id=part.id, qty_good=body.get("qty_good", 0),
                                    qty_defective=body.get("qty_defective", 0), entered_by=user.name))
    db.commit()
    return model_to_dict(stock)


@router.post("/warehouse/adjust")
def warehouse_adjust(body: dict, user: CurrentUser = Owner, db: Session = Depends(get_db)):
    stock = get_warehouse_stock(db, body.get("part_id"))
    if body.get("good_qty") is not None:
        stock.good_qty = body["good_qty"]
    if body.get("defective_qty") is not None:
        stock.defective_qty = body["defective_qty"]
    db.commit()
    return model_to_dict(stock)


@router.get("/requests")
def list_requests(status: str | None = None, user: CurrentUser = Staff, db: Session = Depends(get_db)):
    q = db.query(models.StockRequest)
    if user.role == "centre_admin":
        q = q.filter_by(centre_id=user.centre_id)
    if status:
        q = q.filter_by(status=status)
    return {"items": [model_to_dict(r) for r in q.order_by(models.StockRequest.id.desc()).all()]}


def _request_or_404(rid, db):
    r = db.query(models.StockRequest).filter_by(id=rid).first()
    if not r:
        raise HTTPException(404, "Stock request not found")
    return r


@router.post("/requests/{rid}/approve")
def approve_request(rid: int, user: CurrentUser = Owner, db: Session = Depends(get_db)):
    r = _request_or_404(rid, db)
    if r.status != "requested":
        raise HTTPException(409, f"Request already {r.status}")
    r.status = "approved"
    ch = models.Challan(challan_no=next_challan_no(db), type="transfer", centre_id=r.centre_id,
                        part_id=r.part_id, qty_good=r.qty, qty_defective=0, status="created",
                        related_request_id=r.id, created_by=user.name)
    db.add(ch)
    db.commit()
    log_activity(db, user.name, user.role, f"Stock request {rid} approved — challan {ch.challan_no}",
                 related_type="stock_request", related_id=rid)
    return {"request": model_to_dict(r), "challan": model_to_dict(ch)}


@router.post("/requests/{rid}/reject")
def reject_request(rid: int, body: dict | None = None, user: CurrentUser = Owner, db: Session = Depends(get_db)):
    r = _request_or_404(rid, db)
    if r.status != "requested":
        raise HTTPException(409, f"Request already {r.status}")
    r.status = "rejected"
    db.commit()
    return model_to_dict(r)


@router.post("/requests/{rid}/dispatch")
def dispatch_request(rid: int, user: CurrentUser = Owner, db: Session = Depends(get_db)):
    r = _request_or_404(rid, db)
    if r.status != "approved":
        raise HTTPException(409, f"Request must be approved before dispatch (currently {r.status})")
    stock = get_warehouse_stock(db, r.part_id)
    if stock.good_qty < r.qty:
        raise HTTPException(400, "Insufficient warehouse Good stock to dispatch")
    stock.good_qty -= r.qty
    ch = db.query(models.Challan).filter_by(related_request_id=r.id, type="transfer").first()
    if ch:
        ch.status = "dispatched"
    r.status = "dispatched"
    db.commit()
    return {"request": model_to_dict(r), "challan": model_to_dict(ch) if ch else None}


@router.post("/requests/{rid}/confirm-receipt")
def confirm_receipt(rid: int, body: dict, user: CurrentUser = Staff, db: Session = Depends(get_db)):
    r = _request_or_404(rid, db)
    if user.role == "centre_admin":
        assert_centre_access(user, r.centre_id)
    if r.status != "dispatched":
        raise HTTPException(409, f"Request must be dispatched before receipt (currently {r.status})")
    received = body.get("received_qty", r.qty)
    stock = get_centre_stock(db, r.centre_id, r.part_id)
    stock.good_qty += received
    ch = db.query(models.Challan).filter_by(related_request_id=r.id, type="transfer").first()
    if received != r.qty:
        r.status = "discrepancy"
        if ch:
            ch.status = "received"
        db.add(models.DiscrepancyReport(challan_id=ch.id if ch else None, expected_qty=r.qty,
                                        received_qty=received, note=body.get("note", "Quantity mismatch"),
                                        status="open"))
        db.add(models.Alert(type="stock_discrepancy",
                            title=f"Stock discrepancy on challan {ch.challan_no if ch else r.id}",
                            related_type="challan", related_id=ch.id if ch else None))
    else:
        r.status = "received"
        if ch:
            ch.status = "received"
    db.commit()
    return {"request": model_to_dict(r), "challan": model_to_dict(ch) if ch else None}


@router.post("/requests/{rid}/discrepancy")
def report_discrepancy(rid: int, body: dict, user: CurrentUser = Staff, db: Session = Depends(get_db)):
    r = _request_or_404(rid, db)
    ch = db.query(models.Challan).filter_by(related_request_id=r.id).first()
    d = models.DiscrepancyReport(challan_id=ch.id if ch else None,
                                 expected_qty=body.get("expected_qty", r.qty),
                                 received_qty=body.get("received_qty", 0),
                                 note=body.get("note"), status="open")
    db.add(d)
    db.add(models.Alert(type="stock_discrepancy", title=f"Stock discrepancy reported on request {rid}",
                        related_type="challan", related_id=ch.id if ch else None))
    db.commit()
    return model_to_dict(d)


@router.get("/centre/{centre_id}")
def centre_stock(centre_id: int, user: CurrentUser = Staff, db: Session = Depends(get_db)):
    if user.role == "centre_admin":
        assert_centre_access(user, centre_id)
    out = []
    for s in db.query(models.CentreStock).filter_by(centre_id=centre_id).all():
        part = db.query(models.Part).filter_by(id=s.part_id).first()
        out.append({"part_id": s.part_id, "part_code": part.code if part else None,
                    "part_name": part.name if part else None,
                    "good_qty": s.good_qty, "defective_qty": s.defective_qty})
    return {"items": out}


@router.get("/challans")
def list_challans(user: CurrentUser = Staff, db: Session = Depends(get_db)):
    q = db.query(models.Challan)
    if user.role == "centre_admin":
        q = q.filter_by(centre_id=user.centre_id)
    return {"items": [model_to_dict(c) for c in q.order_by(models.Challan.id.desc()).all()]}


@router.get("/challans/{cid}")
def get_challan(cid: int, user: CurrentUser = Staff, db: Session = Depends(get_db)):
    c = db.query(models.Challan).filter_by(id=cid).first()
    if not c:
        raise HTTPException(404, "Challan not found")
    if user.role == "centre_admin":
        assert_centre_access(user, c.centre_id)
    return model_to_dict(c)


@router.post("/challans/{cid}/confirm")
def confirm_challan(cid: int, user: CurrentUser = Owner, db: Session = Depends(get_db)):
    """Warehouse confirms a return challan: Good returns -> warehouse Good,
    Defective -> warehouse Defective. (Centre stock was reduced at return.)"""
    c = db.query(models.Challan).filter_by(id=cid).first()
    if not c:
        raise HTTPException(404, "Challan not found")
    if c.type != "return":
        raise HTTPException(400, "Only return challans are confirmed here")
    if c.status in ("confirmed", "received"):
        raise HTTPException(409, f"Challan already {c.status}")
    stock = get_warehouse_stock(db, c.part_id)
    stock.good_qty += c.qty_good
    stock.defective_qty += c.qty_defective
    c.status = "confirmed"
    db.commit()
    return model_to_dict(c)
