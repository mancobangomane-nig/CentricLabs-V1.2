import PDFDocument from 'pdfkit';
import { calcDocumentTotals, calcLineTotalsCents, centsToRands, formatZAR, getDocumentBalance } from '../shared/money.ts';
import { formatDisplayDate } from '../shared/dates.ts';
import { isValidSAVatNumber } from '../shared/validators.ts';
import type { BusinessSettings, QuoteInvoice } from '../src/types/index.ts';

export function getLegalDocumentHeading(doc: QuoteInvoice, settings: BusinessSettings): string {
  if (doc.type === 'quote') return 'Quotation';
  if (doc.type === 'credit_note') return 'Credit Note';
  if (doc.vatEnabled && isValidSAVatNumber(settings.vatNumber)) {
    return 'Tax Invoice';
  }
  return 'Invoice';
}

export async function generateDocumentPdfBuffer(
  doc: QuoteInvoice,
  settings: BusinessSettings
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const pdf = new PDFDocument({ size: 'A4', margin: 42 });
    const chunks: Buffer[] = [];
    pdf.on('data', (chunk: Buffer) => chunks.push(chunk));
    pdf.on('end', () => resolve(Buffer.concat(chunks)));
    pdf.on('error', reject);

    const heading = getLegalDocumentHeading(doc, settings);
    const totals = calcDocumentTotals(doc);
    const balance = getDocumentBalance(doc);

    // Header
    pdf.fillColor('#1A2B4A').fontSize(18).font('Helvetica-Bold').text(settings.companyName || 'Workspace', 42, 42);
    pdf.fillColor('#475569').fontSize(9).font('Helvetica');
    let yLeft = 66;
    if (settings.address) {
      pdf.text(settings.address, 42, yLeft, { width: 260 });
      yLeft = pdf.y + 2;
    }
    const taxLine = [
      settings.regNumber ? `Reg: ${settings.regNumber}` : '',
      settings.vatNumber ? `VAT No: ${settings.vatNumber}` : 'Not VAT registered',
    ]
      .filter(Boolean)
      .join(' · ');
    pdf.text(taxLine, 42, yLeft);
    yLeft = pdf.y + 2;
    const contactLine = [settings.phone, settings.email].filter(Boolean).join(' · ');
    if (contactLine) {
      pdf.text(contactLine, 42, yLeft);
      yLeft = pdf.y + 2;
    }

    // Right column title + metadata
    pdf.fillColor('#156363').fontSize(10).font('Helvetica-Bold').text(heading.toUpperCase(), 340, 42, { align: 'right', width: 213 });
    pdf.fillColor('#1A2B4A').fontSize(16).font('Helvetica-Bold').text(doc.number, 340, 56, { align: 'right', width: 213 });
    pdf.fillColor('#475569').fontSize(9).font('Helvetica');
    pdf.text(`Issued: ${formatDisplayDate(doc.issueDate)}`, 340, 78, { align: 'right', width: 213 });
    pdf.text(
      `${doc.type === 'quote' ? 'Valid Until' : 'Due Date'}: ${formatDisplayDate(doc.dueDate)}`,
      340,
      91,
      { align: 'right', width: 213 }
    );
    pdf.text(`Status: ${doc.status}`, 340, 104, { align: 'right', width: 213 });

    const dividerY = Math.max(yLeft, 122) + 8;
    pdf.moveTo(42, dividerY).lineTo(553, dividerY).strokeColor('#CBD5E1').lineWidth(1).stroke();

    // Billed To & Banking
    const blockY = dividerY + 14;
    pdf.fillColor('#64748B').fontSize(8.5).font('Helvetica-Bold').text('BILLED TO', 42, blockY);
    pdf.fillColor('#0F172A').fontSize(10.5).font('Helvetica-Bold').text(doc.customerCompany || doc.customerName, 42, blockY + 13);
    pdf.fillColor('#334155').fontSize(9).font('Helvetica').text(doc.customerName, 42, pdf.y + 2);
    if (doc.customerAddress) pdf.text(doc.customerAddress, 42, pdf.y + 2, { width: 250 });
    if (doc.customerPhone) pdf.text(doc.customerPhone, 42, pdf.y + 2);
    if (doc.customerVatNumber) pdf.text(`Customer VAT: ${doc.customerVatNumber}`, 42, pdf.y + 2);
    const leftEnd = pdf.y;

    pdf.fillColor('#64748B').fontSize(8.5).font('Helvetica-Bold').text('EFT BANKING DETAILS', 320, blockY, { align: 'right', width: 233 });
    pdf.fillColor('#0F172A').fontSize(9.5).font('Helvetica-Bold').text(settings.bankName || 'Not configured', 320, blockY + 13, { align: 'right', width: 233 });
    pdf.fillColor('#334155').fontSize(9).font('Helvetica');
    if (settings.accountNumber) {
      pdf.text(`Acc: ${settings.accountNumber} · Branch: ${settings.branchCode || '—'}`, 320, blockY + 26, { align: 'right', width: 233 });
    }
    pdf.text(`Ref: ${doc.number}`, 320, blockY + 39, { align: 'right', width: 233 });

    let tableY = Math.max(leftEnd, blockY + 58) + 18;

    // Table Header
    pdf.rect(42, tableY, 511, 22).fill('#F8FAFC');
    pdf.fillColor('#475569').fontSize(8.5).font('Helvetica-Bold');
    pdf.text('Description', 48, tableY + 7, { width: 245 });
    pdf.text('Qty', 298, tableY + 7, { width: 50, align: 'right' });
    pdf.text('Unit Price', 355, tableY + 7, { width: 85, align: 'right' });
    pdf.text('Line Total', 445, tableY + 7, { width: 102, align: 'right' });
    tableY += 26;

    // Table Rows
    for (const item of doc.items) {
      if (tableY > 710) {
        pdf.addPage();
        tableY = 48;
      }
      const lineNet = centsToRands(calcLineTotalsCents(item).netCents);
      const label = item.discountPercent ? `${item.description} (${item.discountPercent}% disc.)` : item.description;
      pdf.fillColor('#0F172A').fontSize(9).font('Helvetica');
      pdf.text(label, 48, tableY, { width: 245 });
      const rowBottom = Math.max(pdf.y, tableY + 14);
      pdf.text(String(item.quantity), 298, tableY, { width: 50, align: 'right' });
      pdf.text(formatZAR(item.unitPrice), 355, tableY, { width: 85, align: 'right' });
      pdf.font('Helvetica-Bold').text(formatZAR(lineNet), 445, tableY, { width: 102, align: 'right' });
      tableY = rowBottom + 6;
      pdf.moveTo(42, tableY).lineTo(553, tableY).strokeColor('#E2E8F0').lineWidth(0.5).stroke();
      tableY += 6;
    }

    // Totals box
    const summaryY = Math.min(730, tableY + 12);
    pdf.fillColor('#475569').fontSize(9).font('Helvetica');
    let sy = summaryY;
    pdf.text('Subtotal (Excl. VAT)', 340, sy, { width: 110 });
    pdf.text(formatZAR(totals.subtotal), 450, sy, { width: 97, align: 'right' });
    sy += 15;

    if (doc.discountPercent > 0) {
      pdf.text(`Discount (${doc.discountPercent}%)`, 340, sy, { width: 110 });
      pdf.text(`-${formatZAR(totals.discountAmount)}`, 450, sy, { width: 97, align: 'right' });
      sy += 15;
    }

    pdf.text(`SA VAT (${doc.vatEnabled ? '15%' : '0%'})`, 340, sy, { width: 110 });
    pdf.text(formatZAR(totals.vatAmount), 450, sy, { width: 97, align: 'right' });
    sy += 18;

    pdf.moveTo(340, sy - 4).lineTo(553, sy - 4).strokeColor('#CBD5E1').lineWidth(1).stroke();
    pdf.fillColor('#1A2B4A').fontSize(11).font('Helvetica-Bold');
    pdf.text('Total (ZAR)', 340, sy, { width: 110 });
    pdf.text(formatZAR(totals.total), 450, sy, { width: 97, align: 'right' });
    sy += 18;

    if (doc.type === 'invoice' && balance.paidCents > 0) {
      pdf.fillColor('#156363').fontSize(9).font('Helvetica');
      pdf.text('Amount Paid', 340, sy, { width: 110 });
      pdf.text(formatZAR(balance.paidAmount), 450, sy, { width: 97, align: 'right' });
      sy += 14;
      pdf.fillColor('#0F172A').font('Helvetica-Bold');
      pdf.text('Balance Due', 340, sy, { width: 110 });
      pdf.text(formatZAR(balance.balanceDue), 450, sy, { width: 97, align: 'right' });
    }

    if (doc.notes) {
      pdf.fillColor('#475569').fontSize(8.5).font('Helvetica').text(`Notes: ${doc.notes}`, 42, summaryY, { width: 270 });
    }
    if (doc.voidReason) {
      pdf.fillColor('#B91C1C').fontSize(9).font('Helvetica-Bold').text(`VOIDED: ${doc.voidReason}`, 42, summaryY + 34, { width: 270 });
    }

    pdf.end();
  });
}
