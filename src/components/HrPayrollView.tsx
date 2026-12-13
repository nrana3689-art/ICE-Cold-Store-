import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Plus,
  Clock,
  Banknote,
  Settings,
  X,
  Printer,
  CalendarDays,
  Check,
  XCircle,
  WifiOff,
  History,
} from 'lucide-react';
import { apiFetch, currentMonth, formatMoney, todayDate } from '../lib/api';
import { enqueueOfflineTx, useOnlineStatus } from '../lib/pwa';
import PrintModal from './PrintModal';
import type {
  AttendanceStatusType,
  DailyAttendanceRow,
  EmployeeRow,
  PayrollPreviewRow,
  ShiftRow,
} from '../types';

interface HrPayrollViewProps {
  businessId: number | null;
  businessName?: string | null;
  onQueueChange?: () => void;
}

interface CorrectionRow {
  id: number;
  employee_name: string;
  attendance_date: string;
  old_status: string;
  new_status: string;
  old_check_in: string | null;
  new_check_in: string | null;
  old_check_out: string | null;
  new_check_out: string | null;
  reason: string;
  corrected_by: string;
  created_at: string;
}

interface MonthlyMatrixResp {
  month: string;
  daysInMonth: number;
  matrix: Array<{
    employee_id: number;
    employee_code: string;
    name: string;
    department: string;
    byDay: Record<number, { status: AttendanceStatusType; late_minutes: number }>;
    totals: {
      workingDays: number;
      present: number;
      late: number;
      absent: number;
      halfDay: number;
      paidLeave: number;
      unpaidLeave: number;
      weeklyOff: number;
      holiday: number;
      totalLateMinutes: number;
      totalHours: number;
    };
  }>;
}

interface LeaveRow {
  id: number;
  employee_id: number;
  employee_name: string;
  leave_type: 'paid' | 'unpaid';
  start_date: string;
  end_date: string;
  days_count: number;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewed_by: string;
}

interface AdvanceRow {
  id: number;
  employee_id: number;
  employee_name: string;
  payroll_month: string;
  advance_date: string;
  amount: number;
  notes: string;
}

interface SalaryPaymentRow {
  id: number;
  employee_id: number;
  employee_name: string;
  designation: string;
  department: string;
  payroll_month: string;
  payment_date: string;
  amount: number;
  overtime_amount: number;
  advance_deduction: number;
  other_deduction: number;
  late_deduction: number;
  method: string;
  notes: string;
}

const ALL_ATTENDANCE_STATUSES: Array<{ value: AttendanceStatusType; label: string }> = [
  { value: 'present', label: 'Present / Check-In (Auto Late Rule)' },
  { value: 'late', label: 'Late (Manual)' },
  { value: 'absent', label: 'Absent' },
  { value: 'half_day', label: 'Half Day' },
  { value: 'paid_leave', label: 'Paid Leave' },
  { value: 'unpaid_leave', label: 'Unpaid Leave' },
  { value: 'weekly_off', label: 'Weekly Off' },
  { value: 'holiday', label: 'Holiday' },
  { value: 'on_duty', label: 'On Duty' },
  { value: 'leave', label: 'Leave (General)' },
  { value: 'pending', label: 'Pending Verification' },
];

function shortCodeForStatus(status: AttendanceStatusType): { code: string; cls: string } {
  switch (status) {
    case 'present':
      return { code: 'P', cls: 'text-emerald-700 dark:text-emerald-400' };
    case 'late':
      return { code: 'L', cls: 'text-amber-700 dark:text-amber-400' };
    case 'absent':
      return { code: 'A', cls: 'text-red-700 dark:text-red-400' };
    case 'half_day':
      return { code: 'HD', cls: 'text-orange-700 dark:text-orange-400' };
    case 'paid_leave':
    case 'leave':
      return { code: 'PL', cls: 'text-sky-700 dark:text-sky-400' };
    case 'unpaid_leave':
      return { code: 'UL', cls: 'text-rose-700 dark:text-rose-400' };
    case 'weekly_off':
      return { code: 'WO', cls: 'text-slate-500 dark:text-slate-400' };
    case 'holiday':
      return { code: 'H', cls: 'text-indigo-700 dark:text-indigo-400' };
    case 'on_duty':
      return { code: 'OD', cls: 'text-teal-700 dark:text-teal-400' };
    default:
      return { code: '—', cls: 'text-slate-300 dark:text-slate-600' };
  }
}

export default function HrPayrollView({
  businessId,
  businessName,
  onQueueChange,
}: HrPayrollViewProps) {
  const isOnline = useOnlineStatus();
  const [subTab, setSubTab] = useState<
    'daily' | 'monthly' | 'leaves' | 'payroll' | 'employees' | 'shifts'
  >('daily');

  const [employees, setEmployees] = useState<EmployeeRow[]>([]);
  const [shifts, setShifts] = useState<ShiftRow[]>([]);
  const [attDate, setAttDate] = useState(todayDate());
  const [attSheet, setAttSheet] = useState<DailyAttendanceRow[]>([]);
  const [attSummary, setAttSummary] = useState({
    present: 0,
    late: 0,
    absent: 0,
    leave: 0,
    pending: 0,
  });
  const [corrections, setCorrections] = useState<CorrectionRow[]>([]);

  const [matrixMonth, setMatrixMonth] = useState(currentMonth());
  const [matrixData, setMatrixData] = useState<MonthlyMatrixResp | null>(null);

  const [leaves, setLeaves] = useState<LeaveRow[]>([]);
  const [advances, setAdvances] = useState<AdvanceRow[]>([]);

  const [payMonth, setPayMonth] = useState(currentMonth());
  const [payroll, setPayroll] = useState<PayrollPreviewRow[]>([]);
  const [salaryPayments, setSalaryPayments] = useState<SalaryPaymentRow[]>([]);

  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [printMode, setPrintMode] = useState<'daily' | 'monthly' | null>(null);
  const [printSlip, setPrintSlip] = useState<SalaryPaymentRow | null>(null);

  // Digital Check-in/Check-out quick bar
  const [digitalEmpId, setDigitalEmpId] = useState('');
  const [digitalTime, setDigitalTime] = useState(() => {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  });

  // Manual Admin Attendance Form
  const [attEmpId, setAttEmpId] = useState('');
  const [attStatus, setAttStatus] = useState<AttendanceStatusType>('present');
  const [attCheckIn, setAttCheckIn] = useState('08:55');
  const [attCheckOut, setAttCheckOut] = useState('');
  const [attNotes, setAttNotes] = useState('');

  // Leave form
  const [leaveEmpId, setLeaveEmpId] = useState('');
  const [leaveType, setLeaveType] = useState<'paid' | 'unpaid'>('paid');
  const [leaveStart, setLeaveStart] = useState(todayDate());
  const [leaveEnd, setLeaveEnd] = useState(todayDate());
  const [leaveReason, setLeaveReason] = useState('');

  // Advance form
  const [advEmpId, setAdvEmpId] = useState('');
  const [advDate, setAdvDate] = useState(todayDate());
  const [advAmount, setAdvAmount] = useState('');
  const [advNotes, setAdvNotes] = useState('');

  // Salary Payment form
  const [payEmpId, setPayEmpId] = useState('');
  const [payDate, setPayDate] = useState(todayDate());
  const [payAmount, setPayAmount] = useState('');
  const [payOvertime, setPayOvertime] = useState('0');
  const [payOtherDed, setPayOtherDed] = useState('0');
  const [payMethod, setPayMethod] = useState('Cash');
  const [payNotes, setPayNotes] = useState('');

  // Employee form
  const [empCode, setEmpCode] = useState('');
  const [empName, setEmpName] = useState('');
  const [empDesignation, setEmpDesignation] = useState('');
  const [empDept, setEmpDept] = useState('Ice Factory');
  const [empPhone, setEmpPhone] = useState('');
  const [empAddress, setEmpAddress] = useState('');
  const [empJoinDate, setEmpJoinDate] = useState(todayDate());
  const [empSalaryType, setEmpSalaryType] = useState<'monthly' | 'daily'>('monthly');
  const [empSalary, setEmpSalary] = useState('');
  const [empDailyWage, setEmpDailyWage] = useState('');
  const [empShiftId, setEmpShiftId] = useState('');

  // Default shift edit + Create shift form
  const [editingShiftId, setEditingShiftId] = useState<number | null>(null);
  const [shName, setShName] = useState('');
  const [shDutyStart, setShDutyStart] = useState('08:00');
  const [shDeadline, setShDeadline] = useState('09:00');
  const [shGrace, setShGrace] = useState('5');
  const [shClosing, setShClosing] = useState('18:00');
  const [shLateDedEnabled, setShLateDedEnabled] = useState(false);
  const [shLateGraceCount, setShLateGraceCount] = useState('3');
  const [shLatePenaltyFrac, setShLatePenaltyFrac] = useState('0.5');

  const loadData = useCallback(async () => {
    try {
      const [
        empRes,
        shRes,
        dailyRes,
        corrRes,
        matRes,
        lvRes,
        advRes,
        prRes,
        spRes,
      ] = await Promise.all([
        apiFetch<{ employees: EmployeeRow[] }>('/api/employees'),
        apiFetch<{ shifts: ShiftRow[] }>('/api/hr/shifts'),
        apiFetch<{
          summary: { present: number; late: number; absent: number; leave: number; pending: number };
          sheet: DailyAttendanceRow[];
        }>(`/api/attendance/daily?date=${attDate}`),
        apiFetch<{ corrections: CorrectionRow[] }>('/api/attendance/corrections'),
        apiFetch<MonthlyMatrixResp>(`/api/attendance/monthly?month=${matrixMonth}`),
        apiFetch<{ leaves: LeaveRow[] }>('/api/hr/leaves'),
        apiFetch<{ advances: AdvanceRow[] }>('/api/hr/advances'),
        apiFetch<{ payroll: PayrollPreviewRow[] }>(`/api/payroll/preview?month=${payMonth}`),
        apiFetch<{ payments: SalaryPaymentRow[] }>('/api/payroll/payments'),
      ]);
      setEmployees(empRes.employees);
      setShifts(shRes.shifts);
      setAttSummary(dailyRes.summary);
      setAttSheet(dailyRes.sheet);
      setCorrections(corrRes.corrections);
      setMatrixData(matRes);
      setLeaves(lvRes.leaves);
      setAdvances(advRes.advances);
      setPayroll(prRes.payroll);
      setSalaryPayments(spRes.payments);
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to load HR & Payroll data',
      });
    }
  }, [attDate, matrixMonth, payMonth]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const defaultShift = shifts.find((s) => s.is_default === 1) || shifts[0];

  async function handleDigitalPunch(actionType: 'check_in' | 'check_out') {
    setFeedback(null);
    if (!digitalEmpId) {
      setFeedback({ type: 'err', msg: 'Select an employee for digital check-in/out.' });
      return;
    }

    if (!isOnline && actionType === 'check_in' && businessId) {
      const emp = employees.find((e) => e.id === Number(digitalEmpId));
      enqueueOfflineTx(
        businessId,
        'attendance',
        `Check-In: ${emp?.name || `#${digitalEmpId}`} (${attDate} ${digitalTime})`,
        {
          employee_id: Number(digitalEmpId),
          attendance_date: attDate,
          check_in: digitalTime,
        }
      );
      onQueueChange?.();
      setFeedback({
        type: 'ok',
        msg: `Offline mode: queued check-in for ${emp?.name || 'employee'}. Sync when back online.`,
      });
      return;
    }

    try {
      const res = await apiFetch<{ status: string; late_minutes: number; working_hours: number }>(
        '/api/attendance',
        {
          method: 'POST',
          body: JSON.stringify({
            employee_id: Number(digitalEmpId),
            attendance_date: attDate,
            source: 'digital',
            action_type: actionType,
            status: 'present',
            check_in: actionType === 'check_in' ? digitalTime : undefined,
            check_out: actionType === 'check_out' ? digitalTime : undefined,
          }),
        }
      );
      setFeedback({
        type: 'ok',
        msg:
          actionType === 'check_in'
            ? `Digital check-in recorded as ${res.status}${res.late_minutes > 0 ? ` (${res.late_minutes}m late)` : ''}.`
            : `Digital check-out recorded (${res.working_hours}h worked).`,
      });
      await loadData();
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Digital attendance punch failed',
      });
    }
  }

  async function handleManualAttendance(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    const needsTime = attStatus === 'present' || attStatus === 'late' || attStatus === 'half_day';

    if (!isOnline && businessId) {
      const emp = employees.find((x) => x.id === Number(attEmpId));
      enqueueOfflineTx(
        businessId,
        'attendance',
        `Attendance: ${emp?.name || `#${attEmpId}`} (${attDate})`,
        {
          employee_id: Number(attEmpId),
          attendance_date: attDate,
          check_in: needsTime ? attCheckIn : null,
        }
      );
      onQueueChange?.();
      setFeedback({ type: 'ok', msg: 'Offline mode: queued attendance check-in locally.' });
      return;
    }

    try {
      const res = await apiFetch<{ status: string; late_minutes: number; working_hours: number }>(
        '/api/attendance',
        {
          method: 'POST',
          body: JSON.stringify({
            employee_id: Number(attEmpId),
            attendance_date: attDate,
            status: attStatus,
            check_in: needsTime ? attCheckIn : null,
            check_out: attCheckOut || null,
            source: 'manual',
            notes: attNotes,
          }),
        }
      );
      setAttNotes('');
      setFeedback({
        type: 'ok',
        msg: `Saved as ${res.status}${res.late_minutes > 0 ? ` (${res.late_minutes}m late)` : ''}.`,
      });
      await loadData();
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to save attendance',
      });
    }
  }

  async function handleApplyLeave(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch('/api/hr/leaves', {
        method: 'POST',
        body: JSON.stringify({
          employee_id: Number(leaveEmpId),
          leave_type: leaveType,
          start_date: leaveStart,
          end_date: leaveEnd,
          reason: leaveReason,
        }),
      });
      setLeaveReason('');
      setFeedback({ type: 'ok', msg: 'Leave application submitted.' });
      await loadData();
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to apply leave',
      });
    }
  }

  async function handleReviewLeave(leaveId: number, decision: 'approved' | 'rejected') {
    setFeedback(null);
    try {
      await apiFetch(`/api/hr/leaves/${leaveId}/review`, {
        method: 'POST',
        body: JSON.stringify({ decision }),
      });
      setFeedback({
        type: 'ok',
        msg: `Leave #${leaveId} ${decision}${decision === 'approved' ? ' and applied to attendance register.' : '.'}`,
      });
      await loadData();
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Leave review failed',
      });
    }
  }

  async function handleAddAdvance(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch('/api/hr/advances', {
        method: 'POST',
        body: JSON.stringify({
          employee_id: Number(advEmpId),
          payroll_month: payMonth,
          advance_date: advDate,
          amount: Number(advAmount),
          notes: advNotes,
        }),
      });
      setAdvAmount('');
      setAdvNotes('');
      setFeedback({ type: 'ok', msg: 'Salary advance recorded and posted to cashbook.' });
      await loadData();
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to record advance',
      });
    }
  }

  async function handlePaySalary(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch('/api/payroll/pay', {
        method: 'POST',
        body: JSON.stringify({
          employee_id: Number(payEmpId),
          payroll_month: payMonth,
          payment_date: payDate,
          amount: Number(payAmount),
          overtime_amount: Number(payOvertime || 0),
          other_deduction: Number(payOtherDed || 0),
          method: payMethod,
          notes: payNotes,
        }),
      });
      setPayAmount('');
      setPayOvertime('0');
      setPayOtherDed('0');
      setPayNotes('');
      setFeedback({ type: 'ok', msg: 'Salary payment posted to cashbook & journal.' });
      await loadData();
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Salary payment rejected',
      });
    }
  }

  async function handleAddEmployee(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch('/api/employees', {
        method: 'POST',
        body: JSON.stringify({
          employee_code: empCode,
          name: empName,
          designation: empDesignation,
          department: empDept,
          phone: empPhone,
          address: empAddress,
          joining_date: empJoinDate,
          salary_type: empSalaryType,
          monthly_salary: empSalaryType === 'monthly' ? Number(empSalary || 0) : 0,
          daily_wage: empSalaryType === 'daily' ? Number(empDailyWage || 0) : 0,
          shift_id: empShiftId ? Number(empShiftId) : undefined,
        }),
      });
      setEmpCode('');
      setEmpName('');
      setEmpDesignation('');
      setEmpPhone('');
      setEmpAddress('');
      setEmpSalary('');
      setEmpDailyWage('');
      setFeedback({ type: 'ok', msg: 'Employee profile created.' });
      await loadData();
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to add employee',
      });
    }
  }

  function startEditShift(s: ShiftRow) {
    setEditingShiftId(s.id);
    setShName(s.name);
    setShDutyStart(s.duty_start);
    setShDeadline(s.arrival_deadline);
    setShGrace(String(s.grace_minutes));
    setShClosing(s.closing_time || '18:00');
    setShLateDedEnabled(s.late_deduction_enabled === 1);
    setShLateGraceCount(String(s.late_grace_count));
    setShLatePenaltyFrac(String(s.late_penalty_fraction));
  }

  function resetShiftForm() {
    setEditingShiftId(null);
    setShName('');
    setShDutyStart('08:00');
    setShDeadline('09:00');
    setShGrace('5');
    setShClosing('18:00');
    setShLateDedEnabled(false);
    setShLateGraceCount('3');
    setShLatePenaltyFrac('0.5');
  }

  async function handleSaveShift(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      const payload = {
        name: shName,
        duty_start: shDutyStart,
        arrival_deadline: shDeadline,
        grace_minutes: Number(shGrace),
        closing_time: shClosing,
        late_deduction_enabled: shLateDedEnabled,
        late_grace_count: Number(shLateGraceCount),
        late_penalty_fraction: Number(shLatePenaltyFrac),
      };
      if (editingShiftId) {
        await apiFetch(`/api/hr/shifts/${editingShiftId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        setFeedback({ type: 'ok', msg: 'Shift policy updated.' });
      } else {
        await apiFetch('/api/hr/shifts', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setFeedback({ type: 'ok', msg: 'New shift created.' });
      }
      resetShiftForm();
      await loadData();
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to save shift',
      });
    }
  }

  const inputCls =
    'w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100';
  const labelCls = 'block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1';
  const cardCls =
    'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl';

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
            HR, Shift Attendance, Leaves &amp; Payroll
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Default shift: {defaultShift?.duty_start || '08:00'} start ·{' '}
            {defaultShift?.arrival_deadline || '09:00'} deadline +{' '}
            {defaultShift?.grace_minutes ?? 5}m grace.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg self-start overflow-x-auto max-w-full">
          {(
            [
              { id: 'daily', label: 'Daily Attendance' },
              { id: 'monthly', label: 'Monthly Matrix' },
              { id: 'leaves', label: `Leaves (${leaves.filter((l) => l.status === 'pending').length})` },
              { id: 'payroll', label: 'Payroll & Advances' },
              { id: 'employees', label: `Employees (${employees.length})` },
              { id: 'shifts', label: 'Shifts & Policy' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                subTab === t.id
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {feedback && (
        <div
          className={`px-4 py-3 text-sm rounded-lg border flex items-center justify-between gap-4 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-red-50 dark:bg-red-950/50 border-red-200 dark:border-red-800 text-red-800 dark:text-red-200'
          }`}
        >
          <span>{feedback.msg}</span>
          <button type="button" onClick={() => setFeedback(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* TAB 1: DAILY ATTENDANCE */}
      {subTab === 'daily' && (
        <div className="space-y-6">
          <div className={`grid grid-cols-2 sm:grid-cols-5 ${cardCls} divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800`}>
            <div className="p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">Present</div>
              <div className="mt-1 text-xl font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                {attSummary.present}
              </div>
            </div>
            <div className="p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">Late</div>
              <div className="mt-1 text-xl font-semibold text-amber-700 dark:text-amber-400 tabular-nums">
                {attSummary.late}
              </div>
            </div>
            <div className="p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">Absent</div>
              <div className="mt-1 text-xl font-semibold text-red-700 dark:text-red-400 tabular-nums">
                {attSummary.absent}
              </div>
            </div>
            <div className="p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">Leave / Off</div>
              <div className="mt-1 text-xl font-semibold text-sky-700 dark:text-sky-400 tabular-nums">
                {attSummary.leave}
              </div>
            </div>
            <div className="p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">Pending</div>
              <div className="mt-1 text-xl font-semibold text-slate-700 dark:text-slate-300 tabular-nums">
                {attSummary.pending}
              </div>
            </div>
          </div>

          {/* Digital Punch Bar */}
          <div className={`${cardCls} p-5 space-y-3`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-sky-700 dark:text-sky-400" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Digital Check-In / Check-Out (Duplicate Guarded)
                </h3>
              </div>
              {!isOnline && (
                <span className="inline-flex items-center gap-1 text-xs text-amber-700 dark:text-amber-400">
                  <WifiOff className="w-3.5 h-3.5" />
                  Check-In will queue offline
                </span>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
              <div className="sm:col-span-2">
                <label className={labelCls}>Employee</label>
                <select
                  value={digitalEmpId}
                  onChange={(e) => setDigitalEmpId(e.target.value)}
                  className={inputCls}
                >
                  <option value="">Select employee...</option>
                  {employees.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.name} ({emp.department})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls}>Punch Time</label>
                <input
                  type="time"
                  value={digitalTime}
                  onChange={(e) => setDigitalTime(e.target.value)}
                  className={inputCls}
                />
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => void handleDigitalPunch('check_in')}
                  className="flex-1 px-3 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer"
                >
                  {isOnline ? 'Check In' : 'Queue Check-In'}
                </button>
                <button
                  type="button"
                  disabled={!isOnline}
                  onClick={() => void handleDigitalPunch('check_out')}
                  className="flex-1 px-3 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-50 rounded-lg cursor-pointer"
                >
                  Check Out
                </button>
              </div>
            </div>
          </div>

          {/* Manual Admin Entry */}
          <form onSubmit={handleManualAttendance} className={`${cardCls} p-6 space-y-4`}>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Manual Attendance Entry &amp; Corrections
              </h3>
              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-500 dark:text-slate-400">Sheet Date:</span>
                <input
                  type="date"
                  value={attDate}
                  onChange={(e) => setAttDate(e.target.value)}
                  className="px-2.5 py-1 text-xs border border-slate-300 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => setPrintMode('daily')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print Sheet</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
              <div className="lg:col-span-2">
                <label className={labelCls}>Employee</label>
                <select
                  required
                  value={attEmpId}
                  onChange={(e) => setAttEmpId(e.target.value)}
                  className={inputCls}
                >
                  <option value="">Select employee...</option>
                  {employees.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.name} ({emp.department})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls}>Status</label>
                <select
                  value={attStatus}
                  onChange={(e) => setAttStatus(e.target.value as AttendanceStatusType)}
                  className={inputCls}
                >
                  {ALL_ATTENDANCE_STATUSES.map((st) => (
                    <option key={st.value} value={st.value}>
                      {st.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls}>Check-In</label>
                <input
                  type="time"
                  disabled={!['present', 'late', 'half_day'].includes(attStatus)}
                  value={attCheckIn}
                  onChange={(e) => setAttCheckIn(e.target.value)}
                  className={`${inputCls} disabled:opacity-50`}
                />
              </div>
              <div>
                <label className={labelCls}>Check-Out</label>
                <input
                  type="time"
                  value={attCheckOut}
                  onChange={(e) => setAttCheckOut(e.target.value)}
                  className={inputCls}
                />
              </div>
              <div className="lg:col-span-4">
                <input
                  type="text"
                  value={attNotes}
                  onChange={(e) => setAttNotes(e.target.value)}
                  placeholder="Reason / notes (logged in corrections audit if updating existing record)..."
                  className={inputCls}
                />
              </div>
              <div>
                <button
                  type="submit"
                  className="w-full px-4 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-lg cursor-pointer"
                >
                  {isOnline ? 'Save Entry' : 'Queue Offline'}
                </button>
              </div>
            </div>
          </form>

          {/* Daily Sheet */}
          <section className={`${cardCls} overflow-hidden`}>
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Daily Attendance Sheet · {attDate}
              </h3>
            </div>
            {attSheet.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                Add employees first to view the daily attendance sheet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 text-xs font-medium text-slate-500 dark:text-slate-400">
                      <th className="py-2.5 px-4">Code</th>
                      <th className="py-2.5 px-4">Employee</th>
                      <th className="py-2.5 px-4">Department</th>
                      <th className="py-2.5 px-4">In / Out</th>
                      <th className="py-2.5 px-4 text-right">Late</th>
                      <th className="py-2.5 px-4 text-right">Hours</th>
                      <th className="py-2.5 px-4">Source</th>
                      <th className="py-2.5 px-4">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                    {attSheet.map((row) => (
                      <tr key={row.employee_id}>
                        <td className="py-2.5 px-4 font-mono text-xs text-slate-500 dark:text-slate-400">
                          {row.employee_code}
                        </td>
                        <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-white">
                          {row.name}
                        </td>
                        <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">
                          {row.department}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                          {row.check_in || '—'} / {row.check_out || '—'}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                          {row.late_minutes > 0 ? `${row.late_minutes}m` : '0'}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                          {row.working_hours > 0 ? `${row.working_hours}h` : '—'}
                        </td>
                        <td className="py-2.5 px-4 text-xs text-slate-600 dark:text-slate-400 capitalize">
                          {row.source}
                        </td>
                        <td className="py-2.5 px-4 font-medium text-xs uppercase">
                          <span className={shortCodeForStatus(row.status).cls}>
                            {row.status.replace('_', ' ')}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Corrections Audit */}
          <section className={`${cardCls} overflow-hidden`}>
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
              <History className="w-4 h-4 text-sky-700 dark:text-sky-400" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Attendance Corrections Audit Trail
              </h3>
            </div>
            {corrections.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                No manual attendance corrections recorded yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 text-xs font-medium text-slate-500 dark:text-slate-400">
                      <th className="py-2 px-4">Date</th>
                      <th className="py-2 px-4">Employee</th>
                      <th className="py-2 px-4">Change</th>
                      <th className="py-2 px-4">Check-In Change</th>
                      <th className="py-2 px-4">Reason</th>
                      <th className="py-2 px-4">By</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                    {corrections.map((c) => (
                      <tr key={c.id}>
                        <td className="py-2 px-4 font-mono tabular-nums text-slate-600 dark:text-slate-400">
                          {c.attendance_date}
                        </td>
                        <td className="py-2 px-4 font-medium text-slate-900 dark:text-white">
                          {c.employee_name}
                        </td>
                        <td className="py-2 px-4 text-slate-700 dark:text-slate-300">
                          {c.old_status} → <span className="font-semibold">{c.new_status}</span>
                        </td>
                        <td className="py-2 px-4 font-mono text-slate-600 dark:text-slate-400">
                          {c.old_check_in || '—'} → {c.new_check_in || '—'}
                        </td>
                        <td className="py-2 px-4 text-slate-600 dark:text-slate-300">{c.reason}</td>
                        <td className="py-2 px-4 text-slate-500 dark:text-slate-400">{c.corrected_by}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 2: MONTHLY MATRIX */}
      {subTab === 'monthly' && (
        <section className={`${cardCls} overflow-hidden`}>
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <CalendarDays className="w-4 h-4 text-sky-700 dark:text-sky-400" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Monthly Attendance Matrix · {matrixMonth}
              </h3>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="month"
                value={matrixMonth}
                onChange={(e) => setMatrixMonth(e.target.value)}
                className="px-2.5 py-1 text-xs border border-slate-300 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              />
              <button
                type="button"
                onClick={() => setPrintMode('monthly')}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Print Matrix</span>
              </button>
            </div>
          </div>

          <div className="px-6 py-2 bg-slate-50 dark:bg-slate-800/40 border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-400 flex flex-wrap gap-x-4 gap-y-1">
            <span>P = Present</span>
            <span>L = Late</span>
            <span>A = Absent</span>
            <span>HD = Half Day</span>
            <span>PL = Paid Leave</span>
            <span>UL = Unpaid Leave</span>
            <span>WO = Weekly Off</span>
            <span>H = Holiday</span>
            <span>OD = On Duty</span>
          </div>

          {!matrixData || matrixData.matrix.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              No employees found for this month.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 text-slate-500 dark:text-slate-400">
                    <th className="py-2 px-3 sticky left-0 bg-slate-50 dark:bg-slate-900">Employee</th>
                    {Array.from({ length: matrixData.daysInMonth }, (_, i) => i + 1).map((day) => (
                      <th key={day} className="py-2 px-1.5 text-center font-mono tabular-nums">
                        {day}
                      </th>
                    ))}
                    <th className="py-2 px-2 text-right">P/L/A</th>
                    <th className="py-2 px-2 text-right">LateMin</th>
                    <th className="py-2 px-2 text-right">Hrs</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {matrixData.matrix.map((row) => (
                    <tr key={row.employee_id}>
                      <td className="py-2 px-3 font-medium text-slate-900 dark:text-white whitespace-nowrap sticky left-0 bg-white dark:bg-slate-900">
                        {row.name}
                      </td>
                      {Array.from({ length: matrixData.daysInMonth }, (_, i) => i + 1).map((day) => {
                        const cell = row.byDay[day];
                        const badge = cell
                          ? shortCodeForStatus(cell.status)
                          : { code: '·', cls: 'text-slate-300 dark:text-slate-700' };
                        return (
                          <td
                            key={day}
                            className={`py-2 px-1.5 text-center font-mono font-semibold ${badge.cls}`}
                            title={cell ? `${cell.status} (${cell.late_minutes}m late)` : 'Unmarked'}
                          >
                            {badge.code}
                          </td>
                        );
                      })}
                      <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {row.totals.present}/{row.totals.late}/{row.totals.absent}
                      </td>
                      <td className="py-2 px-2 text-right font-mono tabular-nums text-amber-700 dark:text-amber-400">
                        {row.totals.totalLateMinutes}
                      </td>
                      <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {row.totals.totalHours}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* TAB 3: LEAVES */}
      {subTab === 'leaves' && (
        <div className="space-y-6">
          <form onSubmit={handleApplyLeave} className={`${cardCls} p-6 space-y-4`}>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white border-b border-slate-200 dark:border-slate-800 pb-3">
              Submit Leave Application
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
              <div>
                <label className={labelCls}>Employee</label>
                <select
                  required
                  value={leaveEmpId}
                  onChange={(e) => setLeaveEmpId(e.target.value)}
                  className={inputCls}
                >
                  <option value="">Select employee...</option>
                  {employees.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls}>Leave Type</label>
                <select
                  value={leaveType}
                  onChange={(e) => setLeaveType(e.target.value as 'paid' | 'unpaid')}
                  className={inputCls}
                >
                  <option value="paid">Paid Leave</option>
                  <option value="unpaid">Unpaid Leave</option>
                </select>
              </div>
              <div>
                <label className={labelCls}>Start Date</label>
                <input
                  type="date"
                  required
                  value={leaveStart}
                  onChange={(e) => setLeaveStart(e.target.value)}
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>End Date</label>
                <input
                  type="date"
                  required
                  value={leaveEnd}
                  onChange={(e) => setLeaveEnd(e.target.value)}
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Reason</label>
                <input
                  type="text"
                  value={leaveReason}
                  onChange={(e) => setLeaveReason(e.target.value)}
                  placeholder="Optional reason..."
                  className={inputCls}
                />
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-lg cursor-pointer"
              >
                Submit Leave Request
              </button>
            </div>
          </form>

          <section className={`${cardCls} overflow-hidden`}>
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Leave Applications &amp; Approvals
              </h3>
            </div>
            {leaves.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                No leave applications submitted.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 text-xs font-medium text-slate-500 dark:text-slate-400">
                      <th className="py-2.5 px-4">Employee</th>
                      <th className="py-2.5 px-4">Type</th>
                      <th className="py-2.5 px-4">Dates</th>
                      <th className="py-2.5 px-4 text-right">Days</th>
                      <th className="py-2.5 px-4">Reason</th>
                      <th className="py-2.5 px-4">Status</th>
                      <th className="py-2.5 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                    {leaves.map((lv) => (
                      <tr key={lv.id}>
                        <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-white">
                          {lv.employee_name}
                        </td>
                        <td className="py-2.5 px-4 text-xs capitalize text-slate-700 dark:text-slate-300">
                          {lv.leave_type}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-xs tabular-nums text-slate-600 dark:text-slate-400">
                          {lv.start_date} to {lv.end_date}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-xs tabular-nums">
                          {lv.days_count}
                        </td>
                        <td className="py-2.5 px-4 text-xs text-slate-600 dark:text-slate-300">
                          {lv.reason || '—'}
                        </td>
                        <td className="py-2.5 px-4 text-xs font-medium capitalize">
                          <span
                            className={
                              lv.status === 'approved'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : lv.status === 'rejected'
                                  ? 'text-red-700 dark:text-red-400'
                                  : 'text-amber-700 dark:text-amber-400'
                            }
                          >
                            {lv.status}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          {lv.status === 'pending' ? (
                            <div className="inline-flex gap-2">
                              <button
                                type="button"
                                onClick={() => void handleReviewLeave(lv.id, 'approved')}
                                className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                              >
                                <Check className="w-3.5 h-3.5" />
                                Approve
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleReviewLeave(lv.id, 'rejected')}
                                className="inline-flex items-center gap-1 text-xs font-medium text-red-700 dark:text-red-400 hover:underline cursor-pointer"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                                Reject
                              </button>
                            </div>
                          ) : (
                            <span className="text-xs text-slate-400">{lv.reviewed_by || '—'}</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 4: PAYROLL & ADVANCES */}
      {subTab === 'payroll' && (
        <div className="space-y-6">
          {/* Salary Advance */}
          <form onSubmit={handleAddAdvance} className={`${cardCls} p-6 space-y-4`}>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Record Salary Advance (Deducted from Month Net Pay)
              </h3>
              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-500 dark:text-slate-400">Payroll Month:</span>
                <input
                  type="month"
                  value={payMonth}
                  onChange={(e) => setPayMonth(e.target.value)}
                  className="px-2.5 py-1 text-xs border border-slate-300 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 items-end">
              <div>
                <label className={labelCls}>Employee</label>
                <select
                  required
                  value={advEmpId}
                  onChange={(e) => setAdvEmpId(e.target.value)}
                  className={inputCls}
                >
                  <option value="">Select employee...</option>
                  {employees.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls}>Advance Date</label>
                <input
                  type="date"
                  required
                  value={advDate}
                  onChange={(e) => setAdvDate(e.target.value)}
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Amount (Rs.)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={advAmount}
                  onChange={(e) => setAdvAmount(e.target.value)}
                  className={`${inputCls} tabular-nums`}
                />
              </div>
              <div>
                <label className={labelCls}>Notes</label>
                <input
                  type="text"
                  value={advNotes}
                  onChange={(e) => setAdvNotes(e.target.value)}
                  placeholder="Optional reason..."
                  className={inputCls}
                />
              </div>
              <div>
                <button
                  type="submit"
                  className="w-full px-4 py-2 text-xs font-medium text-white bg-slate-800 dark:bg-slate-700 hover:bg-slate-900 rounded-lg cursor-pointer"
                >
                  Issue Advance
                </button>
              </div>
            </div>
          </form>

          {/* Pay Salary */}
          <form onSubmit={handlePaySalary} className={`${cardCls} p-6 space-y-4`}>
            <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
              <Banknote className="w-4 h-4 text-sky-700 dark:text-sky-400" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Pay Employee Salary · {payMonth} (Overpayment Guarded)
              </h3>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-4">
              <div className="lg:col-span-2">
                <label className={labelCls}>Employee</label>
                <select
                  required
                  value={payEmpId}
                  onChange={(e) => setPayEmpId(e.target.value)}
                  className={inputCls}
                >
                  <option value="">Select employee...</option>
                  {payroll.map((pr) => (
                    <option key={pr.employee_id} value={pr.employee_id}>
                      {pr.name} (Remaining: {formatMoney(pr.remaining_balance)})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls}>Payment Date</label>
                <input
                  type="date"
                  required
                  value={payDate}
                  onChange={(e) => setPayDate(e.target.value)}
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Pay Amount (Rs.)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value)}
                  className={`${inputCls} tabular-nums`}
                />
              </div>
              <div>
                <label className={labelCls}>Overtime (+Rs.)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={payOvertime}
                  onChange={(e) => setPayOvertime(e.target.value)}
                  className={`${inputCls} tabular-nums`}
                />
              </div>
              <div>
                <label className={labelCls}>Other Ded (-Rs.)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={payOtherDed}
                  onChange={(e) => setPayOtherDed(e.target.value)}
                  className={`${inputCls} tabular-nums`}
                />
              </div>
              <div>
                <label className={labelCls}>Method</label>
                <select
                  value={payMethod}
                  onChange={(e) => setPayMethod(e.target.value)}
                  className={inputCls}
                >
                  <option value="Cash">Cash</option>
                  <option value="Bank Transfer">Bank Transfer</option>
                </select>
              </div>
              <div className="lg:col-span-4">
                <label className={labelCls}>Notes</label>
                <input
                  type="text"
                  value={payNotes}
                  onChange={(e) => setPayNotes(e.target.value)}
                  placeholder="Optional salary payment notes..."
                  className={inputCls}
                />
              </div>
              <div className="flex items-end">
                <button
                  type="submit"
                  className="w-full px-4 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-lg cursor-pointer"
                >
                  Post Salary Payment
                </button>
              </div>
            </div>
          </form>

          {/* Monthly Payroll Preview */}
          <section className={`${cardCls} overflow-hidden`}>
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Monthly Payroll Calculation · {payMonth}
              </h3>
            </div>
            {payroll.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                No employees available for payroll preview.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 text-xs font-medium text-slate-500 dark:text-slate-400">
                      <th className="py-2.5 px-4">Employee</th>
                      <th className="py-2.5 px-4 text-right">Days (P/L/A)</th>
                      <th className="py-2.5 px-4 text-right">Base Salary</th>
                      <th className="py-2.5 px-4 text-right">Abs Ded</th>
                      <th className="py-2.5 px-4 text-right">Late Ded</th>
                      <th className="py-2.5 px-4 text-right">Advances</th>
                      <th className="py-2.5 px-4 text-right">Net Salary</th>
                      <th className="py-2.5 px-4 text-right">Paid</th>
                      <th className="py-2.5 px-4 text-right">Remaining</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                    {payroll.map((p) => (
                      <tr key={p.employee_id}>
                        <td className="py-2.5 px-4">
                          <div className="font-medium text-slate-900 dark:text-white">{p.name}</div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            {p.salary_type === 'daily' ? `Daily (${formatMoney(p.daily_wage)}/d)` : 'Monthly'}
                          </div>
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-xs tabular-nums">
                          {p.present_days}P · {p.late_days}L · {p.absent_days}A
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-xs tabular-nums">
                          {formatMoney(p.base_salary)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-xs text-red-700 dark:text-red-400 tabular-nums">
                          {formatMoney(p.absent_deduction)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-xs text-amber-700 dark:text-amber-400 tabular-nums">
                          {formatMoney(p.late_deduction)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                          {formatMoney(p.advances_taken)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-xs font-medium tabular-nums">
                          {formatMoney(p.net_salary)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-xs text-emerald-700 dark:text-emerald-400 tabular-nums">
                          {formatMoney(p.paid_to_date)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-xs font-semibold text-slate-900 dark:text-white tabular-nums">
                          {formatMoney(p.remaining_balance)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Advances + Payments Register */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <section className={`${cardCls} overflow-hidden`}>
              <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Salary Advances Register
                </h3>
              </div>
              {advances.length === 0 ? (
                <div className="p-6 text-center text-sm text-slate-500 dark:text-slate-400">
                  No salary advances issued.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 text-slate-500 dark:text-slate-400">
                        <th className="py-2 px-4">Date</th>
                        <th className="py-2 px-4">Month</th>
                        <th className="py-2 px-4">Employee</th>
                        <th className="py-2 px-4 text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {advances.map((a) => (
                        <tr key={a.id}>
                          <td className="py-2 px-4 font-mono tabular-nums text-slate-600 dark:text-slate-400">
                            {a.advance_date}
                          </td>
                          <td className="py-2 px-4 font-mono tabular-nums">{a.payroll_month}</td>
                          <td className="py-2 px-4 font-medium text-slate-900 dark:text-white">
                            {a.employee_name}
                          </td>
                          <td className="py-2 px-4 text-right font-mono font-semibold text-amber-700 dark:text-amber-400 tabular-nums">
                            {formatMoney(a.amount)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className={`${cardCls} overflow-hidden`}>
              <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Salary Payment Register &amp; Slips
                </h3>
              </div>
              {salaryPayments.length === 0 ? (
                <div className="p-6 text-center text-sm text-slate-500 dark:text-slate-400">
                  No salary payments recorded yet.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 text-slate-500 dark:text-slate-400">
                        <th className="py-2 px-4">Date</th>
                        <th className="py-2 px-4">Employee</th>
                        <th className="py-2 px-4">Method</th>
                        <th className="py-2 px-4 text-right">Paid</th>
                        <th className="py-2 px-4 text-right">Slip</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {salaryPayments.map((sp) => (
                        <tr key={sp.id}>
                          <td className="py-2 px-4 font-mono tabular-nums text-slate-600 dark:text-slate-400">
                            {sp.payment_date}
                          </td>
                          <td className="py-2 px-4 font-medium text-slate-900 dark:text-white">
                            {sp.employee_name} · {sp.payroll_month}
                          </td>
                          <td className="py-2 px-4 text-slate-600 dark:text-slate-300">{sp.method}</td>
                          <td className="py-2 px-4 text-right font-mono font-semibold text-red-700 dark:text-red-400 tabular-nums">
                            {formatMoney(sp.amount)}
                          </td>
                          <td className="py-2 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => setPrintSlip(sp)}
                              className="inline-flex items-center gap-1 text-sky-700 dark:text-sky-400 hover:underline cursor-pointer"
                            >
                              <Printer className="w-3.5 h-3.5" />
                              Slip
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {/* TAB 5: EMPLOYEES */}
      {subTab === 'employees' && (
        <div className="space-y-6">
          <form onSubmit={handleAddEmployee} className={`${cardCls} p-6 space-y-4`}>
            <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
              <Plus className="w-4 h-4 text-sky-700 dark:text-sky-400" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Add Employee Profile (Monthly or Daily Wage)
              </h3>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div>
                <label className={labelCls}>Employee Code</label>
                <input
                  type="text"
                  value={empCode}
                  onChange={(e) => setEmpCode(e.target.value)}
                  placeholder="Optional (auto EMP-001)"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Full Name</label>
                <input
                  type="text"
                  required
                  value={empName}
                  onChange={(e) => setEmpName(e.target.value)}
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Designation</label>
                <input
                  type="text"
                  value={empDesignation}
                  onChange={(e) => setEmpDesignation(e.target.value)}
                  placeholder="e.g. Plant Operator"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Department</label>
                <select value={empDept} onChange={(e) => setEmpDept(e.target.value)} className={inputCls}>
                  <option value="Ice Factory">Ice Factory</option>
                  <option value="Cold Store">Cold Store</option>
                  <option value="Admin">Admin</option>
                </select>
              </div>
              <div>
                <label className={labelCls}>Phone</label>
                <input
                  type="text"
                  value={empPhone}
                  onChange={(e) => setEmpPhone(e.target.value)}
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Joining Date</label>
                <input
                  type="date"
                  value={empJoinDate}
                  onChange={(e) => setEmpJoinDate(e.target.value)}
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Salary Type</label>
                <select
                  value={empSalaryType}
                  onChange={(e) => setEmpSalaryType(e.target.value as 'monthly' | 'daily')}
                  className={inputCls}
                >
                  <option value="monthly">Monthly Salaried</option>
                  <option value="daily">Daily Wage</option>
                </select>
              </div>
              {empSalaryType === 'monthly' ? (
                <div>
                  <label className={labelCls}>Monthly Salary (Rs.)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={empSalary}
                    onChange={(e) => setEmpSalary(e.target.value)}
                    className={`${inputCls} tabular-nums`}
                  />
                </div>
              ) : (
                <div>
                  <label className={labelCls}>Daily Wage (Rs.)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={empDailyWage}
                    onChange={(e) => setEmpDailyWage(e.target.value)}
                    className={`${inputCls} tabular-nums`}
                  />
                </div>
              )}
              <div>
                <label className={labelCls}>Assigned Shift</label>
                <select
                  value={empShiftId}
                  onChange={(e) => setEmpShiftId(e.target.value)}
                  className={inputCls}
                >
                  <option value="">Default Shift</option>
                  {shifts.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.duty_start})
                    </option>
                  ))}
                </select>
              </div>
              <div className="lg:col-span-3">
                <label className={labelCls}>Address</label>
                <input
                  type="text"
                  value={empAddress}
                  onChange={(e) => setEmpAddress(e.target.value)}
                  placeholder="Optional address..."
                  className={inputCls}
                />
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-lg cursor-pointer"
              >
                Save Employee
              </button>
            </div>
          </form>

          <section className={`${cardCls} overflow-hidden`}>
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Employee Directory
              </h3>
            </div>
            {employees.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                No employees added yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 text-xs font-medium text-slate-500 dark:text-slate-400">
                      <th className="py-2.5 px-4">Code</th>
                      <th className="py-2.5 px-4">Name</th>
                      <th className="py-2.5 px-4">Department</th>
                      <th className="py-2.5 px-4">Shift</th>
                      <th className="py-2.5 px-4">Joined</th>
                      <th className="py-2.5 px-4 text-right">Compensation</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                    {employees.map((e) => (
                      <tr key={e.id}>
                        <td className="py-2.5 px-4 font-mono text-xs text-slate-500 dark:text-slate-400">
                          {e.employee_code || `EMP-${String(e.id).padStart(3, '0')}`}
                        </td>
                        <td className="py-2.5 px-4">
                          <div className="font-medium text-slate-900 dark:text-white">{e.name}</div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            {e.designation || 'Staff'} {e.phone ? `· ${e.phone}` : ''}
                          </div>
                        </td>
                        <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">
                          {e.department}
                        </td>
                        <td className="py-2.5 px-4 text-xs text-slate-600 dark:text-slate-300">
                          {e.shift_name || 'Default Shift'}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-xs text-slate-600 dark:text-slate-400">
                          {e.joining_date || '—'}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-xs font-semibold tabular-nums">
                          {e.salary_type === 'daily'
                            ? `${formatMoney(e.daily_wage)} / day`
                            : `${formatMoney(e.monthly_salary)} / mo`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 6: SHIFTS & LATE POLICY */}
      {subTab === 'shifts' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <form onSubmit={handleSaveShift} className={`${cardCls} p-6 space-y-4`}>
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <Settings className="w-4 h-4 text-sky-700 dark:text-sky-400" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  {editingShiftId ? 'Edit Shift Policy' : 'Create Additional Shift'}
                </h3>
              </div>
              {editingShiftId && (
                <button
                  type="button"
                  onClick={resetShiftForm}
                  className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                >
                  Cancel Edit
                </button>
              )}
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Example: With 09:00 deadline and 5m grace, arrival through 09:05 is Present; 09:06
              onward is Late (09:15 = 10 late minutes).
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label className={labelCls}>Shift Name</label>
                <input
                  type="text"
                  required
                  value={shName}
                  onChange={(e) => setShName(e.target.value)}
                  placeholder="e.g. Night Compressor Shift"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Duty Start</label>
                <input
                  type="time"
                  required
                  value={shDutyStart}
                  onChange={(e) => setShDutyStart(e.target.value)}
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Arrival Deadline</label>
                <input
                  type="time"
                  required
                  value={shDeadline}
                  onChange={(e) => setShDeadline(e.target.value)}
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Grace (minutes)</label>
                <input
                  type="number"
                  min="0"
                  max="120"
                  required
                  value={shGrace}
                  onChange={(e) => setShGrace(e.target.value)}
                  className={`${inputCls} tabular-nums`}
                />
              </div>
              <div>
                <label className={labelCls}>Closing Time</label>
                <input
                  type="time"
                  required
                  value={shClosing}
                  onChange={(e) => setShClosing(e.target.value)}
                  className={inputCls}
                />
              </div>
            </div>

            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={shLateDedEnabled}
                  onChange={(e) => setShLateDedEnabled(e.target.checked)}
                />
                <span>Enable automatic salary deduction for excess late arrivals</span>
              </label>
              {shLateDedEnabled && (
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className={labelCls}>Free Late Grace Count / Mo</label>
                    <input
                      type="number"
                      min="0"
                      value={shLateGraceCount}
                      onChange={(e) => setShLateGraceCount(e.target.value)}
                      className={`${inputCls} tabular-nums`}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Penalty Fraction of Day Rate</label>
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      max="1"
                      value={shLatePenaltyFrac}
                      onChange={(e) => setShLatePenaltyFrac(e.target.value)}
                      className={`${inputCls} tabular-nums`}
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-lg cursor-pointer"
              >
                {editingShiftId ? 'Update Shift' : 'Create Shift'}
              </button>
            </div>
          </form>

          <section className={`${cardCls} overflow-hidden`}>
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Configured Business Shifts
              </h3>
            </div>
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {shifts.map((s) => (
                <div key={s.id} className="p-5 flex items-start justify-between gap-4">
                  <div>
                    <div className="text-sm font-semibold text-slate-900 dark:text-white">
                      {s.name} {s.is_default === 1 ? '· Default' : ''}
                    </div>
                    <div className="mt-1 text-xs text-slate-600 dark:text-slate-400 font-mono">
                      Start {s.duty_start} · Deadline {s.arrival_deadline} (+{s.grace_minutes}m) · Close{' '}
                      {s.closing_time}
                    </div>
                    <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      Late Deduction:{' '}
                      {s.late_deduction_enabled
                        ? `Active after ${s.late_grace_count} lates (${s.late_penalty_fraction}x day rate)`
                        : 'Disabled (Late days remain paid)'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => startEditShift(s)}
                    className="px-3 py-1 text-xs font-medium text-sky-700 dark:text-sky-400 border border-slate-300 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    Edit
                  </button>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* PRINT: DAILY OR MONTHLY ATTENDANCE */}
      <PrintModal
        open={printMode !== null}
        onClose={() => setPrintMode(null)}
        title={
          printMode === 'daily'
            ? `Daily Attendance Sheet (${attDate})`
            : `Monthly Attendance Summary (${matrixMonth})`
        }
        businessName={businessName}
        docNumber={printMode === 'daily' ? `ATT-${attDate}` : `MATT-${matrixMonth}`}
        docDate={todayDate()}
      >
        {printMode === 'daily' && (
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b-2 border-slate-800 font-semibold">
                <th className="py-2">Code</th>
                <th className="py-2">Employee</th>
                <th className="py-2">Dept</th>
                <th className="py-2">In / Out</th>
                <th className="py-2 text-right">Late Min</th>
                <th className="py-2 text-right">Hours</th>
                <th className="py-2 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {attSheet.map((r) => (
                <tr key={r.employee_id}>
                  <td className="py-1.5 font-mono">{r.employee_code}</td>
                  <td className="py-1.5 font-medium">{r.name}</td>
                  <td className="py-1.5">{r.department}</td>
                  <td className="py-1.5 font-mono">
                    {r.check_in || '—'} / {r.check_out || '—'}
                  </td>
                  <td className="py-1.5 text-right font-mono">{r.late_minutes}</td>
                  <td className="py-1.5 text-right font-mono">{r.working_hours}</td>
                  <td className="py-1.5 text-right uppercase">{r.status.replace('_', ' ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {printMode === 'monthly' && matrixData && (
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b-2 border-slate-800 font-semibold">
                <th className="py-2">Employee</th>
                <th className="py-2">Department</th>
                <th className="py-2 text-right">Present</th>
                <th className="py-2 text-right">Late</th>
                <th className="py-2 text-right">Absent</th>
                <th className="py-2 text-right">Half Day</th>
                <th className="py-2 text-right">Paid Leave</th>
                <th className="py-2 text-right">Late Min</th>
                <th className="py-2 text-right">Hours</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {matrixData.matrix.map((m) => (
                <tr key={m.employee_id}>
                  <td className="py-1.5 font-medium">{m.name}</td>
                  <td className="py-1.5">{m.department}</td>
                  <td className="py-1.5 text-right font-mono">{m.totals.present}</td>
                  <td className="py-1.5 text-right font-mono">{m.totals.late}</td>
                  <td className="py-1.5 text-right font-mono">{m.totals.absent}</td>
                  <td className="py-1.5 text-right font-mono">{m.totals.halfDay}</td>
                  <td className="py-1.5 text-right font-mono">{m.totals.paidLeave}</td>
                  <td className="py-1.5 text-right font-mono">{m.totals.totalLateMinutes}</td>
                  <td className="py-1.5 text-right font-mono">{m.totals.totalHours}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </PrintModal>

      {/* PRINT: SALARY SLIP */}
      <PrintModal
        open={printSlip !== null}
        onClose={() => setPrintSlip(null)}
        title="Employee Salary Slip"
        businessName={businessName}
        docNumber={printSlip ? `SAL-${printSlip.id}` : ''}
        docDate={printSlip?.payment_date}
      >
        {printSlip && (
          <div className="space-y-4 text-sm">
            <div className="grid grid-cols-2 gap-4 bg-slate-50 p-4 rounded-lg border border-slate-200">
              <div>
                <div className="text-xs text-slate-500">Employee</div>
                <div className="font-semibold">{printSlip.employee_name}</div>
                <div className="text-xs text-slate-600">
                  {printSlip.designation} · {printSlip.department}
                </div>
              </div>
              <div className="text-right">
                <div className="text-xs text-slate-500">Payroll Period</div>
                <div className="font-mono font-semibold">{printSlip.payroll_month}</div>
                <div className="text-xs text-slate-600">Method: {printSlip.method}</div>
              </div>
            </div>
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-300 text-slate-600">
                  <th className="py-2">Component</th>
                  <th className="py-2 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                <tr>
                  <td className="py-2">Overtime / Bonus Added</td>
                  <td className="py-2 text-right font-mono tabular-nums">
                    {formatMoney(printSlip.overtime_amount)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2">Late Attendance Deduction</td>
                  <td className="py-2 text-right font-mono tabular-nums">
                    -{formatMoney(printSlip.late_deduction)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2">Salary Advance Adjusted</td>
                  <td className="py-2 text-right font-mono tabular-nums">
                    -{formatMoney(printSlip.advance_deduction)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2">Other Deductions</td>
                  <td className="py-2 text-right font-mono tabular-nums">
                    -{formatMoney(printSlip.other_deduction)}
                  </td>
                </tr>
                <tr className="font-bold text-sm">
                  <td className="py-2.5">Net Disbursed Amount</td>
                  <td className="py-2.5 text-right font-mono tabular-nums">
                    {formatMoney(printSlip.amount)}
                  </td>
                </tr>
              </tbody>
            </table>
            {printSlip.notes && <div className="text-xs text-slate-600">Notes: {printSlip.notes}</div>}
          </div>
        )}
      </PrintModal>
    </div>
  );
}
