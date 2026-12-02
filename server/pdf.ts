import PDFDocument from 'pdfkit';
import {
  SARS_FULL_TAX_INVOICE_THRESHOLD_CENTS,
  calcDocumentTotals,
  calcLineTotalsCents,
  centsToRands,
  formatZAR,
  getDocumentBalance,
  getInvoiceCreditSummary,
  resolveLineVatTreatment,
} from '../shared/money.ts';
import { formatDisplayDate } from '../shared/dates.ts';
import { isValidSAVatNumber } from '../shared/validators.ts';
import type { BusinessSettings, QuoteInvoice, VatTreatment } from '../src/types/index.ts';

const COLORS = {
  ink: '#231F1B',
  terracotta: '#A0431C',
  slate: '#57534E',
  muted: '#78716C',
  border: '#E7E5E4',
  wash: '#F7F5F0',
  danger: '#B91C1C',
  success: '#156363',
};

const VAT_BADGE: Record<VatTreatment, string> = {
  standard: '15%',
  zero_rated: '0%',
  exempt: 'Exempt',
  non_vatable: 'Non-VAT',
};

export function getLegalDocumentHeading(doc: QuoteInvoice, settings: BusinessSettings): string {
  if (doc.type === 'quote') return 'Quotation';
  if (doc.type === 'credit_note') return 'Credit Note';
  const vatRegistered = settings.vatRegistered !== false;
  if (vatRegistered && doc.vatEnabled && isValidSAVatNumber(settings.vatNumber)) {
    return 'Tax Invoice';
  }
  return 'Invoice';
}

function drawTableHeader(pdf: PDFKit.PDFDocument, y: number): number {
  pdf.rect(42, y, 511, 22).fill(COLORS.wash);
  pdf.moveTo(42, y + 22).lineTo(553, y + 22).strokeColor(COLORS.border).lineWidth(0.8).stroke();
  pdf.fillColor(COLORS.slate).fontSize(8.2).font('Helvetica-Bold');
  pdf.text('Description', 48, y + 7, { width: 222 });
  pdf.text('VAT', 274, y + 7, { width: 42, align: 'center' });
  pdf.text('Qty', 318, y + 7, { width: 42, align: 'right' });
  pdf.text('Unit Price', 366, y + 7, { width: 82, align: 'right' });
  pdf.text('Line Total', 452, y + 7, { width: 95, align: 'right' });
  return y + 27;
}

function drawFooter(
  pdf: PDFKit.PDFDocument,
  docNumber: string,
  companyName: string,
  pageNum: number,
  totalPages: number
): void {
  const prevBottomMargin = pdf.page.margins.bottom;
  pdf.page.margins.bottom = 12;
  pdf.moveTo(42, 774).lineTo(553, 774).strokeColor(COLORS.border).lineWidth(0.6).stroke();
  pdf.fillColor(COLORS.muted).fontSize(7.8).font('Helvetica');
  pdf.text(`${companyName || 'CentricLabs Workspace'} · ${docNumber}`, 42, 782, { width: 340, lineBreak: false });
  pdf.text(`Page ${pageNum} of ${totalPages}`, 380, 782, { width: 173, align: 'right', lineBreak: false });
  pdf.page.margins.bottom = prevBottomMargin;
}

export async function generateDocumentPdfBuffer(
  doc: QuoteInvoice,
  settings: BusinessSettings,
  options?: {
    logoBuffer?: Buffer;
    allDocuments?: readonly QuoteInvoice[];
  }
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const pdf = new PDFDocument({
      size: 'A4',
      margin: 42,
      bufferPages: true,
    });
    const chunks: Buffer[] = [];
    pdf.on('data', (chunk: Buffer) => chunks.push(chunk));
    pdf.on('end', () => resolve(Buffer.concat(chunks)));
    pdf.on('error', reject);

    const heading = getLegalDocumentHeading(doc, settings);
    const totals = calcDocumentTotals(doc);
    const creditSummary = getInvoiceCreditSummary(doc, options?.allDocuments);
    const balance = getDocumentBalance(doc, options?.allDocuments);
    const isAbridgedTaxInvoice =
      heading === 'Tax Invoice' &&
      totals.totalCents <= SARS_FULL_TAX_INVOICE_THRESHOLD_CENTS;

    let leftTextX = 42;
    let leftTextWidth = 260;

    if (options?.logoBuffer && options.logoBuffer.length > 0) {
      try {
        pdf.image(options.logoBuffer, 42, 40, { fit: [48, 48] });
        leftTextX = 98;
        leftTextWidth = 210;
      } catch {
        // Ignore unsupported image bytes cleanly and render text-only header
      }
    }

    // Header Left
    pdf.fillColor(COLORS.ink).fontSize(16.5).font('Helvetica-Bold').text(settings.companyName || 'Workspace', leftTextX, 42, {
      width: leftTextWidth,
    });
    pdf.fillColor(COLORS.slate).fontSize(8.8).font('Helvetica');
    let yLeft = Math.max(pdf.y + 2, 62);
    if (settings.address) {
      pdf.text(settings.address, leftTextX, yLeft, { width: leftTextWidth });
      yLeft = pdf.y + 2;
    }
    const taxLine = [
      settings.regNumber ? `Reg: ${settings.regNumber}` : '',
      settings.vatRegistered !== false && settings.vatNumber ? `VAT No: ${settings.vatNumber}` : 'Not VAT registered',
    ]
      .filter(Boolean)
      .join(' · ');
    pdf.text(taxLine, leftTextX, yLeft, { width: leftTextWidth });
    yLeft = pdf.y + 2;
    const contactLine = [settings.phone, settings.email].filter(Boolean).join(' · ');
    if (contactLine) {
      pdf.text(contactLine, leftTextX, yLeft, { width: leftTextWidth });
      yLeft = pdf.y + 2;
    }

    // Header Right
    pdf.fillColor(COLORS.terracotta).fontSize(9.5).font('Helvetica-Bold').text(heading.toUpperCase(), 330, 42, { align: 'right', width: 223 });
    if (isAbridgedTaxInvoice) {
      pdf.fillColor(COLORS.muted).fontSize(7.5).font('Helvetica').text('Section 20(5) Abridged Tax Invoice (≤ R 5 000)', 330, 53, {
        align: 'right',
        width: 223,
      });
    }
    const numberY = isAbridgedTaxInvoice ? 64 : 56;
    pdf.fillColor(COLORS.ink).fontSize(15.5).font('Helvetica-Bold').text(doc.number, 330, numberY, { align: 'right', width: 223 });
    pdf.fillColor(COLORS.slate).fontSize(8.8).font('Helvetica');
    let yRight = numberY + 21;
    pdf.text(`Issue Date: ${formatDisplayDate(doc.issueDate)}`, 330, yRight, { align: 'right', width: 223 });
    yRight += 12;
    if (doc.supplyDate && doc.supplyDate !== doc.issueDate) {
      pdf.text(`Supply Date: ${formatDisplayDate(doc.supplyDate)}`, 330, yRight, { align: 'right', width: 223 });
      yRight += 12;
    }
    pdf.text(
      `${doc.type === 'quote' ? 'Valid Until' : 'Due Date'}: ${formatDisplayDate(doc.dueDate)}`,
      330,
      yRight,
      { align: 'right', width: 223 }
    );
    yRight += 12;
    pdf.text(`Status: ${doc.status}${doc.deliveryStatus ? ` · Delivery: ${doc.deliveryStatus}` : ''}`, 330, yRight, {
      align: 'right',
      width: 223,
    });
    yRight += 12;

    const dividerY = Math.max(yLeft, yRight, 118) + 8;
    pdf.moveTo(42, dividerY).lineTo(553, dividerY).strokeColor(COLORS.border).lineWidth(1).stroke();

    let cursorY = dividerY + 12;

    // Credit Note origin banner
    if (doc.type === 'credit_note') {
      pdf.rect(42, cursorY, 511, 24).fill(COLORS.wash);
      pdf.fillColor(COLORS.terracotta).fontSize(8.8).font('Helvetica-Bold').text(
        `CREDIT NOTE AGAINST ${doc.creditForNumber || doc.creditForDocumentId || 'ORIGINAL INVOICE'}${
          doc.creditNoteKind ? ` · ${doc.creditNoteKind.replace('_', '-').toUpperCase()}` : ''
        }${doc.refundReference ? ` · Refund Ref: ${doc.refundReference}` : ''}`,
        50,
        cursorY + 8,
        { width: 495 }
      );
      cursorY += 32;
    }

    // Billed To & EFT Banking
    const blockY = cursorY;
    pdf.fillColor(COLORS.muted).fontSize(8).font('Helvetica-Bold').text('BILLED TO', 42, blockY);
    pdf.fillColor(COLORS.ink).fontSize(10.5).font('Helvetica-Bold').text(doc.customerCompany || doc.customerName, 42, blockY + 12, { width: 255 });
    pdf.fillColor(COLORS.slate).fontSize(8.8).font('Helvetica').text(doc.customerName, 42, pdf.y + 2, { width: 255 });
    if (doc.customerAddress) pdf.text(doc.customerAddress, 42, pdf.y + 2, { width: 255 });
    if (doc.customerPhone) pdf.text(doc.customerPhone, 42, pdf.y + 2, { width: 255 });
    if (doc.customerVatNumber) {
      pdf.text(`Customer VAT: ${doc.customerVatNumber}`, 42, pdf.y + 2, { width: 255 });
    } else if (doc.customerVatRegistered === false) {
      pdf.text('Customer VAT Status: Non-VAT vendor', 42, pdf.y + 2, { width: 255 });
    }
    const leftEnd = pdf.y;

    pdf.fillColor(COLORS.muted).fontSize(8).font('Helvetica-Bold').text('EFT BANKING DETAILS', 320, blockY, { align: 'right', width: 233 });
    pdf.fillColor(COLORS.ink).fontSize(9.5).font('Helvetica-Bold').text(settings.bankName || 'Not configured', 320, blockY + 12, { align: 'right', width: 233 });
    pdf.fillColor(COLORS.slate).fontSize(8.8).font('Helvetica');
    let bankY = blockY + 25;
    if (settings.accountName) {
      pdf.text(`Account Name: ${settings.accountName}`, 320, bankY, { align: 'right', width: 233 });
      bankY += 12;
    }
    if (settings.accountNumber) {
      pdf.text(`Acc: ${settings.accountNumber} · Branch: ${settings.branchCode || '—'}`, 320, bankY, { align: 'right', width: 233 });
      bankY += 12;
    }
    pdf.text(`Payment Ref: ${doc.number}`, 320, bankY, { align: 'right', width: 233 });
    const rightEnd = bankY + 12;

    let tableY = Math.max(leftEnd, rightEnd) + 14;
    if (tableY > 690) {
      pdf.addPage();
      tableY = 42;
    }
    tableY = drawTableHeader(pdf, tableY);

    // Table Rows with measured multi-line height and repeated headers across page breaks
    const pageBreakThreshold = 735;
    for (const item of doc.items) {
      const lineNet = centsToRands(calcLineTotalsCents(item).netCents);
      const treatment = resolveLineVatTreatment(item, doc);
      const label = item.discountPercent ? `${item.description} (${item.discountPercent}% disc.)` : item.description;

      pdf.font('Helvetica').fontSize(8.8);
      const descHeight = pdf.heightOfString(label, { width: 222 });
      const rowHeight = Math.max(15, descHeight) + 8;

      if (tableY + rowHeight > pageBreakThreshold) {
        pdf.addPage();
        tableY = drawTableHeader(pdf, 42);
      }

      pdf.fillColor(COLORS.ink).fontSize(8.8).font('Helvetica');
      pdf.text(label, 48, tableY, { width: 222 });
      pdf.fillColor(COLORS.slate).fontSize(8.2).text(VAT_BADGE[treatment], 274, tableY + 1, { width: 42, align: 'center' });
      pdf.fillColor(COLORS.ink).fontSize(8.8).text(String(item.quantity), 318, tableY, { width: 42, align: 'right' });
      pdf.text(formatZAR(item.unitPrice), 366, tableY, { width: 82, align: 'right' });
      pdf.font('Helvetica-Bold').text(formatZAR(lineNet), 452, tableY, { width: 95, align: 'right' });

      tableY += rowHeight - 2;
      pdf.moveTo(42, tableY).lineTo(553, tableY).strokeColor(COLORS.border).lineWidth(0.5).stroke();
      tableY += 5;
    }

    // Measure required height for totals + optional payment/credit/notes block before drawing
    const activePayments = (doc.payments || []).filter((p) => !p.reversed);
    const reversedPayments = (doc.payments || []).filter((p) => p.reversed);
    const hasMixedVat =
      totals.zeroRatedSubtotalCents > 0 ||
      totals.exemptSubtotalCents > 0 ||
      totals.nonVatableSubtotalCents > 0;

    let estimatedSummaryHeight = 95;
    if (doc.discountPercent > 0) estimatedSummaryHeight += 15;
    if (hasMixedVat) estimatedSummaryHeight += 52;
    if (creditSummary.creditedTotalCents > 0) estimatedSummaryHeight += 32;
    if (doc.type === 'invoice' && (balance.paidCents > 0 || balance.balanceCents < balance.netTotalCents)) estimatedSummaryHeight += 32;
    if (activePayments.length > 0 || reversedPayments.length > 0) {
      estimatedSummaryHeight += 28 + Math.min(8, (doc.payments || []).length) * 14;
    }
    if (doc.notes) estimatedSummaryHeight += 40;
    if (doc.voidReason) estimatedSummaryHeight += 34;

    if (tableY + estimatedSummaryHeight > 748) {
      pdf.addPage();
      tableY = 44;
    } else {
      tableY += 12;
    }

    const summaryTopY = tableY;
    let sy = summaryTopY;
    pdf.fillColor(COLORS.slate).fontSize(8.8).font('Helvetica');

    pdf.text('Subtotal (Excl. VAT)', 330, sy, { width: 120 });
    pdf.text(formatZAR(totals.subtotal), 452, sy, { width: 95, align: 'right' });
    sy += 15;

    if (doc.discountPercent > 0) {
      pdf.text(`Document Discount (${doc.discountPercent}%)`, 330, sy, { width: 120 });
      pdf.text(`-${formatZAR(totals.discountAmount)}`, 452, sy, { width: 95, align: 'right' });
      sy += 15;
    }

    if (hasMixedVat) {
      if (totals.standardSubtotalCents > 0) {
        pdf.text('Standard-rated (15%)', 330, sy, { width: 120 });
        pdf.text(formatZAR(centsToRands(totals.standardSubtotalCents)), 452, sy, { width: 95, align: 'right' });
        sy += 13;
      }
      if (totals.zeroRatedSubtotalCents > 0) {
        pdf.text('Zero-rated (0%)', 330, sy, { width: 120 });
        pdf.text(formatZAR(centsToRands(totals.zeroRatedSubtotalCents)), 452, sy, { width: 95, align: 'right' });
        sy += 13;
      }
      if (totals.exemptSubtotalCents > 0) {
        pdf.text('VAT Exempt', 330, sy, { width: 120 });
        pdf.text(formatZAR(centsToRands(totals.exemptSubtotalCents)), 452, sy, { width: 95, align: 'right' });
        sy += 13;
      }
      if (totals.nonVatableSubtotalCents > 0) {
        pdf.text('Non-Vatable', 330, sy, { width: 120 });
        pdf.text(formatZAR(centsToRands(totals.nonVatableSubtotalCents)), 452, sy, { width: 95, align: 'right' });
        sy += 13;
      }
    }

    pdf.text(`SA VAT (${totals.vatCents > 0 ? '15%' : '0%'})`, 330, sy, { width: 120 });
    pdf.text(formatZAR(totals.vatAmount), 452, sy, { width: 95, align: 'right' });
    sy += 17;

    pdf.moveTo(330, sy - 4).lineTo(553, sy - 4).strokeColor(COLORS.border).lineWidth(1).stroke();
    pdf.fillColor(COLORS.ink).fontSize(10.8).font('Helvetica-Bold');
    pdf.text(doc.type === 'credit_note' ? 'Total Credit (ZAR)' : 'Total (ZAR)', 330, sy, { width: 120 });
    pdf.text(formatZAR(totals.total), 452, sy, { width: 95, align: 'right' });
    sy += 18;

    if (doc.type === 'invoice' && creditSummary.creditedTotalCents > 0) {
      pdf.fillColor(COLORS.terracotta).fontSize(8.8).font('Helvetica');
      pdf.text(`Credit Notes (${creditSummary.creditNoteCount})`, 330, sy, { width: 120 });
      pdf.text(`-${formatZAR(balance.creditedAmount)}`, 452, sy, { width: 95, align: 'right' });
      sy += 14;
      pdf.fillColor(COLORS.ink).font('Helvetica-Bold');
      pdf.text('Net Invoice Value', 330, sy, { width: 120 });
      pdf.text(formatZAR(balance.netTotal), 452, sy, { width: 95, align: 'right' });
      sy += 15;
    }

    if (doc.type === 'invoice' && (balance.paidCents > 0 || creditSummary.creditedTotalCents > 0)) {
      pdf.fillColor(COLORS.success).fontSize(8.8).font('Helvetica');
      pdf.text('Payments Applied', 330, sy, { width: 120 });
      pdf.text(formatZAR(balance.paidAmount), 452, sy, { width: 95, align: 'right' });
      sy += 14;
      pdf.fillColor(COLORS.ink).font('Helvetica-Bold');
      pdf.text('Balance Due', 330, sy, { width: 120 });
      pdf.text(formatZAR(balance.balanceDue), 452, sy, { width: 95, align: 'right' });
      sy += 16;
    }

    // Left-column Notes / Void banner aligned cleanly with summaryTopY
    let leftNotesY = summaryTopY;
    if (doc.notes) {
      pdf.fillColor(COLORS.muted).fontSize(8).font('Helvetica-Bold').text('NOTES & TERMS', 42, leftNotesY, { width: 265 });
      leftNotesY += 11;
      pdf.fillColor(COLORS.slate).fontSize(8.5).font('Helvetica').text(doc.notes, 42, leftNotesY, { width: 265 });
      leftNotesY = pdf.y + 8;
    }
    if (doc.voidReason) {
      pdf.fillColor(COLORS.danger).fontSize(8.8).font('Helvetica-Bold').text(
        `VOIDED${doc.voidDisposition ? ` (${doc.voidDisposition.replace(/_/g, ' ')})` : ''}: ${doc.voidReason}`,
        42,
        leftNotesY,
        { width: 265 }
      );
      leftNotesY = pdf.y + 6;
    }

    // Payment ledger below summary if present
    let ledgerY = Math.max(sy, leftNotesY) + 12;
    if (doc.payments && doc.payments.length > 0) {
      if (ledgerY > 710) {
        pdf.addPage();
        ledgerY = 44;
      }
      pdf.fillColor(COLORS.muted).fontSize(8).font('Helvetica-Bold').text('PAYMENT & REVERSAL HISTORY', 42, ledgerY);
      ledgerY += 13;
      for (const p of doc.payments) {
        if (ledgerY > 745) {
          pdf.addPage();
          ledgerY = 44;
        }
        const statusTag = p.reversed
          ? `[REVERSED${p.reversalReason ? `: ${p.reversalReason}` : ''}]`
          : p.isRefund || p.amount < 0
          ? '[REFUND]'
          : '';
        pdf.fillColor(p.reversed ? COLORS.muted : COLORS.slate).fontSize(8.2).font('Helvetica');
        pdf.text(
          `${formatDisplayDate(p.date)} · ${p.method}${p.reference ? ` (${p.reference})` : ''} ${statusTag}`,
          42,
          ledgerY,
          { width: 390 }
        );
        pdf.font('Helvetica-Bold').text(formatZAR(p.amount), 445, ledgerY, { width: 102, align: 'right' });
        ledgerY += 13;
      }
    }

    // Render consistent footer and page count on all buffered pages
    const range = pdf.bufferedPageRange();
    for (let i = 0; i < range.count; i++) {
      pdf.switchToPage(range.start + i);
      drawFooter(pdf, doc.number, settings.companyName || 'CentricLabs Workspace', i + 1, range.count);
    }

    pdf.end();
  });
}
