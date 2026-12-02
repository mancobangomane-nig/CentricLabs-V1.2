import React, { useId, useMemo, useState } from 'react';
import { Calendar, CheckCircle2, Clock, Plus, Users, XCircle } from 'lucide-react';
import { BCEA_ENTITLEMENTS } from '../data/saHolidays';
import { useApp } from '../context/AppContext';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Modal } from '../components/Modal';
import { LeaveRequest, LeaveType, StaffMember } from '../types';
import { countSAWorkingDays, formatDisplayDate, getTodayISO } from '../utils/format';

export function StaffLeavePage() {
  const { staff, leaveRequests, isOwner, addStaffMember, toggleClockIn, addLeaveRequest, decideLeaveRequest } = useApp();

  const [leaveOpen, setLeaveOpen] = useState(false);
  const [staffId, setStaffId] = useState(staff[0]?.id || '');
  const [leaveType, setLeaveType] = useState<LeaveType>('Annual');
  const [startDate, setStartDate] = useState(getTodayISO());
  const [endDate, setEndDate] = useState(getTodayISO());
  const [reason, setReason] = useState('');
  const [formErr, setFormErr] = useState('');
  const [busy, setBusy] = useState(false);

  const [staffOpen, setStaffOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newRole, setNewRole] = useState('Operations Assistant');
  const [newEmail, setNewEmail] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newLeaveBal, setNewLeaveBal] = useState('15');
  const [newStartDate, setNewStartDate] = useState(getTodayISO());
  const [staffErr, setStaffErr] = useState('');

  const [clockOutTarget, setClockOutTarget] = useState<StaffMember | null>(null);
  const [leaveDecisionTarget, setLeaveDecisionTarget] = useState<{
    req: LeaveRequest;
    decision: 'Approved' | 'Declined';
  } | null>(null);

  const staffSelectId = useId();
  const typeSelectId = useId();
  const startId = useId();
  const endId = useId();
  const reasonId = useId();
  const newNameId = useId();
  const newRoleId = useId();
  const newEmailId = useId();
  const newPhoneId = useId();
  const newBalId = useId();
  const newStartId = useId();

  const workingDays = useMemo(() => countSAWorkingDays(startDate, endDate), [startDate, endDate]);

  const handleClockClick = async (member: StaffMember) => {
    if (member.clockedIn) {
      setClockOutTarget(member);
      return;
    }
    if (busy) return;
    setBusy(true);
    try {
      await toggleClockIn(member.id);
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmClockOut = async () => {
    if (!clockOutTarget) return;
    setBusy(true);
    try {
      await toggleClockIn(clockOutTarget.id);
      setClockOutTarget(null);
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitLeave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormErr('');
    const targetMember = staff.find((s) => s.id === (staffId || staff[0]?.id));
    if (!targetMember) {
      setFormErr('No staff profile found.');
      return;
    }
    if (workingDays <= 0) {
      setFormErr('Selected range has 0 SA working days (weekends and public holidays excluded).');
      return;
    }
    setBusy(true);
    try {
      const res = await addLeaveRequest({
        staffId: targetMember.id,
        staffName: targetMember.name,
        type: leaveType,
        startDate,
        endDate,
        days: workingDays,
        reason: reason.trim() || `${leaveType} leave`,
      });
      if (!res.ok) {
        setFormErr(res.error);
        return;
      }
      setLeaveOpen(false);
      setReason('');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDecision = async () => {
    if (!leaveDecisionTarget) return;
    setBusy(true);
    try {
      await decideLeaveRequest(leaveDecisionTarget.req.id, leaveDecisionTarget.decision);
      setLeaveDecisionTarget(null);
    } finally {
      setBusy(false);
    }
  };

  const handleCreateStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    setStaffErr('');
    if (!newName.trim() || !newEmail.trim()) {
      setStaffErr('Staff name and email are required.');
      return;
    }
    setBusy(true);
    try {
      const res = await addStaffMember({
        name: newName.trim(),
        role: newRole.trim() || 'Staff Member',
        email: newEmail.trim(),
        phone: newPhone.trim(),
        startDate: newStartDate || getTodayISO(),
        leaveBalance: Number(newLeaveBal) || 15,
      });
      if (!res.ok) {
        setStaffErr(res.error);
        return;
      }
      setStaffOpen(false);
      setNewName('');
      setNewEmail('');
      setNewPhone('');
      setNewLeaveBal('15');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 tabIndex={-1} className="text-2xl font-bold text-[#231F1B] outline-none">
            Staff Attendance &amp; BCEA Leave
          </h1>
          <p className="text-sm text-stone-600 mt-0.5">
            Real clock-in/out duration tracking (SAST) and South African BCEA working-day leave rules.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {isOwner && (
            <button
              type="button"
              onClick={() => {
                setStaffErr('');
                setStaffOpen(true);
              }}
              className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 border border-stone-300 bg-white hover:bg-stone-50 text-[#231F1B] text-sm font-semibold rounded-lg"
            >
              <Plus className="w-4 h-4" aria-hidden="true" /> Add Staff Profile
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setStaffId(staff[0]?.id || '');
              setFormErr('');
              setLeaveOpen(true);
            }}
            disabled={staff.length === 0}
            className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 bg-[#231F1B] hover:bg-[#0F0D0B] text-white text-sm font-semibold rounded-lg disabled:opacity-50"
          >
            <Plus className="w-4 h-4" aria-hidden="true" /> Request Leave
          </button>
        </div>
      </div>

      {/* BCEA Entitlements Reference */}
      <div className="bg-stone-50 border border-stone-200 rounded-xl p-4 grid grid-cols-1 md:grid-cols-3 gap-3 text-xs text-stone-700">
        <div>
          <strong className="text-[#231F1B]">Annual Leave:</strong> {BCEA_ENTITLEMENTS.annualDaysPerYear}
        </div>
        <div>
          <strong className="text-[#231F1B]">Sick Leave:</strong> {BCEA_ENTITLEMENTS.sickDaysPer36Months}
        </div>
        <div>
          <strong className="text-[#231F1B]">Family Responsibility:</strong>{' '}
          {BCEA_ENTITLEMENTS.familyDaysPerYear} days per annual cycle
        </div>
      </div>

      {/* Staff Attendance Cards */}
      {staff.length === 0 ? (
        <div className="bg-white border border-stone-200 rounded-xl p-10 text-center space-y-3">
          <Users className="w-10 h-10 text-stone-500 mx-auto" aria-hidden="true" />
          <h2 className="text-base font-bold text-[#231F1B]">No staff profile linked</h2>
          <p className="text-sm text-stone-600">
            No staff record matches your email address yet.
          </p>
          {isOwner && (
            <button
              type="button"
              onClick={() => {
                setStaffErr('');
                setStaffOpen(true);
              }}
              className="min-h-[44px] px-4 py-2 bg-[#231F1B] text-white text-sm font-semibold rounded-lg"
            >
              Add Staff Profile
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {staff.map((m) => (
            <div key={m.id} className="bg-white border border-stone-200 rounded-xl p-5 space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-[#231F1B]">{m.name}</h2>
                  <p className="text-xs text-stone-600">{m.role}</p>
                </div>
                <span
                  className={`px-2.5 py-0.5 text-xs font-semibold rounded-md ${
                    m.clockedIn ? 'bg-emerald-50 text-emerald-800' : 'bg-stone-100 text-stone-700'
                  }`}
                >
                  {m.clockedIn ? `On shift (${m.clockInTime || 'Active'})` : 'Off shift'}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2 bg-stone-50 p-3 rounded-lg text-center">
                <div>
                  <div className="text-xs text-stone-600">Today</div>
                  <div className="text-sm font-bold font-mono text-[#231F1B]">{m.hoursWorkedToday.toFixed(2)}h</div>
                </div>
                <div>
                  <div className="text-xs text-stone-600">This Week</div>
                  <div className="text-sm font-bold font-mono text-[#231F1B]">
                    {(m.hoursWorkedWeek ?? m.hoursWorkedToday).toFixed(2)}h
                  </div>
                </div>
                <div>
                  <div className="text-xs text-stone-600">Annual Bal</div>
                  <div className="text-sm font-bold font-mono text-[#A0431C]">{m.leaveBalance}d</div>
                </div>
              </div>

              <div className="flex items-center justify-between text-xs text-stone-600">
                <span>Sick used: {m.sickLeaveUsed || 0}d / 30d cycle</span>
                <span>Family used: {m.familyLeaveUsed || 0}d / 3d yr</span>
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={() => void handleClockClick(m)}
                className={`w-full min-h-[44px] inline-flex items-center justify-center gap-2 text-sm font-semibold rounded-lg border disabled:opacity-60 ${
                  m.clockedIn
                    ? 'border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-950'
                    : 'border-stone-300 bg-white hover:bg-stone-50 text-[#231F1B]'
                }`}
              >
                <Clock className="w-4 h-4" aria-hidden="true" />
                {m.clockedIn ? 'Clock Out' : 'Clock In Now'}
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Leave Requests Table */}
      <section className="bg-white border border-stone-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-stone-200 flex items-center gap-2">
          <Calendar className="w-4 h-4 text-[#A0431C]" aria-hidden="true" />
          <h2 className="text-base font-bold text-[#231F1B]">Leave Requests ({leaveRequests.length})</h2>
        </div>

        {leaveRequests.length === 0 ? (
          <div className="p-8 text-center text-sm text-stone-600">No leave requests submitted yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead className="bg-stone-50 border-b border-stone-200">
                <tr>
                  <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase">Employee</th>
                  <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase">Type</th>
                  <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase">Dates</th>
                  <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase">Working Days</th>
                  <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase">Status</th>
                  {isOwner && <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase text-right">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100 text-sm">
                {leaveRequests.map((req) => (
                  <tr key={req.id}>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-[#231F1B]">{req.staffName}</div>
                      <div className="text-xs text-stone-600">{req.reason}</div>
                    </td>
                    <td className="px-4 py-3 text-stone-700">{req.type}</td>
                    <td className="px-4 py-3 text-xs text-stone-600">
                      {formatDisplayDate(req.startDate)} → {formatDisplayDate(req.endDate)}
                    </td>
                    <td className="px-4 py-3 font-mono font-semibold text-[#231F1B]">{req.days}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-block px-2.5 py-0.5 text-xs font-semibold rounded-md ${
                          req.status === 'Approved'
                            ? 'bg-emerald-50 text-emerald-800'
                            : req.status === 'Declined'
                            ? 'bg-red-50 text-red-800'
                            : 'bg-amber-50 text-amber-900'
                        }`}
                      >
                        {req.status}
                      </span>
                    </td>
                    {isOwner && (
                      <td className="px-4 py-3 text-right space-x-2">
                        {req.status === 'Pending' && (
                          <>
                            <button
                              type="button"
                              onClick={() => setLeaveDecisionTarget({ req, decision: 'Approved' })}
                              className="min-h-[38px] inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#A0431C] text-white"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" /> Approve
                            </button>
                            <button
                              type="button"
                              onClick={() => setLeaveDecisionTarget({ req, decision: 'Declined' })}
                              className="min-h-[38px] inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg border border-red-200 bg-red-50 text-red-800"
                            >
                              <XCircle className="w-3.5 h-3.5" aria-hidden="true" /> Decline
                            </button>
                          </>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <Modal
        open={leaveOpen}
        onClose={() => setLeaveOpen(false)}
        title="Submit Leave Request"
        size="sm"
        closeDisabled={busy}
        footer={
          <>
            <button
              type="button"
              onClick={() => setLeaveOpen(false)}
              disabled={busy}
              className="min-h-[44px] px-4 py-2 text-sm border border-stone-300 rounded-lg bg-white text-stone-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="leave-form"
              disabled={busy || workingDays <= 0}
              className="min-h-[44px] px-5 py-2 text-sm font-semibold rounded-lg bg-[#231F1B] text-white disabled:opacity-60"
            >
              {busy ? 'Submitting...' : 'Submit Request'}
            </button>
          </>
        }
      >
        <form id="leave-form" onSubmit={handleSubmitLeave} className="space-y-4">
          {formErr && (
            <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-900">
              {formErr}
            </div>
          )}
          <div>
            <label htmlFor={staffSelectId} className="block text-sm font-medium text-stone-800 mb-1">
              Employee
            </label>
            <select
              id={staffSelectId}
              value={staffId || staff[0]?.id || ''}
              onChange={(e) => setStaffId(e.target.value)}
              className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg bg-white"
            >
              {staff.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} (Annual balance: {m.leaveBalance}d)
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor={typeSelectId} className="block text-sm font-medium text-stone-800 mb-1">
              Leave Type
            </label>
            <select
              id={typeSelectId}
              value={leaveType}
              onChange={(e) => setLeaveType(e.target.value as LeaveType)}
              className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg bg-white"
            >
              <option value="Annual">Annual Leave</option>
              <option value="Sick">Sick Leave</option>
              <option value="Family Responsibility">Family Responsibility Leave</option>
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor={startId} className="block text-sm font-medium text-stone-800 mb-1">
                Start Date
              </label>
              <input
                id={startId}
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor={endId} className="block text-sm font-medium text-stone-800 mb-1">
                End Date
              </label>
              <input
                id={endId}
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg"
              />
            </div>
          </div>

          <div className="p-3 rounded-lg bg-stone-50 border border-stone-200 text-xs text-stone-700">
            Calculated SA working days (excluding weekends &amp; public holidays):{' '}
            <strong className="font-mono text-[#231F1B]">{workingDays} day(s)</strong>
          </div>

          <div>
            <label htmlFor={reasonId} className="block text-sm font-medium text-stone-800 mb-1">
              Reason (Owner-only visibility per POPIA)
            </label>
            <input
              id={reasonId}
              type="text"
              data-autofocus
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Brief reason"
              className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg"
            />
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(clockOutTarget)}
        title={`Clock out ${clockOutTarget?.name}?`}
        message="This records your clock-out timestamp in SAST and closes today's active time entry."
        confirmLabel="Clock Out Now"
        tone="warning"
        busy={busy}
        onCancel={() => setClockOutTarget(null)}
        onConfirm={handleConfirmClockOut}
      />

      <ConfirmDialog
        open={Boolean(leaveDecisionTarget)}
        title={
          leaveDecisionTarget
            ? `${leaveDecisionTarget.decision === 'Approved' ? 'Approve' : 'Decline'} leave for ${leaveDecisionTarget.req.staffName}?`
            : ''
        }
        message={
          leaveDecisionTarget
            ? `${leaveDecisionTarget.req.type} leave (${leaveDecisionTarget.req.days} working day(s)) from ${formatDisplayDate(
                leaveDecisionTarget.req.startDate
              )} to ${formatDisplayDate(leaveDecisionTarget.req.endDate)}.`
            : ''
        }
        confirmLabel={leaveDecisionTarget?.decision === 'Approved' ? 'Approve Leave' : 'Decline Leave'}
        tone={leaveDecisionTarget?.decision === 'Declined' ? 'danger' : 'primary'}
        busy={busy}
        onCancel={() => setLeaveDecisionTarget(null)}
        onConfirm={handleConfirmDecision}
      />

      <Modal
        open={staffOpen}
        onClose={() => setStaffOpen(false)}
        title="Add Staff Attendance Profile"
        subtitle="Creates or links an attendance & BCEA leave record (use matching login email for staff self-service)."
        size="sm"
        closeDisabled={busy}
        footer={
          <>
            <button
              type="button"
              onClick={() => setStaffOpen(false)}
              disabled={busy}
              className="min-h-[44px] px-4 py-2 text-sm border border-stone-300 rounded-lg bg-white text-stone-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="add-staff-form"
              disabled={busy}
              className="min-h-[44px] px-5 py-2 text-sm font-semibold rounded-lg bg-[#231F1B] text-white disabled:opacity-60"
            >
              {busy ? 'Creating...' : 'Create Staff Profile'}
            </button>
          </>
        }
      >
        <form id="add-staff-form" onSubmit={handleCreateStaff} className="space-y-3">
          {staffErr && (
            <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-900">
              {staffErr}
            </div>
          )}
          <div>
            <label htmlFor={newNameId} className="block text-sm font-medium text-stone-800 mb-1">
              Full Name <span className="text-red-700">*</span>
            </label>
            <input
              id={newNameId}
              type="text"
              required
              data-autofocus
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-stone-300 rounded-lg"
            />
          </div>
          <div>
            <label htmlFor={newEmailId} className="block text-sm font-medium text-stone-800 mb-1">
              Work Email <span className="text-red-700">*</span>
            </label>
            <input
              id={newEmailId}
              type="email"
              required
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              placeholder="name@company.co.za"
              className="w-full px-3 py-2 text-sm border border-stone-300 rounded-lg"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor={newRoleId} className="block text-sm font-medium text-stone-800 mb-1">
                Job Title / Role
              </label>
              <input
                id={newRoleId}
                type="text"
                value={newRole}
                onChange={(e) => setNewRole(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-stone-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor={newPhoneId} className="block text-sm font-medium text-stone-800 mb-1">
                Phone
              </label>
              <input
                id={newPhoneId}
                type="tel"
                value={newPhone}
                onChange={(e) => setNewPhone(e.target.value)}
                placeholder="+27 82..."
                className="w-full px-3 py-2 text-sm border border-stone-300 rounded-lg"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor={newStartId} className="block text-sm font-medium text-stone-800 mb-1">
                Start Date
              </label>
              <input
                id={newStartId}
                type="date"
                value={newStartDate}
                onChange={(e) => setNewStartDate(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-stone-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor={newBalId} className="block text-sm font-medium text-stone-800 mb-1">
                Annual Leave Days
              </label>
              <input
                id={newBalId}
                type="text"
                inputMode="decimal"
                value={newLeaveBal}
                onChange={(e) => setNewLeaveBal(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-stone-300 rounded-lg"
              />
            </div>
          </div>
        </form>
      </Modal>
    </div>
  );
}
