import React, { useId, useState } from 'react';
import { Bell, CheckSquare, Download, FileArchive, Plus, Upload } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Modal } from '../components/Modal';
import { HRDocType, HRReminder } from '../types';
import { formatDisplayDate } from '../utils/format';

export function HRLitePage() {
  const { staff, hrDocs, hrReminders, isOwner, uploadFile, addHRDocument, toggleHRReminder, downloadProtectedFile } =
    useApp();

  const [uploadOpen, setUploadOpen] = useState(false);
  const [staffId, setStaffId] = useState(staff[0]?.id || '');
  const [docType, setDocType] = useState<HRDocType>('Employment Contract');
  const [fileName, setFileName] = useState('');
  const [fileSize, setFileSize] = useState('');
  const [fileUrl, setFileUrl] = useState('');
  const [formErr, setFormErr] = useState('');
  const [busy, setBusy] = useState(false);

  const [confirmRem, setConfirmRem] = useState<HRReminder | null>(null);

  const empId = useId();
  const typeId = useId();
  const fileId = useId();

  if (!isOwner) {
    return (
      <div className="bg-white border border-stone-200 rounded-xl p-8 text-center">
        <h1 tabIndex={-1} className="text-xl font-bold text-[#231F1B] outline-none">
          HR Vault (Owner Only)
        </h1>
        <p className="text-sm text-stone-600 mt-1">
          Only workspace owners can view and manage employee HR contracts and ID copies under POPIA.
        </p>
      </div>
    );
  }

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFormErr('');
    const res = await uploadFile(file, 'hr-doc');
    if (!res.ok) {
      setFormErr(res.error);
      return;
    }
    setFileName(res.data.fileName);
    setFileSize(res.data.sizeLabel);
    setFileUrl(res.data.url);
  };

  const handleSaveDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormErr('');
    const targetId = staffId || staff[0]?.id || '';
    if (!targetId || !fileUrl) {
      setFormErr('Please select an employee and upload a PDF or image document first.');
      return;
    }
    setBusy(true);
    try {
      const res = await addHRDocument({
        staffId: targetId,
        staffName: staff.find((s) => s.id === targetId)?.name || '',
        docType,
        fileName,
        fileSize,
        fileDataUrl: fileUrl,
      });
      if (!res.ok) {
        setFormErr(res.error);
        return;
      }
      setUploadOpen(false);
      setFileName('');
      setFileSize('');
      setFileUrl('');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmToggle = async () => {
    if (!confirmRem) return;
    setBusy(true);
    try {
      await toggleHRReminder(confirmRem.id);
      setConfirmRem(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 tabIndex={-1} className="text-2xl font-bold text-[#231F1B] outline-none">
            HR Vault &amp; Compliance Reminders
          </h1>
          <p className="text-sm text-stone-600 mt-0.5">
            Role-restricted storage for contracts, ID copies, and payslips (Owner access only).
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setStaffId(staff[0]?.id || '');
            setFormErr('');
            setUploadOpen(true);
          }}
          disabled={staff.length === 0}
          className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 bg-[#231F1B] hover:bg-[#0F0D0B] text-white text-sm font-semibold rounded-lg disabled:opacity-50"
        >
          <Plus className="w-4 h-4" aria-hidden="true" /> Upload HR Document
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section className="lg:col-span-7 bg-white border border-stone-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-stone-200 flex items-center gap-2">
            <FileArchive className="w-4 h-4 text-[#A0431C]" aria-hidden="true" />
            <h2 className="text-base font-bold text-[#231F1B]">Stored HR Documents ({hrDocs.length})</h2>
          </div>

          {hrDocs.length === 0 ? (
            <div className="p-8 text-center space-y-3">
              <p className="text-sm text-stone-600">
                {staff.length === 0
                  ? 'Add a team member in Settings → Team Access before uploading HR documents.'
                  : 'No HR documents uploaded yet.'}
              </p>
              <button
                type="button"
                onClick={() => {
                  setStaffId(staff[0]?.id || '');
                  setFormErr('');
                  setUploadOpen(true);
                }}
                disabled={staff.length === 0}
                className="min-h-[44px] px-4 py-2 bg-[#231F1B] hover:bg-[#0F0D0B] text-white text-sm font-semibold rounded-lg disabled:opacity-50"
              >
                Upload First Document
              </button>
            </div>
          ) : (
            <ul className="divide-y divide-stone-100">
              {hrDocs.map((doc) => (
                <li key={doc.id} className="px-5 py-4 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-[#231F1B] truncate">{doc.fileName}</div>
                    <div className="text-xs text-stone-600 mt-0.5">
                      {doc.staffName} · {doc.docType} · {doc.fileSize} · Uploaded {formatDisplayDate(doc.uploadedAt)}
                    </div>
                  </div>
                  {doc.fileDataUrl ? (
                    <button
                      type="button"
                      onClick={() => void downloadProtectedFile(doc.fileDataUrl!, doc.fileName)}
                      className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-stone-300 bg-white text-[#231F1B] hover:bg-stone-50 shrink-0"
                    >
                      <Download className="w-4 h-4" aria-hidden="true" /> Download
                    </button>
                  ) : (
                    <span className="text-xs text-stone-600 shrink-0">Reference record only</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="lg:col-span-5 bg-white border border-stone-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-stone-200 flex items-center gap-2">
            <Bell className="w-4 h-4 text-[#A0431C]" aria-hidden="true" />
            <h2 className="text-base font-bold text-[#231F1B]">HR Reminders ({hrReminders.length})</h2>
          </div>

          {hrReminders.length === 0 ? (
            <div className="p-8 text-center text-sm text-stone-600">No upcoming HR compliance reminders.</div>
          ) : (
            <ul className="divide-y divide-stone-100">
              {hrReminders.map((rem) => (
                <li key={rem.id} className="px-5 py-4 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div
                      className={`text-sm font-semibold ${
                        rem.completed ? 'line-through text-stone-500' : 'text-[#231F1B]'
                      }`}
                    >
                      {rem.title}
                    </div>
                    <div className="text-xs text-stone-600 mt-0.5">
                      {rem.staffName} · Due {formatDisplayDate(rem.dueDate)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setConfirmRem(rem)}
                    className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-stone-300 bg-white text-[#231F1B] shrink-0"
                  >
                    <CheckSquare className="w-4 h-4" aria-hidden="true" />
                    {rem.completed ? 'Reopen' : 'Complete'}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <Modal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        title="Upload HR Document"
        size="sm"
        closeDisabled={busy}
        footer={
          <>
            <button
              type="button"
              onClick={() => setUploadOpen(false)}
              disabled={busy}
              className="min-h-[44px] px-4 py-2 text-sm border border-stone-300 rounded-lg bg-white text-stone-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="hr-upload-form"
              disabled={busy || !fileUrl}
              className="min-h-[44px] px-5 py-2 text-sm font-semibold rounded-lg bg-[#231F1B] text-white disabled:opacity-60"
            >
              {busy ? 'Archiving...' : 'Archive Document'}
            </button>
          </>
        }
      >
        <form id="hr-upload-form" onSubmit={handleSaveDoc} className="space-y-4">
          {formErr && (
            <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-900">
              {formErr}
            </div>
          )}
          <div>
            <label htmlFor={empId} className="block text-sm font-medium text-stone-800 mb-1">
              Employee
            </label>
            <select
              id={empId}
              value={staffId || staff[0]?.id || ''}
              onChange={(e) => setStaffId(e.target.value)}
              className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg bg-white"
            >
              {staff.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={typeId} className="block text-sm font-medium text-stone-800 mb-1">
              Document Type
            </label>
            <select
              id={typeId}
              value={docType}
              onChange={(e) => setDocType(e.target.value as HRDocType)}
              className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg bg-white"
            >
              <option value="Employment Contract">Employment Contract</option>
              <option value="ID Copy">ID Copy</option>
              <option value="Payslip">Payslip</option>
            </select>
          </div>
          <div>
            <label htmlFor={fileId} className="block text-sm font-medium text-stone-800 mb-1">
              Document File (PDF / PNG / JPG / WEBP, max 2 MB) <span className="text-red-700">*</span>
            </label>
            <label
              htmlFor={fileId}
              className="min-h-[44px] inline-flex items-center gap-2 px-3.5 py-2 border border-stone-300 rounded-lg text-sm text-stone-700 hover:bg-stone-50 cursor-pointer"
            >
              <Upload className="w-4 h-4" aria-hidden="true" />
              {fileName ? `Ready: ${fileName} (${fileSize})` : 'Choose File'}
            </label>
            <input
              id={fileId}
              type="file"
              accept="image/png,image/jpeg,image/webp,application/pdf"
              onChange={handleFilePick}
              className="sr-only"
            />
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(confirmRem)}
        title={confirmRem?.completed ? 'Reopen HR Reminder?' : 'Mark HR Reminder Complete?'}
        message={confirmRem ? `${confirmRem.title} for ${confirmRem.staffName}` : ''}
        confirmLabel={confirmRem?.completed ? 'Reopen' : 'Mark Complete'}
        tone="primary"
        busy={busy}
        onCancel={() => setConfirmRem(null)}
        onConfirm={handleConfirmToggle}
      />
    </div>
  );
}
