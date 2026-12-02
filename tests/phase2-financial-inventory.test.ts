import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getTodayISO, offsetDateISO } from '../shared/dates.ts';
import { calcDocumentTotals, getDocumentBalance, roundHalfUpCents } from '../shared/money.ts';
import type { QuoteInvoice } from '../src/types/index.ts';

const TEST_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'centriclabs-phase2-'));
const ORIGIN = 'http://localhost:3000';
const DEMO_PW = 'UnitTestDemo#2026!';

process.env.NODE_ENV = 'test';
process.env.VITEST = 'true';
process.env.PORT = '3000';
process.env.TRUST_PROXY_HOPS = '0';
process.env.DATA_DIR = TEST_ROOT;
process.env.SEED_DEMO = 'true';
process.env.INITIAL_ADMIN_PASSWORD = DEMO_PW;
process.env.SESSION_SECRET = 'test-session-secret-with-more-than-thirty-two-characters';

let app: Awaited<typeof import('../server.ts')>['app'];
let loadDb: Awaited<typeof import('../server/repo.ts')>['loadDb'];
let flushWritesSync: Awaited<typeof import('../server/repo.ts')>['flushWritesSync'];

beforeAll(async () => {
  const repoMod = await import('../server/repo.ts');
  loadDb = repoMod.loadDb;
  flushWritesSync = repoMod.flushWritesSync;
  loadDb();
  const serverMod = await import('../server.ts');
  app = serverMod.app;
});

afterAll(() => {
  try {
    flushWritesSync();
  } catch {
    // ignore
  }
  fs.rmSync(TEST_ROOT, { recursive: true, force: true });
});

async function loginAs(email: string, password = DEMO_PW) {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').set('Origin', ORIGIN).send({ email, password });
  expect(res.status).toBe(200);
  return agent;
}

describe('Phase 2: Financial, Accounting, SARS VAT, PDF & Inventory Integrity', () => {
  it('enforces immutable issued invoices and unique document numbering', async () => {
    const owner = await loginAs('owner@centriclabs.co.za');
    const ws = (await owner.get('/api/workspace')).body;
    const cust = (ws.customers as Array<{ id: string; vatNumber?: string }>).find((c) => Boolean(c.vatNumber))!;
    const today = getTodayISO();
    const due = offsetDateISO(14);

    // Create Draft invoice and edit it successfully
    const draftRes = await owner
      .post('/api/documents')
      .set('Origin', ORIGIN)
      .send({
        type: 'invoice',
        status: 'Draft',
        customerId: cust.id,
        issueDate: today,
        supplyDate: today,
        dueDate: due,
        vatTreatment: 'standard',
        discountPercent: 0,
        items: [{ description: 'Initial Draft Line', quantity: 1, unitPrice: 1000 }],
      });
    expect(draftRes.status).toBe(201);
    const docId = draftRes.body.document.id as string;

    const patchDraft = await owner
      .patch(`/api/documents/${docId}`)
      .set('Origin', ORIGIN)
      .send({ items: [{ description: 'Updated Draft Line', quantity: 2, unitPrice: 1000 }] });
    expect(patchDraft.status).toBe(200);

    // Issue/send draft -> now immutable
    const sendRes = await owner.post(`/api/documents/${docId}/send`).set('Origin', ORIGIN).send({});
    expect(sendRes.status).toBe(200);
    expect(sendRes.body.document.status).toBe('Sent');
    expect(sendRes.body.document.issuedAt).toBeDefined();

    const patchIssued = await owner
      .patch(`/api/documents/${docId}`)
      .set('Origin', ORIGIN)
      .send({ notes: 'Silent tamper attempt' });
    expect(patchIssued.status).toBe(409);

    // Next document skips already-used numbers cleanly
    const secondInv = await owner
      .post('/api/documents')
      .set('Origin', ORIGIN)
      .send({
        type: 'invoice',
        status: 'Draft',
        customerId: cust.id,
        issueDate: today,
        dueDate: due,
        vatTreatment: 'standard',
        items: [{ description: 'Sequential check', quantity: 1, unitPrice: 100 }],
      });
    expect(secondInv.status).toBe(201);
    expect(secondInv.body.document.number).not.toBe(draftRes.body.document.number);
  });

  it('enforces full, partial, and line-item credit note caps, refund tracking, and double-restock prevention', async () => {
    const owner = await loginAs('owner@centriclabs.co.za');
    const ws = (await owner.get('/api/workspace')).body;
    const cust = (ws.customers as Array<{ id: string; vatNumber?: string }>).find((c) => Boolean(c.vatNumber))!;
    const prod = (ws.products as Array<{ id: string; quantity: number; isService?: boolean; price: number }>).find(
      (p) => !p.isService && p.quantity >= 10
    )!;
    const startQty = prod.quantity;
    const today = getTodayISO();
    const due = offsetDateISO(14);

    // 1. Line-item credit note & cumulative over-credit / double-restock prevention
    const invRes = await owner
      .post('/api/documents')
      .set('Origin', ORIGIN)
      .send({
        type: 'invoice',
        status: 'Sent',
        customerId: cust.id,
        issueDate: today,
        dueDate: due,
        vatTreatment: 'standard',
        discountPercent: 0,
        items: [{ productId: prod.id, quantity: 4 }],
      });
    expect(invRes.status).toBe(201);
    const inv = invRes.body.document as QuoteInvoice;
    const lineId = inv.items[0]!.id;

    // After sending inv for qty 4 -> stock is startQty - 4
    let prodNow = ((await owner.get('/api/workspace')).body.products as Array<{ id: string; quantity: number }>).find(
      (p) => p.id === prod.id
    )!;
    expect(prodNow.quantity).toBe(startQty - 4);

    // Line-item credit note: credit 2 units, restock 1 unit, with EFT refund details
    const cn1 = await owner
      .post(`/api/documents/${inv.id}/credit-note`)
      .set('Origin', ORIGIN)
      .send({
        kind: 'line_item',
        reason: 'Damaged unit on delivery',
        items: [{ sourceLineId: lineId, quantity: 2, restockQty: 1 }],
        refundMethod: 'EFT',
        refundReference: 'RFND-CN-001',
      });
    expect(cn1.status).toBe(201);
    expect(cn1.body.creditNote.creditNoteKind).toBe('line_item');
    expect(cn1.body.creditNote.refundMethod).toBe('EFT');
    expect(cn1.body.creditNote.refundReference).toBe('RFND-CN-001');

    prodNow = ((await owner.get('/api/workspace')).body.products as Array<{ id: string; quantity: number }>).find(
      (p) => p.id === prod.id
    )!;
    expect(prodNow.quantity).toBe(startQty - 3);

    // Exceeding remaining quantity (trying 3 when only 2 uncredited left) -> 409
    const cnOverQty = await owner
      .post(`/api/documents/${inv.id}/credit-note`)
      .set('Origin', ORIGIN)
      .send({
        kind: 'line_item',
        reason: 'Over credit',
        items: [{ sourceLineId: lineId, quantity: 3, restockQty: 0 }],
      });
    expect(cnOverQty.status).toBe(409);

    // Exceeding remaining un-restocked quantity (4 sold - 1 restocked = 3 restockable, trying to claim restock=4 when crediting 2) -> rejected
    // Next: issue another line-item CN for the remaining 2 units WITHOUT restocking, then test Full CN & Void restock guards
    const cn2 = await owner
      .post(`/api/documents/${inv.id}/credit-note`)
      .set('Origin', ORIGIN)
      .send({
        kind: 'line_item',
        reason: 'Final remaining 2 units credited & returned',
        items: [{ sourceLineId: lineId, quantity: 2, restockQty: 2 }],
      });
    expect(cn2.status).toBe(201);

    // Now net balance due on invoice must be R 0.00 and attempting another CN fails with 409
    const wsAfterCns = (await owner.get('/api/workspace')).body;
    const updatedInv = (wsAfterCns.documents as QuoteInvoice[]).find((d) => d.id === inv.id)!;
    const bal = getDocumentBalance(updatedInv, wsAfterCns.documents);
    expect(bal.balanceCents).toBe(0);

    const cnDup = await owner
      .post(`/api/documents/${inv.id}/credit-note`)
      .set('Origin', ORIGIN)
      .send({ kind: 'full', reason: 'Duplicate credit attempt' });
    expect(cnDup.status).toBe(409);

    // Voiding invoice with active credit notes requires disposition: 'credit_note_issued'
    const badVoid = await owner
      .post(`/api/documents/${inv.id}/void`)
      .set('Origin', ORIGIN)
      .send({ reason: 'Void wrong disposition', disposition: 'cancelled' });
    expect(badVoid.status).toBe(409);

    const goodVoid = await owner
      .post(`/api/documents/${inv.id}/void`)
      .set('Origin', ORIGIN)
      .send({ reason: 'Close settled credited invoice', disposition: 'credit_note_issued' });
    expect(goodVoid.status).toBe(200);

    // 2. Partial value credit note + full remaining credit note prevention
    const inv2Res = await owner
      .post('/api/documents')
      .set('Origin', ORIGIN)
      .send({
        type: 'invoice',
        status: 'Sent',
        customerId: cust.id,
        issueDate: today,
        dueDate: due,
        vatTreatment: 'standard',
        items: [{ description: 'Advisory Retainer', quantity: 1, unitPrice: 1000 }], // R 1150 incl VAT
      });
    expect(inv2Res.status).toBe(201);
    const inv2 = inv2Res.body.document as QuoteInvoice;

    const partCn = await owner
      .post(`/api/documents/${inv2.id}/credit-note`)
      .set('Origin', ORIGIN)
      .send({ kind: 'partial', amount: 400, reason: 'Goodwill discount' });
    expect(partCn.status).toBe(201);

    // Over-credit partial (remaining is R750) -> 409
    const overPartCn = await owner
      .post(`/api/documents/${inv2.id}/credit-note`)
      .set('Origin', ORIGIN)
      .send({ kind: 'partial', amount: 900, reason: 'Too large' });
    expect(overPartCn.status).toBe(409);

    // Exact remaining balance R750 -> succeeds and reduces net balance due to 0
    const restPartCn = await owner
      .post(`/api/documents/${inv2.id}/credit-note`)
      .set('Origin', ORIGIN)
      .send({ kind: 'partial', amount: 750, reason: 'Balance credit' });
    expect(restPartCn.status).toBe(201);

    const ws2 = (await owner.get('/api/workspace')).body;
    const inv2Latest = (ws2.documents as QuoteInvoice[]).find((d) => d.id === inv2.id)!;
    expect(getDocumentBalance(inv2Latest, ws2.documents).balanceCents).toBe(0);
  });

  it('distinguishes void dispositions without blindly restoring stock and enforces duplicate payment & reversal rules', async () => {
    const owner = await loginAs('owner@centriclabs.co.za');
    const ws = (await owner.get('/api/workspace')).body;
    const cust = (ws.customers as Array<{ id: string; vatNumber?: string }>).find((c) => Boolean(c.vatNumber))!;
    const prod = (ws.products as Array<{ id: string; quantity: number; isService?: boolean }>).find(
      (p) => !p.isService && p.quantity >= 10
    )!;
    const startQty = prod.quantity;
    const today = getTodayISO();
    const due = offsetDateISO(14);

    // 1. Cancelled void MUST NOT restore inventory
    const invCancel = await owner
      .post('/api/documents')
      .set('Origin', ORIGIN)
      .send({
        type: 'invoice',
        status: 'Sent',
        customerId: cust.id,
        issueDate: today,
        dueDate: due,
        vatTreatment: 'standard',
        items: [{ productId: prod.id, quantity: 2 }],
      });
    expect(invCancel.status).toBe(201);
    const invCancelId = invCancel.body.document.id as string;

    const cancelVoid = await owner
      .post(`/api/documents/${invCancelId}/void`)
      .set('Origin', ORIGIN)
      .send({ reason: 'Write-off after dispatch', disposition: 'cancelled' });
    expect(cancelVoid.status).toBe(200);
    expect(cancelVoid.body.document.restockedOnVoid).toBe(false);

    let prodNow = ((await owner.get('/api/workspace')).body.products as Array<{ id: string; quantity: number }>).find(
      (p) => p.id === prod.id
    )!;
    expect(prodNow.quantity).toBe(startQty - 2);

    // 2. Partial return void restores only specified quantity + payments/reversals lifecycle
    const invPay = await owner
      .post('/api/documents')
      .set('Origin', ORIGIN)
      .send({
        type: 'invoice',
        status: 'Sent',
        customerId: cust.id,
        issueDate: today,
        dueDate: due,
        vatTreatment: 'non_vatable',
        items: [{ productId: prod.id, quantity: 3 }],
      });
    expect(invPay.status).toBe(201);
    const invPayDoc = invPay.body.document as QuoteInvoice;
    const invPayTotals = calcDocumentTotals(invPayDoc);
    const halfPay = Math.round((invPayTotals.total / 2) * 100) / 100;

    const p1 = await owner
      .post(`/api/documents/${invPayDoc.id}/pay`)
      .set('Origin', ORIGIN)
      .send({ method: 'EFT', amount: halfPay, date: today, reference: 'EFT-9901' });
    expect(p1.status).toBe(200);
    const paymentId = p1.body.payment.id as string;

    // Duplicate matching payment blocked unless allowDuplicate: true
    const pDup = await owner
      .post(`/api/documents/${invPayDoc.id}/pay`)
      .set('Origin', ORIGIN)
      .send({ method: 'EFT', amount: halfPay, date: today, reference: 'EFT-9901' });
    expect(pDup.status).toBe(409);
    expect(pDup.body.requiresDuplicateConfirm).toBe(true);

    // Void with active payment blocked unless reversePayments: true
    const voidBlocked = await owner
      .post(`/api/documents/${invPayDoc.id}/void`)
      .set('Origin', ORIGIN)
      .send({ reason: 'Unreversed payment check', disposition: 'partial_returned', partialReturnLines: [{ lineId: invPayDoc.items[0]!.id, quantity: 1 }] });
    expect(voidBlocked.status).toBe(409);
    expect(voidBlocked.body.hasActivePayments).toBe(true);

    // Owner reverses the payment first -> status drops back to Sent
    const revRes = await owner
      .post(`/api/documents/${invPayDoc.id}/payments/${paymentId}/reverse`)
      .set('Origin', ORIGIN)
      .send({ mode: 'reversal', reason: 'Bounced EFT proof' });
    expect(revRes.status).toBe(200);
    expect(revRes.body.document.status).toBe('Sent');

    // Now partial_returned void of 1 out of 3 units succeeds and restores +1 stock
    const partialVoid = await owner
      .post(`/api/documents/${invPayDoc.id}/void`)
      .set('Origin', ORIGIN)
      .send({
        reason: '1 unit returned unopened',
        disposition: 'partial_returned',
        partialReturnLines: [{ lineId: invPayDoc.items[0]!.id, quantity: 1 }],
      });
    expect(partialVoid.status).toBe(200);
    expect(partialVoid.body.document.deliveryStatus).toBe('Partially Returned');

    prodNow = ((await owner.get('/api/workspace')).body.products as Array<{ id: string; quantity: number }>).find(
      (p) => p.id === prod.id
    )!;
    // Previously startQty - 2, then sold 3 -> -5, partial_returned 1 -> -4
    expect(prodNow.quantity).toBe(startQty - 4);

    // Reconciliation report summarizes active invoices cleanly
    const recRes = await owner.get('/api/reconciliation');
    expect(recRes.status).toBe(200);
    expect(typeof recRes.body.summary.totalInvoiced).toBe('number');
    expect(Array.isArray(recRes.body.rows)).toBe(true);
  });

  it('supports SARS 4 VAT treatments, non-VAT customer > R5 000 rule, expense approval gates, and multi-page/CN PDFs', async () => {
    const owner = await loginAs('owner@centriclabs.co.za');
    const today = getTodayISO();
    const due = offsetDateISO(14);

    // Non-VAT customer WITH physical address can receive > R 5 000 Tax Invoice
    const nonVatCust = await owner
      .post('/api/customers')
      .set('Origin', ORIGIN)
      .send({
        name: 'Kagiso Individual',
        phone: '0825551234',
        address: '45 Vilakazi St, Orlando West, Soweto',
        vatRegistered: false,
      });
    expect(nonVatCust.status).toBe(201);
    expect(nonVatCust.body.customer.vatRegistered).toBe(false);

    // Mixed VAT treatment lines: 15% standard + zero_rated + exempt + non_vatable + 45 total lines for multi-page PDF
    const manyLines = Array.from({ length: 45 }, (_, idx) => ({
      description: `Consulting Deliverable #${idx + 1}`,
      quantity: 1,
      unitPrice: 150,
      vatTreatment: idx === 0 ? 'standard' : idx === 1 ? 'zero_rated' : idx === 2 ? 'exempt' : 'non_vatable',
    }));
    const multiInvRes = await owner
      .post('/api/documents')
      .set('Origin', ORIGIN)
      .send({
        type: 'invoice',
        status: 'Sent',
        customerId: nonVatCust.body.customer.id,
        issueDate: today,
        dueDate: due,
        vatTreatment: 'standard',
        items: manyLines,
      });
    expect(multiInvRes.status).toBe(201);
    const multiDoc = multiInvRes.body.document as QuoteInvoice;
    const totals = calcDocumentTotals(multiDoc);
    expect(totals.standardSubtotalCents).toBe(15_000);
    expect(totals.zeroRatedSubtotalCents).toBe(15_000);
    expect(totals.exemptSubtotalCents).toBe(15_000);
    expect(totals.vatCents).toBe(roundHalfUpCents(150 * 0.15));

    // PDF generation on 45-line Sent invoice returns valid %PDF buffer
    const pdfRes = await owner.get(`/api/documents/${multiDoc.id}/pdf`);
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers['content-type']).toContain('application/pdf');
    expect(Buffer.isBuffer(pdfRes.body)).toBe(true);
    expect((pdfRes.body as Buffer).subarray(0, 4).toString('utf8')).toBe('%PDF');
    expect((pdfRes.body as Buffer).length).toBeGreaterThan(2000);

    // Issue a Credit Note and verify its PDF also renders
    const cnRes = await owner
      .post(`/api/documents/${multiDoc.id}/credit-note`)
      .set('Origin', ORIGIN)
      .send({ kind: 'partial', amount: 150, reason: 'Line adjustment' });
    expect(cnRes.status).toBe(201);
    const cnPdf = await owner.get(`/api/documents/${cnRes.body.creditNote.id}/pdf`);
    expect(cnPdf.status).toBe(200);
    expect((cnPdf.body as Buffer).subarray(0, 4).toString('utf8')).toBe('%PDF');

    // Settings separation of vatRegistered vs vatEnabledByDefault
    const badSettings = await owner
      .put('/api/settings')
      .set('Origin', ORIGIN)
      .send({ vatRegistered: false, vatEnabledByDefault: true, creditNotePrefix: 'CRN', nextCreditNoteNumber: 12 });
    expect(badSettings.status).toBe(400);

    const goodSettings = await owner
      .put('/api/settings')
      .set('Origin', ORIGIN)
      .send({ creditNotePrefix: 'CRN', nextCreditNoteNumber: 12, valuationMethod: 'fifo', materialAdjustmentThreshold: 1000 });
    expect(goodSettings.status).toBe(200);
    expect(goodSettings.body.settings.creditNotePrefix).toBe('CRN');
    expect(goodSettings.body.settings.valuationMethod).toBe('fifo');

    // Expense approval gate: Pending expense cannot be marked Paid until Owner approves
    const pendingExp = await owner
      .post('/api/expenses')
      .set('Origin', ORIGIN)
      .send({
        date: today,
        category: 'Data',
        supplier: 'Rain Business',
        description: 'Fibre Backup',
        amount: 999,
        vatTreatment: 'standard',
        vatAmount: 130.3,
        submitForApproval: true,
      });
    expect(pendingExp.status).toBe(201);
    const expId = pendingExp.body.expense.id as string;
    expect(pendingExp.body.expense.approvalStatus).toBe('Pending');

    const payBeforeApprove = await owner
      .patch(`/api/expenses/${expId}/toggle-paid`)
      .set('Origin', ORIGIN)
      .send({});
    expect(payBeforeApprove.status).toBe(409);

    const approveExp = await owner
      .patch(`/api/expenses/${expId}/approve`)
      .set('Origin', ORIGIN)
      .send({ decision: 'Approved' });
    expect(approveExp.status).toBe(200);

    const payAfterApprove = await owner
      .patch(`/api/expenses/${expId}/toggle-paid`)
      .set('Origin', ORIGIN)
      .send({});
    expect(payAfterApprove.status).toBe(200);
    expect(payAfterApprove.body.paid).toBe(true);
  });

  it('supports multi-location transfers, PO/GRN cost updates, stocktakes, material stock approvals, optimistic locking, and linked staff creation', async () => {
    const owner = await loginAs('owner@centriclabs.co.za');
    const staffAgent = await loginAs('sales@centriclabs.co.za');

    // 1. Create a unique product and verify duplicate SKU rejection + optimistic lock
    const pCreate = await owner
      .post('/api/products')
      .set('Origin', ORIGIN)
      .send({
        name: 'Industrial Router X9',
        category: 'Hardware',
        sku: 'SKU-PHASE2-900',
        price: 2500,
        cost: 1200,
        quantity: 5,
        lowStockLevel: 2,
      });
    expect(pCreate.status).toBe(201);
    const prodId = pCreate.body.product.id as string;
    const v1 = pCreate.body.product.version as number;

    const dupSku = await owner
      .post('/api/products')
      .set('Origin', ORIGIN)
      .send({
        name: 'Duplicate SKU Attempt',
        sku: 'SKU-PHASE2-900',
        price: 100,
        cost: 50,
        quantity: 1,
        lowStockLevel: 0,
      });
    expect(dupSku.status).toBe(409);

    const pUpdateOk = await owner
      .put(`/api/products/${prodId}`)
      .set('Origin', ORIGIN)
      .send({ name: 'Industrial Router X9 Pro', expectedVersion: v1 });
    expect(pUpdateOk.status).toBe(200);
    expect(pUpdateOk.body.product.version).toBe(v1 + 1);

    const pUpdateStale = await owner
      .put(`/api/products/${prodId}`)
      .set('Origin', ORIGIN)
      .send({ name: 'Stale overwrite', expectedVersion: v1 });
    expect(pUpdateStale.status).toBe(409);

    // 2. Locations & inter-warehouse transfer
    const locRes = await owner
      .post('/api/locations')
      .set('Origin', ORIGIN)
      .send({ code: 'CPT-WH', name: 'Cape Town Depot' });
    expect(locRes.status).toBe(201);
    const cptLocId = locRes.body.location.id as string;
    const wsLocs = ((await owner.get('/api/workspace')).body.locations as Array<{ id: string; isDefault?: boolean }>);
    const mainLocId = (wsLocs.find((l) => l.isDefault) || wsLocs[0])!.id;

    const trRes = await owner
      .post(`/api/products/${prodId}/transfer`)
      .set('Origin', ORIGIN)
      .send({ fromLocationId: mainLocId, toLocationId: cptLocId, quantity: 2, reason: 'Regional staging' });
    expect(trRes.status).toBe(200);
    expect(trRes.body.product.locationStock[mainLocId]).toBe(3);
    expect(trRes.body.product.locationStock[cptLocId]).toBe(2);

    // 3. Supplier -> PO -> GRN receiving updates weighted avg cost & FIFO lots + Valuation endpoint
    const supRes = await owner
      .post('/api/suppliers')
      .set('Origin', ORIGIN)
      .send({ name: 'Vodacom Hardware Wholesale', phone: '0115550199', vatNumber: '4123456789' });
    expect(supRes.status).toBe(201);

    const poRes = await owner
      .post('/api/purchase-orders')
      .set('Origin', ORIGIN)
      .send({
        supplierId: supRes.body.supplier.id,
        locationId: mainLocId,
        items: [{ productId: prodId, quantityOrdered: 5, unitCost: 1400 }],
      });
    expect(poRes.status).toBe(201);

    const grnRes = await owner
      .post(`/api/purchase-orders/${poRes.body.purchaseOrder.id}/receive`)
      .set('Origin', ORIGIN)
      .send({ locationId: mainLocId });
    expect(grnRes.status).toBe(201);
    expect(grnRes.body.purchaseOrder.status).toBe('Received');

    const valRes = await owner.get('/api/inventory/valuation');
    expect(valRes.status).toBe(200);
    expect(valRes.body.totalValuationCents).toBeGreaterThan(0);

    // 4. Material stock adjustment threshold -> 202 Pending Approval -> Owner Approve
    const adjPending = await staffAgent
      .post(`/api/products/${prodId}/adjust`)
      .set('Origin', ORIGIN)
      .send({ type: 'out', delta: 2, reason: 'Damaged shipment check' }); // 2 * cost (> R1000 threshold set earlier)
    expect(adjPending.status).toBe(202);
    expect(adjPending.body.pendingApproval).toBe(true);

    const decideRes = await owner
      .post(`/api/stock-adjustments/${adjPending.body.adjustmentRequest.id}/decide`)
      .set('Origin', ORIGIN)
      .send({ decision: 'Approved', note: 'Verified damaged units' });
    expect(decideRes.status).toBe(200);
    expect(decideRes.body.adjustmentRequest.status).toBe('Approved');

    // 5. Stocktake records variance and updates count
    const stRes = await owner
      .post('/api/stocktakes')
      .set('Origin', ORIGIN)
      .send({ items: [{ productId: prodId, countedQty: 7 }], applyVariances: true, notes: 'Cycle count' });
    expect(stRes.status).toBe(201);
    expect(stRes.body.stocktake.items[0].countedQty).toBe(7);

    // 6. Inviting a team member auto-links a StaffMember + Owner can add staff directly
    const inviteRes = await owner
      .post('/api/team')
      .set('Origin', ORIGIN)
      .send({ name: 'Lindiwe Khumalo', email: 'lindiwe@centriclabs.co.za', role: 'staff', tempPassword: DEMO_PW });
    expect(inviteRes.status).toBe(201);

    const staffDirect = await owner
      .post('/api/staff')
      .set('Origin', ORIGIN)
      .send({ name: 'Sipho Ndlovu', role: 'Technician', email: 'sipho@centriclabs.co.za', phone: '0829991122', leaveBalance: 18 });
    expect(staffDirect.status).toBe(201);

    const wsAfterStaff = (await owner.get('/api/workspace')).body;
    const staffEmails = (wsAfterStaff.staff as Array<{ email: string }>).map((s) => s.email.toLowerCase());
    expect(staffEmails).toContain('lindiwe@centriclabs.co.za');
    expect(staffEmails).toContain('sipho@centriclabs.co.za');
  });
});
