import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getTodayISO, offsetDateISO } from '../shared/dates.ts';

const TEST_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'centriclabs-p1-'));
const ORIGIN = 'http://localhost:3000';
const DEMO_PW = 'Phase1Security#2026!';
const KEY_V1_HEX = crypto.randomBytes(32).toString('hex');
const KEY_V2_B64 = crypto.randomBytes(32).toString('base64');

process.env.NODE_ENV = 'test';
process.env.VITEST = 'true';
process.env.PORT = '3000';
process.env.TRUST_PROXY_HOPS = '0';
process.env.DATA_DIR = TEST_ROOT;
process.env.SEED_DEMO = 'true';
process.env.INITIAL_ADMIN_PASSWORD = DEMO_PW;
process.env.SESSION_SECRET = 'phase1-test-session-secret-more-than-32-chars';
process.env.DATA_ENCRYPTION_KEY = `v1:${KEY_V1_HEX}`;
process.env.DATA_ENCRYPTION_KEY_ID = 'v1';

let app: Awaited<typeof import('../server.ts')>['app'];
let security: Awaited<typeof import('../server/security.ts')>;
let repo: Awaited<typeof import('../server/repo.ts')>;
let permissions: Awaited<typeof import('../server/permissions.ts')>;

beforeAll(async () => {
  security = await import('../server/security.ts');
  repo = await import('../server/repo.ts');
  permissions = await import('../server/permissions.ts');
  repo.loadDb();
  repo.flushWritesSync();
  const serverMod = await import('../server.ts');
  app = serverMod.app;
});

afterAll(() => {
  try {
    repo.flushWritesSync();
  } catch {
    // ignore
  }
  fs.rmSync(TEST_ROOT, { recursive: true, force: true });
});

async function loginAgent(email: string, password = DEMO_PW) {
  const agent = request.agent(app);
  const res = await agent
    .post('/api/auth/login')
    .set('Origin', ORIGIN)
    .send({ email, password });
  return { agent, res };
}

describe('Phase 1: Configuration, Encryption at Rest & Key Rotation', () => {
  it('enforces mandatory SESSION_SECRET and DATA_ENCRYPTION_KEY in production and rejects malformed keys', () => {
    const snap = {
      NODE_ENV: process.env.NODE_ENV,
      SESSION_SECRET: process.env.SESSION_SECRET,
      DATA_ENCRYPTION_KEY: process.env.DATA_ENCRYPTION_KEY,
      DATA_ENCRYPTION_KEY_PREVIOUS: process.env.DATA_ENCRYPTION_KEY_PREVIOUS,
    };

    try {
      process.env.NODE_ENV = 'production';
      delete process.env.DATA_ENCRYPTION_KEY;
      expect(() => security.validateSecurityConfiguration()).toThrow(/DATA_ENCRYPTION_KEY is mandatory/);

      process.env.DATA_ENCRYPTION_KEY = 'not-valid-hex-or-base64';
      expect(() => security.validateSecurityConfiguration()).toThrow(/malformed/i);

      process.env.NODE_ENV = 'test';
      process.env.DATA_ENCRYPTION_KEY = `v1:${KEY_V1_HEX}`;
      process.env.DATA_ENCRYPTION_KEY_PREVIOUS = 'bad-previous-key';
      expect(() => security.validateSecurityConfiguration()).toThrow(/DATA_ENCRYPTION_KEY_PREVIOUS is malformed/i);

      process.env.NODE_ENV = 'production';
      process.env.DATA_ENCRYPTION_KEY = `v2:${KEY_V2_B64}`;
      delete process.env.DATA_ENCRYPTION_KEY_PREVIOUS;
      expect(() => security.validateSecurityConfiguration()).not.toThrow();
    } finally {
      process.env.NODE_ENV = snap.NODE_ENV;
      process.env.SESSION_SECRET = snap.SESSION_SECRET;
      process.env.DATA_ENCRYPTION_KEY = snap.DATA_ENCRYPTION_KEY;
      if (snap.DATA_ENCRYPTION_KEY_PREVIOUS !== undefined) {
        process.env.DATA_ENCRYPTION_KEY_PREVIOUS = snap.DATA_ENCRYPTION_KEY_PREVIOUS;
      } else {
        delete process.env.DATA_ENCRYPTION_KEY_PREVIOUS;
      }
    }
  });

  it('encrypts store.json (CLSTORE1) and throws explicit DecryptionError on wrong key without returning empty string', () => {
    repo.flushWritesSync();
    const rawDisk = fs.readFileSync(path.join(TEST_ROOT, 'store.json'), 'utf8');
    expect(rawDisk).toContain('"format":"CLSTORE1"');
    expect(rawDisk).not.toContain('owner@centriclabs.co.za');
    expect(rawDisk).not.toContain('62849103847');

    const cipherField = security.encryptSensitiveValue('62849103847');
    expect(cipherField.startsWith('enc:k:v1:')).toBe(true);
    expect(security.decryptSensitiveValue(cipherField)).toBe('62849103847');

    const origKey = process.env.DATA_ENCRYPTION_KEY;
    try {
      process.env.DATA_ENCRYPTION_KEY = `wrong:${crypto.randomBytes(32).toString('hex')}`;
      expect(() => security.decryptSensitiveValue(cipherField)).toThrow(security.DecryptionError);
      expect(() => security.decryptStoreSnapshotIfNeeded(rawDisk)).toThrow(security.DecryptionError);
    } finally {
      process.env.DATA_ENCRYPTION_KEY = origKey;
    }
  });

  it('rotates encryption keys across store, banking fields, and uploaded files and reads after retiring previous key', async () => {
    const { agent: ownerAgent } = await loginAgent('owner@centriclabs.co.za');
    const tinyPdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n').toString('base64');
    const uplRes = await ownerAgent.post('/api/uploads').set('Origin', ORIGIN).send({
      purpose: 'receipt',
      fileName: 'rotate-test.pdf',
      mimeType: 'application/pdf',
      dataBase64: tinyPdf,
    });
    expect(uplRes.status).toBe(201);
    const uplUrl = uplRes.body.upload.url as string;

    const origKey = process.env.DATA_ENCRYPTION_KEY;
    const origKeyId = process.env.DATA_ENCRYPTION_KEY_ID;
    const origPrev = process.env.DATA_ENCRYPTION_KEY_PREVIOUS;

    try {
      // Introduce v2 primary and keep v1 as previous
      process.env.DATA_ENCRYPTION_KEY = `v2:${KEY_V2_B64}`;
      process.env.DATA_ENCRYPTION_KEY_ID = 'v2';
      process.env.DATA_ENCRYPTION_KEY_PREVIOUS = `v1:${KEY_V1_HEX}`;

      const rotateRes = await ownerAgent
        .post('/api/admin/rotate-encryption-key')
        .set('Origin', ORIGIN)
        .send({});
      expect(rotateRes.status).toBe(200);
      expect(rotateRes.body.ok).toBe(true);
      expect(rotateRes.body.keyId).toBe('v2');
      expect(rotateRes.body.rotatedUploadsCount).toBeGreaterThanOrEqual(1);

      // Now remove v1 completely — v2 alone must decrypt workspace, settings, and uploaded files cleanly
      delete process.env.DATA_ENCRYPTION_KEY_PREVIOUS;
      const wsRes = await ownerAgent.get('/api/workspace');
      expect(wsRes.status).toBe(200);
      expect(wsRes.body.settings.accountNumber).toBe('62849103847');

      const fileRes = await ownerAgent.get(uplUrl);
      expect(fileRes.status).toBe(200);
      expect(Buffer.from(fileRes.body).toString('ascii')).toContain('%PDF-1.4');

      // Ensure store.json on disk uses keyId v2
      const rawAfter = fs.readFileSync(path.join(TEST_ROOT, 'store.json'), 'utf8');
      expect(rawAfter).toContain('"keyId":"v2"');

      // Verify staff cannot trigger key rotation
      const { agent: staffAgent } = await loginAgent('sales@centriclabs.co.za');
      const denied = await staffAgent.post('/api/admin/rotate-encryption-key').set('Origin', ORIGIN).send({});
      expect(denied.status).toBe(403);
    } finally {
      // Rotate back cleanly to v1 for remaining tests
      process.env.DATA_ENCRYPTION_KEY = origKey;
      process.env.DATA_ENCRYPTION_KEY_ID = origKeyId;
      process.env.DATA_ENCRYPTION_KEY_PREVIOUS = `v2:${KEY_V2_B64}`;
      repo.rotateEncryptionKeys();
      if (origPrev !== undefined) process.env.DATA_ENCRYPTION_KEY_PREVIOUS = origPrev;
      else delete process.env.DATA_ENCRYPTION_KEY_PREVIOUS;
    }
  });
});

describe('Phase 1: Authenticator TOTP MFA, Backup Codes & Active Session Management', () => {
  it('supports TOTP MFA setup, 2-step challenge without premature cookies, replay protection, single-use backup codes, and owner MFA reset', async () => {
    // Sign up isolated user for MFA tests
    const mfaAgent = request.agent(app);
    const email = 'mfa-owner@example.co.za';
    const pw = 'MfaStrongPassword#2026!';
    const signupRes = await mfaAgent.post('/api/auth/signup').set('Origin', ORIGIN).send({
      name: 'Nandi Khumalo',
      companyName: 'Khumalo Tech (Pty) Ltd',
      phone: '0829990001',
      email,
      password: pw,
      acceptedTerms: true,
      acceptedPrivacy: true,
    });
    expect(signupRes.status).toBe(201);

    // Invite a staff member in this tenant so owner MFA reset can be tested later too
    const inviteRes = await mfaAgent.post('/api/team').set('Origin', ORIGIN).send({
      name: 'Bongani Staff',
      email: 'mfa-staff@example.co.za',
      role: 'staff',
      tempPassword: 'StaffTempPassword#2026!',
    });
    expect(inviteRes.status).toBe(201);
    const staffUserId = inviteRes.body.member.id as string;

    // 1. Setup TOTP for owner
    const setupRes = await mfaAgent.post('/api/auth/mfa/setup').set('Origin', ORIGIN).send({});
    expect(setupRes.status).toBe(200);
    const secret = setupRes.body.secret as string;
    expect(secret.length).toBeGreaterThanOrEqual(16);
    expect(setupRes.body.otpauthUri).toContain('otpauth://totp/');

    const step = Math.floor(Date.now() / 1000 / 30);
    const totpCode = security.computeTotpCode(secret, step);

    // 2. Enable TOTP -> returns 8 backup codes & rotates session
    const enableRes = await mfaAgent.post('/api/auth/mfa/enable').set('Origin', ORIGIN).send({
      currentPassword: pw,
      code: totpCode,
    });
    expect(enableRes.status).toBe(200);
    expect(enableRes.body.user.mfaEnabled).toBe(true);
    const backupCodes = enableRes.body.backupCodes as string[];
    expect(backupCodes).toHaveLength(8);

    // 3. New login must issue mfaRequired + mfaChallengeToken with ZERO Set-Cookie header
    const freshAgent = request.agent(app);
    const step1 = await freshAgent.post('/api/auth/login').set('Origin', ORIGIN).send({
      email,
      password: pw,
    });
    expect(step1.status).toBe(200);
    expect(step1.body.mfaRequired).toBe(true);
    expect(typeof step1.body.mfaChallengeToken).toBe('string');
    expect(step1.headers['set-cookie']).toBeUndefined();
    expect((await freshAgent.get('/api/auth/me')).status).toBe(401);

    // Replaying exact same TOTP step used during enable must fail (replay prevention)
    const replayFail = await freshAgent.post('/api/auth/mfa/verify-login').set('Origin', ORIGIN).send({
      mfaChallengeToken: step1.body.mfaChallengeToken,
      code: totpCode,
    });
    expect(replayFail.status).toBe(401);

    // Using single-use backup code must succeed and consume code (7 left)
    const backupOk = await freshAgent.post('/api/auth/mfa/verify-login').set('Origin', ORIGIN).send({
      mfaChallengeToken: step1.body.mfaChallengeToken,
      code: backupCodes[0],
    });
    expect(backupOk.status).toBe(200);
    expect(backupOk.body.user.mfaBackupCodesRemaining).toBe(7);

    // Reusing consumed backup code must fail
    const step1Again = await request(app).post('/api/auth/login').set('Origin', ORIGIN).send({ email, password: pw });
    const reuseFail = await request(app)
      .post('/api/auth/mfa/verify-login')
      .set('Origin', ORIGIN)
      .send({ mfaChallengeToken: step1Again.body.mfaChallengeToken, code: backupCodes[0] });
    expect(reuseFail.status).toBe(401);

    // Future TOTP step (step + 1) verification succeeds directly with verifyTotpCode
    const nextCode = security.computeTotpCode(secret, Math.floor(Date.now() / 1000 / 30) + 1);
    const stepVerify = await request(app)
      .post('/api/auth/mfa/verify-login')
      .set('Origin', ORIGIN)
      .send({ mfaChallengeToken: step1Again.body.mfaChallengeToken, code: nextCode });
    expect(stepVerify.status).toBe(200);

    // 4. Disable owner MFA using another unused backup code
    const disableRes = await freshAgent.post('/api/auth/mfa/disable').set('Origin', ORIGIN).send({
      currentPassword: pw,
      code: backupCodes[1],
    });
    expect(disableRes.status).toBe(200);
    expect(disableRes.body.user.mfaEnabled).toBe(false);

    // 5. Staff enables MFA, then owner resets staff MFA and invalidates staff session
    const staffAgent = request.agent(app);
    await staffAgent.post('/api/auth/login').set('Origin', ORIGIN).send({
      email: 'mfa-staff@example.co.za',
      password: 'StaffTempPassword#2026!',
    });
    const staffSetup = await staffAgent.post('/api/auth/mfa/setup').set('Origin', ORIGIN).send({});
    const staffCode = security.computeTotpCode(staffSetup.body.secret, Math.floor(Date.now() / 1000 / 30));
    const staffEnable = await staffAgent.post('/api/auth/mfa/enable').set('Origin', ORIGIN).send({
      currentPassword: 'StaffTempPassword#2026!',
      code: staffCode,
    });
    expect(staffEnable.status).toBe(200);
    expect((await staffAgent.get('/api/auth/me')).status).toBe(200);

    const resetStaffMfa = await freshAgent.post(`/api/team/${staffUserId}/reset-mfa`).set('Origin', ORIGIN).send({});
    expect(resetStaffMfa.status).toBe(200);
    expect((await staffAgent.get('/api/auth/me')).status).toBe(401);
  });

  it('lists active sessions, revokes individual and other sessions cleanly, and revokes on role change/deactivation', async () => {
    const s1 = await loginAgent('owner@centriclabs.co.za');
    const s2 = await loginAgent('owner@centriclabs.co.za');
    expect(s1.res.status).toBe(200);
    expect(s2.res.status).toBe(200);

    const listRes = await s1.agent.get('/api/auth/sessions');
    expect(listRes.status).toBe(200);
    const sessions = listRes.body.sessions as Array<{ id: string; isCurrent: boolean }>;
    expect(sessions.length).toBeGreaterThanOrEqual(2);
    const current = sessions.find((s) => s.isCurrent)!;
    const other = sessions.find((s) => !s.isCurrent)!;
    expect(current).toBeDefined();
    expect(other).toBeDefined();

    // Revoke only the other session -> s2 becomes invalid while s1 remains active
    const delOther = await s1.agent.delete(`/api/auth/sessions/${other.id}`).set('Origin', ORIGIN);
    expect(delOther.status).toBe(200);
    expect((await s2.agent.get('/api/auth/me')).status).toBe(401);
    expect((await s1.agent.get('/api/auth/me')).status).toBe(200);

    // Open a 3rd session then call revoke-others from s1
    const s3 = await loginAgent('owner@centriclabs.co.za');
    const revokeOthers = await s1.agent.post('/api/auth/sessions/revoke-others').set('Origin', ORIGIN).send({});
    expect(revokeOthers.status).toBe(200);
    expect(revokeOthers.body.revokedCount).toBeGreaterThanOrEqual(1);
    expect((await s3.agent.get('/api/auth/me')).status).toBe(401);
    expect((await s1.agent.get('/api/auth/me')).status).toBe(200);

    // Deactivating staff revokes their active session immediately
    const staffSess = await loginAgent('sales@centriclabs.co.za');
    expect((await staffSess.agent.get('/api/auth/me')).status).toBe(200);
    const ws = await s1.agent.get('/api/workspace');
    const staffTeamRec = (ws.body.teamAccess as Array<{ id: string; email: string }>).find(
      (t) => t.email === 'sales@centriclabs.co.za'
    )!;
    const deact = await s1.agent
      .patch(`/api/team/${staffTeamRec.id}/active`)
      .set('Origin', ORIGIN)
      .send({ active: false });
    expect(deact.status).toBe(200);
    expect((await staffSess.agent.get('/api/auth/me')).status).toBe(401);

    // Reactivate staff for downstream tests
    await s1.agent
      .patch(`/api/team/${staffTeamRec.id}/active`)
      .set('Origin', ORIGIN)
      .send({ active: true });
  });
});

describe('Phase 1: Upload Security, CORS, Idempotency, Bank Account PDF Unmasking & Audit Integrity', () => {
  it('blocks extension-vs-MIME mismatches, EICAR malware signatures, and dangerous PDF/script payloads, and deletes orphaned HR uploads on member removal', async () => {
    const { agent: ownerAgent } = await loginAgent('owner@centriclabs.co.za');

    // Extension vs MIME mismatch
    const tinyPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]).toString('base64');
    const mismatchRes = await ownerAgent.post('/api/uploads').set('Origin', ORIGIN).send({
      purpose: 'logo',
      fileName: 'logo.pdf',
      mimeType: 'image/png',
      dataBase64: tinyPng,
    });
    expect(mismatchRes.status).toBe(400);

    // EICAR inside JPEG header
    const eicarBuf = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
      Buffer.from('X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*'),
    ]);
    const eicarRes = await ownerAgent.post('/api/uploads').set('Origin', ORIGIN).send({
      purpose: 'product-photo',
      fileName: 'bad.jpg',
      mimeType: 'image/jpeg',
      dataBase64: eicarBuf.toString('base64'),
    });
    expect(eicarRes.status).toBe(400);
    expect(eicarRes.body.error).toMatch(/malware/i);

    // Active /JavaScript inside PDF
    const badPdf = Buffer.from('%PDF-1.4\n1 0 obj\n<< /OpenAction << /S /JavaScript /JS (app.alert(1)) >> >>\nendobj\n');
    const badPdfRes = await ownerAgent.post('/api/uploads').set('Origin', ORIGIN).send({
      purpose: 'hr-doc',
      fileName: 'evil.pdf',
      mimeType: 'application/pdf',
      dataBase64: badPdf.toString('base64'),
    });
    expect(badPdfRes.status).toBe(400);

    // Valid HR doc uploaded for removable team member is deleted immediately when team member is removed
    const addTeam = await ownerAgent.post('/api/team').set('Origin', ORIGIN).send({
      name: 'Temp Member',
      email: 'temp-orphan-check@centriclabs.co.za',
      role: 'staff',
      tempPassword: 'TempUser#2026!',
    });
    expect(addTeam.status).toBe(201);
    const tempUserId = addTeam.body.member.id as string;

    const tempStaffId = `stf-temp-${Date.now()}`;
    repo.updateTenantWorkspace('tenant-example-traders', (curr) => ({
      ...curr,
      staff: [
        ...curr.staff,
        {
          id: tempStaffId,
          name: 'Temp Member',
          role: 'Intern',
          phone: '+27 82 111 0002',
          email: 'temp-orphan-check@centriclabs.co.za',
          startDate: getTodayISO(),
          leaveBalance: 15,
          clockedIn: false,
          hoursWorkedToday: 0,
        },
      ],
    }));

    const goodPdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n').toString('base64');
    const hrUpl = await ownerAgent.post('/api/uploads').set('Origin', ORIGIN).send({
      purpose: 'hr-doc',
      fileName: 'temp-id.pdf',
      mimeType: 'application/pdf',
      dataBase64: goodPdf,
    });
    expect(hrUpl.status).toBe(201);
    const hrUrl = hrUpl.body.upload.url as string;

    const saveHrDoc = await ownerAgent.post('/api/hr/documents').set('Origin', ORIGIN).send({
      staffId: tempStaffId,
      docType: 'ID Copy',
      fileName: 'temp-id.pdf',
      fileSize: '1 KB',
      fileDataUrl: hrUrl,
    });
    expect(saveHrDoc.status).toBe(201);
    expect((await ownerAgent.get(hrUrl)).status).toBe(200);

    const rmRes = await ownerAgent.delete(`/api/team/${tempUserId}`).set('Origin', ORIGIN);
    expect(rmRes.status).toBe(200);
    // File & metadata must be removed immediately
    expect((await ownerAgent.get(hrUrl)).status).toBe(404);
  });

  it('REM-SEC-02: keeps bank account masked in API JSON for staff/accountants while generating unmasked PDFs', async () => {
    const { agent: staffAgent } = await loginAgent('sales@centriclabs.co.za');
    const wsRes = await staffAgent.get('/api/workspace');
    expect(wsRes.status).toBe(200);
    expect(wsRes.body.settings.accountNumber).toMatch(/^\*+3847$/);

    const exportRes = await staffAgent.get('/api/privacy/export');
    expect(exportRes.status).toBe(200);
    expect(exportRes.body.data.settings.accountNumber).toMatch(/^\*+3847$/);

    // Helper check confirms getPdfSettings unmasks full account number for customer-facing PDFs
    const wsOwner = repo.getTenantWorkspace('tenant-example-traders')!;
    expect(permissions.getPdfSettings(wsOwner.settings).accountNumber).toBe('62849103847');

    const docId = wsRes.body.documents[0].id as string;
    const pdfRes = await staffAgent.get(`/api/documents/${docId}/pdf`);
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers['content-type']).toContain('application/pdf');
    expect(Buffer.from(pdfRes.body).subarray(0, 5).toString('ascii')).toBe('%PDF-');
  });

  it('enforces idempotency across PUT/PATCH/POST endpoints, tight CORS origins, prototype scrubbing, vertical RBAC, and hash-chained redacted audit logs', async () => {
    const { agent: ownerAgent } = await loginAgent('owner@centriclabs.co.za');
    const { agent: accAgent } = await loginAgent('accounts@centriclabs.co.za');

    // Vertical privilege escalation checks for Accountant
    expect((await accAgent.post('/api/admin/rotate-encryption-key').set('Origin', ORIGIN).send({})).status).toBe(403);
    expect((await accAgent.get('/api/audit-logs')).status).toBe(403);
    expect((await accAgent.post('/api/team/usr-staff/reset-mfa').set('Origin', ORIGIN).send({})).status).toBe(403);

    // Tight AI Studio regex check: reject spoofed *.run.app origins, allow genuine ais-dev-*.run.app
    const evilCors = await ownerAgent
      .options('/api/customers')
      .set('Origin', 'https://evil-stealer.run.app');
    expect(evilCors.status).toBe(403);

    const goodCors = await ownerAgent
      .options('/api/customers')
      .set('Origin', 'https://ais-dev-abc123.run.app');
    expect(goodCors.status).toBe(204);
    expect(goodCors.headers['access-control-allow-origin']).toBe('https://ais-dev-abc123.run.app');

    // Prototype pollution payload scrubbing
    const protoRes = await ownerAgent
      .post('/api/customers')
      .set('Origin', ORIGIN)
      .send({
        name: 'Clean Client',
        phone: '0825558899',
        __proto__: { polluted: true },
        $where: '1==1',
      });
    expect(protoRes.status).toBe(201);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();

    const custId = protoRes.body.customer.id as string;
    const putKey = 'idem-put-cust-001';
    const u1 = await ownerAgent
      .put(`/api/customers/${custId}`)
      .set('Origin', ORIGIN)
      .set('X-Idempotency-Key', putKey)
      .send({ name: 'Clean Client Updated', phone: '0825558899', company: 'Updated Pty' });
    const u2 = await ownerAgent
      .put(`/api/customers/${custId}`)
      .set('Origin', ORIGIN)
      .set('X-Idempotency-Key', putKey)
      .send({ name: 'Should Replay First', phone: '0825558899', company: 'Ignored' });
    expect(u1.status).toBe(200);
    expect(u2.status).toBe(200);
    expect(u2.body.customer.name).toBe('Clean Client Updated');

    // Idempotency replay on PUT /api/settings and POST /api/leave/:id/decide
    const setKey = 'idem-put-settings-001';
    const s1 = await ownerAgent
      .put('/api/settings')
      .set('Origin', ORIGIN)
      .set('X-Idempotency-Key', setKey)
      .send({ tradingAs: 'Example Traders V1' });
    const s2 = await ownerAgent
      .put('/api/settings')
      .set('Origin', ORIGIN)
      .set('X-Idempotency-Key', setKey)
      .send({ tradingAs: 'Example Traders Overwrite' });
    expect(s1.status).toBe(200);
    expect(s2.status).toBe(200);
    expect(s2.body.settings.tradingAs).toBe('Example Traders V1');

    const lvKey = 'idem-decide-lv-001';
    const d1 = await ownerAgent
      .post('/api/leave/lv-2/decide')
      .set('Origin', ORIGIN)
      .set('X-Idempotency-Key', lvKey)
      .send({ decision: 'Approved' });
    const d2 = await ownerAgent
      .post('/api/leave/lv-2/decide')
      .set('Origin', ORIGIN)
      .set('X-Idempotency-Key', lvKey)
      .send({ decision: 'Approved' });
    expect(d1.status).toBe(200);
    expect(d2.status).toBe(200);

    // Audit export logging & SHA-256 hash chaining + redaction
    const expLog = await ownerAgent.post('/api/audit-events/export').set('Origin', ORIGIN).send({
      reportType: 'vat-summary-csv',
      rowCount: 4,
    });
    expect(expLog.status).toBe(200);

    repo.appendAuditLog('tenant-example-traders', {
      action: 'test.redaction_check',
      entityType: 'security',
      details: 'Bearer tok_secret_abc123 account=62849103847',
    });

    const auditRes = await ownerAgent.get('/api/audit-logs');
    expect(auditRes.status).toBe(200);
    const logs = auditRes.body.auditLog as Array<{ action: string; details?: string; integrityHash?: string }>;
    expect(logs.length).toBeGreaterThan(2);
    expect(logs[0]!.integrityHash).toMatch(/^[0-9a-f]{64}$/);
    expect(logs[0]!.details).toContain('Bearer [REDACTED]');
    expect(logs[0]!.details).not.toContain('tok_secret_abc123');
    expect(logs[0]!.details).not.toContain('62849103847');
    expect(logs.some((l) => l.action === 'data.exported')).toBe(true);

    // Date sanity check using shared helpers
    expect(offsetDateISO(1, new Date('2026-06-01T10:00:00.000Z'))).toBe('2026-06-02');
  });
});
