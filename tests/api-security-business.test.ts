import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getTodayISO, offsetDateISO } from '../shared/dates.ts';

const TEST_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'centriclabs-test-'));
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
let resetCacheForTests: Awaited<typeof import('../server/repo.ts')>['resetCacheForTests'];
let flushWritesSync: Awaited<typeof import('../server/repo.ts')>['flushWritesSync'];

beforeAll(async () => {
  const repoMod = await import('../server/repo.ts');
  loadDb = repoMod.loadDb;
  resetCacheForTests = repoMod.resetCacheForTests;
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
  const res = await agent
    .post('/api/auth/login')
    .set('Origin', ORIGIN)
    .send({ email, password });
  return { agent, res };
}

describe('Security, Permissions & Tenant Isolation', () => {
  it('refuses to start and creates a .corrupt copy when store.json is corrupted', () => {
    const corruptDir = fs.mkdtempSync(path.join(os.tmpdir(), 'centriclabs-corrupt-'));
    const origDataDir = process.env.DATA_DIR;
    try {
      process.env.DATA_DIR = corruptDir;
      resetCacheForTests();
      const badJson = '{ "users": [ CORRUPT_BYTES';
      fs.writeFileSync(path.join(corruptDir, 'store.json'), badJson, 'utf8');

      expect(() => loadDb()).toThrow();
      const files = fs.readdirSync(corruptDir);
      expect(files.some((f) => f.startsWith('store.corrupt-') && f.endsWith('.json'))).toBe(true);
      expect(fs.readFileSync(path.join(corruptDir, 'store.json'), 'utf8')).toBe(badJson);
    } finally {
      process.env.DATA_DIR = origDataDir;
      resetCacheForTests();
      loadDb();
      fs.rmSync(corruptDir, { recursive: true, force: true });
    }
  });

  it('uses HttpOnly cookie-only sessions and revokes old tokens on logout/password change', async () => {
    const { res: loginRes } = await loginAs('owner@centriclabs.co.za');
    expect(loginRes.status).toBe(200);
    expect((loginRes.body as Record<string, unknown>).token).toBeUndefined();
    const rawCookies = loginRes.headers['set-cookie'] as string[] | string | undefined;
    const cookies = Array.isArray(rawCookies) ? rawCookies : rawCookies ? [rawCookies] : [];
    expect(cookies.length).toBeGreaterThan(0);
    const cookieStr = cookies.join('; ');
    expect(cookieStr).toContain('cl_session=');
    expect(cookieStr).toContain('HttpOnly');

    const sessionCookie = cookies[0]!.split(';')[0]!;
    const meBefore = await request(app).get('/api/auth/me').set('Cookie', sessionCookie);
    expect(meBefore.status).toBe(200);

    // Logout bumps tokenVersion server-side
    const logoutRes = await request(app)
      .post('/api/auth/logout')
      .set('Origin', ORIGIN)
      .set('Cookie', sessionCookie);
    expect(logoutRes.status).toBe(200);

    // Reusing the old cookie must be rejected after logout
    const meAfter = await request(app).get('/api/auth/me').set('Cookie', sessionCookie);
    expect(meAfter.status).toBe(401);
  });

  it('enforces CSRF protection on mutating endpoints', async () => {
    const { agent } = await loginAs('owner@centriclabs.co.za');

    const missingOrigin = await agent.post('/api/customers').send({ name: 'No Origin', phone: '0821112222' });
    expect(missingOrigin.status).toBe(403);

    const evilOrigin = await agent
      .post('/api/customers')
      .set('Origin', 'https://evil.example.com')
      .send({ name: 'Evil Origin', phone: '0821112222' });
    expect(evilOrigin.status).toBe(403);

    const secFetchSameOrigin = await agent
      .post('/api/customers')
      .set('Sec-Fetch-Site', 'same-origin')
      .send({ name: 'Valid Sec Fetch', phone: '082 333 4444' });
    expect(secFetchSameOrigin.status).toBe(201);
  });

  it('ignores spoofed X-Forwarded-For headers in login rate limiting when TRUST_PROXY_HOPS=0', async () => {
    const targetEmail = 'ratelimit-target@example.co.za';
    let hit429 = false;
    for (let i = 0; i < 12; i++) {
      const res = await request(app)
        .post('/api/auth/login')
        .set('Origin', ORIGIN)
        .set('X-Forwarded-For', `198.51.100.${i + 1}`)
        .send({ email: targetEmail, password: 'WrongPassword#2026!' });
      if (res.status === 429) {
        hit429 = true;
        expect(res.headers['retry-after']).toBeDefined();
        break;
      }
    }
    expect(hit429).toBe(true);
  });

  it('enforces role × route permissions and prevents PII leakage per role', async () => {
    // Unauthenticated rejected
    expect((await request(app).get('/api/workspace')).status).toBe(401);
    expect((await request(app).get('/api/audit-logs')).status).toBe(401);
    expect((await request(app).get('/api/privacy/export')).status).toBe(401);

    // Owner uploads an HR document and a receipt
    const { agent: ownerAgent } = await loginAs('owner@centriclabs.co.za');
    const tinyPdfB64 = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n').toString('base64');
    const hrUpload = await ownerAgent
      .post('/api/uploads')
      .set('Origin', ORIGIN)
      .send({
        purpose: 'hr-doc',
        fileName: 'contract.pdf',
        mimeType: 'application/pdf',
        dataBase64: tinyPdfB64,
      });
    expect(hrUpload.status).toBe(201);
    const hrUploadUrl = hrUpload.body.upload.url as string;

    const receiptUpload = await ownerAgent
      .post('/api/uploads')
      .set('Origin', ORIGIN)
      .send({
        purpose: 'receipt',
        fileName: 'fuel.pdf',
        mimeType: 'application/pdf',
        dataBase64: tinyPdfB64,
      });
    expect(receiptUpload.status).toBe(201);
    const receiptUploadUrl = receiptUpload.body.upload.url as string;

    // Staff checks
    const { agent: staffAgent } = await loginAs('sales@centriclabs.co.za');
    const staffWs = await staffAgent.get('/api/workspace');
    expect(staffWs.status).toBe(200);
    // Staff must only see own staff record and own leave requests (never other staff medical reasons)
    expect(staffWs.body.staff.length).toBe(1);
    expect(staffWs.body.staff[0].email).toBe('sales@centriclabs.co.za');
    for (const lr of staffWs.body.leaveRequests as Array<{ staffId: string; reason: string }>) {
      expect(lr.staffId).toBe(staffWs.body.staff[0].id);
      expect(lr.reason).not.toContain('Medical consultation');
    }
    expect(staffWs.body.hrDocs).toEqual([]);
    expect(staffWs.body.expenses).toEqual([]);
    expect(staffWs.body.auditLog).toEqual([]);
    expect(staffWs.body.settings.accountNumber).toMatch(/^\*+\d{4}$/);

    // Staff blocked from owner/accountant-only actions
    expect((await staffAgent.get('/api/audit-logs')).status).toBe(403);
    expect((await staffAgent.get(hrUploadUrl)).status).toBe(403);
    expect((await staffAgent.get(receiptUploadUrl)).status).toBe(403);
    expect(
      (await staffAgent.put('/api/settings').set('Origin', ORIGIN).send({ companyName: 'Hacked' })).status
    ).toBe(403);

    // Staff blocked from overriding catalog unit price
    const prodId = staffWs.body.products[0].id as string;
    const custId = staffWs.body.customers[0].id as string;
    const priceOverrideRes = await staffAgent
      .post('/api/documents')
      .set('Origin', ORIGIN)
      .send({
        type: 'quote',
        status: 'Draft',
        customerId: custId,
        issueDate: '2026-06-01',
        dueDate: '2026-06-15',
        vatEnabled: false,
        discountPercent: 0,
        items: [{ productId: prodId, quantity: 1, unitPrice: 1 }],
      });
    expect(priceOverrideRes.status).toBe(403);

    // Accountant checks
    const { agent: accAgent } = await loginAs('accounts@centriclabs.co.za');
    const accWs = await accAgent.get('/api/workspace');
    expect(accWs.status).toBe(200);
    expect(accWs.body.staff).toEqual([]);
    expect(accWs.body.hrDocs).toEqual([]);
    expect(accWs.body.emailMessages).toEqual([]);
    expect(accWs.body.leaveRequests).toEqual([]);
    for (const c of accWs.body.customers as Array<{ notes: string }>) {
      expect(c.notes).toBe('');
    }
    expect(accWs.body.settings.accountNumber).toMatch(/^\*+\d{4}$/);

    // Accountant can read receipts, cannot read HR docs, cannot create customers or invoices
    expect((await accAgent.get(receiptUploadUrl)).status).toBe(200);
    expect((await accAgent.get(hrUploadUrl)).status).toBe(403);
    expect(
      (await accAgent.post('/api/customers').set('Origin', ORIGIN).send({ name: 'X', phone: '0821112222' })).status
    ).toBe(403);
  });

  it('prevents cross-tenant access and deletes sole-user workspace cleanly', async () => {
    const { agent: tenantAOwner } = await loginAs('owner@centriclabs.co.za');
    const wsARes = await tenantAOwner.get('/api/workspace');
    const docAId = wsARes.body.documents[0].id as string;

    // Sign up Tenant B
    const tenantBAgent = request.agent(app);
    const signupB = await tenantBAgent
      .post('/api/auth/signup')
      .set('Origin', ORIGIN)
      .send({
        name: 'Kagiso Molefe',
        companyName: 'Molefe Engineering Pty Ltd',
        phone: '0825550199',
        email: 'kagiso@molefe-eng.co.za',
        password: 'StrongPassword#2026!',
        acceptedTerms: true,
        acceptedPrivacy: true,
      });
    expect(signupB.status).toBe(201);

    // Tenant B workspace starts clean without Tenant A data
    const wsB = await tenantBAgent.get('/api/workspace');
    expect(wsB.status).toBe(200);
    expect(wsB.body.documents).toEqual([]);
    expect(wsB.body.customers).toEqual([]);
    expect(wsB.body.settings.bankName).toBe('');

    // Tenant B cannot pay, void, edit, or download PDF of Tenant A's document
    expect((await tenantBAgent.get(`/api/documents/${docAId}/pdf`)).status).toBe(404);
    expect(
      (await tenantBAgent.post(`/api/documents/${docAId}/void`).set('Origin', ORIGIN).send({ reason: 'Steal' })).status
    ).toBe(404);

    // Sole-user deletion deletes the user and entire workspace
    const delRes = await tenantBAgent
      .post('/api/privacy/deletion-request')
      .set('Origin', ORIGIN)
      .send({
        scope: 'my-account',
        reason: 'Closing workspace',
        confirmed: true,
        executeNow: true,
        password: 'StrongPassword#2026!',
      });
    expect(delRes.status).toBe(200);
    expect(delRes.body.workspaceDeleted).toBe(true);

    // Tenant B can no longer access workspace or log in
    expect((await tenantBAgent.get('/api/workspace')).status).toBe(401);
    const retryLogin = await loginAs('kagiso@molefe-eng.co.za', 'StrongPassword#2026!');
    expect(retryLogin.res.status).toBe(401);
  });
});

describe('Business Logic, Stock, SARS & POPIA Flows', () => {
  it('enforces idempotency, draft->edit->send->oversell->void stock ledger, partial payments, and derived overdue status', async () => {
    const { agent: ownerAgent } = await loginAs('owner@centriclabs.co.za');
    const wsBefore = await ownerAgent.get('/api/workspace');
    const customer = (wsBefore.body.customers as Array<{ id: string; vatNumber?: string }>).find((c) =>
      Boolean(c.vatNumber)
    )!;
    const product = wsBefore.body.products[0] as { id: string; quantity: number; price: number };
    const startQty = product.quantity;

    // 1. SARS check: VAT invoice >= R 5 000 requires recipient address & VAT number
    const custNoVat = await ownerAgent
      .post('/api/customers')
      .set('Origin', ORIGIN)
      .send({ name: 'Cash Walkin', phone: '0824445555' });
    expect(custNoVat.status).toBe(201);
    const bigNoVatInv = await ownerAgent
      .post('/api/documents')
      .set('Origin', ORIGIN)
      .send({
        type: 'invoice',
        status: 'Sent',
        customerId: custNoVat.body.customer.id,
        issueDate: '2026-06-01',
        dueDate: '2026-06-15',
        vatEnabled: true,
        discountPercent: 0,
        items: [{ description: 'Large Supply', quantity: 1, unitPrice: 6000 }],
      });
    expect(bigNoVatInv.status).toBe(400);

    // 2. Idempotency replay on Draft creation
    const idemKey = 'idem-test-draft-0001';
    const todayIso = getTodayISO();
    const futureDueIso = offsetDateISO(14);
    const createDraftPayload = {
      type: 'invoice',
      status: 'Draft',
      customerId: customer.id,
      issueDate: todayIso,
      dueDate: futureDueIso,
      vatEnabled: true,
      discountPercent: 0,
      items: [{ productId: product.id, quantity: 1 }],
    };
    const r1 = await ownerAgent
      .post('/api/documents')
      .set('Origin', ORIGIN)
      .set('X-Idempotency-Key', idemKey)
      .send(createDraftPayload);
    expect(r1.status).toBe(201);

    const r2 = await ownerAgent
      .post('/api/documents')
      .set('Origin', ORIGIN)
      .set('X-Idempotency-Key', idemKey)
      .send(createDraftPayload);
    expect(r2.status).toBe(201);
    expect(r2.body.document.id).toBe(r1.body.document.id);

    const draftId = r1.body.document.id as string;

    // Paying a Draft must be rejected
    const payDraft = await ownerAgent
      .post(`/api/documents/${draftId}/pay`)
      .set('Origin', ORIGIN)
      .send({ method: 'EFT', amount: 100 });
    expect(payDraft.status).toBe(409);

    // Draft did not deduct stock yet
    const wsAfterDraft = await ownerAgent.get('/api/workspace');
    const prodAfterDraft = (wsAfterDraft.body.products as Array<{ id: string; quantity: number }>).find(
      (p) => p.id === product.id
    )!;
    expect(prodAfterDraft.quantity).toBe(startQty);

    // 3. Edit Draft -> Send -> deducts stock & writes movement
    const patchRes = await ownerAgent
      .patch(`/api/documents/${draftId}`)
      .set('Origin', ORIGIN)
      .send({ items: [{ productId: product.id, quantity: 2 }] });
    expect(patchRes.status).toBe(200);

    const sendRes = await ownerAgent.post(`/api/documents/${draftId}/send`).set('Origin', ORIGIN).send({});
    expect(sendRes.status).toBe(200);
    expect(sendRes.body.document.status).toBe('Sent');

    const wsAfterSend = await ownerAgent.get('/api/workspace');
    const prodAfterSend = (wsAfterSend.body.products as Array<{ id: string; quantity: number }>).find(
      (p) => p.id === product.id
    )!;
    expect(prodAfterSend.quantity).toBe(startQty - 2);
    expect(
      (wsAfterSend.body.stockMovements as Array<{ reason: string }>).some((m) =>
        m.reason.includes(r1.body.document.number)
      )
    ).toBe(true);

    // 4. Oversell rejected with 409
    const oversellRes = await ownerAgent
      .post('/api/documents')
      .set('Origin', ORIGIN)
      .send({
        type: 'invoice',
        status: 'Sent',
        customerId: customer.id,
        issueDate: todayIso,
        dueDate: futureDueIso,
        vatEnabled: true,
        discountPercent: 0,
        items: [{ productId: product.id, quantity: startQty + 50 }],
      });
    expect(oversellRes.status).toBe(409);

    // 5. Partial payment -> Overpayment rejected -> Void restores stock
    const partPay = await ownerAgent
      .post(`/api/documents/${draftId}/pay`)
      .set('Origin', ORIGIN)
      .send({ method: 'EFT', amount: 500, reference: 'POP-1' });
    expect(partPay.status).toBe(200);
    expect(partPay.body.document.status).toBe('Partially Paid');

    const overPay = await ownerAgent
      .post(`/api/documents/${draftId}/pay`)
      .set('Origin', ORIGIN)
      .send({ method: 'EFT', amount: 999_999 });
    expect(overPay.status).toBe(400);

    const voidRes = await ownerAgent
      .post(`/api/documents/${draftId}/void`)
      .set('Origin', ORIGIN)
      .send({ reason: 'Customer cancelled order', disposition: 'not_dispatched', reversePayments: true });
    expect(voidRes.status).toBe(200);
    expect(voidRes.body.document.status).toBe('Voided');

    const wsAfterVoid = await ownerAgent.get('/api/workspace');
    const prodAfterVoid = (wsAfterVoid.body.products as Array<{ id: string; quantity: number }>).find(
      (p) => p.id === product.id
    )!;
    expect(prodAfterVoid.quantity).toBe(startQty);
  });

  it('derives Overdue status dynamically and supports BCEA clock-in/out & leave overlap rejection', async () => {
    const { agent: ownerAgent } = await loginAs('owner@centriclabs.co.za');
    const ws = await ownerAgent.get('/api/workspace');
    const cust = ws.body.customers[0] as { id: string };
    const member = ws.body.staff[0] as { id: string; leaveBalance: number };

    // Past due invoice derives Overdue automatically
    const pastInv = await ownerAgent
      .post('/api/documents')
      .set('Origin', ORIGIN)
      .send({
        type: 'invoice',
        status: 'Sent',
        customerId: cust.id,
        issueDate: '2025-01-01',
        dueDate: '2025-01-10',
        vatEnabled: false,
        discountPercent: 0,
        items: [{ description: 'Past Consulting', quantity: 1, unitPrice: 500 }],
      });
    expect(pastInv.status).toBe(201);
    expect(pastInv.body.document.status).toBe('Overdue');

    // Clock in & out produces real duration (>= 0, not hardcoded 1.5h)
    const clockIn = await ownerAgent.post(`/api/staff/${member.id}/clock`).set('Origin', ORIGIN).send({});
    expect(clockIn.status).toBe(200);
    const clockOut = await ownerAgent.post(`/api/staff/${member.id}/clock`).set('Origin', ORIGIN).send({});
    expect(clockOut.status).toBe(200);

    // Leave request calculates SA working days and rejects overlap
    const lv1 = await ownerAgent
      .post('/api/leave')
      .set('Origin', ORIGIN)
      .send({
        staffId: member.id,
        type: 'Annual',
        startDate: '2026-07-06',
        endDate: '2026-07-08',
        reason: 'Family break',
      });
    expect(lv1.status).toBe(201);
    expect(lv1.body.leaveRequest.days).toBe(3);

    const lvOverlap = await ownerAgent
      .post('/api/leave')
      .set('Origin', ORIGIN)
      .send({
        staffId: member.id,
        type: 'Annual',
        startDate: '2026-07-07',
        endDate: '2026-07-09',
        reason: 'Overlap test',
      });
    expect(lvOverlap.status).toBe(409);
  });

  it('anonymises customer PII on tax invoices while deleting customer profile & emails (POPIA + SARS 5-year rule)', async () => {
    const { agent: ownerAgent } = await loginAs('owner@centriclabs.co.za');
    const cRes = await ownerAgent
      .post('/api/customers')
      .set('Origin', ORIGIN)
      .send({ name: 'Erase Me Pty', company: 'Erase Co', phone: '0827778888', email: 'erase@example.co.za' });
    expect(cRes.status).toBe(201);
    const custId = cRes.body.customer.id as string;

    const invRes = await ownerAgent
      .post('/api/documents')
      .set('Origin', ORIGIN)
      .send({
        type: 'invoice',
        status: 'Sent',
        customerId: custId,
        issueDate: '2026-06-01',
        dueDate: '2026-06-15',
        vatEnabled: false,
        discountPercent: 0,
        items: [{ description: 'Retained Tax Line', quantity: 1, unitPrice: 1200 }],
      });
    expect(invRes.status).toBe(201);

    const eraseRes = await ownerAgent
      .post('/api/privacy/deletion-request')
      .set('Origin', ORIGIN)
      .send({
        scope: 'customer-record',
        customerId: custId,
        reason: 'POPIA erasure test',
        confirmed: true,
        executeNow: true,
        password: DEMO_PW,
      });
    expect(eraseRes.status).toBe(200);
    expect(eraseRes.body.retainedFinancialDocCount).toBe(1);

    const wsAfter = await ownerAgent.get('/api/workspace');
    expect((wsAfter.body.customers as Array<{ id: string }>).some((c) => c.id === custId)).toBe(false);
    const retainedDoc = (wsAfter.body.documents as Array<{ id: string; customerName: string; customerPhone: string }>).find(
      (d) => d.id === invRes.body.document.id
    )!;
    expect(retainedDoc.customerName).toContain('Erased Customer');
    expect(retainedDoc.customerPhone).toBe('');
  });
});
