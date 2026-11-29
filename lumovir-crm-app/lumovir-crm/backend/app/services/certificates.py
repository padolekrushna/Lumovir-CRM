"""PDF warranty certificate with QR code (qrcode + reportlab).
QR encodes the public verification URL for the serial."""
import io
import os
import qrcode
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.pdfgen import canvas

FRONTEND_URL = os.environ.get("FRONTEND_URL", "http://localhost:3000")


def certificate_pdf_bytes(warranty, serial, model, product, customer, dealer):
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=A4)
    w, h = A4
    c.setFillColorRGB(0.04, 0.24, 0.57)
    c.rect(0, h - 110, w, 110, stroke=0, fill=1)
    c.setFillColorRGB(1, 1, 1)
    c.setFont("Helvetica-Bold", 26)
    c.drawString(40, h - 55, "LUMOVIR")
    c.setFont("Helvetica", 12)
    c.drawString(40, h - 78, "Digital Warranty Certificate")
    c.setFillColorRGB(0, 0, 0)
    y = h - 150
    c.setFont("Helvetica-Bold", 14)
    c.drawString(40, y, "Warranty Certificate")
    y -= 30
    rows = [
        ("Certificate ID (Serial)", serial.serial_no),
        ("Product", f"{product.name} — {model.name}" if product and model else ""),
        ("Model Code", model.code if model else ""),
        ("Customer", customer.name if customer else ""),
        ("Mobile", customer.mobile if customer else ""),
        ("Dealer", dealer.name if dealer else ""),
        ("Purchase Date", str(warranty.purchase_date)),
        ("Warranty Expiry", str(warranty.expiry_date)),
        ("Motor Expiry", str(warranty.motor_expiry_date or "—")),
        ("Electrical Expiry", str(warranty.electrical_expiry_date or "—")),
        ("Status", warranty.status),
    ]
    c.setFont("Helvetica", 11)
    for label, value in rows:
        c.setFont("Helvetica-Bold", 11)
        c.drawString(40, y, label + ":")
        c.setFont("Helvetica", 11)
        c.drawString(220, y, str(value))
        y -= 22
    # QR code -> public verification page
    verify_url = f"{FRONTEND_URL}/certificate-verify?serial={serial.serial_no}"
    qr = qrcode.make(verify_url)
    qr_buf = io.BytesIO()
    qr.save(qr_buf, format="PNG")
    qr_buf.seek(0)
    from reportlab.lib.utils import ImageReader
    c.drawImage(ImageReader(qr_buf), 40, y - 130, width=110, height=110)
    c.setFont("Helvetica", 9)
    c.drawString(160, y - 40, "Scan to verify this certificate")
    c.drawString(160, y - 55, verify_url)
    c.setFont("Helvetica-Oblique", 9)
    c.drawString(40, 40, "LUMOVIR — Warranty & Service Management CRM. Demo certificate.")
    c.showPage()
    c.save()
    buf.seek(0)
    return buf.read()


def simple_table_pdf(title, headers, rows):
    """Generic one-page table PDF for reports / statements."""
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=A4)
    w, h = A4
    c.setFont("Helvetica-Bold", 16)
    c.drawString(40, h - 50, title)
    y = h - 90
    c.setFont("Helvetica-Bold", 10)
    x = 40
    col_w = (w - 80) / max(len(headers), 1)
    for hd in headers:
        c.drawString(x, y, str(hd)[:28])
        x += col_w
    y -= 18
    c.setFont("Helvetica", 10)
    for row in rows[:60]:
        x = 40
        for cell in row:
            c.drawString(x, y, str(cell)[:28])
            x += col_w
        y -= 16
        if y < 60:
            c.showPage()
            y = h - 60
    c.showPage()
    c.save()
    buf.seek(0)
    return buf.read()
