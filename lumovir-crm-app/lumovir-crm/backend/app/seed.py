"""Seed demo data matching the contract (products, models, centres, PIN
mappings, dealers, parts, demo staff, worked example Ramesh Patil).
Idempotent: does nothing if staff users already exist. Password for all
demo staff: Demo@1234 (bcrypt hash generated here, never hardcoded)."""
from datetime import date, datetime, timedelta
from sqlalchemy.orm import Session
from . import models
from .auth import hash_password, generate_totp_secret
from .services import happy_code as hc

DEMO_PASSWORD = "Demo@1234"


def seed_demo_data(db: Session):
    if db.query(models.StaffUser).first():
        return {"seeded": False, "owner_totp_secret": None}

    # Products (8)
    products = {}
    for code, name, months, motor, elec in [
        ("CF", "Ceiling Fan", 24, None, None),
        ("TF", "Table Fan", 24, None, None),
        ("PF", "Pedestal Fan", 24, None, None),
        ("WF", "Wall Fan", 24, None, None),
        ("IR", "Immersion Rod", 24, None, None),
        ("EI", "Electric Iron", 24, None, None),
        ("MX", "Mixer", 24, 60, 24),
        ("IC", "Induction", 12, None, None),
    ]:
        p = models.Product(code=code, name=name, default_warranty_months=months,
                           motor_warranty_months=motor, electrical_warranty_months=elec)
        db.add(p)
        db.flush()
        products[code] = p

    models_data = [
        ("CF", "BCF", "PRIME Ceiling Fan 1200mm — Breeze Pro", "PR", 24),
        ("CF", "SCF", "SIGNATURE Ceiling Fan — Aura Luxe", "SG", 24),
        ("TF", "TCF", "Table Fan — CoolAir", "PR", 24),
        ("PF", "PCF", "Pedestal Fan — Storm", "PR", 24),
        ("WF", "WCF", "Wall Fan — BreezeWall", "PR", 24),
        ("MX", "MCF", "Mixer Grinder 750W — ChefPro 750", "PR", 24),
        ("IC", "ICF", "Induction Cooktop — InstaCook", "PR", 12),
        ("IC", "IRF", "Infrared Cooktop — HeatWave", "SG", 12),
        ("IR", "ROD", "Immersion Rod 1500W — QuickHeat", "PR", 24),
        ("EI", "IRN", "Electric Iron — SmoothPress", "PR", 24),
    ]
    model_objs = {}
    for pcode, code, name, series, months in models_data:
        m = models.Model(product_id=products[pcode].id, code=code, name=name,
                         series=series, warranty_months=months,
                         motor_warranty_months=60 if pcode == "MX" else None,
                         electrical_warranty_months=24 if pcode == "MX" else None)
        db.add(m)
        db.flush()
        model_objs[code] = m

    # Centres
    centres = {}
    for name, city, district, pin in [
        ("Ahilyanagar Service Centre", "Ahilyanagar", "Ahilyanagar", "414001"),
        ("Pune Service Centre", "Pune", "Pune", "411001"),
        ("Mumbai Service Centre", "Mumbai", "Mumbai", "400001"),
        ("Nashik Service Centre", "Nashik", "Nashik", "422001"),
    ]:
        c = models.Centre(name=name, city=city, district=district, state="Maharashtra",
                          pin_code=pin, mobile="9876500000", email=f"{city.lower()}@lumovir.demo")
        db.add(c)
        db.flush()
        centres[city] = c

    for pin, city, band in [
        ("414001", "Ahilyanagar", "local"), ("414002", "Ahilyanagar", "local"),
        ("411001", "Pune", "local"), ("411002", "Pune", "outside"),
        ("400001", "Mumbai", "local"), ("422001", "Nashik", "local"),
        ("422002", "Nashik", "outside"),
    ]:
        db.add(models.PinMapping(pin_code=pin, centre_id=centres[city].id, distance_band=band))

    dealers = {}
    for name, shop, city, district, pin in [
        ("Patil Electronics", "Patil Electronics", "Ahilyanagar", "Ahilyanagar", "414001"),
        ("Sharma Traders", "Sharma Traders", "Pune", "Pune", "411001"),
        ("City Electricals", "City Electricals", "Mumbai", "Mumbai", "400001"),
        ("Nashik Home Appliances", "Nashik Home Appliances", "Nashik", "Nashik", "422001"),
        ("Kulkarni Stores", "Kulkarni Stores", "Ahilyanagar", "Ahilyanagar", "414002"),
        ("Deshmukh Electricals", "Deshmukh Electricals", "Pune", "Pune", "411002"),
    ]:
        d = models.Dealer(name=name, shop_name=shop, city=city, district=district,
                          pin_code=pin, mobile="9876500001")
        db.add(d)
        db.flush()
        dealers[name] = d

    # Staff (demo)
    pw = hash_password(DEMO_PASSWORD)
    owner_secret = generate_totp_secret()
    owner = models.StaffUser(name="Owner", email="owner@lumovir.demo", mobile="9876500000",
                             password_hash=pw, role="owner", totp_secret=owner_secret)
    db.add(owner)
    db.flush()
    staff = {"owner": owner}
    for name, email, role, centre in [
        ("Ahilyanagar Centre Admin", "centre.ahilyanagar@lumovir.demo", "centre_admin", "Ahilyanagar"),
        ("Pune Centre Admin", "centre.pune@lumovir.demo", "centre_admin", "Pune"),
        ("Suresh Jadhav", "tech.suresh@lumovir.demo", "technician", "Ahilyanagar"),
        ("Customer Care", "care@lumovir.demo", "customer_care", None),
    ]:
        u = models.StaffUser(name=name, email=email, mobile="9876500002",
                             password_hash=pw, role=role,
                             centre_id=centres[centre].id if centre else None)
        db.add(u)
        db.flush()
        staff[email] = u

    # Parts
    parts = {}
    for code, name, cat in [
        ("CAP-25", "Capacitor 2.5µF", "Electrical"), ("CAP-315", "Capacitor 3.15µF", "Electrical"),
        ("MOT-WND", "Motor Winding Set", "Motor"), ("BLD-SET", "Fan Blade Set", "Fan"),
        ("REM-01", "Remote Control", "Accessory"), ("JAR-SET", "Mixer Jar Set", "Mixer"),
        ("BLD-MX", "Mixer Blade", "Mixer"), ("HEAT-EL", "Heating Element", "Heating"),
        ("THERM-01", "Thermostat", "Heating"), ("CORD-01", "Power Cord", "Electrical"),
    ]:
        p = models.Part(code=code, name=name, category=cat)
        db.add(p)
        db.flush()
        parts[code] = p
        db.add(models.WarehouseStock(part_id=p.id, good_qty=100, defective_qty=5))
        for centre in centres.values():
            db.add(models.CentreStock(centre_id=centre.id, part_id=p.id, good_qty=10, defective_qty=0))

    # Problems
    for pcode, labels in [("CF", ["Fan not working", "Fan making noise", "Fan running slow", "Remote not working"]),
                          ("MX", ["Mixer not starting", "Jar leaking", "Blade jammed"]),
                          ("IC", ["Cooktop not heating", "Display error"])]:
        for label in labels:
            db.add(models.Problem(product_id=products[pcode].id, label=label))

    # Settings
    for k, v in [("care_mobile", "9876500000"), ("whatsapp_number", "9876500000"),
                 ("email", "info@lumovir.demo"), ("office_address", "Viman Nagar, Pune, Maharashtra")]:
        db.add(models.Setting(key=k, value=v, updated_by="Owner"))

    db.add(models.ComplaintSequence(id=1, last_seq=142))
    db.add(models.ChallanSequence(id=1, last_seq=0))
    db.flush()

    # Worked example: Ramesh Patil
    bcf = model_objs["BCF"]
    batch = models.SerialBatch(batch_no="B-1042", model_id=bcf.id, series="PR",
                               mfg_date=date(2026, 11, 16), quantity=1, created_by="Owner")
    db.add(batch)
    db.flush()
    db.add(models.SerialSequence(model_id=bcf.id, series="PR", last_seq=1))
    serial = models.Serial(serial_no="LUM-PR-BCF-261116-0001", model_id=bcf.id, series="PR",
                           batch_id=batch.id, mfg_date=date(2026, 11, 16), status="registered")
    db.add(serial)
    db.flush()
    cust = models.Customer(name="Ramesh Patil", mobile="9876500010", house="12, Shivaji Nagar",
                           area="Shivaji Nagar", city="Ahilyanagar", district="Ahilyanagar",
                           state="Maharashtra", pin_code="414001")
    db.add(cust)
    db.flush()
    warranty = models.Warranty(serial_id=serial.id, customer_id=cust.id,
                               dealer_id=dealers["Patil Electronics"].id,
                               purchase_date=date(2026, 11, 20), expiry_date=date(2028, 11, 19),
                               photo_product_url="demo/product.jpg", photo_serial_url="demo/serial.jpg",
                               photo_card_url="demo/card.jpg", status="active")
    db.add(warranty)
    db.flush()
    complaint = models.Complaint(
        complaint_no="LUM-CMP-2027-00142", serial_id=serial.id, warranty_id=warranty.id,
        customer_id=cust.id, centre_id=centres["Ahilyanagar"].id,
        technician_id=staff["tech.suresh@lumovir.demo"].id,
        problem_text="Fan not working", status="closed",
        sla_deadline=datetime.utcnow() + timedelta(hours=72), sla_hours=72,
        distance_band="local", house=cust.house, area=cust.area, city=cust.city,
        district=cust.district, state=cust.state, pin_code="414001",
        created_at=datetime.utcnow() - timedelta(days=2),
        closed_at=datetime.utcnow() - timedelta(days=1), created_via="website")
    db.add(complaint)
    db.flush()
    for step in ["Registered", "Centre Assigned", "Technician Assigned", "In Progress",
                 "Service Completed", "Closed"]:
        db.add(models.ComplaintEvent(complaint_id=complaint.id, step=step,
                                     note=f"{step} — demo worked example", actor_name="Owner"))
    db.add(models.ServiceReport(complaint_id=complaint.id, problem_found="Faulty capacitor",
                                work_done="Capacitor replaced", remarks="Working fine now",
                                completion_datetime=datetime.utcnow() - timedelta(days=1),
                                entered_by="Suresh Jadhav", entered_by_role="technician"))
    db.add(models.PartUsage(complaint_id=complaint.id, part_id=parts["CAP-25"].id, qty=1,
                            used_by="Suresh Jadhav"))
    db.add(models.Payment(complaint_id=complaint.id, centre_id=centres["Ahilyanagar"].id,
                          amount=180, status="pending"))
    db.add(models.Feedback(complaint_id=complaint.id, centre_id=centres["Ahilyanagar"].id,
                           stars=5, comment="Great service", source="portal"))
    db.add(models.Notification(channel="whatsapp", recipient_mobile="9876500010",
                               event="Closed", message="Your complaint is closed. [Demo — not connected · No message sent]",
                               status="demo_not_connected", complaint_id=complaint.id))
    db.add(models.Alert(type="unassigned", title="Demo alert: unassigned complaint example",
                        related_type="complaint", related_id=complaint.id))
    db.add(models.ActivityLog(actor_name="Owner", actor_role="owner",
                              action="Seeded demo data (worked example LUM-CMP-2027-00142)",
                              related_type="complaint", related_id=complaint.id))
    db.commit()
    return {"seeded": True, "owner_totp_secret": owner_secret}
