"""SQLAlchemy 2.0 models mirroring supabase/schema.sql table/column names exactly.
Generic column types (JSON not JSONB, String not enums) so the same models
work on Postgres (Supabase) and SQLite (local pytest)."""
from sqlalchemy import (
    Boolean, Column, Date, DateTime, ForeignKey, Integer, String, Text,
    UniqueConstraint, JSON,
)
from sqlalchemy.orm import relationship
from datetime import datetime
from .database import Base


def _now():
    return datetime.utcnow()


class Product(Base):
    __tablename__ = "products"
    id = Column(Integer, primary_key=True)
    code = Column(String, unique=True, nullable=False)
    name = Column(String, nullable=False)
    default_warranty_months = Column(Integer, default=24)
    motor_warranty_months = Column(Integer, nullable=True)
    electrical_warranty_months = Column(Integer, nullable=True)
    active = Column(Boolean, default=True)


class Model(Base):
    __tablename__ = "models"
    id = Column(Integer, primary_key=True)
    product_id = Column(Integer, ForeignKey("products.id"), nullable=False)
    code = Column(String, unique=True, nullable=False)
    name = Column(String, nullable=False)
    series = Column(String, nullable=False)  # PR | SG
    size = Column(String, nullable=True)
    colour = Column(String, nullable=True)
    warranty_months = Column(Integer, nullable=True)
    motor_warranty_months = Column(Integer, nullable=True)
    electrical_warranty_months = Column(Integer, nullable=True)
    active = Column(Boolean, default=True)


class SerialBatch(Base):
    __tablename__ = "serial_batches"
    id = Column(Integer, primary_key=True)
    batch_no = Column(String, unique=True, nullable=False)
    model_id = Column(Integer, ForeignKey("models.id"), nullable=False)
    series = Column(String, nullable=False)
    mfg_date = Column(Date, nullable=True)
    quantity = Column(Integer, default=0)
    created_by = Column(String, nullable=True)
    created_at = Column(DateTime, default=_now)


class Serial(Base):
    __tablename__ = "serials"
    id = Column(Integer, primary_key=True)
    serial_no = Column(String, unique=True, nullable=False)
    model_id = Column(Integer, ForeignKey("models.id"), nullable=False)
    series = Column(String, nullable=False)
    batch_id = Column(Integer, ForeignKey("serial_batches.id"), nullable=True)
    mfg_date = Column(Date, nullable=True)
    status = Column(String, default="active")  # active|registered|cancelled
    cancel_reason = Column(Text, nullable=True)
    created_at = Column(DateTime, default=_now)


class SerialSequence(Base):
    __tablename__ = "serial_sequences"
    model_id = Column(Integer, ForeignKey("models.id"), primary_key=True)
    series = Column(String, primary_key=True)
    last_seq = Column(Integer, default=0)


class Dealer(Base):
    __tablename__ = "dealers"
    id = Column(Integer, primary_key=True)
    name = Column(String, nullable=False)
    mobile = Column(String, nullable=True)
    shop_name = Column(String, nullable=True)
    district = Column(String, nullable=True)
    city = Column(String, nullable=True)
    pin_code = Column(String, nullable=True)
    address = Column(Text, nullable=True)
    __table_args__ = (UniqueConstraint("name", "city", name="uq_dealer_name_city"),)


class Centre(Base):
    __tablename__ = "centres"
    id = Column(Integer, primary_key=True)
    name = Column(String, nullable=False)
    city = Column(String, nullable=True)
    district = Column(String, nullable=True)
    state = Column(String, nullable=True)
    pin_code = Column(String, nullable=True)
    address = Column(Text, nullable=True)
    mobile = Column(String, nullable=True)
    email = Column(String, nullable=True)
    active = Column(Boolean, default=True)


class PinMapping(Base):
    __tablename__ = "pin_mappings"
    id = Column(Integer, primary_key=True)
    pin_code = Column(String, unique=True, nullable=False)
    centre_id = Column(Integer, ForeignKey("centres.id"), nullable=False)
    distance_band = Column(String, default="local")  # local|outside|far
    active = Column(Boolean, default=True)


class StaffUser(Base):
    __tablename__ = "staff_users"
    id = Column(Integer, primary_key=True)
    name = Column(String, nullable=False)
    email = Column(String, unique=True, nullable=False)
    mobile = Column(String, nullable=True)
    password_hash = Column(String, nullable=False)
    role = Column(String, nullable=False)  # owner|centre_admin|technician|customer_care
    centre_id = Column(Integer, ForeignKey("centres.id"), nullable=True)
    is_blocked = Column(Boolean, default=False)
    totp_secret = Column(String, nullable=True)
    created_at = Column(DateTime, default=_now)


class StaffOtp(Base):
    __tablename__ = "staff_otps"
    id = Column(Integer, primary_key=True)
    staff_id = Column(Integer, ForeignKey("staff_users.id"), nullable=False)
    otp_hash = Column(String, nullable=False)
    expires_at = Column(DateTime, nullable=False)
    used = Column(Boolean, default=False)
    created_at = Column(DateTime, default=_now)


class Customer(Base):
    __tablename__ = "customers"
    id = Column(Integer, primary_key=True)
    name = Column(String, nullable=False)
    mobile = Column(String, nullable=False)
    house = Column(String, nullable=True)
    area = Column(String, nullable=True)
    city = Column(String, nullable=True)
    district = Column(String, nullable=True)
    state = Column(String, nullable=True)
    pin_code = Column(String, nullable=True)
    created_at = Column(DateTime, default=_now)


class Warranty(Base):
    __tablename__ = "warranties"
    id = Column(Integer, primary_key=True)
    serial_id = Column(Integer, ForeignKey("serials.id"), unique=True, nullable=False)
    customer_id = Column(Integer, ForeignKey("customers.id"), nullable=False)
    dealer_id = Column(Integer, ForeignKey("dealers.id"), nullable=True)
    purchase_date = Column(Date, nullable=False)
    invoice_no = Column(String, nullable=True)
    expiry_date = Column(Date, nullable=False)
    motor_expiry_date = Column(Date, nullable=True)
    electrical_expiry_date = Column(Date, nullable=True)
    photo_product_url = Column(String, nullable=True)
    photo_serial_url = Column(String, nullable=True)
    photo_card_url = Column(String, nullable=True)
    status = Column(String, default="active")  # active|expired|transferred
    transferred_from_customer_id = Column(Integer, nullable=True)
    transfer_reason = Column(Text, nullable=True)
    transfer_date = Column(Date, nullable=True)
    created_at = Column(DateTime, default=_now)


class Problem(Base):
    __tablename__ = "problems"
    id = Column(Integer, primary_key=True)
    product_id = Column(Integer, ForeignKey("products.id"), nullable=False)
    label = Column(String, nullable=False)
    active = Column(Boolean, default=True)


class Complaint(Base):
    __tablename__ = "complaints"
    id = Column(Integer, primary_key=True)
    complaint_no = Column(String, unique=True, nullable=False)
    serial_id = Column(Integer, ForeignKey("serials.id"), nullable=False)
    warranty_id = Column(Integer, ForeignKey("warranties.id"), nullable=True)
    customer_id = Column(Integer, ForeignKey("customers.id"), nullable=False)
    centre_id = Column(Integer, ForeignKey("centres.id"), nullable=True)
    technician_id = Column(Integer, ForeignKey("staff_users.id"), nullable=True)
    problem_id = Column(Integer, ForeignKey("problems.id"), nullable=True)
    problem_text = Column(Text, nullable=True)
    status = Column(String, default="registered")
    sla_deadline = Column(DateTime, nullable=True)
    sla_hours = Column(Integer, nullable=True)
    distance_band = Column(String, nullable=True)
    house = Column(String, nullable=True)
    area = Column(String, nullable=True)
    city = Column(String, nullable=True)
    district = Column(String, nullable=True)
    state = Column(String, nullable=True)
    pin_code = Column(String, nullable=True)
    created_at = Column(DateTime, default=_now)
    closed_at = Column(DateTime, nullable=True)
    delay_reason = Column(Text, nullable=True)
    cancel_reason = Column(Text, nullable=True)
    reopen_reason = Column(Text, nullable=True)
    happy_code_hash = Column(String, nullable=True)
    happy_code_attempts = Column(Integer, default=0)
    happy_code_blocked_until = Column(DateTime, nullable=True)
    alternate_mobile = Column(String, nullable=True)
    created_via = Column(String, default="website")


class ComplaintEvent(Base):
    __tablename__ = "complaint_events"
    id = Column(Integer, primary_key=True)
    complaint_id = Column(Integer, ForeignKey("complaints.id"), nullable=False)
    step = Column(String, nullable=False)
    note = Column(Text, nullable=True)
    actor_name = Column(String, nullable=True)
    created_at = Column(DateTime, default=_now)


class ServiceReport(Base):
    __tablename__ = "service_reports"
    id = Column(Integer, primary_key=True)
    complaint_id = Column(Integer, ForeignKey("complaints.id"), unique=True, nullable=False)
    problem_found = Column(Text, nullable=True)
    work_done = Column(Text, nullable=True)
    remarks = Column(Text, nullable=True)
    completion_datetime = Column(DateTime, nullable=True)
    entered_by = Column(String, nullable=True)
    entered_by_role = Column(String, nullable=True)
    created_at = Column(DateTime, default=_now)


class PartUsage(Base):
    __tablename__ = "part_usages"
    id = Column(Integer, primary_key=True)
    complaint_id = Column(Integer, ForeignKey("complaints.id"), nullable=False)
    part_id = Column(Integer, ForeignKey("parts.id"), nullable=False)
    qty = Column(Integer, default=1)
    used_by = Column(String, nullable=True)
    created_at = Column(DateTime, default=_now)


class Part(Base):
    __tablename__ = "parts"
    id = Column(Integer, primary_key=True)
    code = Column(String, unique=True, nullable=False)
    name = Column(String, nullable=False)
    category = Column(String, nullable=True)
    unit = Column(String, default="pcs")


class WarehouseStock(Base):
    __tablename__ = "warehouse_stock"
    part_id = Column(Integer, ForeignKey("parts.id"), primary_key=True)
    good_qty = Column(Integer, default=0)
    defective_qty = Column(Integer, default=0)


class WarehousePurchase(Base):
    __tablename__ = "warehouse_purchases"
    id = Column(Integer, primary_key=True)
    part_id = Column(Integer, ForeignKey("parts.id"), nullable=False)
    qty_good = Column(Integer, default=0)
    qty_defective = Column(Integer, default=0)
    entered_by = Column(String, nullable=True)
    created_at = Column(DateTime, default=_now)


class CentreStock(Base):
    __tablename__ = "centre_stock"
    centre_id = Column(Integer, ForeignKey("centres.id"), primary_key=True)
    part_id = Column(Integer, ForeignKey("parts.id"), primary_key=True)
    good_qty = Column(Integer, default=0)
    defective_qty = Column(Integer, default=0)


class StockRequest(Base):
    __tablename__ = "stock_requests"
    id = Column(Integer, primary_key=True)
    centre_id = Column(Integer, ForeignKey("centres.id"), nullable=False)
    part_id = Column(Integer, ForeignKey("parts.id"), nullable=False)
    qty = Column(Integer, nullable=False)
    status = Column(String, default="requested")
    created_by = Column(String, nullable=True)
    created_at = Column(DateTime, default=_now)


class Challan(Base):
    __tablename__ = "challans"
    id = Column(Integer, primary_key=True)
    challan_no = Column(String, unique=True, nullable=False)
    type = Column(String, nullable=False)  # transfer|return
    centre_id = Column(Integer, ForeignKey("centres.id"), nullable=False)
    part_id = Column(Integer, ForeignKey("parts.id"), nullable=False)
    qty_good = Column(Integer, default=0)
    qty_defective = Column(Integer, default=0)
    status = Column(String, default="created")
    related_request_id = Column(Integer, ForeignKey("stock_requests.id"), nullable=True)
    created_by = Column(String, nullable=True)
    created_at = Column(DateTime, default=_now)


class DiscrepancyReport(Base):
    __tablename__ = "discrepancy_reports"
    id = Column(Integer, primary_key=True)
    challan_id = Column(Integer, ForeignKey("challans.id"), nullable=False)
    expected_qty = Column(Integer, nullable=False)
    received_qty = Column(Integer, nullable=False)
    note = Column(Text, nullable=True)
    status = Column(String, default="open")
    created_at = Column(DateTime, default=_now)


class Replacement(Base):
    __tablename__ = "replacements"
    id = Column(Integer, primary_key=True)
    complaint_id = Column(Integer, ForeignKey("complaints.id"), nullable=False)
    old_serial_id = Column(Integer, ForeignKey("serials.id"), nullable=False)
    new_serial_id = Column(Integer, ForeignKey("serials.id"), nullable=True)
    reason = Column(Text, nullable=True)
    photos = Column(JSON, nullable=True)
    inspection = Column(Text, nullable=True)
    status = Column(String, default="requested")
    decided_by = Column(String, nullable=True)
    created_at = Column(DateTime, default=_now)


class Payment(Base):
    __tablename__ = "payments"
    id = Column(Integer, primary_key=True)
    complaint_id = Column(Integer, ForeignKey("complaints.id"), unique=True, nullable=False)
    centre_id = Column(Integer, ForeignKey("centres.id"), nullable=False)
    amount = Column(Integer, nullable=False)
    status = Column(String, default="pending")  # pending|approved|paid
    mode = Column(String, nullable=True)
    reference_id = Column(String, nullable=True)
    approved_by = Column(String, nullable=True)
    paid_by = Column(String, nullable=True)
    created_at = Column(DateTime, default=_now)


class Feedback(Base):
    __tablename__ = "feedback"
    id = Column(Integer, primary_key=True)
    complaint_id = Column(Integer, ForeignKey("complaints.id"), nullable=False)
    centre_id = Column(Integer, ForeignKey("centres.id"), nullable=False)
    stars = Column(Integer, nullable=False)
    comment = Column(Text, nullable=True)
    source = Column(String, default="portal")
    created_at = Column(DateTime, default=_now)


class Notification(Base):
    __tablename__ = "notifications"
    id = Column(Integer, primary_key=True)
    channel = Column(String, nullable=False)  # sms|whatsapp
    recipient_mobile = Column(String, nullable=False)
    event = Column(String, nullable=False)
    message = Column(Text, nullable=True)
    status = Column(String, default="demo_not_connected")
    complaint_id = Column(Integer, ForeignKey("complaints.id"), nullable=True)
    created_at = Column(DateTime, default=_now)


class Alert(Base):
    __tablename__ = "alerts"
    id = Column(Integer, primary_key=True)
    type = Column(String, nullable=False)
    title = Column(String, nullable=False)
    related_type = Column(String, nullable=True)
    related_id = Column(Integer, nullable=True)
    is_read = Column(Boolean, default=False)
    created_at = Column(DateTime, default=_now)


class ActivityLog(Base):
    __tablename__ = "activity_log"
    id = Column(Integer, primary_key=True)
    actor_name = Column(String, nullable=True)
    actor_role = Column(String, nullable=True)
    action = Column(String, nullable=False)
    related_type = Column(String, nullable=True)
    related_id = Column(Integer, nullable=True)
    old_value = Column(Text, nullable=True)
    new_value = Column(Text, nullable=True)
    created_at = Column(DateTime, default=_now)


class Setting(Base):
    __tablename__ = "settings"
    key = Column(String, primary_key=True)
    value = Column(Text, nullable=True)
    updated_by = Column(String, nullable=True)
    updated_at = Column(DateTime, default=_now, onupdate=_now)


class ComplaintSequence(Base):
    __tablename__ = "complaint_sequences"
    id = Column(Integer, primary_key=True)
    last_seq = Column(Integer, default=0)


class ChallanSequence(Base):
    __tablename__ = "challan_sequences"
    id = Column(Integer, primary_key=True)
    last_seq = Column(Integer, default=0)
