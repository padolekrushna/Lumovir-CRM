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
  const verifyUrl = `${frontendUrl}/#/track?tab=warranty&serial=${encodeURIComponent(serial.serial_no)}`;
  const qrBuffer = await QRCode.toBuffer(verifyUrl, { width: 130, margin: 1 });

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40 });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const w = doc.page.width;
    doc.rect(0, 0, w, 110).fill('#0B3D91');
    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(26).text('LUMOVIR', 40, 26);
    doc.fillColor('#38BDF8').font('Helvetica-Bold').fontSize(9.5).text('EVERYDAY INNOVATION', 40, 56);
    doc.fillColor('#FFFFFF').font('Helvetica').fontSize(11.5).text('Digital Warranty Certificate', 40, 76);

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
      .text(
        'LUMOVIR — Everyday Innovation | Customer Care: +91 84211 57307 · Email: contact@lumovir.com',
        40,
        doc.page.height - 55
      );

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
    bullet('Website Portal (Public)', 'Serial number lookup, 3-photo warranty registration, instant PDF certificate with QR verification code, complaint filing, and unified Complaint & Warranty Tracking.');
    bullet('Customer Care Desk (Phone / Call Support)', 'Customer Care agents search any serial, complaint, or mobile number, verify eligibility, register phone warranties or complaints on the customer’s behalf, and update SLA notes.');
    bullet('Role-Based Staff Workspace', 'Direct password authentication across Owner / Super Admin, Service Centre Admin, Field Technician, and Customer Care dashboards with strict operational isolation.');

    heading('2. End-to-End Lifecycle (From Factory Batch to Centre Payout)');
    bullet('Step 1 — Serial Batch & Product Master', 'Owner defines Products & Models (Fan, Mixer, Induction, Iron, Immersion Rod) with standard + component warranty rules and generates formatted batches (LUM-PR-BCF-YYMMDD-0001).');
    bullet('Step 2 — Warranty Registration & QR Certificate', 'Customer registers via Serial + Purchase Date + Dealer Name/Location + 3 compulsory photos, or auto-verifies at complaint time for unregistered valid serials.');
    bullet('Step 3 — Complaint Routing & SLA Timer', 'Submitting a complaint matches customer PIN code to an active Service Centre (Local Rs.180 = 48h SLA, Outside/Far Rs.300 = 72h SLA). Unmapped PINs go directly to Owner Unassigned Queue.');
    bullet('Step 4 — Field Repair & Spare Parts', 'Centre Admin assigns an internal technician. Technician marks job In Progress, consumes Good stock parts (validated in real time), records alternate mobile if needed, and submits the Service Report.');
    bullet('Step 5 — Happy Code Verification', 'Submitting the Service Report sends a random 6-digit Happy Code to the customer via SMS/WhatsApp (hidden from staff). 3 wrong attempts lock verification for 30 minutes and alert the Owner.');
    bullet('Step 6 — Automated Centre Settlement & Rating', 'Closing via Happy Code creates a Pending payout (Rs.180 Local / Rs.300 Outside/Far) for Owner Approval and Payment Reference recording, while monthly A/B/C grading scores centres automatically.');

    addFooter(1);
    doc.addPage();

    heading('3. Every User Role: Viewpoint & Daily Workflow', 46);
    bullet('Owner / Super Admin (Full System Control)', 'Views live KPI & district/monthly charts, acts on SLA/Replacement/Stock/Backup alerts, manages Products/Models/Problem Lists, generates & exports Serial Batches, manually verifies/transfers warranties, reassigns/reopens/cancels/overrides complaints, manages Centres, PINs, Dealers, Staff (including technician deletion), approves Stock/Replacements/Payments, reviews Activity Audit Logs, and runs Data Backups & Restore verification.');
    bullet('Service Centre Admin (Branch Execution)', 'Operates strictly within their own Centre. Sees assigned jobs, creates/manages internal Technicians (Name + Mobile), assigns jobs, enters service reports/parts on behalf of field staff, requests warehouse stock, confirms deliveries with mismatch/discrepancy reporting, logs defective Return Challans, raises unit Replacement requests, and downloads centre payment statements & A/B/C rating breakdowns.');
    bullet('Field Technician (Mobile Job Queue)', 'Operates strictly on jobs assigned to them. Views customer address, PIN SLA timer, product & problem notes, marks job In Progress, logs Alternate Mobile without overwriting original customer records, logs parts used, requests unit replacement when unrepairable, submits completion Service Report, and verifies customer Happy Code to close.');
    bullet('Customer Care Team (Frontline Assistance)', 'Searches any serial or customer phone during calls, checks warranty validity and prior complaint history, registers warranties or complaints via phone channel with media notes, and updates delayed SLA tickets without billing or admin deletion powers.');
    bullet('Customer (Self-Service Lookup)', 'Registers warranty in seconds, downloads verified QR PDF certificate, submits complaints (even on valid unregistered serials by supplying Dealer Name/Location & Purchase Date), and tracks live Complaint & Warranty status in one place.');
    bullet('Dealer / Retailer Reference', 'Automatically captured and searchable across all purchases without login friction, powering Dealer-wise warranty and failure analytics.');

    heading('4. Key Business Rules & Calculations');
    bullet('Warranty Policy Matrix', 'Ceiling / Table / Pedestal / Wall Fans: 24 months. Immersion Rod & Electric Iron: 12 months. Induction Cooktop: 12 months. Mixer Grinder: 60 months (5 yr) Motor + 24 months (2 yr) Electrical.');
    bullet('SLA Clock & Overrun Buffer', 'Local PIN (Rs.180 fee) = 48h SLA resolution period. Outside/Far PIN (Rs.300 fee) = 72h SLA resolution period. Unmapped PIN routes to Owner Unassigned Queue.');
    bullet('Centre Settlement & Rating Weights', 'Standard warranty payouts: Local Rs.180, Outside/Far Rs.300 (strictly Pending -> Approved -> Paid with Owner reference ID). Monthly Rating = Customer Feedback (40%) + SLA Resolution (25%) + Pending Load (20%) + Defective Part Returns (15%). Grade A >= 90, B >= 75, C < 75.');
    bullet('Inventory & Challan Governance', 'Dual Good/Defective buckets at Warehouse & each Centre. Stock requests generate Transfer Challans; Owners can revise/cancel challans with audit history and confirm defective Return Challans into Warehouse Defective stock.');

    addFooter(2);
    doc.end();
  });
}

function fmtMoneyPdf(n: number | null | undefined): string {
  const num = Number(n || 0);
  return `Rs. ${num.toFixed(2)}`;
}

export async function salesInvoicePdfBuffer(inv: {
  invoice_no: string;
  invoice_date: string;
  buyer_type: string;
  buyer_name: string;
  buyer_mobile?: string | null;
  buyer_gstin?: string | null;
  buyer_address?: string | null;
  gst_type: 'cgst_sgst' | 'igst' | 'none';
  subtotal: number;
  gst_total: number;
  cgst_amount: number;
  sgst_amount: number;
  igst_amount: number;
  grand_total: number;
  paid_amount: number;
  balance_due: number;
  payment_status: string;
  notes?: string | null;
  docTitle?: string;
  partyLabel?: string;
  items: Array<{
    item_type: string;
    product_name?: string | null;
    range_name?: string | null;
    model_name?: string | null;
    model_code?: string | null;
    part_name?: string | null;
    qty: number;
    rate: number;
    gst_percent: number;
    taxable_amount: number;
    gst_amount: number;
    line_total: number;
    batch_no?: string | null;
    serial_nos?: string[];
    stock_condition?: string | null;
  }>;
  payments: Array<{
    paid_at: string;
    mode: string;
    reference_id?: string | null;
    amount: number;
  }>;
}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40 });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const w = doc.page.width;
    const h = doc.page.height;

    doc.rect(0, 0, w, 92).fill('#0B3D91');
    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(22).text('LUMOVIR', 40, 22);
    doc.fillColor('#38BDF8').font('Helvetica-Bold').fontSize(8.5).text('EVERYDAY INNOVATION', 40, 48);
    doc.fillColor('#DCE8FF').font('Helvetica').fontSize(9.5).text('Home Appliances · Pune, Maharashtra', 40, 62);
    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(16).text(inv.docTitle || 'TAX INVOICE', w - 220, 26, { width: 180, align: 'right' });
    doc.fillColor('#DCE8FF').font('Helvetica').fontSize(9.5).text(inv.invoice_no, w - 220, 48, { width: 180, align: 'right' });
    doc.fillColor('#FCD34D').font('Helvetica-Bold').fontSize(9).text(`Status: ${String(inv.payment_status).toUpperCase()}`, w - 220, 63, { width: 180, align: 'right' });

    let y = 110;
    doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(10).text(inv.partyLabel || 'BILL TO:', 40, y);
    doc.font('Helvetica-Bold').fontSize(11).text(inv.buyer_name, 40, y + 14, { width: 290 });
    doc.font('Helvetica').fontSize(9).fillColor('#475569');
    let by = y + 29;
    doc.text(`Buyer Type: ${String(inv.buyer_type || '').toUpperCase()}`, 40, by); by += 13;
    if (inv.buyer_mobile) { doc.text(`Mobile: ${inv.buyer_mobile}`, 40, by); by += 13; }
    if (inv.buyer_gstin) { doc.text(`GSTIN: ${inv.buyer_gstin}`, 40, by); by += 13; }
    if (inv.buyer_address) { doc.text(`Address: ${inv.buyer_address}`, 40, by, { width: 280 }); by += 24; }

    doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(9.5).text('INVOICE DETAILS:', 350, y);
    doc.font('Helvetica').fontSize(9.5).fillColor('#334155');
    doc.text(`Invoice No: ${inv.invoice_no}`, 350, y + 15);
    doc.text(`Invoice Date: ${inv.invoice_date}`, 350, y + 29);
    doc.text(`GST Mode: ${inv.gst_type === 'igst' ? 'IGST (Inter-State)' : inv.gst_type === 'none' ? 'No GST' : 'CGST + SGST'}`, 350, y + 43);

    y = Math.max(by + 12, y + 76);

    // Table header
    doc.rect(40, y, w - 80, 22).fill('#F1F5F9');
    doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(8.5);
    doc.text('#', 46, y + 6, { width: 20 });
    doc.text('Item Description (Product / Model / Part)', 66, y + 6, { width: 210 });
    doc.text('Qty', 280, y + 6, { width: 35, align: 'right' });
    doc.text('Rate', 320, y + 6, { width: 58, align: 'right' });
    doc.text('GST %', 382, y + 6, { width: 38, align: 'right' });
    doc.text('GST Amt', 424, y + 6, { width: 58, align: 'right' });
    doc.text('Line Total', 486, y + 6, { width: 65, align: 'right' });
    y += 26;

    inv.items.forEach((it, idx) => {
      if (y > h - 180) { doc.addPage(); y = 48; }
      const title =
        it.item_type === 'part'
          ? `${it.part_name || 'Spare Part'}${it.model_name ? ' (' + it.model_name + ')' : ''}`
          : `${it.product_name || ''} ${it.range_name ? '› ' + it.range_name : ''} › ${it.model_name || it.model_code || 'Model'}`.trim();
      doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(9).text(String(idx + 1), 46, y, { width: 20 });
      doc.font('Helvetica').fontSize(9).text(title, 66, y, { width: 210 });
      doc.text(String(it.qty), 280, y, { width: 35, align: 'right' });
      doc.text(it.rate.toFixed(2), 320, y, { width: 58, align: 'right' });
      doc.text(`${it.gst_percent}%`, 382, y, { width: 38, align: 'right' });
      doc.text(it.gst_amount.toFixed(2), 424, y, { width: 58, align: 'right' });
      doc.font('Helvetica-Bold').text(it.line_total.toFixed(2), 486, y, { width: 65, align: 'right' });
      y += 16;

      const metaParts: string[] = [];
      if (it.stock_condition) {
        metaParts.push(`Condition: ${String(it.stock_condition).toLowerCase() === 'defective' ? 'Defective' : 'Good'}`);
      }
      if (it.batch_no) {
        metaParts.push(`Batch: ${it.batch_no}`);
      }
      if (it.serial_nos && it.serial_nos.length > 0) {
        const sList = it.serial_nos;
        const sText =
          sList.length <= 4
            ? sList.join(', ')
            : `${sList[0]} … ${sList[sList.length - 1]} (${sList.length} serials)`;
        metaParts.push(`Serials: ${sText}`);
      }
      if (metaParts.length > 0) {
        doc
          .fillColor(String(it.stock_condition).toLowerCase() === 'defective' ? '#B91C1C' : '#475569')
          .font('Helvetica')
          .fontSize(7.8)
          .text(metaParts.join(' · '), 66, y, { width: 470 });
        y += 14;
      }
      doc.moveTo(40, y).lineTo(w - 40, y).strokeColor('#E2E8F0').stroke();
      y += 6;
    });

    y += 8;
    if (y > h - 180) { doc.addPage(); y = 48; }

    // Totals box on right
    const sumX = 330;
    doc.rect(sumX, y, w - 40 - sumX, 108).fill('#F8FAFC').stroke('#CBD5E1');
    let sy = y + 10;
    const sumRow = (lbl: string, val: string, bold = false, color = '#0F172A') => {
      doc.fillColor(color).font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9.5);
      doc.text(lbl, sumX + 10, sy, { width: 115 });
      doc.text(val, sumX + 125, sy, { width: w - 40 - sumX - 135, align: 'right' });
      sy += 16;
    };
    sumRow('Taxable Subtotal:', fmtMoneyPdf(inv.subtotal));
    if (inv.gst_type === 'cgst_sgst') {
      sumRow('CGST + SGST:', `${fmtMoneyPdf(inv.cgst_amount)} + ${fmtMoneyPdf(inv.sgst_amount)}`);
    } else if (inv.gst_type === 'igst') {
      sumRow('IGST:', fmtMoneyPdf(inv.igst_amount));
    } else {
      sumRow('GST:', 'Rs. 0.00');
    }
    sumRow('Grand Total:', fmtMoneyPdf(inv.grand_total), true, '#0B3D91');
    sumRow('Paid Amount:', fmtMoneyPdf(inv.paid_amount), false, '#047857');
    sumRow('Balance Due:', fmtMoneyPdf(inv.balance_due), true, inv.balance_due > 0 ? '#B45309' : '#047857');

    if (inv.notes) {
      doc.fillColor('#334155').font('Helvetica-Bold').fontSize(9).text('Notes:', 40, y + 6);
      doc.font('Helvetica').fontSize(8.8).text(inv.notes, 40, y + 20, { width: 270 });
    }

    y += 126;
    if (inv.payments && inv.payments.length > 0) {
      if (y > h - 100) { doc.addPage(); y = 48; }
      doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(10).text('Payment History', 40, y);
      y += 16;
      for (const p of inv.payments) {
        if (y > h - 60) { doc.addPage(); y = 48; }
        doc.font('Helvetica').fontSize(8.8).fillColor('#334155').text(
          `${p.paid_at} · ${p.mode}${p.reference_id ? ' (' + p.reference_id + ')' : ''} — ${fmtMoneyPdf(p.amount)}`,
          40,
          y
        );
        y += 14;
      }
    }

    doc
      .fillColor('#64748B')
      .font('Helvetica-Oblique')
      .fontSize(8.5)
      .text(
        'LUMOVIR — Everyday Innovation | Customer Care: +91 84211 57307 · Email: contact@lumovir.com',
        40,
        h - 42,
        { width: w - 80, align: 'center' }
      );
    doc.end();
  });
}

export async function purchaseBillPdfBuffer(bill: {
  purchase_no: string;
  bill_date: string;
  supplier_bill_no?: string | null;
  vendor_name: string;
  vendor_mobile?: string | null;
  vendor_gstin?: string | null;
  vendor_address?: string | null;
  gst_type: 'cgst_sgst' | 'igst' | 'none';
  subtotal: number;
  gst_total: number;
  cgst_amount: number;
  sgst_amount: number;
  igst_amount: number;
  grand_total: number;
  paid_amount: number;
  balance_due: number;
  payment_status: string;
  notes?: string | null;
  items: Array<{
    item_type: string;
    product_name?: string | null;
    range_name?: string | null;
    model_name?: string | null;
    model_code?: string | null;
    part_name?: string | null;
    qty: number;
    rate: number;
    gst_percent: number;
    taxable_amount: number;
    gst_amount: number;
    line_total: number;
    batch_no?: string | null;
    stock_condition?: string | null;
  }>;
  payments: Array<{
    paid_at: string;
    mode: string;
    reference_id?: string | null;
    amount: number;
  }>;
}): Promise<Buffer> {
  return salesInvoicePdfBuffer({
    docTitle: 'PURCHASE BILL',
    partyLabel: 'SUPPLIER / VENDOR:',
    invoice_no: `${bill.purchase_no}${bill.supplier_bill_no ? ' / Ref: ' + bill.supplier_bill_no : ''}`,
    invoice_date: bill.bill_date,
    buyer_type: 'SUPPLIER / VENDOR',
    buyer_name: bill.vendor_name,
    buyer_mobile: bill.vendor_mobile,
    buyer_gstin: bill.vendor_gstin,
    buyer_address: bill.vendor_address,
    gst_type: bill.gst_type,
    subtotal: bill.subtotal,
    gst_total: bill.gst_total,
    cgst_amount: bill.cgst_amount,
    sgst_amount: bill.sgst_amount,
    igst_amount: bill.igst_amount,
    grand_total: bill.grand_total,
    paid_amount: bill.paid_amount,
    balance_due: bill.balance_due,
    payment_status: bill.payment_status,
    notes: bill.notes,
    items: bill.items.map((it) => ({ ...it, serial_nos: [] })),
    payments: bill.payments,
  });
}

