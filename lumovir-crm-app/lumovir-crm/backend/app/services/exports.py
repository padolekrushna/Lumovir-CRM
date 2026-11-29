"""Excel (openpyxl) + PDF (reportlab) exports for reports."""
import io
from openpyxl import Workbook
from .certificates import simple_table_pdf


def to_xlsx(title, headers, rows):
    wb = Workbook()
    ws = wb.active
    ws.title = title[:31]
    ws.append(headers)
    for row in rows:
        ws.append([str(v) for v in row])
    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf.read()


def to_pdf(title, headers, rows):
    return simple_table_pdf(title, headers, rows)
