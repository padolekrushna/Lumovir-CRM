import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import * as XLSX from 'xlsx';
import type { Customer, Dealer, Product, ProductModel, Serial, Warranty } from './store.js';

export async function certificatePdfBuffer(
  warranty: Warranty,
  serial: Serial,
  model: ProductModel | undefined,
  product: Product | undefined,
  customer: Customer | undefined,
  dealer: Dealer | null | undefined,
  originUrl?: string
): Promise<Buffer> {
  const frontendUrl = originUrl || process.env.FRONTEND_URL || 'http://localhost:3000';
  const verifyUrl = `${frontendUrl}/#/verify?serial=${encodeURIComponent(serial.serial_no)}`;
  const qrBuffer = await QRCode.toBuffer(verifyUrl, { width: 130, margin: 1 });

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40 });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const w = doc.page.width;
    doc.rect(0, 0, w, 110).fill('#0A3D91');
    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(26).text('LUMOVIR', 40, 32);
    doc.font('Helvetica').fontSize(12).text('Digital Warranty Certificate', 40, 68);

    doc.fillColor('#000000').font('Helvetica-Bold').fontSize(14).text('Warranty Certificate', 40, 140);

    const rows: Array<[string, string]> = [
      ['Certificate ID (Serial)', serial.serial_no],
      ['Product', product && model ? `${product.name} — ${model.name}` : ''],
      ['Model Code', model?.code || ''],
      ['Customer', customer?.name || ''],
      ['Mobile', customer?.mobile || ''],
      ['Dealer', dealer?.name || ''],
      ['Purchase Date', warranty.purchase_date],
      ['Warranty Expiry', warranty.expiry_date],
      ['Motor Expiry', warranty.motor_expiry_date || '—'],
      ['Electrical Expiry', warranty.electrical_expiry_date || '—'],
      ['Status', warranty.status],
    ];

    let y = 175;
    for (const [label, value] of rows) {
      doc.font('Helvetica-Bold').fontSize(11).text(`${label}:`, 40, y);
      doc.font('Helvetica').fontSize(11).text(String(value), 220, y);
      y += 22;
    }

    doc.image(qrBuffer, 40, y + 10, { width: 110, height: 110 });
    doc.font('Helvetica').fontSize(9).text('Scan to verify this certificate', 165, y + 40);
    doc.text(verifyUrl, 165, y + 56, { width: 380 });

    doc
      .font('Helvetica-Oblique')
      .fontSize(9)
      .text('LUMOVIR — Warranty & Service Management CRM. Demo certificate.', 40, doc.page.height - 55);

    doc.end();
  });
}

export async function simpleTablePdfBuffer(
  title: string,
  headers: string[],
  rows: Array<Array<string | number | null | undefined>>
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40 });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const w = doc.page.width;
    const h = doc.page.height;
    doc.font('Helvetica-Bold').fontSize(16).text(title, 40, 45);

    let y = 85;
    const colW = (w - 80) / Math.max(headers.length, 1);

    doc.font('Helvetica-Bold').fontSize(10);
    headers.forEach((hd, idx) => {
      doc.text(String(hd).slice(0, 26), 40 + idx * colW, y, { width: colW - 4 });
    });
    y += 20;

    doc.font('Helvetica').fontSize(9);
    for (const row of rows.slice(0, 80)) {
      if (y > h - 60) {
        doc.addPage();
        y = 50;
      }
      row.forEach((cell, idx) => {
        doc.text(String(cell ?? '').slice(0, 26), 40 + idx * colW, y, { width: colW - 4 });
      });
      y += 16;
    }

    doc.end();
  });
}

export function toXlsxBuffer(
  title: string,
  headers: string[],
  rows: Array<Array<string | number | null | undefined>>
): Buffer {
  const wb = XLSX.utils.book_new();
  const data = [headers, ...rows.map((r) => r.map((v) => (v === null || v === undefined ? '' : String(v))))];
  const ws = XLSX.utils.aoa_to_sheet(data);
  XLSX.utils.book_append_sheet(wb, ws, title.slice(0, 31));
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}
