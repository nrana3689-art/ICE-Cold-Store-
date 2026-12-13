import { Router } from 'express';
import type { Response } from 'express';
import { db, logAudit, ensureDefaultShift, postBalancedJournal } from './db.ts';
import {
  requireBusinessAdmin,
  requirePermission,
  todayIsoDate,
  type AuthenticatedRequest,
} from './auth.ts';
import {
  round2,
  isValidIsoDate,
  isValidMonth,
  isValidTimeHHMM,
  evaluateAttendanceStatus,
  computeWorkingHours,
  getDaysInCalendarMonth,
  daysBetweenInclusive,
  enumerateDatesInclusive,
  type AttendanceStatusType,
} from './erpLogic.ts';

export const hrRouter = Router();

export function getPayrollSummaryForMonth(businessId: number, payrollMonth: string) {
  const [yearStr, monthStr] = payrollMonth.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const daysInMonth = getDaysInCalendarMonth(year, month);
  const monthStart = `${payrollMonth}-01`;
  const monthEnd = `${payrollMonth}-${String(daysInMonth).padStart(2, '0')}`;

  const defaultShiftId = ensureDefaultShift(businessId);
  const shifts = db
    .prepare('SELECT * FROM employee_shifts WHERE business_id = ?')
    .all(businessId) as Array<{
    id: number;
    name: string;
    late_deduction_enabled: number;
    late_grace_count: number;
    late_penalty_fraction: number;
  }>;
  const shiftMap = new Map(shifts.map((s) => [s.id, s]));

  const employees = db
    .prepare(`SELECT * FROM employees WHERE business_id = ? ORDER BY name ASC`)
    .all(businessId) as Array<{
    id: number;
    employee_code: string;
    name: string;
    designation: string;
    department: string;
    phone: string;
    salary_type: 'monthly' | 'daily';
    monthly_salary: number;
    daily_wage: number;
    shift_id: number | null;
    status: string;
  }>;

  const attendanceRows = db
    .prepare(
      `SELECT employee_id, status, late_minutes, working_hours
       FROM attendance_records
       WHERE business_id = ? AND attendance_date >= ? AND attendance_date <= ?`
    )
    .all(businessId, monthStart, monthEnd) as Array<{
    employee_id: number;
    status: AttendanceStatusType;
    late_minutes: number;
    working_hours: number;
  }>;

  const paymentRows = db
    .prepare(
      `SELECT employee_id,
              COALESCE(SUM(amount), 0) AS paid_amount,
              COALESCE(SUM(overtime_amount), 0) AS overtime_paid,
              COALESCE(SUM(advance_deduction), 0) AS advance_deducted,
              COALESCE(SUM(other_deduction), 0) AS other_deducted
       FROM salary_payments
       WHERE business_id = ? AND payroll_month = ?
       GROUP BY employee_id`
    )
    .all(businessId, payrollMonth) as Array<{
    employee_id: number;
    paid_amount: number;
    overtime_paid: number;
    advance_deducted: number;
    other_deducted: number;
  }>;

  const advanceRows = db
    .prepare(
      `SELECT employee_id, COALESCE(SUM(amount), 0) AS total_advances
       FROM salary_advances
       WHERE business_id = ? AND payroll_month = ?
       GROUP BY employee_id`
    )
    .all(businessId, payrollMonth) as Array<{ employee_id: number; total_advances: number }>;

  const paidMap = new Map(paymentRows.map((p) => [p.employee_id, p]));
  const advMap = new Map(advanceRows.map((a) => [a.employee_id, round2(a.total_advances)]));

  return employees.map((emp) => {
    const shift = shiftMap.get(emp.shift_id || defaultShiftId) || shiftMap.get(defaultShiftId);
    const records = attendanceRows.filter((a) => a.employee_id === emp.id);

    let presentDays = 0;
    let lateDays = 0;
    let absentDays = 0;
    let halfDays = 0;
    let paidLeaveDays = 0;
    let unpaidLeaveDays = 0;
    let weeklyOffDays = 0;
    let holidayDays = 0;
    let onDutyDays = 0;
    let pendingDays = 0;
    let totalLateMinutes = 0;
    let totalWorkingHours = 0;

    for (const r of records) {
      totalWorkingHours = round2(totalWorkingHours + (r.working_hours || 0));
      if (r.status === 'present') presentDays++;
      else if (r.status === 'late') {
        lateDays++;
        totalLateMinutes += r.late_minutes || 0;
      } else if (r.status === 'absent') absentDays++;
      else if (r.status === 'half_day') halfDays++;
      else if (r.status === 'paid_leave' || r.status === 'leave') paidLeaveDays++;
      else if (r.status === 'unpaid_leave') unpaidLeaveDays++;
      else if (r.status === 'weekly_off') weeklyOffDays++;
      else if (r.status === 'holiday') holidayDays++;
      else if (r.status === 'on_duty') onDutyDays++;
      else pendingDays++;
    }

    const paidWorkingDays = round2(
      presentDays + lateDays + paidLeaveDays + weeklyOffDays + holidayDays + onDutyDays + halfDays * 0.5
    );

    const perDayRate =
      emp.salary_type === 'daily'
        ? round2(emp.daily_wage)
        : round2(emp.monthly_salary / daysInMonth);

    let grossSalary = 0;
    let absentDeduction = 0;
    if (emp.salary_type === 'daily') {
      grossSalary = round2(perDayRate * paidWorkingDays);
    } else {
      grossSalary = round2(emp.monthly_salary);
      const unpaidUnits = absentDays + unpaidLeaveDays + halfDays * 0.5;
      absentDeduction = round2(perDayRate * unpaidUnits);
    }

    let lateDeduction = 0;
    if (shift && shift.late_deduction_enabled === 1 && lateDays > shift.late_grace_count) {
      const chargeableLates = lateDays - shift.late_grace_count;
      lateDeduction = round2(chargeableLates * perDayRate * (shift.late_penalty_fraction || 0.5));
    }

    const advancesTaken = advMap.get(emp.id) ?? 0;
    const paidInfo = paidMap.get(emp.id);
    const paidToDate = round2(paidInfo?.paid_amount ?? 0);
    const overtimePaid = round2(paidInfo?.overtime_paid ?? 0);
    const otherDeducted = round2(paidInfo?.other_deducted ?? 0);

    const netSalary = Math.max(
      0,
      round2(grossSalary - absentDeduction - lateDeduction + overtimePaid - otherDeducted)
    );
    const remainingBalance = Math.max(0, round2(netSalary - advancesTaken - paidToDate));

    return {
      employee_id: emp.id,
      employee_code: emp.employee_code || `EMP-${String(emp.id).padStart(3, '0')}`,
      name: emp.name,
      designation: emp.designation,
      department: emp.department,
      salary_type: emp.salary_type,
      daily_wage: round2(emp.daily_wage),
      status: emp.status,
      payroll_month: payrollMonth,
      days_in_month: daysInMonth,
      present_days: presentDays,
      late_days: lateDays,
      absent_days: absentDays,
      half_days: halfDays,
      paid_leave_days: paidLeaveDays,
      unpaid_leave_days: unpaidLeaveDays,
      weekly_off_days: weeklyOffDays,
      holiday_days: holidayDays,
      on_duty_days: onDutyDays,
      pending_days: pendingDays,
      paid_working_days: paidWorkingDays,
      total_late_minutes: totalLateMinutes,
      total_working_hours: totalWorkingHours,
      base_salary: grossSalary,
      absent_deduction: absentDeduction,
      late_deduction: lateDeduction,
      advances_taken: advancesTaken,
      net_salary: netSalary,
      paid_to_date: paidToDate,
      remaining_balance: remainingBalance,
    };
  });
}

// ---- SHIFTS & ATTENDANCE SETTINGS ----

hrRouter.get('/hr/shifts', requireBusinessAdmin, (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  ensureDefaultShift(bizId);
  const shifts = db
    .prepare('SELECT * FROM employee_shifts WHERE business_id = ? ORDER BY is_default DESC, id ASC')
    .all(bizId);
  res.json({ shifts });
});

hrRouter.post(
  '/hr/shifts',
  requireBusinessAdmin,
  requirePermission('attendance'),
  (req: AuthenticatedRequest, res: Response) => {
    const bizId = req.auth!.businessId!;
    const {
      name,
      duty_start,
      arrival_deadline,
      grace_minutes,
      closing_time,
      late_deduction_enabled,
      late_grace_count,
      late_penalty_fraction,
    } = req.body ?? {};

    const cleanName = typeof name === 'string' ? name.trim() : '';
    if (!cleanName) {
      res.status(400).json({ error: 'Shift name is required.' });
      return;
    }
    if (!isValidTimeHHMM(duty_start || '') || !isValidTimeHHMM(arrival_deadline || '')) {
      res.status(400).json({ error: 'Valid HH:MM duty_start and arrival_deadline required.' });
      return;
    }

    const ins = db
      .prepare(
        `INSERT INTO employee_shifts
         (business_id, name, duty_start, arrival_deadline, grace_minutes, closing_time, late_deduction_enabled, late_grace_count, late_penalty_fraction, is_default)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
      )
      .run(
        bizId,
        cleanName,
        duty_start,
        arrival_deadline,
        Number(grace_minutes ?? 5),
        isValidTimeHHMM(closing_time || '') ? closing_time : '18:00',
        late_deduction_enabled ? 1 : 0,
        Number(late_grace_count ?? 3),
        Number(late_penalty_fraction ?? 0.5)
      );
    logAudit(bizId, req.auth!.username, 'CREATE', 'employee_shift', Number(ins.lastInsertRowid), `Created shift "${cleanName}"`);
    res.status(201).json({ id: Number(ins.lastInsertRowid) });
  }
);

hrRouter.put(
  '/hr/shifts/:id',
  requireBusinessAdmin,
  requirePermission('attendance'),
  (req: AuthenticatedRequest, res: Response) => {
    const bizId = req.auth!.businessId!;
    const shiftId = Number(req.params.id);
    const {
      name,
      duty_start,
      arrival_deadline,
      grace_minutes,
      closing_time,
      late_deduction_enabled,
      late_grace_count,
      late_penalty_fraction,
    } = req.body ?? {};

    const existing = db
      .prepare('SELECT * FROM employee_shifts WHERE id = ? AND business_id = ?')
      .get(shiftId, bizId) as { id: number; is_default: number; name: string } | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Shift not found.' });
      return;
    }

    if (!isValidTimeHHMM(duty_start || '') || !isValidTimeHHMM(arrival_deadline || '')) {
      res.status(400).json({ error: 'Valid HH:MM duty_start and arrival_deadline required.' });
      return;
    }

    const grace = Number(grace_minutes ?? 5);
    db.prepare(
      `UPDATE employee_shifts
       SET name = ?, duty_start = ?, arrival_deadline = ?, grace_minutes = ?, closing_time = ?,
           late_deduction_enabled = ?, late_grace_count = ?, late_penalty_fraction = ?
       WHERE id = ?`
    ).run(
      typeof name === 'string' && name.trim() ? name.trim() : existing.name,
      duty_start,
      arrival_deadline,
      grace,
      isValidTimeHHMM(closing_time || '') ? closing_time : '18:00',
      late_deduction_enabled ? 1 : 0,
      Number(late_grace_count ?? 3),
      Number(late_penalty_fraction ?? 0.5),
      shiftId
    );

    if (existing.is_default === 1) {
      db.prepare(
        `INSERT INTO shift_settings (business_id, duty_start, arrival_deadline, grace_minutes, updated_at)
         VALUES (?, ?, ?, ?, datetime('now'))
         ON CONFLICT(business_id) DO UPDATE SET
           duty_start = excluded.duty_start,
           arrival_deadline = excluded.arrival_deadline,
           grace_minutes = excluded.grace_minutes`
      ).run(bizId, duty_start, arrival_deadline, grace);
    }

    logAudit(bizId, req.auth!.username, 'UPDATE', 'employee_shift', shiftId, `Updated shift #${shiftId}`);
    res.json({ ok: true });
  }
);

hrRouter.get('/attendance/settings', requireBusinessAdmin, (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const defId = ensureDefaultShift(bizId);
  const shift = db
    .prepare('SELECT duty_start, arrival_deadline, grace_minutes, closing_time, late_deduction_enabled, late_grace_count, late_penalty_fraction FROM employee_shifts WHERE id = ?')
    .get(defId);
  res.json({ settings: shift });
});

hrRouter.put(
  '/attendance/settings',
  requireBusinessAdmin,
  requirePermission('attendance'),
  (req: AuthenticatedRequest, res: Response) => {
    const bizId = req.auth!.businessId!;
    const defId = ensureDefaultShift(bizId);
    const {
      duty_start,
      arrival_deadline,
      grace_minutes,
      closing_time,
      late_deduction_enabled,
      late_grace_count,
      late_penalty_fraction,
    } = req.body ?? {};
    const grace = Number(grace_minutes);

    if (typeof duty_start !== 'string' || !isValidTimeHHMM(duty_start)) {
      res.status(400).json({ error: 'duty_start must be HH:MM.' });
      return;
    }
    if (typeof arrival_deadline !== 'string' || !isValidTimeHHMM(arrival_deadline)) {
      res.status(400).json({ error: 'arrival_deadline must be HH:MM.' });
      return;
    }
    if (!Number.isInteger(grace) || grace < 0 || grace > 120) {
      res.status(400).json({ error: 'grace_minutes must be an integer between 0 and 120.' });
      return;
    }

    db.prepare(
      `UPDATE employee_shifts
       SET duty_start = ?, arrival_deadline = ?, grace_minutes = ?,
           closing_time = COALESCE(?, closing_time),
           late_deduction_enabled = COALESCE(?, late_deduction_enabled),
           late_grace_count = COALESCE(?, late_grace_count),
           late_penalty_fraction = COALESCE(?, late_penalty_fraction)
       WHERE id = ?`
    ).run(
      duty_start,
      arrival_deadline,
      grace,
      isValidTimeHHMM(closing_time || '') ? closing_time : null,
      late_deduction_enabled !== undefined ? (late_deduction_enabled ? 1 : 0) : null,
      late_grace_count !== undefined ? Number(late_grace_count) : null,
      late_penalty_fraction !== undefined ? Number(late_penalty_fraction) : null,
      defId
    );

    db.prepare(
      `INSERT INTO shift_settings (business_id, duty_start, arrival_deadline, grace_minutes, updated_at)
       VALUES (?, ?, ?, ?, datetime('now'))
       ON CONFLICT(business_id) DO UPDATE SET
         duty_start = excluded.duty_start,
         arrival_deadline = excluded.arrival_deadline,
         grace_minutes = excluded.grace_minutes,
         updated_at = datetime('now')`
    ).run(bizId, duty_start, arrival_deadline, grace);

    logAudit(bizId, req.auth!.username, 'UPDATE', 'shift_settings', bizId, `Updated default shift rules (${duty_start} / ${arrival_deadline} + ${grace}m)`);
    res.json({ ok: true });
  }
);

// ---- EMPLOYEES ----

hrRouter.get('/employees', requireBusinessAdmin, (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const rows = db
    .prepare(
      `SELECT e.*, COALESCE(s.name, 'Default Shift') AS shift_name,
              COALESCE(s.duty_start, '08:00') AS shift_duty_start
       FROM employees e
       LEFT JOIN employee_shifts s ON s.id = e.shift_id
       WHERE e.business_id = ?
       ORDER BY e.name ASC`
    )
    .all(bizId);
  res.json({ employees: rows });
});

hrRouter.post(
  '/employees',
  requireBusinessAdmin,
  requirePermission('add'),
  (req: AuthenticatedRequest, res: Response) => {
    const bizId = req.auth!.businessId!;
    const {
      employee_code,
      name,
      designation,
      department,
      phone,
      address,
      joining_date,
      salary_type,
      monthly_salary,
      daily_wage,
      shift_id,
    } = req.body ?? {};
    const cleanName = typeof name === 'string' ? name.trim() : '';
    const sType = salary_type === 'daily' ? 'daily' : 'monthly';
    const mSalary = round2(Number(monthly_salary ?? 0));
    const dWage = round2(Number(daily_wage ?? 0));
    const defShiftId = ensureDefaultShift(bizId);

    if (!cleanName) {
      res.status(400).json({ error: 'Employee name is required.' });
      return;
    }
    if (mSalary < 0 || dWage < 0) {
      res.status(400).json({ error: 'Salary/wage cannot be negative.' });
      return;
    }

    const info = db
      .prepare(
        `INSERT INTO employees
         (business_id, employee_code, name, designation, department, phone, address, joining_date, salary_type, monthly_salary, daily_wage, shift_id, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')`
      )
      .run(
        bizId,
        typeof employee_code === 'string' ? employee_code.trim() : '',
        cleanName,
        typeof designation === 'string' ? designation.trim() : '',
        typeof department === 'string' && department.trim() ? department.trim() : 'Operations',
        typeof phone === 'string' ? phone.trim() : '',
        typeof address === 'string' ? address.trim() : '',
        typeof joining_date === 'string' && isValidIsoDate(joining_date) ? joining_date : todayIsoDate(),
        sType,
        mSalary,
        dWage,
        shift_id ? Number(shift_id) : defShiftId
      );

    logAudit(bizId, req.auth!.username, 'CREATE', 'employee', Number(info.lastInsertRowid), `Added employee "${cleanName}" (${sType})`);
    res.status(201).json({ id: Number(info.lastInsertRowid) });
  }
);

// ---- DAILY ATTENDANCE, CHECK-IN/OUT, CORRECTIONS & MONTHLY MATRIX ----

hrRouter.get('/attendance/daily', requireBusinessAdmin, (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const dateParam = typeof req.query.date === 'string' ? req.query.date.trim() : todayIsoDate();
  if (!isValidIsoDate(dateParam)) {
    res.status(400).json({ error: 'Invalid date parameter (expected YYYY-MM-DD).' });
    return;
  }

  const defShiftId = ensureDefaultShift(bizId);
  const shifts = db.prepare('SELECT * FROM employee_shifts WHERE business_id = ?').all(bizId) as Array<{
    id: number;
    duty_start: string;
    name: string;
  }>;
  const shiftMap = new Map(shifts.map((s) => [s.id, s]));

  const employees = db
    .prepare(
      `SELECT id, employee_code, name, designation, department, shift_id
       FROM employees WHERE business_id = ? AND status = 'active' ORDER BY name ASC`
    )
    .all(bizId) as Array<{
    id: number;
    employee_code: string;
    name: string;
    designation: string;
    department: string;
    shift_id: number | null;
  }>;

  const records = db
    .prepare(`SELECT * FROM attendance_records WHERE business_id = ? AND attendance_date = ?`)
    .all(bizId, dateParam) as Array<{
    id: number;
    employee_id: number;
    attendance_date: string;
    status: AttendanceStatusType;
    check_in: string | null;
    check_out: string | null;
    late_minutes: number;
    working_hours: number;
    source: string;
    modified_by: string;
    notes: string;
  }>;

  const recMap = new Map(records.map((r) => [r.employee_id, r]));

  const sheet = employees.map((emp) => {
    const sh = shiftMap.get(emp.shift_id || defShiftId) || shiftMap.get(defShiftId);
    const rec = recMap.get(emp.id);
    const code = emp.employee_code || `EMP-${String(emp.id).padStart(3, '0')}`;
    if (!rec) {
      return {
        id: null,
        employee_id: emp.id,
        employee_code: code,
        name: emp.name,
        designation: emp.designation,
        department: emp.department,
        duty_start: sh?.duty_start || '08:00',
        attendance_date: dateParam,
        status: 'pending' as AttendanceStatusType,
        check_in: null,
        check_out: null,
        late_minutes: 0,
        working_hours: 0,
        source: 'manual',
        modified_by: '',
        notes: '',
      };
    }
    return {
      id: rec.id,
      employee_id: emp.id,
      employee_code: code,
      name: emp.name,
      designation: emp.designation,
      department: emp.department,
      duty_start: sh?.duty_start || '08:00',
      attendance_date: dateParam,
      status: rec.status,
      check_in: rec.check_in,
      check_out: rec.check_out,
      late_minutes: rec.late_minutes,
      working_hours: rec.working_hours,
      source: rec.source,
      modified_by: rec.modified_by,
      notes: rec.notes,
    };
  });

  const summary = {
    present: sheet.filter((s) => s.status === 'present').length,
    late: sheet.filter((s) => s.status === 'late').length,
    absent: sheet.filter((s) => s.status === 'absent').length,
    leave: sheet.filter((s) => ['paid_leave', 'unpaid_leave', 'leave', 'half_day', 'weekly_off', 'holiday', 'on_duty'].includes(s.status)).length,
    pending: sheet.filter((s) => s.status === 'pending').length,
  };

  res.json({ date: dateParam, summary, sheet });
});

hrRouter.post(
  '/attendance',
  requireBusinessAdmin,
  requirePermission('attendance'),
  (req: AuthenticatedRequest, res: Response) => {
    const bizId = req.auth!.businessId!;
    const { employee_id, attendance_date, status, check_in, check_out, source, notes, action_type } =
      req.body ?? {};
    const empId = Number(employee_id);
    const cleanDate = typeof attendance_date === 'string' ? attendance_date.trim() : todayIsoDate();
    const cleanSource = source === 'digital' ? 'digital' : 'manual';

    if (!isValidIsoDate(cleanDate)) {
      res.status(400).json({ error: 'Valid attendance_date (YYYY-MM-DD) is required.' });
      return;
    }

    const emp = db
      .prepare('SELECT id, name, shift_id FROM employees WHERE id = ? AND business_id = ?')
      .get(empId, bizId) as { id: number; name: string; shift_id: number | null } | undefined;
    if (!emp) {
      res.status(404).json({ error: 'Employee not found.' });
      return;
    }

    const existingRec = db
      .prepare('SELECT * FROM attendance_records WHERE employee_id = ? AND attendance_date = ?')
      .get(empId, cleanDate) as
      | {
          id: number;
          status: AttendanceStatusType;
          check_in: string | null;
          check_out: string | null;
          late_minutes: number;
        }
      | undefined;

    // Duplicate digital check-in prevention
    if (cleanSource === 'digital' && action_type === 'check_in' && existingRec?.check_in) {
      res.status(409).json({ error: `${emp.name} already checked in on ${cleanDate} at ${existingRec.check_in}.` });
      return;
    }

    const defShiftId = ensureDefaultShift(bizId);
    const shift = db
      .prepare('SELECT * FROM employee_shifts WHERE id = ? AND business_id = ?')
      .get(emp.shift_id || defShiftId, bizId) as {
      id: number;
      arrival_deadline: string;
      grace_minutes: number;
    };

    // Digital check-out update preserves original check-in & late status
    if (cleanSource === 'digital' && action_type === 'check_out') {
      if (!existingRec || !existingRec.check_in) {
        res.status(400).json({ error: 'Cannot check out before checking in.' });
        return;
      }
      const cleanOut = typeof check_out === 'string' ? check_out.trim() : '';
      if (!isValidTimeHHMM(cleanOut)) {
        res.status(400).json({ error: 'check_out must be HH:MM.' });
        return;
      }
      const hrs = computeWorkingHours(existingRec.check_in, cleanOut);
      db.prepare(
        `UPDATE attendance_records SET check_out = ?, working_hours = ?, modified_by = ?, updated_at = datetime('now') WHERE id = ?`
      ).run(cleanOut, hrs, req.auth!.username, existingRec.id);
      logAudit(bizId, req.auth!.username, 'UPDATE', 'attendance', empId, `${emp.name} checked out at ${cleanOut} (${hrs}h)`);
      res.json({ status: existingRec.status, late_minutes: existingRec.late_minutes, working_hours: hrs });
      return;
    }

    const cleanCheckIn = typeof check_in === 'string' && check_in.trim() ? check_in.trim() : null;
    const cleanCheckOut = typeof check_out === 'string' && check_out.trim() ? check_out.trim() : null;

    if (cleanCheckIn && !isValidTimeHHMM(cleanCheckIn)) {
      res.status(400).json({ error: 'check_in must be HH:MM.' });
      return;
    }
    if (cleanCheckOut && !isValidTimeHHMM(cleanCheckOut)) {
      res.status(400).json({ error: 'check_out must be HH:MM.' });
      return;
    }

    const allowedStatuses: AttendanceStatusType[] = [
      'present', 'late', 'absent', 'half_day', 'paid_leave', 'unpaid_leave',
      'weekly_off', 'holiday', 'on_duty', 'leave', 'pending',
    ];
    const reqStatus: AttendanceStatusType = allowedStatuses.includes(status) ? status : 'present';

    const evaluated = evaluateAttendanceStatus({
      requestedStatus: reqStatus,
      checkIn: cleanCheckIn,
      arrivalDeadline: shift.arrival_deadline,
      graceMinutes: shift.grace_minutes,
    });
    const workingHours = computeWorkingHours(cleanCheckIn, cleanCheckOut);

    if (existingRec) {
      // Preserve immutable correction audit when overwriting existing record
      db.prepare(
        `INSERT INTO attendance_corrections
         (business_id, attendance_id, employee_id, attendance_date, old_status, new_status, old_check_in, new_check_in, old_check_out, new_check_out, reason, corrected_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        bizId,
        existingRec.id,
        empId,
        cleanDate,
        existingRec.status,
        evaluated.status,
        existingRec.check_in,
        cleanCheckIn,
        existingRec.check_out,
        cleanCheckOut,
        typeof notes === 'string' && notes.trim() ? notes.trim() : 'Admin update',
        req.auth!.username
      );
    }

    db.prepare(
      `INSERT INTO attendance_records
       (business_id, employee_id, attendance_date, status, check_in, check_out, late_minutes, working_hours, source, shift_id, modified_by, notes, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(employee_id, attendance_date) DO UPDATE SET
         status = excluded.status,
         check_in = excluded.check_in,
         check_out = excluded.check_out,
         late_minutes = excluded.late_minutes,
         working_hours = excluded.working_hours,
         source = excluded.source,
         shift_id = excluded.shift_id,
         modified_by = excluded.modified_by,
         notes = excluded.notes,
         updated_at = datetime('now')`
    ).run(
      bizId,
      empId,
      cleanDate,
      evaluated.status,
      cleanCheckIn,
      cleanCheckOut,
      evaluated.lateMinutes,
      workingHours,
      cleanSource,
      shift.id,
      req.auth!.username,
      typeof notes === 'string' ? notes.trim() : ''
    );

    logAudit(
      bizId,
      req.auth!.username,
      existingRec ? 'CORRECT' : 'CREATE',
      'attendance',
      empId,
      `${emp.name} on ${cleanDate}: ${evaluated.status}${evaluated.lateMinutes > 0 ? ` (${evaluated.lateMinutes}m late)` : ''}`
    );

    res.status(201).json({
      status: evaluated.status,
      late_minutes: evaluated.lateMinutes,
      working_hours: workingHours,
    });
  }
);

hrRouter.get('/attendance/corrections', requireBusinessAdmin, (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const rows = db
    .prepare(
      `SELECT ac.*, e.name AS employee_name
       FROM attendance_corrections ac
       JOIN employees e ON e.id = ac.employee_id
       WHERE ac.business_id = ?
       ORDER BY ac.id DESC LIMIT 100`
    )
    .all(bizId);
  res.json({ corrections: rows });
});

hrRouter.get('/attendance/monthly', requireBusinessAdmin, (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const monthParam = typeof req.query.month === 'string' ? req.query.month.trim() : todayIsoDate().slice(0, 7);
  if (!isValidMonth(monthParam)) {
    res.status(400).json({ error: 'Invalid month parameter (expected YYYY-MM).' });
    return;
  }

  const [y, m] = monthParam.split('-').map(Number);
  const daysInMonth = getDaysInCalendarMonth(y, m);
  const monthStart = `${monthParam}-01`;
  const monthEnd = `${monthParam}-${String(daysInMonth).padStart(2, '0')}`;

  const employees = db
    .prepare(`SELECT id, employee_code, name, designation, department FROM employees WHERE business_id = ? ORDER BY name ASC`)
    .all(bizId) as Array<{ id: number; employee_code: string; name: string; designation: string; department: string }>;

  const recs = db
    .prepare(
      `SELECT employee_id, attendance_date, status, late_minutes, working_hours
       FROM attendance_records
       WHERE business_id = ? AND attendance_date >= ? AND attendance_date <= ?`
    )
    .all(bizId, monthStart, monthEnd) as Array<{
    employee_id: number;
    attendance_date: string;
    status: AttendanceStatusType;
    late_minutes: number;
    working_hours: number;
  }>;

  const matrix = employees.map((emp) => {
    const empRecs = recs.filter((r) => r.employee_id === emp.id);
    const byDay: Record<number, { status: AttendanceStatusType; late_minutes: number }> = {};
    let present = 0, late = 0, absent = 0, halfDay = 0, paidLeave = 0, unpaidLeave = 0, weeklyOff = 0, holiday = 0, totalLateMinutes = 0, totalHours = 0;

    for (const r of empRecs) {
      const dayNum = Number(r.attendance_date.slice(8, 10));
      byDay[dayNum] = { status: r.status, late_minutes: r.late_minutes };
      totalHours = round2(totalHours + (r.working_hours || 0));
      if (r.status === 'present' || r.status === 'on_duty') present++;
      else if (r.status === 'late') {
        late++;
        totalLateMinutes += r.late_minutes || 0;
      } else if (r.status === 'absent') absent++;
      else if (r.status === 'half_day') halfDay++;
      else if (r.status === 'paid_leave' || r.status === 'leave') paidLeave++;
      else if (r.status === 'unpaid_leave') unpaidLeave++;
      else if (r.status === 'weekly_off') weeklyOff++;
      else if (r.status === 'holiday') holiday++;
    }

    return {
      employee_id: emp.id,
      employee_code: emp.employee_code || `EMP-${String(emp.id).padStart(3, '0')}`,
      name: emp.name,
      department: emp.department,
      byDay,
      totals: {
        workingDays: daysInMonth,
        present,
        late,
        absent,
        halfDay,
        paidLeave,
        unpaidLeave,
        weeklyOff,
        holiday,
        totalLateMinutes,
        totalHours,
      },
    };
  });

  res.json({ month: monthParam, daysInMonth, matrix });
});

// ---- LEAVES ----

hrRouter.get('/hr/leaves', requireBusinessAdmin, (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const rows = db
    .prepare(
      `SELECT l.*, e.name AS employee_name
       FROM leave_applications l
       JOIN employees e ON e.id = l.employee_id
       WHERE l.business_id = ?
       ORDER BY l.id DESC`
    )
    .all(bizId);
  res.json({ leaves: rows });
});

hrRouter.post(
  '/hr/leaves',
  requireBusinessAdmin,
  requirePermission('add'),
  (req: AuthenticatedRequest, res: Response) => {
    const bizId = req.auth!.businessId!;
    const { employee_id, leave_type, start_date, end_date, reason } = req.body ?? {};
    const empId = Number(employee_id);
    if (leave_type !== 'paid' && leave_type !== 'unpaid') {
      res.status(400).json({ error: 'leave_type must be "paid" or "unpaid".' });
      return;
    }
    if (!isValidIsoDate(start_date || '') || !isValidIsoDate(end_date || '') || end_date < start_date) {
      res.status(400).json({ error: 'Valid start_date and end_date required.' });
      return;
    }
    const emp = db.prepare('SELECT id, name FROM employees WHERE id = ? AND business_id = ?').get(empId, bizId) as
      | { id: number; name: string }
      | undefined;
    if (!emp) {
      res.status(404).json({ error: 'Employee not found.' });
      return;
    }

    const daysCount = daysBetweenInclusive(start_date, end_date);
    const ins = db
      .prepare(
        `INSERT INTO leave_applications (business_id, employee_id, leave_type, start_date, end_date, days_count, reason, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')`
      )
      .run(bizId, empId, leave_type, start_date, end_date, daysCount, typeof reason === 'string' ? reason.trim() : '');
    logAudit(bizId, req.auth!.username, 'CREATE', 'leave_application', Number(ins.lastInsertRowid), `Leave request for ${emp.name} (${daysCount}d ${leave_type})`);
    res.status(201).json({ id: Number(ins.lastInsertRowid) });
  }
);

hrRouter.post(
  '/hr/leaves/:id/review',
  requireBusinessAdmin,
  requirePermission('approve'),
  (req: AuthenticatedRequest, res: Response) => {
    const bizId = req.auth!.businessId!;
    const leaveId = Number(req.params.id);
    const { decision } = req.body ?? {};
    if (decision !== 'approved' && decision !== 'rejected') {
      res.status(400).json({ error: 'decision must be "approved" or "rejected".' });
      return;
    }

    const leave = db
      .prepare('SELECT * FROM leave_applications WHERE id = ? AND business_id = ?')
      .get(leaveId, bizId) as
      | { id: number; employee_id: number; leave_type: 'paid' | 'unpaid'; start_date: string; end_date: string; status: string }
      | undefined;
    if (!leave) {
      res.status(404).json({ error: 'Leave application not found.' });
      return;
    }

    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare(`UPDATE leave_applications SET status = ?, reviewed_by = ? WHERE id = ?`).run(
        decision,
        req.auth!.username,
        leaveId
      );

      if (decision === 'approved') {
        const dates = enumerateDatesInclusive(leave.start_date, leave.end_date);
        const attStatus = leave.leave_type === 'paid' ? 'paid_leave' : 'unpaid_leave';
        const stmt = db.prepare(
          `INSERT INTO attendance_records
           (business_id, employee_id, attendance_date, status, late_minutes, working_hours, source, modified_by, notes, updated_at)
           VALUES (?, ?, ?, ?, 0, 0, 'manual', ?, 'Approved leave', datetime('now'))
           ON CONFLICT(employee_id, attendance_date) DO UPDATE SET
             status = excluded.status,
             modified_by = excluded.modified_by,
             notes = excluded.notes,
             updated_at = datetime('now')`
        );
        for (const d of dates) {
          stmt.run(bizId, leave.employee_id, d, attStatus, req.auth!.username);
        }
      }
      db.exec('COMMIT');
      logAudit(bizId, req.auth!.username, 'UPDATE', 'leave_application', leaveId, `${decision} leave #${leaveId}`);
      res.json({ ok: true });
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
);

// ---- ADVANCES & PAYROLL ----

hrRouter.get('/hr/advances', requireBusinessAdmin, (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const rows = db
    .prepare(
      `SELECT sa.*, e.name AS employee_name
       FROM salary_advances sa
       JOIN employees e ON e.id = sa.employee_id
       WHERE sa.business_id = ?
       ORDER BY sa.advance_date DESC, sa.id DESC`
    )
    .all(bizId);
  res.json({ advances: rows });
});

hrRouter.post(
  '/hr/advances',
  requireBusinessAdmin,
  requirePermission('add'),
  (req: AuthenticatedRequest, res: Response) => {
    const bizId = req.auth!.businessId!;
    const { employee_id, payroll_month, advance_date, amount, notes } = req.body ?? {};
    const empId = Number(employee_id);
    const amt = round2(Number(amount));
    const cleanMonth = typeof payroll_month === 'string' ? payroll_month.trim() : todayIsoDate().slice(0, 7);
    const cleanDate = typeof advance_date === 'string' ? advance_date.trim() : todayIsoDate();

    if (!isValidMonth(cleanMonth) || !isValidIsoDate(cleanDate) || !Number.isFinite(amt) || amt <= 0) {
      res.status(400).json({ error: 'Valid month, date, and positive amount required.' });
      return;
    }
    const emp = db.prepare('SELECT id, name FROM employees WHERE id = ? AND business_id = ?').get(empId, bizId) as
      | { id: number; name: string }
      | undefined;
    if (!emp) {
      res.status(404).json({ error: 'Employee not found.' });
      return;
    }

    db.exec('BEGIN IMMEDIATE');
    try {
      const ins = db
        .prepare(
          `INSERT INTO salary_advances (business_id, employee_id, payroll_month, advance_date, amount, notes)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(bizId, empId, cleanMonth, cleanDate, amt, typeof notes === 'string' ? notes.trim() : '');
      const advId = Number(ins.lastInsertRowid);

      db.prepare(
        `INSERT INTO cashbook_entries (business_id, entry_date, entry_type, category, description, amount, reference_type, reference_id)
         VALUES (?, ?, 'payment', 'Salary Advance', ?, ?, 'salary_advance', ?)`
      ).run(bizId, cleanDate, `${emp.name} · ${cleanMonth} advance`, amt, advId);

      postBalancedJournal({
        businessId: bizId,
        entryDate: cleanDate,
        voucherType: 'auto',
        narration: `Salary advance to ${emp.name} (${cleanMonth})`,
        referenceType: 'salary_advance',
        referenceId: advId,
        createdBy: req.auth!.username,
        lines: [
          { accountKey: 'salaries_expense', debit: amt, credit: 0 },
          { accountKey: 'cash', debit: 0, credit: amt },
        ],
      });

      db.exec('COMMIT');
      logAudit(bizId, req.auth!.username, 'CREATE', 'salary_advance', advId, `Paid advance ${amt.toFixed(2)} to ${emp.name}`);
      res.status(201).json({ id: advId });
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
);

hrRouter.get('/payroll/preview', requireBusinessAdmin, (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const monthParam = typeof req.query.month === 'string' ? req.query.month.trim() : todayIsoDate().slice(0, 7);
  if (!isValidMonth(monthParam)) {
    res.status(400).json({ error: 'Invalid month parameter (expected YYYY-MM).' });
    return;
  }
  const rows = getPayrollSummaryForMonth(bizId, monthParam);
  res.json({ month: monthParam, payroll: rows });
});

hrRouter.get('/payroll/payments', requireBusinessAdmin, (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const rows = db
    .prepare(
      `SELECT sp.*, e.name AS employee_name, e.designation, e.department
       FROM salary_payments sp
       JOIN employees e ON e.id = sp.employee_id
       WHERE sp.business_id = ?
       ORDER BY sp.payment_date DESC, sp.id DESC`
    )
    .all(bizId);
  res.json({ payments: rows });
});

hrRouter.post(
  '/payroll/pay',
  requireBusinessAdmin,
  requirePermission('approve'),
  (req: AuthenticatedRequest, res: Response) => {
    const bizId = req.auth!.businessId!;
    const {
      employee_id,
      payroll_month,
      payment_date,
      amount,
      overtime_amount,
      other_deduction,
      method,
      notes,
    } = req.body ?? {};
    const empId = Number(employee_id);
    const cleanMonth = typeof payroll_month === 'string' ? payroll_month.trim() : todayIsoDate().slice(0, 7);
    const cleanDate = typeof payment_date === 'string' ? payment_date.trim() : todayIsoDate();
    const amt = round2(Number(amount));
    const overtime = round2(Number(overtime_amount ?? 0));
    const otherDed = round2(Number(other_deduction ?? 0));
    const cleanMethod = typeof method === 'string' && method.trim() ? method.trim() : 'Cash';
    const cleanNotes = typeof notes === 'string' ? notes.trim() : '';

    if (!isValidMonth(cleanMonth) || !isValidIsoDate(cleanDate)) {
      res.status(400).json({ error: 'Valid payroll_month (YYYY-MM) and payment_date (YYYY-MM-DD) required.' });
      return;
    }
    if (!Number.isFinite(amt) || amt <= 0 || overtime < 0 || otherDed < 0) {
      res.status(400).json({ error: 'Payment amount must be > 0 and adjustments >= 0.' });
      return;
    }

    const payrollRows = getPayrollSummaryForMonth(bizId, cleanMonth);
    const empSummary = payrollRows.find((p) => p.employee_id === empId);
    if (!empSummary) {
      res.status(404).json({ error: 'Employee not found.' });
      return;
    }

    const adjustedRemaining = Math.max(0, round2(empSummary.remaining_balance + overtime - otherDed));
    if (amt > adjustedRemaining) {
      res.status(400).json({
        error: `Salary payment (${amt.toFixed(2)}) exceeds remaining calculated net salary (${adjustedRemaining.toFixed(2)}) for ${cleanMonth}.`,
      });
      return;
    }

    db.exec('BEGIN IMMEDIATE');
    try {
      const info = db
        .prepare(
          `INSERT INTO salary_payments
           (business_id, employee_id, payroll_month, payment_date, amount, overtime_amount, advance_deduction, other_deduction, late_deduction, method, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          bizId,
          empId,
          cleanMonth,
          cleanDate,
          amt,
          overtime,
          empSummary.advances_taken,
          otherDed,
          empSummary.late_deduction,
          cleanMethod,
          cleanNotes
        );
      const payId = Number(info.lastInsertRowid);

      db.prepare(
        `INSERT INTO cashbook_entries
         (business_id, entry_date, entry_type, category, description, amount, reference_type, reference_id)
         VALUES (?, ?, 'payment', 'Salary Payment', ?, ?, 'salary_payment', ?)`
      ).run(bizId, cleanDate, `${empSummary.name} · ${cleanMonth} salary`, amt, payId);

      postBalancedJournal({
        businessId: bizId,
        entryDate: cleanDate,
        voucherType: 'auto',
        narration: `Salary payment to ${empSummary.name} (${cleanMonth})`,
        referenceType: 'salary_payment',
        referenceId: payId,
        createdBy: req.auth!.username,
        lines: [
          { accountKey: 'salaries_expense', debit: amt, credit: 0 },
          { accountKey: cleanMethod.toLowerCase().includes('bank') ? 'bank' : 'cash', debit: 0, credit: amt },
        ],
      });

      db.exec('COMMIT');
      logAudit(bizId, req.auth!.username, 'CREATE', 'salary_payment', payId, `Paid salary ${amt.toFixed(2)} to ${empSummary.name} (${cleanMonth})`);
      res.status(201).json({ id: payId });
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
);
