"""Payments: auto-created pending on closure ONLY for in-warranty complaints.
Rates: local 180, outside 300, far 300, out-of-warranty 0 (no row).
One payment per complaint (UNIQUE complaint_id). Reopen + service again ->
NO second payment."""
from .. import models

RATES = {"local": 180, "outside": 300, "far": 300}


def rate_for_band(distance_band: str) -> int:
    return RATES.get(distance_band or "local", 180)


def create_payment_on_closure(db, complaint):
    """Returns the Payment or None. Idempotent: never a second payment."""
    existing = db.query(models.Payment).filter_by(complaint_id=complaint.id).first()
    if existing:
        return existing
    if not complaint.centre_id:
        return None
    # In-warranty = a warranty existed and was active at registration time.
    # We treat a currently-active warranty as in-warranty; expired warranties
    # block new complaints, so a complaint only exists while warranty was active.
    warranty = None
    if complaint.warranty_id:
        warranty = db.query(models.Warranty).filter_by(id=complaint.warranty_id).first()
    if warranty is None:
        return None
    if warranty.status != "active":
        return None
    amount = rate_for_band(complaint.distance_band)
    payment = models.Payment(complaint_id=complaint.id, centre_id=complaint.centre_id,
                             amount=amount, status="pending")
    db.add(payment)
    db.commit()
    return payment
