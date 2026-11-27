import React from 'react';
import { Scale } from 'lucide-react';
import {
  ASSET_LICENSES,
  LEGAL_DOCUMENTS,
  LegalDocumentKey,
  PLATFORM_BUSINESS_DETAILS,
  THIRD_PARTY_SDKS_AUDIT,
} from '../data/legalPolicies';
import { Modal } from './Modal';

interface LegalModalProps {
  docKey: LegalDocumentKey | null;
  onSelectDoc: (key: LegalDocumentKey) => void;
  onClose: () => void;
}

const TABS: { key: LegalDocumentKey; label: string }[] = [
  { key: 'privacy', label: 'Privacy Policy' },
  { key: 'terms', label: 'Terms' },
  { key: 'refund', label: 'Refunds' },
  { key: 'cookies', label: 'Cookies' },
  { key: 'licenses', label: 'Licenses & SDKs' },
  { key: 'business', label: 'Business Info' },
];

export function LegalModal({ docKey, onSelectDoc, onClose }: LegalModalProps) {
  const doc = docKey ? LEGAL_DOCUMENTS[docKey] : null;

  return (
    <Modal
      open={Boolean(doc)}
      onClose={onClose}
      title={doc?.title || 'Legal & POPIA Disclosures'}
      subtitle={doc ? `${doc.subtitle} · Last updated: ${doc.lastUpdated}` : undefined}
      size="xl"
      footer={
        <div className="w-full flex flex-wrap items-center justify-between gap-2 text-xs text-stone-600">
          <span>
            {PLATFORM_BUSINESS_DETAILS.legalEntity} · {PLATFORM_BUSINESS_DETAILS.address} ·{' '}
            {PLATFORM_BUSINESS_DETAILS.contactEmail}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-5 py-2 bg-[#231F1B] hover:bg-[#0F0D0B] text-white text-sm font-semibold rounded-lg"
          >
            Close
          </button>
        </div>
      }
    >
      {doc && (
        <div className="space-y-5">
          <div className="flex items-center gap-1.5 flex-wrap pb-3 border-b border-stone-200">
            <Scale className="w-4 h-4 text-[#A0431C] mr-1" aria-hidden="true" />
            {TABS.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => onSelectDoc(t.key)}
                className={`min-h-[44px] px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                  docKey === t.key
                    ? 'bg-[#231F1B] text-white'
                    : 'bg-stone-100 text-stone-700 hover:bg-stone-200'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {doc.sections.map((section) => (
            <section key={section.heading} className="space-y-2">
              <h3 className="text-base font-bold text-[#231F1B]">{section.heading}</h3>
              {section.paragraphs.map((p, idx) => (
                <p key={idx} className="text-sm text-stone-700 leading-relaxed">
                  {p}
                </p>
              ))}
            </section>
          ))}

          {docKey === 'licenses' && (
            <div className="space-y-5 pt-2">
              <div>
                <h3 className="text-base font-bold text-[#231F1B] mb-2">Audited Runtime SDKs</h3>
                <div className="overflow-x-auto border border-stone-200 rounded-lg">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-stone-50 border-b border-stone-200">
                      <tr>
                        <th className="px-3 py-2.5 text-xs font-semibold text-stone-700">Package / Service</th>
                        <th className="px-3 py-2.5 text-xs font-semibold text-stone-700">Purpose</th>
                        <th className="px-3 py-2.5 text-xs font-semibold text-stone-700">License</th>
                        <th className="px-3 py-2.5 text-xs font-semibold text-stone-700">External Calls</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100">
                      {THIRD_PARTY_SDKS_AUDIT.map((row) => (
                        <tr key={row.name}>
                          <td className="px-3 py-2.5 font-medium text-[#231F1B]">{row.name}</td>
                          <td className="px-3 py-2.5 text-stone-700">{row.purpose}</td>
                          <td className="px-3 py-2.5 text-stone-700">{row.license}</td>
                          <td className="px-3 py-2.5 text-[#A0431C] font-medium">{row.externalTracking}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div>
                <h3 className="text-base font-bold text-[#231F1B] mb-2">Font & Brand Asset Licensing</h3>
                <div className="overflow-x-auto border border-stone-200 rounded-lg">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-stone-50 border-b border-stone-200">
                      <tr>
                        <th className="px-3 py-2.5 text-xs font-semibold text-stone-700">Asset</th>
                        <th className="px-3 py-2.5 text-xs font-semibold text-stone-700">Author / Owner</th>
                        <th className="px-3 py-2.5 text-xs font-semibold text-stone-700">License</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100">
                      {ASSET_LICENSES.map((item) => (
                        <tr key={item.asset}>
                          <td className="px-3 py-2.5 font-medium text-[#231F1B]">{item.asset}</td>
                          <td className="px-3 py-2.5 text-stone-700">{item.creator}</td>
                          <td className="px-3 py-2.5 text-stone-700">{item.license}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
