export type LegalDocumentKey =
  | 'privacy'
  | 'terms'
  | 'refund'
  | 'cookies'
  | 'licenses'
  | 'business';

export const POLICY_VERSION = '2026-11-v2';

export const PLATFORM_BUSINESS_DETAILS = {
  brandName: 'CentricLabs',
  productName: 'CentricLabs SME Suite',
  legalEntity: 'Ngomane Investment Group (Pty) Ltd',
  registrationNumber: 'CIPC Reg. Pending / Verify Before Go-Live',
  informationOfficerStatus: 'Elly Ngomane (Internal IO — Information Regulator registration reference pending)',
  tradingAs: 'CentricLabs by Ngomane Investment Group',
  contactEmail: 'info@ngomanewealth.co.za',
  supportEmail: 'info@ngomanewealth.co.za',
  phone: '+27 (0) 81 268 3954',
  informationOfficer: 'Elly Ngomane (Information Officer)',
  address: 'Germiston, Gauteng, South Africa, 1401',
  jurisdiction: 'Republic of South Africa',
  effectiveDate: '15 November 2026',
};

export interface PolicySection {
  heading: string;
  paragraphs: string[];
}

export interface LegalDocumentContent {
  key: LegalDocumentKey;
  title: string;
  subtitle: string;
  lastUpdated: string;
  sections: PolicySection[];
}

export const THIRD_PARTY_SDKS_AUDIT = [
  {
    name: 'React & React DOM (v19)',
    purpose: 'Client user interface rendering',
    license: 'MIT License',
    externalTracking: 'None (bundled locally)',
  },
  {
    name: 'Lucide React',
    purpose: 'Accessible SVG interface icons',
    license: 'ISC License',
    externalTracking: 'None (bundled locally)',
  },
  {
    name: 'Express (v4)',
    purpose: 'Authenticated API server & security middleware',
    license: 'MIT License',
    externalTracking: 'None (server-side only)',
  },
  {
    name: 'Tailwind CSS (v4)',
    purpose: 'Utility styling compiled at build time',
    license: 'MIT License',
    externalTracking: 'None (compiled locally)',
  },
  {
    name: 'Self-Hosted Typography (@fontsource/plus-jakarta-sans, dm-sans, jetbrains-mono)',
    purpose: 'Locally bundled webfonts — zero requests to external font CDNs',
    license: 'SIL Open Font License 1.1 (OFL-1.1)',
    externalTracking: 'None (served from application origin only)',
  },
  {
    name: 'Nodemailer / Resend & PDFKit (Server-Side Optional)',
    purpose: 'Transactional emails & A4 PDF invoice generation',
    license: 'MIT License',
    externalTracking: 'Invoked only when server mail provider is configured by operator',
  },
];

export const ASSET_LICENSES = [
  {
    asset: 'Plus Jakarta Sans (@fontsource)',
    creator: 'Tokotype / Plus Jakarta Sans Authors',
    license: 'SIL Open Font License 1.1 (OFL-1.1)',
    scope: 'Self-hosted display headings and navigation typography',
  },
  {
    asset: 'DM Sans (@fontsource)',
    creator: 'Colophon Foundry',
    license: 'SIL Open Font License 1.1 (OFL-1.1)',
    scope: 'Self-hosted body copy and form controls',
  },
  {
    asset: 'JetBrains Mono (@fontsource)',
    creator: 'JetBrains s.r.o.',
    license: 'SIL Open Font License 1.1 (OFL-1.1)',
    scope: 'Self-hosted invoice numbers, ZAR amounts, and tabular figures',
  },
  {
    asset: 'CentricLabs SVG Brand Marks (/logo.svg & BrandLogo)',
    creator: 'Ngomane Investment Group (Pty) Ltd',
    license: 'Proprietary — All Rights Reserved (authorised for CentricLabs SME Suite)',
    scope: 'Brand header, favicon, sign-in page, and printable A4 invoices/reports',
  },
  {
    asset: 'Lucide SVG Icons',
    creator: 'Lucide Contributors',
    license: 'ISC License',
    scope: 'Navigation and button affordance icons',
  },
];

export const LEGAL_DOCUMENTS: Record<LegalDocumentKey, LegalDocumentContent> = {
  privacy: {
    key: 'privacy',
    title: 'Privacy Policy (POPIA Compliant)',
    subtitle: 'Accurate disclosure of how Ngomane Investment Group (Pty) Ltd processes and protects data under POPIA.',
    lastUpdated: PLATFORM_BUSINESS_DETAILS.effectiveDate,
    sections: [
      {
        heading: '1. Responsible Party, Registration & Information Officer',
        paragraphs: [
          `${PLATFORM_BUSINESS_DETAILS.legalEntity} ("CentricLabs", "we", "us") operates ${PLATFORM_BUSINESS_DETAILS.productName} from ${PLATFORM_BUSINESS_DETAILS.address}. Communication sent from ${PLATFORM_BUSINESS_DETAILS.contactEmail} uses our parent company domain (ngomanewealth.co.za).`,
          `CIPC Reg.: ${PLATFORM_BUSINESS_DETAILS.registrationNumber}.`,
          `Information Officer: ${PLATFORM_BUSINESS_DETAILS.informationOfficerStatus} · Email: ${PLATFORM_BUSINESS_DETAILS.contactEmail} · Phone: ${PLATFORM_BUSINESS_DETAILS.phone}.`,
        ],
      },
      {
        heading: '2. Data Minimisation & Special Personal Information (Leave Reasons)',
        paragraphs: [
          'We collect only the information needed to run your isolated SME workspace: full name, work email address, salted scrypt password hash, company name, and optional South African business phone number. Consent timestamps, policy version, IP address, and user-agent are recorded at registration or policy update for compliance auditability.',
          'Special Personal Information under POPIA Section 26 & 32: Leave requests may include sick leave or family-responsibility reasons supplied by employees. Lawful basis is compliance with Basic Conditions of Employment Act (BCEA) obligations. Access to leave reasons and HR files is strictly restricted to workspace Owners only — Staff see only their own records, and Accountants have zero access.',
        ],
      },
      {
        heading: '3. Sub-Processors & Zero External Font Tracking',
        paragraphs: [
          'All fonts (DM Sans, Plus Jakarta Sans, JetBrains Mono) are self-hosted with the application so user IP addresses are never transmitted to Google Fonts or third-party CDNs. Zero analytics, ad pixels, or profiling SDKs are loaded.',
          'When the operator configures transactional email (SMTP or Resend) or cloud hosting outside South Africa, recipient email addresses and transactional PDF invoices are transmitted solely to deliver requested emails or host the service (POPIA Section 72 cross-border contractual necessity).',
        ],
      },
      {
        heading: '4. Security Controls, TOTP MFA & Encryption at Rest',
        paragraphs: [
          'Passwords are hashed asynchronously with salted Node.js scrypt; sessions use HMAC-SHA256 cookies marked HttpOnly, SameSite=Lax (or SameSite=None; Secure; Partitioned in preview frames), with server-side session records, tokenVersion revocation, 2-hour idle timeout, 8-hour absolute limit, active session management, and authenticator TOTP two-factor authentication with single-use backup recovery codes. Uploaded files undergo extension-vs-MIME verification, magic-byte validation, active-content scanning, sandbox headers, and purpose-based role checks.',
          'At-rest storage: application data is stored with restricted permissions (0700/0600), tamper-evident hash-chained audit logs, and authenticated AES-256-GCM encryption (mandatory in production via DATA_ENCRYPTION_KEY) protecting the persistent store, database backups, banking account numbers, MFA secrets, and uploaded files with versioned key rotation.',
        ],
      },
      {
        heading: '5. POPIA Deletion vs SARS 5-Year Financial Retention',
        paragraphs: [
          'Under Sections 23 and 24 of POPIA, you can export your role-scoped JSON dataset or submit deletion requests inside Privacy & Legal. Platform deletion requests are queued centrally for Information Officer review (and emailed when mail delivery is enabled).',
          'Important SARS Tax Law rule: South African tax legislation (Tax Administration Act) requires retaining financial invoices, credit notes, and VAT figures for 5 years. When a Customer record is erased immediately, we permanently delete their CRM profile, contact details, address, VAT number, and emails, while anonymising their name/phone on historical invoices/quotes ("Erased Customer (SARS Tax Retention)") so tax ledgers remain intact. Sole-user account deletion erases the entire workspace.',
          'Unresolved complaints may be escalated to the Information Regulator (South Africa) at inforeg@justice.gov.za.',
        ],
      },
    ],
  },
  terms: {
    key: 'terms',
    title: 'Terms of Service',
    subtitle: 'Clear, plain-language terms governing use of CentricLabs SME Suite in South Africa.',
    lastUpdated: PLATFORM_BUSINESS_DETAILS.effectiveDate,
    sections: [
      {
        heading: '1. Agreement & Eligibility',
        paragraphs: [
          `By creating a workspace or signing in to ${PLATFORM_BUSINESS_DETAILS.productName}, you agree to these Terms with ${PLATFORM_BUSINESS_DETAILS.legalEntity}. You confirm you are authorised to act on behalf of your business.`,
        ],
      },
      {
        heading: '2. Workspace Ownership, Security & Acceptable Use',
        paragraphs: [
          'You retain 100% ownership of all invoices, customer lists, stock figures, expenses, and HR records stored in your workspace. You agree not to upload unlawful files, bypass role permissions, or attempt cross-tenant access.',
        ],
      },
      {
        heading: '3. Plan Status & Transparent Pricing',
        paragraphs: [
          'Online payment gateway billing is not yet active in this release — no subscription charges or automated card debits are processed through the app. Any future commercial billing activation will be notified transparently ahead of time with 15% SA VAT clearly stated and zero hidden cancellation fees.',
        ],
      },
      {
        heading: '4. Offline Queue & Data Continuity',
        paragraphs: [
          'During load-shedding or network loss, offline mutations are encrypted client-side with Web Crypto AES-GCM and stored in IndexedDB strictly scoped to your authenticated tenant and user identity with idempotency keys and a 24-hour expiration window until re-synced via "Sync Now". Clearing browser site data or signing out deletes local unsynced entries — always sync when connectivity returns and retain CSV/PDF/JSON backups.',
          'Nothing in the VAT Summary Report replaces professional accounting advice or official SARS eFiling VAT201 submissions.',
        ],
      },
      {
        heading: '5. Governing Law',
        paragraphs: [
          'These Terms are governed by the laws of the Republic of South Africa, including the Electronic Communications and Transactions Act (ECTA), POPIA, and the Consumer Protection Act (CPA).',
        ],
      },
    ],
  },
  refund: {
    key: 'refund',
    title: 'Refund & Cancellation Policy',
    subtitle: 'Transparent billing status and CPA-aligned principles.',
    lastUpdated: PLATFORM_BUSINESS_DETAILS.effectiveDate,
    sections: [
      {
        heading: '1. Current Release — No Automated Charges Active',
        paragraphs: [
          'Self-serve online subscription billing (PayFast / card billing) is not yet enabled in CentricLabs SME Suite. Selecting a workspace plan tier records your tier preference only; no bank account or card is billed through the platform.',
        ],
      },
      {
        heading: '2. Future Paid Plan Commitments & 14-Day Cooling-Off',
        paragraphs: [
          `When commercial billing activates, any paid plan will carry zero setup fees, zero cancellation penalties, and a 14-calendar-day full refund guarantee under ECTA Section 44. For any commercial or EFT queries, contact ${PLATFORM_BUSINESS_DETAILS.contactEmail} or call ${PLATFORM_BUSINESS_DETAILS.phone}.`,
        ],
      },
    ],
  },
  cookies: {
    key: 'cookies',
    title: 'Cookie & Browser Storage Policy',
    subtitle: 'Exact technical inventory of cookies and browser storage used by CentricLabs SME Suite.',
    lastUpdated: PLATFORM_BUSINESS_DETAILS.effectiveDate,
    sections: [
      {
        heading: '1. Strictly Necessary Authentication Cookie (Always Active)',
        paragraphs: [
          'cl_session (HttpOnly, HMAC-SHA256 Signed Cookie): strictly required to authenticate your session securely and isolate your tenant workspace. Tokens are NEVER exposed to JavaScript or stored in sessionStorage. Expires after 2 hours of inactivity, 8 hours absolute lifetime, or immediately on Sign Out.',
        ],
      },
      {
        heading: '2. Consent Cookie Preference & Encrypted Offline IndexedDB Queue',
        paragraphs: [
          'cl_cookie_consent (Local Storage): remembers your cookie banner decision (essential-only vs optional preferences) and timestamp.',
          'CentricLabsOfflineDB (IndexedDB + non-extractable Web Crypto AES-GCM keys): stores encrypted unsynced mutations created while offline strictly bound to your active tenantId and userId with a 24-hour expiration window. Automatically wiped on sign-out, account erasure, or session expiry (HTTP 401).',
        ],
      },
      {
        heading: '3. Zero Advertising, Analytics, or Cross-Site Trackers',
        paragraphs: [
          'CentricLabs loads no Google Analytics, Meta Pixels, external font CDNs, Hotjar, or behavioural advertising trackers.',
        ],
      },
    ],
  },
  licenses: {
    key: 'licenses',
    title: 'Third-Party SDK Audit & Asset Licenses',
    subtitle: 'Verified dependency audit and licensing attribution for self-hosted fonts, icons, and brand imagery.',
    lastUpdated: PLATFORM_BUSINESS_DETAILS.effectiveDate,
    sections: [
      {
        heading: '1. Third-Party SDK Audit Summary',
        paragraphs: [
          'We audited all runtime packages and HTML assets. Unused libraries and external Google Fonts CDN links were removed. Fonts are self-hosted via @fontsource packages so zero external network calls are made on page load.',
        ],
      },
      {
        heading: '2. Font & Image Licensing',
        paragraphs: [
          'Plus Jakarta Sans, DM Sans, and JetBrains Mono are licensed under SIL Open Font License 1.1 (OFL-1.1). Icons use Lucide (ISC License). CentricLabs SVG marks are proprietary assets owned by Ngomane Investment Group (Pty) Ltd.',
        ],
      },
    ],
  },
  business: {
    key: 'business',
    title: 'Operator & Business Details',
    subtitle: 'Official statutory disclosures for CentricLabs SME Suite (ECTA Section 43).',
    lastUpdated: PLATFORM_BUSINESS_DETAILS.effectiveDate,
    sections: [
      {
        heading: 'Operator Identity',
        paragraphs: [
          `Legal Entity: ${PLATFORM_BUSINESS_DETAILS.legalEntity}`,
          `Company Registration: ${PLATFORM_BUSINESS_DETAILS.registrationNumber}`,
          `Trading As: ${PLATFORM_BUSINESS_DETAILS.tradingAs}`,
          `Physical Address: ${PLATFORM_BUSINESS_DETAILS.address}`,
          `Business Phone: ${PLATFORM_BUSINESS_DETAILS.phone}`,
          `Business Email & Information Officer: ${PLATFORM_BUSINESS_DETAILS.contactEmail}`,
          `Information Officer Status: ${PLATFORM_BUSINESS_DETAILS.informationOfficerStatus}`,
          `Governing Jurisdiction: ${PLATFORM_BUSINESS_DETAILS.jurisdiction}`,
        ],
      },
    ],
  },
};
