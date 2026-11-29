"""Stock movement helpers (shared by centre/owner/stock routers)."""
from fastapi import HTTPException
from sqlalchemy.orm import Session
from .. import models


def get_warehouse_stock(db, part_id):
    row = db.query(models.WarehouseStock).filter_by(part_id=part_id).first()
    if not row:
        row = models.WarehouseStock(part_id=part_id, good_qty=0, defective_qty=0)
        db.add(row)
        db.flush()
    return row


def get_centre_stock(db, centre_id, part_id):
    row = db.query(models.CentreStock).filter_by(centre_id=centre_id, part_id=part_id).first()
    if not row:
        row = models.CentreStock(centre_id=centre_id, part_id=part_id, good_qty=0, defective_qty=0)
        db.add(row)
        db.flush()
    return row


def use_part_on_job(db: Session, complaint, part_id, qty, used_by):
    """Usage auto-reduces centre Good stock (transactional; insufficient -> 400)."""
    if not part_id or not qty:
        return
    if complaint.centre_id is None:
        raise HTTPException(400, "Complaint has no service centre assigned — parts cannot be used yet")
    stock = get_centre_stock(db, complaint.centre_id, part_id)
    if stock.good_qty < qty:
        raise HTTPException(400, f"Insufficient Good stock for part {part_id} at centre")
    stock.good_qty -= qty
    db.add(models.PartUsage(complaint_id=complaint.id, part_id=part_id, qty=qty, used_by=used_by))
    db.flush()
