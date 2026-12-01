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
    doc.rect(0, 0, w, 110).fill('#0B3D91');
    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(26).text('LUMOVIR', 40, 32);
    doc.font('Helvetica').fontSize(12).text('Digital Warranty Certificate', 40, 68);

    doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(14).text('Warranty Certificate', 40, 136);

    const rows: Array<[string, string]> = [
      ['Certificate ID (Serial)', serial.serial_no],
      ['Product', product && model ? `${product.name} — ${model.name}` : ''],
      ['Model Code', model?.code || ''],
      ['Customer', customer?.name || ''],
      ['Mobile', customer?.mobile || ''],
      ['Dealer & City', dealer ? `${dealer.name}${dealer.city ? ' (' + dealer.city + ')' : ''}` : ''],
      ['Purchase Date', warranty.purchase_date],
      ['Invoice No', warranty.invoice_no || '—'],
      ['Warranty Expiry', warranty.expiry_date],
      ['Motor Expiry', warranty.motor_expiry_date || '—'],
      ['Electrical Expiry', warranty.electrical_expiry_date || '—'],
      ['Manual Verification', warranty.manual_verified ? `Verified (${warranty.manual_verified_by || 'Owner'})` : 'Auto-registered'],
      ['Status', warranty.status],
    ];

    let y = 170;
    for (const [label, value] of rows) {
      doc.font('Helvetica-Bold').fontSize(10.5).text(`${label}:`, 40, y);
      doc.font('Helvetica').fontSize(10.5).text(String(value), 220, y);
      y += 21;
    }

    doc.image(qrBuffer, 40, y + 12, { width: 110, height: 110 });
    doc.font('Helvetica-Bold').fontSize(9.5).text('Scan QR to verify authenticity', 165, y + 36);
    doc.font('Helvetica').fontSize(8.5).fillColor('#475569').text(verifyUrl, 165, y + 52, { width: 380 });

    doc
      .fillColor('#64748B')
      .font('Helvetica-Oblique')
      .fontSize(9)
      .text('LUMOVIR — Warranty & Service Management CRM. Valid subject to terms of purchase.', 40, doc.page.height - 55);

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
    const colW = (w - 80) / Math.max(headers.length, 1);

    const drawHeader = (startY: number) => {
      doc.fillColor('#0B3D91').font('Helvetica-Bold').fontSize(10);
      headers.forEach((hd, idx) => {
        doc.text(String(hd).slice(0, 26), 40 + idx * colW, startY, { width: colW - 4 });
      });
      doc.moveTo(40, startY + 15).lineTo(w - 40, startY + 15).strokeColor('#CBD5E1').stroke();
      return startY + 22;
    };

    doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(15).text(title, 40, 42);
    doc.fillColor('#64748B').font('Helvetica').fontSize(9).text(`Generated: ${new Date().toISOString().slice(0, 10)} · Rows: ${rows.length}`, 40, 62);

    let y = drawHeader(86);

    doc.fillColor('#0F172A').font('Helvetica').fontSize(9);
    for (const row of rows.slice(0, 200)) {
      if (y > h - 60) {
        doc.addPage();
        y = drawHeader(48);
        doc.fillColor('#0F172A').font('Helvetica').fontSize(9);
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

export async function crmBlueprintPdfBuffer(): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 42 });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const w = doc.page.width;
    const h = doc.page.height;

    const addFooter = (pageNum: number) => {
      doc
        .fillColor('#64748B')
        .font('Helvetica')
        .fontSize(8.5)
        .text(`LUMOVIR CRM · Complete Platform Guide & Role Workflows   |   Page ${pageNum}`, 42, h - 36, {
          width: w - 84,
          align: 'right',
        });
    };

    const heading = (text: string, yPos?: number) => {
      if (yPos !== undefined) doc.y = yPos;
      if (doc.y > h - 110) {
        doc.addPage();
      }
      doc.moveDown(0.5);
      doc.fillColor('#0B3D91').font('Helvetica-Bold').fontSize(13.5).text(text);
      doc.moveTo(42, doc.y + 2).lineTo(w - 42, doc.y + 2).strokeColor('#DCE3EF').stroke();
      doc.moveDown(0.4);
      doc.fillColor('#0F172A').font('Helvetica').fontSize(9.8);
    };

    const bullet = (title: string, desc: string) => {
      if (doc.y > h - 70) doc.addPage();
      doc.font('Helvetica-Bold').fontSize(9.8).fillColor('#0F172A').text(`• ${title}: `, { continued: true });
      doc.font('Helvetica').fillColor('#334155').text(desc, { lineGap: 2 });
      doc.moveDown(0.2);
    };

    // Cover Banner (Page 1)
    doc.rect(0, 0, w, 132).fill('#0B3D91');
    doc.fillColor('#F59E0B').font('Helvetica-Bold').fontSize(10).text('SOFTWARE SYSTEM BLUEPRINT · SRD v1.0', 42, 30);
    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(24).text('LUMOVIR CRM', 42, 48);
    doc
      .fillColor('#DCE8FF')
      .font('Helvetica')
      .fontSize(11.5)
      .text('Warranty, Service Operations, Spare Parts & Settlement Guide Across All User Perspectives', 42, 82, {
        width: w - 84,
      });

    doc.y = 152;
    heading('1. Platform Architecture & 3 Service Channels');
    bullet('Website Portal (Public)', 'Serial number lookup, 3-photo warranty registration, instant PDF certificate with QR verification code, complaint filing, and live status timeline.');
    bullet('Customer Care Desk (Phone / Call Support)', 'Customer Care agents search any serial or mobile number, verify eligibility, register phone warranties or complaints on the customer’s behalf, and check status.');
    bullet('Customer Portal (Self-Service)', 'Customers inspect all registered products, dual motor/electrical warranty dates, Happy Codes, technician assignments, service reports, and submit 1–5 star ratings.');
    bullet('Role-Based Staff Workspace', 'Role switcher allows instant exploration across Owner / Super Admin, Service Centre Admin, Field Technician, and Customer Care without losing access controls.');

    heading('2. End-to-End Lifecycle (From Factory Batch to Centre Payout)');
    bullet('Step 1 — Serial Batch & Product Master', 'Owner defines Products & Models (Fan, Mixer, Induction, Iron, Immersion Rod) with standard + component warranty rules and generates formatted batches (LUM-PR-BCF-YYMMDD-0001).');
    bullet('Step 2 — Warranty Registration & QR Certificate', 'Customer registers via Serial + Purchase Date + Dealer Name/Location + 3 compulsory photos, or auto-verifies at complaint time for unregistered valid serials.');
    bullet('Step 3 — Complaint Routing & SLA Timer', 'Submitting a complaint matches customer PIN code to an active Service Centre (Local = 72h SLA, Outside/Far = 96h SLA). Unmapped PINs go directly to Owner Unassigned Queue.');
    bullet('Step 4 — Field Repair & Spare Parts', 'Centre Admin assigns an internal technician. Technician marks job In Progress, consumes Good stock parts (validated in real time), records alternate mobile if needed, and submits the Service Report.');
    bullet('Step 5 — Happy Code Verification', 'Submitting the Service Report generates a random 6-digit Happy Code for the customer only (hidden from staff). 3 wrong attempts lock verification for 30 minutes and alert the Owner.');
    bullet('Step 6 — Automated Centre Settlement & Rating', 'Closing via Happy Code creates a Pending payout (Rs.180 Local / Rs.300 Outside/Far) for Owner Approval and Payment Reference recording, while monthly A/B/C grading scores centres automatically.');

    addFooter(1);
    doc.addPage();

    heading('3. Every User Role: Viewpoint & Daily Workflow', 46);
    bullet('Owner / Super Admin (Full System Control)', 'Views live KPI & district/monthly charts, acts on SLA/Replacement/Stock/Backup alerts, manages Products/Models/Problem Lists, generates & exports Serial Batches, manually verifies/transfers warranties, reassigns/reopens/cancels/overrides complaints, manages Centres, PINs, Dealers, Staff (including technician deletion), approves Stock/Replacements/Payments, reviews Activity Audit Logs, and runs Data Backups & Restore verification.');
    bullet('Service Centre Admin (Branch Execution)', 'Operates strictly within their own Centre. Sees assigned jobs, creates/manages internal Technicians (Name + Mobile), assigns jobs, enters service reports/parts on behalf of field staff, requests warehouse stock, confirms deliveries with mismatch/discrepancy reporting, logs defective Return Challans, raises unit Replacement requests, and downloads centre payment statements & A/B/C rating breakdowns.');
    bullet('Field Technician (Mobile Job Queue)', 'Operates strictly on jobs assigned to them. Views customer address, PIN SLA timer, product & problem notes, marks job In Progress, logs Alternate Mobile without overwriting original customer records, logs parts used, requests unit replacement when unrepairable, submits completion Service Report, and verifies customer Happy Code to close.');
    bullet('Customer Care Team (Frontline Assistance)', 'Searches any serial or customer phone during calls, checks warranty validity and prior complaint history, registers warranties or complaints via phone channel with media notes, and updates delayed SLA tickets without billing or admin deletion powers.');
    bullet('Customer (Owner of Product)', 'Registers warranty in seconds, downloads verified QR PDF certificate, submits complaints (even on valid unregistered serials by supplying Dealer Name/Location & Purchase Date), views live timeline stages, reads Happy Code securely in portal, and posts post-service 1–5 star feedback.');
    bullet('Dealer / Retailer Reference', 'Automatically captured and searchable across all purchases without login friction, powering Dealer-wise warranty and failure analytics.');

    heading('4. Key Business Rules & Calculations');
    bullet('Warranty Policy Matrix', 'Ceiling / Table / Pedestal / Wall Fans: 24 months. Immersion Rod & Electric Iron: 12 months. Induction Cooktop: 12 months. Mixer Grinder: 60 months (5 yr) Motor + 24 months (2 yr) Electrical.');
    bullet('SLA Clock & Overrun Buffer', 'Local PIN = 48h target / 72h SLA alert threshold. Outside/Far PIN = 72h target / 96h SLA threshold. Unmapped PIN routes to Owner Unassigned Queue.');
    bullet('Centre Settlement & Rating Weights', 'Standard warranty payouts: Local Rs.180, Outside/Far Rs.300 (strictly Pending -> Approved -> Paid with Owner reference ID). Monthly Rating = Customer Feedback (40%) + SLA Resolution (25%) + Pending Load (20%) + Defective Part Returns (15%). Grade A >= 90, B >= 75, C < 75.');
    bullet('Inventory & Challan Governance', 'Dual Good/Defective buckets at Warehouse & each Centre. Stock requests generate Transfer Challans; Owners can revise/cancel challans with audit history and confirm defective Return Challans into Warehouse Defective stock.');

    addFooter(2);
    doc.end();
  });
}
