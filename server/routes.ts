import { Router } from 'express';
import type { Request, Response } from 'express';
import { db, logAudit, postBalancedJournal, ensureDefaultShift } from './db.ts';
import {
  hashPassword,
  verifyPassword,
  signToken,
  requireBusinessAdmin,
  requireBusinessAdminOnly,
  requirePermission,
  rateLimitAuth,
  resolvePermissions,
  ROLE_PRESETS,
  todayIsoDate,
  type AuthenticatedRequest,
  type StaffRoleName,
} from './auth.ts';
import {
  round2,
  isValidIsoDate,
  isValidTimeHHMM,
  enumerateDatesInclusive,
  rangesOverlap,
  computeMonthlySlices,
  addDaysIso,
  evaluateAttendanceStatus,
  buildCsv,
} from './erpLogic.ts';
import { platformRouter } from './routesPlatform.ts';
import { accountingRouter } from './routesAccounting.ts';
import { hrRouter } from './routesHr.ts';

export const apiRouter = Router();

apiRouter.use('/platform', platformRouter);
apiRouter.use('/', accountingRouter);
apiRouter.use('/', hrRouter);

function runTransaction<T>(fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function getCustomerBalances(businessId: number, customerId: number) {
  const customer = db
    .prepare('SELECT id, name, customer_code, cnic, phone, address, opening_balance FROM customers WHERE id = ? AND business_id = ?')
    .get(customerId, businessId) as
    | { id: number; name: string; customer_code: string; cnic: string; phone: string; address: string; opening_balance: number }
    | undefined;
  if (!customer) return null;

  const iceRow = db
    .prepare(`SELECT COALESCE(SUM(balance_due), 0) AS ice_due FROM ice_sales WHERE business_id = ? AND customer_id = ?`)
    .get(businessId, customerId) as { ice_due: number };

  const rentChargeRow = db
    .prepare(`SELECT COALESCE(SUM(amount), 0) AS rent_charged FROM rent_entries WHERE business_id = ? AND customer_id = ?`)
    .get(businessId, customerId) as { rent_charged: number };

  const rentDirectPaidRow = db
    .prepare(`SELECT COALESCE(SUM(amount), 0) AS rent_direct_paid FROM rent_receipts WHERE business_id = ? AND customer_id = ?`)
    .get(businessId, customerId) as { rent_direct_paid: number };

  const rentCustPaidRow = db
    .prepare(`SELECT COALESCE(SUM(amount), 0) AS rent_cust_paid FROM customer_receipts WHERE business_id = ? AND customer_id = ? AND target = 'rent'`)
    .get(businessId, customerId) as { rent_cust_paid: number };

  const iceDue = round2(iceRow.ice_due);
  const rentCharged = round2(rentChargeRow.rent_charged);
  const rentPaid = round2(rentDirectPaidRow.rent_direct_paid + rentCustPaidRow.rent_cust_paid);
  const rentDue = Math.max(0, round2(rentCharged - rentPaid));
  const totalDue = round2(customer.opening_balance + iceDue + rentDue);

  return {
    customer,
    openingBalance: round2(customer.opening_balance),
    iceDue,
    rentCharged,
    rentPaid,
    rentDue,
    totalDue,
  };
}

function getSupplierPayable(businessId: number, supplierId: number) {
  const supplier = db
    .prepare('SELECT id, name, opening_payable FROM suppliers WHERE id = ? AND business_id = ?')
    .get(supplierId, businessId) as { id: number; name: string; opening_payable: number } | undefined;
  if (!supplier) return null;

  const purchRow = db
    .prepare(
      `SELECT COALESCE(SUM(total_amount), 0) AS total_purchases,
              COALESCE(SUM(paid_amount), 0) AS paid_at_purchase,
              COALESCE(SUM(payable_amount), 0) AS purchase_payable
       FROM supplier_purchases WHERE business_id = ? AND supplier_id = ?`
    )
    .get(businessId, supplierId) as {
    total_purchases: number;
    paid_at_purchase: number;
    purchase_payable: number;
  };

  const payRow = db
    .prepare(`SELECT COALESCE(SUM(amount), 0) AS settlements FROM supplier_payments WHERE business_id = ? AND supplier_id = ?`)
    .get(businessId, supplierId) as { settlements: number };

  const currentPayable = Math.max(0, round2(supplier.opening_payable + purchRow.purchase_payable - payRow.settlements));

  return {
    supplier,
    openingPayable: round2(supplier.opening_payable),
    totalPurchases: round2(purchRow.total_purchases),
    paidAtPurchase: round2(purchRow.paid_at_purchase),
    settlements: round2(payRow.settlements),
    currentPayable,
  };
}

function getUnitStock(businessId: number, unit: 'block' | 'kg') {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS movement_count, COALESCE(SUM(qty_delta), 0) AS balance
       FROM stock_movements WHERE business_id = ? AND unit = ?`
    )
    .get(businessId, unit) as { movement_count: number; balance: number };
  return {
    hasMovements: row.movement_count > 0,
    balance: round2(row.balance),
  };
}

// ==========================================
// AUTHENTICATION & STAFF RBAC
// ==========================================

apiRouter.post('/auth/login', rateLimitAuth(25, 60_000), (req: Request, res: Response) => {
  const { username, password } = req.body ?? {};
  const cleanUser = typeof username === 'string' ? username.trim() : '';
  const cleanPass = typeof password === 'string' ? password : '';

  if (!cleanUser || !cleanPass) {
    res.status(400).json({ error: 'Username and password are required.' });
    return;
  }

  const user = db
    .prepare(
      `SELECT u.id, u.username, u.password_hash, u.role, u.business_id,
              u.staff_role, u.permissions_json, u.status AS user_status,
              b.name AS business_name, b.status AS business_status,
              b.subscription_expiry, b.module_scope, b.plan
       FROM users u
       LEFT JOIN businesses b ON b.id = u.business_id
       WHERE u.username = ? COLLATE NOCASE`
    )
    .get(cleanUser) as
    | {
        id: number;
        username: string;
        password_hash: string;
        role: 'platform_owner' | 'business_admin' | 'staff';
        business_id: number | null;
        staff_role: string;
        permissions_json: string;
        user_status: string;
        business_name: string | null;
        business_status: string | null;
        subscription_expiry: string | null;
        module_scope: string | null;
        plan: string | null;
      }
    | undefined;

  if (!user || !verifyPassword(cleanPass, user.password_hash)) {
    res.status(401).json({ error: 'Invalid username or password.' });
    return;
  }

  if (user.role !== 'platform_owner') {
    if (user.user_status !== 'active') {
      res.status(403).json({ error: 'User account is disabled. Contact your Business Admin.' });
      return;
    }
    if (user.business_status !== 'active') {
      res.status(403).json({ error: 'Account suspended. Contact your platform provider.' });
      return;
    }
    if (user.subscription_expiry && todayIsoDate() > user.subscription_expiry) {
      res.status(403).json({ error: 'Subscription expired. Contact your platform provider.' });
      return;
    }
  }

  const permissions = resolvePermissions(user.role, user.staff_role, user.permissions_json);
  const token = signToken({
    uid: user.id,
    username: user.username,
    role: user.role,
    businessId: user.business_id,
  });

  res.json({
    token,
    user: {
      id: user.id,
      username: user.username,
      role: user.role,
      staffRole: user.staff_role,
      permissions,
      businessId: user.business_id,
      businessName: user.business_name,
      moduleScope: user.module_scope,
      plan: user.plan,
      subscriptionExpiry: user.subscription_expiry,
    },
  });
});

apiRouter.get('/staff/roles', requireBusinessAdmin, (_req: AuthenticatedRequest, res: Response) => {
  res.json({ presets: ROLE_PRESETS });
});

apiRouter.get('/staff', requireBusinessAdmin, requireBusinessAdminOnly, (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const rows = db
    .prepare(
      `SELECT id, username, role, staff_role, permissions_json, status, created_at
       FROM users WHERE business_id = ? AND role = 'staff' ORDER BY id DESC`
    )
    .all(bizId) as Array<{
    id: number;
    username: string;
    role: 'staff';
    staff_role: string;
    permissions_json: string;
    status: string;
    created_at: string;
  }>;

  const staff = rows.map((r) => ({
    ...r,
    permissions: resolvePermissions('staff', r.staff_role, r.permissions_json),
  }));
  res.json({ staff });
});

apiRouter.post('/staff', requireBusinessAdmin, requireBusinessAdminOnly, (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const { username, password, staff_role, permissions } = req.body ?? {};
  const cleanUser = typeof username === 'string' ? username.trim() : '';
  const cleanPass = typeof password === 'string' ? password : '';
  const roleName = (staff_role as StaffRoleName) in ROLE_PRESETS ? (staff_role as StaffRoleName) : 'Viewer';

  if (cleanUser.length < 3 || cleanPass.length < 8) {
    res.status(400).json({ error: 'Username (min 3 chars) and password (min 8 chars) are required.' });
    return;
  }

  const dup = db.prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE').get(cleanUser);
  if (dup) {
    res.status(409).json({ error: 'Username already exists.' });
    return;
  }

  const perms = resolvePermissions('staff', roleName, JSON.stringify(permissions || ROLE_PRESETS[roleName]));
  const ins = db
    .prepare(
      `INSERT INTO users (username, password_hash, role, business_id, staff_role, permissions_json, status)
       VALUES (?, ?, 'staff', ?, ?, ?, 'active')`
    )
    .run(cleanUser, hashPassword(cleanPass), bizId, roleName, JSON.stringify(perms));

  logAudit(bizId, req.auth!.username, 'CREATE', 'staff_user', Number(ins.lastInsertRowid), `Created staff "${cleanUser}" (${roleName})`);
  res.status(201).json({ id: Number(ins.lastInsertRowid) });
});

apiRouter.patch('/staff/:id', requireBusinessAdmin, requireBusinessAdminOnly, (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const staffId = Number(req.params.id);
  const { status, staff_role, permissions, new_password } = req.body ?? {};
  const existing = db
    .prepare(`SELECT * FROM users WHERE id = ? AND business_id = ? AND role = 'staff'`)
    .get(staffId, bizId) as { id: number; username: string; staff_role: string; permissions_json: string; status: string } | undefined;

  if (!existing) {
    res.status(404).json({ error: 'Staff user not found.' });
    return;
  }

  const nextStatus = status === 'disabled' ? 'disabled' : status === 'active' ? 'active' : existing.status;
  const nextRole = staff_role && staff_role in ROLE_PRESETS ? staff_role : existing.staff_role;
  const nextPerms = permissions ? JSON.stringify(permissions) : existing.permissions_json;

  db.prepare(`UPDATE users SET status = ?, staff_role = ?, permissions_json = ? WHERE id = ?`).run(
    nextStatus,
    nextRole,
    nextPerms,
    staffId
  );

  if (typeof new_password === 'string' && new_password.length >= 8) {
    db.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).run(hashPassword(new_password), staffId);
  }

  logAudit(bizId, req.auth!.username, 'UPDATE', 'staff_user', staffId, `Updated staff "${existing.username}" (${nextRole}, ${nextStatus})`);
  res.json({ ok: true });
});

// ==========================================
// BUSINESS DASHBOARD, ALERTS & TICKETS
// ==========================================

apiRouter.get('/dashboard', requireBusinessAdmin, (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const today = todayIsoDate();
  const monthStart = `${today.slice(0, 7)}-01`;

  const biz = db
    .prepare('SELECT low_stock_block_threshold, low_stock_kg_threshold, subscription_expiry FROM businesses WHERE id = ?')
    .get(bizId) as { low_stock_block_threshold: number; low_stock_kg_threshold: number; subscription_expiry: string | null };

  const blockStock = getUnitStock(bizId, 'block');
  const kgStock = getUnitStock(bizId, 'kg');

  const pattiCounts = db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM pattis WHERE business_id = ?) AS total_pattis,
         (SELECT COUNT(DISTINCT patti_id) FROM storage_assignments WHERE business_id = ? AND status = 'active') AS occupied_pattis,
         (SELECT COALESCE(SUM(remaining_patti_qty), 0) FROM storage_assignments WHERE business_id = ? AND status = 'active') AS total_stored_patti_qty`
    )
    .get(bizId, bizId, bizId) as { total_pattis: number; occupied_pattis: number; total_stored_patti_qty: number };

  const todayPattiMovements = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN movement_type = 'receive' THEN patti_qty ELSE 0 END), 0) AS received_today,
         COALESCE(SUM(CASE WHEN movement_type = 'deliver' THEN patti_qty ELSE 0 END), 0) AS delivered_today
       FROM patti_movements WHERE business_id = ? AND movement_date = ?`
    )
    .get(bizId, today) as { received_today: number; delivered_today: number };

  const customers = db.prepare('SELECT id FROM customers WHERE business_id = ?').all(bizId) as Array<{ id: number }>;
  let totalReceivables = 0;
  let totalPendingRent = 0;
  for (const c of customers) {
    const bal = getCustomerBalances(bizId, c.id);
    if (bal) {
      totalReceivables = round2(totalReceivables + bal.totalDue);
      totalPendingRent = round2(totalPendingRent + bal.rentDue);
    }
  }

  const suppliers = db.prepare('SELECT id FROM suppliers WHERE business_id = ?').all(bizId) as Array<{ id: number }>;
  let totalPayables = 0;
  for (const s of suppliers) {
    const pay = getSupplierPayable(bizId, s.id);
    if (pay) totalPayables = round2(totalPayables + pay.currentPayable);
  }

  const monthlyRentRow = db
    .prepare(`SELECT COALESCE(SUM(amount), 0) AS m_rent FROM rent_entries WHERE business_id = ? AND period_end >= ? AND period_end <= ?`)
    .get(bizId, monthStart, today) as { m_rent: number };

  const dailySalesRow = db
    .prepare(
      `SELECT COALESCE(SUM(total_amount), 0) AS total_today,
              COALESCE(SUM(paid_amount), 0) AS cash_today,
              COALESCE(SUM(balance_due), 0) AS credit_today
       FROM ice_sales WHERE business_id = ? AND sale_date = ?`
    )
    .get(bizId, today) as { total_today: number; cash_today: number; credit_today: number };

  const monthlyProdRow = db
    .prepare(`SELECT COALESCE(SUM(good_qty), 0) AS prod_qty FROM ice_production_batches WHERE business_id = ? AND production_date >= ?`)
    .get(bizId, monthStart) as { prod_qty: number };

  const dailyExpRow = db
    .prepare(`SELECT COALESCE(SUM(amount), 0) AS exp_today FROM expenses WHERE business_id = ? AND expense_date = ?`)
    .get(bizId, today) as { exp_today: number };

  const cashRow = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN entry_type = 'receipt' THEN amount ELSE 0 END), 0) AS receipts,
         COALESCE(SUM(CASE WHEN entry_type = 'payment' THEN amount ELSE 0 END), 0) AS payments
       FROM cashbook_entries WHERE business_id = ?`
    )
    .get(bizId) as { receipts: number; payments: number };

  const plRow = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN a.account_type = 'revenue' THEN (jl.credit - jl.debit) ELSE 0 END), 0) AS rev,
         COALESCE(SUM(CASE WHEN a.account_type = 'expense' THEN (jl.debit - jl.credit) ELSE 0 END), 0) AS exp
       FROM journal_lines jl
       JOIN journal_entries je ON je.id = jl.journal_entry_id
       JOIN accounts a ON a.id = jl.account_id
       WHERE je.business_id = ? AND je.entry_date >= ?`
    )
    .get(bizId, monthStart) as { rev: number; exp: number };

  const activeEmployees = db
    .prepare(`SELECT id FROM employees WHERE business_id = ? AND status = 'active'`)
    .all(bizId) as Array<{ id: number }>;

  const todayAttendance = db
    .prepare(`SELECT employee_id, status FROM attendance_records WHERE business_id = ? AND attendance_date = ?`)
    .all(bizId, today) as Array<{ employee_id: number; status: string }>;

  const attMap = new Map(todayAttendance.map((r) => [r.employee_id, r.status]));
  let presentCount = 0;
  let lateCount = 0;
  let absentCount = 0;
  let pendingCount = 0;
  for (const emp of activeEmployees) {
    const st = attMap.get(emp.id) || 'pending';
    if (st === 'present' || st === 'on_duty') presentCount++;
    else if (st === 'late') lateCount++;
    else if (st === 'absent') absentCount++;
    else if (st === 'pending') pendingCount++;
  }

  // Live Alerts
  const alerts: Array<{ severity: 'warning' | 'danger' | 'info'; message: string }> = [];
  if (blockStock.hasMovements && blockStock.balance <= (biz.low_stock_block_threshold ?? 20)) {
    alerts.push({ severity: 'warning', message: `Low Block Ice stock: ${blockStock.balance} blocks remaining.` });
  }
  if (kgStock.hasMovements && kgStock.balance <= (biz.low_stock_kg_threshold ?? 200)) {
    alerts.push({ severity: 'warning', message: `Low Kg Ice stock: ${kgStock.balance} kg remaining.` });
  }
  if (totalPendingRent > 0) {
    alerts.push({ severity: 'info', message: `Pending customer cold-store rent: Rs. ${totalPendingRent.toFixed(2)}.` });
  }
  if (lateCount > 0 || absentCount > 0) {
    alerts.push({ severity: 'warning', message: `Today's attendance: ${lateCount} late, ${absentCount} absent.` });
  }
  if (biz.subscription_expiry) {
    const diffDays = Math.ceil((new Date(biz.subscription_expiry).getTime() - new Date(today).getTime()) / 86_400_000);
    if (diffDays <= 7) {
      alerts.push({ severity: 'danger', message: `Subscription expires on ${biz.subscription_expiry} (${diffDays} days left).` });
    }
  }

  const announcements = db
    .prepare(`SELECT id, title, message, severity, created_at FROM announcements WHERE active = 1 ORDER BY id DESC LIMIT 5`)
    .all();

  const recentAudit = db
    .prepare(
      `SELECT id, actor_username, action, entity_type, summary, created_at
       FROM audit_logs WHERE business_id = ? ORDER BY id DESC LIMIT 12`
    )
    .all(bizId);

  res.json({
    customerCount: customers.length,
    stock: { block: blockStock, kg: kgStock },
    pattis: pattiCounts,
    todayPattiMovements,
    monthlyRent: round2(monthlyRentRow.m_rent),
    pendingRent: totalPendingRent,
    dailySales: {
      total: round2(dailySalesRow.total_today),
      cash: round2(dailySalesRow.cash_today),
      credit: round2(dailySalesRow.credit_today),
    },
    monthlyProductionQty: round2(monthlyProdRow.prod_qty),
    dailyExpenses: round2(dailyExpRow.exp_today),
    monthlyNetProfit: round2(plRow.rev - plRow.exp),
    totalReceivables,
    totalPayables,
    cashbook: {
      receipts: round2(cashRow.receipts),
      payments: round2(cashRow.payments),
      netBalance: round2(cashRow.receipts - cashRow.payments),
    },
    attendanceToday: {
      date: today,
      totalActive: activeEmployees.length,
      present: presentCount,
      late: lateCount,
      absent: absentCount,
      pending: pendingCount,
    },
    alerts,
    announcements,
    recentAudit,
  });
});

apiRouter.get('/support-tickets', requireBusinessAdmin, (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const rows = db
    .prepare('SELECT * FROM support_tickets WHERE business_id = ? ORDER BY id DESC')
    .all(bizId);
  res.json({ tickets: rows });
});

apiRouter.post('/support-tickets', requireBusinessAdmin, (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const { subject, message } = req.body ?? {};
  const cleanSub = typeof subject === 'string' ? subject.trim() : '';
  const cleanMsg = typeof message === 'string' ? message.trim() : '';
  if (!cleanSub || !cleanMsg) {
    res.status(400).json({ error: 'Subject and message are required.' });
    return;
  }
  const ins = db
    .prepare(
      `INSERT INTO support_tickets (business_id, submitted_by, subject, message, status)
       VALUES (?, ?, ?, ?, 'open')`
    )
    .run(bizId, req.auth!.username, cleanSub, cleanMsg);
  res.status(201).json({ id: Number(ins.lastInsertRowid) });
});

// ==========================================
// CUSTOMERS, RECEIPTS & STATEMENTS
// ==========================================

apiRouter.get('/customers', requireBusinessAdmin, (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const rows = db.prepare('SELECT * FROM customers WHERE business_id = ? ORDER BY name ASC').all(bizId) as Array<{
    id: number;
    customer_code: string;
    name: string;
    phone: string;
    cnic: string;
    address: string;
    opening_balance: number;
    notes: string;
    created_at: string;
  }>;

  const enriched = rows.map((c) => {
    const bal = getCustomerBalances(bizId, c.id)!;
    return {
      ...c,
      customer_code: c.customer_code || `CUST-${String(c.id).padStart(3, '0')}`,
      ice_due: bal.iceDue,
      rent_due: bal.rentDue,
      total_due: bal.totalDue,
    };
  });
  res.json({ customers: enriched });
});

apiRouter.post(
  '/customers',
  requireBusinessAdmin,
  requirePermission('add'),
  (req: AuthenticatedRequest, res: Response) => {
    const bizId = req.auth!.businessId!;
    const { customer_code, name, phone, cnic, address, opening_balance, notes } = req.body ?? {};
    const cleanName = typeof name === 'string' ? name.trim() : '';
    const openBal = round2(Number(opening_balance ?? 0));

    if (!cleanName) {
      res.status(400).json({ error: 'Customer name is required.' });
      return;
    }
    if (!Number.isFinite(openBal) || openBal < 0) {
      res.status(400).json({ error: 'Opening balance must be 0 or greater.' });
      return;
    }

    const info = db
      .prepare(
        `INSERT INTO customers (business_id, customer_code, name, phone, cnic, address, opening_balance, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        bizId,
        typeof customer_code === 'string' ? customer_code.trim() : '',
        cleanName,
        typeof phone === 'string' ? phone.trim() : '',
        typeof cnic === 'string' ? cnic.trim() : '',
        typeof address === 'string' ? address.trim() : '',
        openBal,
        typeof notes === 'string' ? notes.trim() : ''
      );

    logAudit(bizId, req.auth!.username, 'CREATE', 'customer', Number(info.lastInsertRowid), `Added customer "${cleanName}"`);
    res.status(201).json({ id: Number(info.lastInsertRowid) });
  }
);

apiRouter.get('/customer-receipts', requireBusinessAdmin, (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const rows = db
    .prepare(
      `SELECT r.*, c.name AS customer_name
       FROM customer_receipts r
       JOIN customers c ON c.id = r.customer_id
       WHERE r.business_id = ?
       ORDER BY r.receipt_date DESC, r.id DESC`
    )
    .all(bizId);
  res.json({ receipts: rows });
});

apiRouter.post(
  '/customer-receipts',
  requireBusinessAdmin,
  requirePermission('add'),
  (req: AuthenticatedRequest, res: Response) => {
    const bizId = req.auth!.businessId!;
    const { customer_id, receipt_date, target, amount, method, notes } = req.body ?? {};
    const custId = Number(customer_id);
    const amt = round2(Number(amount));
    const cleanDate = typeof receipt_date === 'string' ? receipt_date.trim() : todayIsoDate();
    const cleanMethod = typeof method === 'string' && method.trim() ? method.trim() : 'Cash';
    const cleanNotes = typeof notes === 'string' ? notes.trim() : '';

    if (target !== 'ice' && target !== 'rent') {
      res.status(400).json({ error: 'Receipt target must be "ice" or "rent".' });
      return;
    }
    if (!isValidIsoDate(cleanDate) || !Number.isFinite(amt) || amt <= 0) {
      res.status(400).json({ error: 'Valid receipt date and positive amount required.' });
      return;
    }

    const bal = getCustomerBalances(bizId, custId);
    if (!bal) {
      res.status(404).json({ error: 'Customer not found.' });
      return;
    }

    try {
      const receiptId = runTransaction(() => {
        let allocationSummary = '';

        if (target === 'ice') {
          if (amt > bal.iceDue) {
            throw new Error(
              `OVERPAYMENT:Receipt amount (${amt.toFixed(2)}) exceeds outstanding ice invoice balance (${bal.iceDue.toFixed(2)}).`
            );
          }

          const openInvoices = db
            .prepare(
              `SELECT id, sale_date, paid_amount, balance_due
               FROM ice_sales
               WHERE business_id = ? AND customer_id = ? AND balance_due > 0
               ORDER BY sale_date ASC, id ASC`
            )
            .all(bizId, custId) as Array<{ id: number; sale_date: string; paid_amount: number; balance_due: number }>;

          let remaining = amt;
          const allocatedParts: string[] = [];

          for (const inv of openInvoices) {
            if (remaining <= 0) break;
            const apply = round2(Math.min(remaining, inv.balance_due));
            const newPaid = round2(inv.paid_amount + apply);
            const newDue = Math.max(0, round2(inv.balance_due - apply));
            db.prepare('UPDATE ice_sales SET paid_amount = ?, balance_due = ? WHERE id = ?').run(newPaid, newDue, inv.id);
            allocatedParts.push(`Inv #${inv.id}: ${apply.toFixed(2)}`);
            remaining = round2(remaining - apply);
          }
          allocationSummary = allocatedParts.join('; ');
        } else {
          if (amt > bal.rentDue) {
            throw new Error(
              `OVERPAYMENT:Receipt amount (${amt.toFixed(2)}) exceeds outstanding cold-storage rent balance (${bal.rentDue.toFixed(2)}).`
            );
          }
          allocationSummary = `Applied to cold-storage rent account`;
        }

        const recInfo = db
          .prepare(
            `INSERT INTO customer_receipts (business_id, customer_id, receipt_date, target, amount, method, allocation_summary, notes)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(bizId, custId, cleanDate, target, amt, cleanMethod, allocationSummary, cleanNotes);
        const id = Number(recInfo.lastInsertRowid);

        db.prepare(
          `INSERT INTO cashbook_entries (business_id, entry_date, entry_type, category, description, amount, reference_type, reference_id)
           VALUES (?, ?, 'receipt', ?, ?, ?, 'customer_receipt', ?)`
        ).run(
          bizId,
          cleanDate,
          target === 'ice' ? 'Customer Receipt (Ice)' : 'Customer Receipt (Rent)',
          `${bal.customer.name} · ${allocationSummary}`,
          amt,
          id
        );

        postBalancedJournal({
          businessId: bizId,
          entryDate: cleanDate,
          voucherType: 'auto',
          narration: `Customer receipt from ${bal.customer.name} (${target})`,
          referenceType: 'customer_receipt',
          referenceId: id,
          createdBy: req.auth!.username,
          lines: [
            { accountKey: cleanMethod.toLowerCase().includes('bank') ? 'bank' : 'cash', debit: amt, credit: 0 },
            { accountKey: 'ar', debit: 0, credit: amt },
          ],
        });

        logAudit(bizId, req.auth!.username, 'CREATE', 'customer_receipt', id, `Received ${amt.toFixed(2)} from ${bal.customer.name} for ${target}`);
        return id;
      });

      res.status(201).json({ id: receiptId });
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('OVERPAYMENT:')) {
        res.status(400).json({ error: err.message.replace('OVERPAYMENT:', '') });
        return;
      }
      throw err;
    }
  }
);

apiRouter.get('/customers/:id/statement', requireBusinessAdmin, (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const custId = Number(req.params.id);
  const bal = getCustomerBalances(bizId, custId);
  if (!bal) {
    res.status(404).json({ error: 'Customer not found.' });
    return;
  }

  interface StatementItem {
    date: string;
    sortOrder: number;
    type: string;
    reference: string;
    description: string;
    debit: number;
    credit: number;
  }

  const items: StatementItem[] = [];
  if (bal.openingBalance !== 0) {
    items.push({
      date: '0000-00-00',
      sortOrder: 0,
      type: 'Opening',
      reference: 'OPEN',
      description: 'Opening customer balance',
      debit: bal.openingBalance,
      credit: 0,
    });
  }

  const cashSaleRows = db
    .prepare(`SELECT reference_id, amount FROM cashbook_entries WHERE business_id = ? AND reference_type = 'ice_sale'`)
    .all(bizId) as Array<{ reference_id: number; amount: number }>;
  const paidAtSaleMap = new Map(cashSaleRows.map((r) => [r.reference_id, round2(r.amount)]));

  const sales = db
    .prepare(`SELECT id, sale_date, unit, quantity, rate_per_unit, discount_amount, total_amount FROM ice_sales WHERE business_id = ? AND customer_id = ?`)
    .all(bizId, custId) as Array<{ id: number; sale_date: string; unit: string; quantity: number; rate_per_unit: number; discount_amount: number; total_amount: number }>;

  for (const s of sales) {
    items.push({
      date: s.sale_date,
      sortOrder: 100 + s.id,
      type: 'Ice Sale',
      reference: `ICE-${s.id}`,
      description: `${s.quantity} ${s.unit}(s) @ ${s.rate_per_unit.toFixed(2)}${s.discount_amount > 0 ? ` (disc ${s.discount_amount.toFixed(2)})` : ''}`,
      debit: round2(s.total_amount),
      credit: 0,
    });
    const paidAtSale = paidAtSaleMap.get(s.id) ?? 0;
    if (paidAtSale > 0) {
      items.push({
        date: s.sale_date,
        sortOrder: 101 + s.id,
        type: 'Sale Cash',
        reference: `ICE-${s.id}`,
        description: `Cash paid at sale #${s.id}`,
        debit: 0,
        credit: paidAtSale,
      });
    }
  }

  const returns = db
    .prepare(`SELECT id, sale_id, return_date, quantity, refund_amount, reason FROM ice_sale_returns WHERE business_id = ? AND customer_id = ?`)
    .all(bizId, custId) as Array<{ id: number; sale_id: number; return_date: string; quantity: number; refund_amount: number; reason: string }>;

  for (const ret of returns) {
    items.push({
      date: ret.return_date,
      sortOrder: 150 + ret.id,
      type: 'Sale Return',
      reference: `RET-${ret.id}`,
      description: `Returned ${ret.quantity} on Inv #${ret.sale_id}${ret.reason ? ` · ${ret.reason}` : ''}`,
      debit: 0,
      credit: round2(ret.refund_amount),
    });
  }

  const rents = db
    .prepare(
      `SELECT r.id, r.period_start, r.period_end, r.rent_mode, r.occupied_days, r.amount, r.calculation_detail, p.patti_code
       FROM rent_entries r JOIN pattis p ON p.id = r.patti_id
       WHERE r.business_id = ? AND r.customer_id = ?`
    )
    .all(bizId, custId) as Array<{
    id: number;
    period_start: string;
    period_end: string;
    rent_mode: string;
    occupied_days: number;
    amount: number;
    calculation_detail: string;
    patti_code: string;
  }>;

  for (const r of rents) {
    items.push({
      date: r.period_end,
      sortOrder: 200 + r.id,
      type: 'Rent Charge',
      reference: `RENT-${r.id}`,
      description: `Patti ${r.patti_code} (${r.period_start} to ${r.period_end}) · ${r.calculation_detail || `${r.occupied_days}d`}`,
      debit: round2(r.amount),
      credit: 0,
    });
  }

  const rentReceipts = db
    .prepare(`SELECT id, receipt_date, amount, method, notes FROM rent_receipts WHERE business_id = ? AND customer_id = ?`)
    .all(bizId, custId) as Array<{ id: number; receipt_date: string; amount: number; method: string; notes: string }>;

  for (const rr of rentReceipts) {
    items.push({
      date: rr.receipt_date,
      sortOrder: 300 + rr.id,
      type: 'Rent Receipt',
      reference: `RREC-${rr.id}`,
      description: `Rent payment (${rr.method})${rr.notes ? ` · ${rr.notes}` : ''}`,
      debit: 0,
      credit: round2(rr.amount),
    });
  }

  const custReceipts = db
    .prepare(`SELECT id, receipt_date, target, amount, method, allocation_summary FROM customer_receipts WHERE business_id = ? AND customer_id = ?`)
    .all(bizId, custId) as Array<{ id: number; receipt_date: string; target: string; amount: number; method: string; allocation_summary: string }>;

  for (const cr of custReceipts) {
    items.push({
      date: cr.receipt_date,
      sortOrder: 400 + cr.id,
      type: `Customer Receipt (${cr.target === 'ice' ? 'Ice' : 'Rent'})`,
      reference: `CREC-${cr.id}`,
      description: `${cr.method} · ${cr.allocation_summary}`,
      debit: 0,
      credit: round2(cr.amount),
    });
  }

  items.sort((a, b) => (a.date !== b.date ? a.date.localeCompare(b.date) : a.sortOrder - b.sortOrder));

  let running = 0;
  const statement = items.map((item) => {
    running = round2(running + item.debit - item.credit);
    return {
      date: item.date === '0000-00-00' ? 'Opening' : item.date,
      type: item.type,
      reference: item.reference,
      description: item.description,
      debit: item.debit,
      credit: item.credit,
      runningBalance: running,
    };
  });

  res.json({
    customer: bal.customer,
    summary: {
      openingBalance: bal.openingBalance,
      iceDue: bal.iceDue,
      rentDue: bal.rentDue,
      closingBalance: bal.totalDue,
    },
    statement,
  });
});

// ==========================================
// COLD STORE: PATTIS, ASSIGNMENTS, MOVEMENTS & RENT
// ==========================================

apiRouter.get('/pattis', requireBusinessAdmin, (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const rows = db
    .prepare(
      `SELECT p.*,
              (SELECT sa.id FROM storage_assignments sa WHERE sa.patti_id = p.id AND sa.status = 'active' LIMIT 1) AS active_assignment_id,
              (SELECT c.name FROM storage_assignments sa JOIN customers c ON c.id = sa.customer_id WHERE sa.patti_id = p.id AND sa.status = 'active' LIMIT 1) AS occupant_name
       FROM pattis p WHERE p.business_id = ? ORDER BY p.patti_code ASC`
    )
    .all(bizId);
  res.json({ pattis: rows });
});

apiRouter.post('/pattis', requireBusinessAdmin, requirePermission('add'), (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const { patti_code, chamber, capacity_note } = req.body ?? {};
  const cleanCode = typeof patti_code === 'string' ? patti_code.trim() : '';
  if (!cleanCode) {
    res.status(400).json({ error: 'Patti code is required.' });
    return;
  }
  try {
    const info = db
      .prepare(`INSERT INTO pattis (business_id, patti_code, chamber, capacity_note) VALUES (?, ?, ?, ?)`)
      .run(bizId, cleanCode, typeof chamber === 'string' ? chamber.trim() : '', typeof capacity_note === 'string' ? capacity_note.trim() : '');
    logAudit(bizId, req.auth!.username, 'CREATE', 'patti', Number(info.lastInsertRowid), `Created patti ${cleanCode}`);
    res.status(201).json({ id: Number(info.lastInsertRowid) });
  } catch {
    res.status(409).json({ error: `Patti code "${cleanCode}" already exists.` });
  }
});

apiRouter.get('/assignments', requireBusinessAdmin, (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const rows = db
    .prepare(
      `SELECT sa.*, p.patti_code, p.chamber, c.name AS customer_name
       FROM storage_assignments sa
       JOIN pattis p ON p.id = sa.patti_id
       JOIN customers c ON c.id = sa.customer_id
       WHERE sa.business_id = ?
       ORDER BY sa.status ASC, sa.start_date DESC, sa.id DESC`
    )
    .all(bizId);
  res.json({ assignments: rows });
});

apiRouter.post('/assignments', requireBusinessAdmin, requirePermission('add'), (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const {
    patti_id,
    customer_id,
    commodity,
    quantity_note,
    location_note,
    initial_patti_qty,
    rent_mode,
    rate_per_patti,
    grace_days,
    start_date,
    end_date,
  } = req.body ?? {};

  const pattiId = Number(patti_id);
  const custId = Number(customer_id);
  const rate = round2(Number(rate_per_patti));
  const pattiQty = Math.max(1, Math.round(Number(initial_patti_qty ?? 1)));
  const grace = Math.max(0, Math.round(Number(grace_days ?? 0)));
  const cleanStart = typeof start_date === 'string' ? start_date.trim() : '';
  const cleanEnd = typeof end_date === 'string' && end_date.trim() ? end_date.trim() : null;

  if (rent_mode !== 'daily' && rent_mode !== 'monthly') {
    res.status(400).json({ error: 'Rent mode must be "daily" or "monthly".' });
    return;
  }
  if (!Number.isFinite(rate) || rate <= 0) {
    res.status(400).json({ error: 'Rate per patti must be greater than zero.' });
    return;
  }
  if (!isValidIsoDate(cleanStart)) {
    res.status(400).json({ error: 'Valid start_date (YYYY-MM-DD) is required.' });
    return;
  }
  if (cleanEnd && (!isValidIsoDate(cleanEnd) || cleanEnd < cleanStart)) {
    res.status(400).json({ error: 'end_date must be on or after start_date.' });
    return;
  }

  const patti = db.prepare('SELECT id, patti_code FROM pattis WHERE id = ? AND business_id = ?').get(pattiId, bizId) as
    | { id: number; patti_code: string }
    | undefined;
  const cust = db.prepare('SELECT id, name FROM customers WHERE id = ? AND business_id = ?').get(custId, bizId) as
    | { id: number; name: string }
    | undefined;
  if (!patti || !cust) {
    res.status(404).json({ error: 'Patti or customer not found.' });
    return;
  }

  const existingAssignments = db
    .prepare(`SELECT id, start_date, end_date FROM storage_assignments WHERE business_id = ? AND patti_id = ?`)
    .all(bizId, pattiId) as Array<{ id: number; start_date: string; end_date: string | null }>;

  for (const ex of existingAssignments) {
    if (rangesOverlap(cleanStart, cleanEnd, ex.start_date, ex.end_date)) {
      res.status(400).json({
        error: `Patti ${patti.patti_code} already has an overlapping assignment (${ex.start_date} to ${ex.end_date || 'ongoing'}).`,
      });
      return;
    }
  }

  const status = cleanEnd && cleanEnd < todayIsoDate() ? 'closed' : 'active';
  const id = runTransaction(() => {
    const info = db
      .prepare(
        `INSERT INTO storage_assignments
         (business_id, patti_id, customer_id, commodity, quantity_note, location_note, initial_patti_qty, remaining_patti_qty, rent_mode, rate_per_patti, grace_days, start_date, end_date, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        bizId,
        pattiId,
        custId,
        typeof commodity === 'string' ? commodity.trim() : '',
        typeof quantity_note === 'string' ? quantity_note.trim() : '',
        typeof location_note === 'string' ? location_note.trim() : '',
        pattiQty,
        pattiQty,
        rent_mode,
        rate,
        grace,
        cleanStart,
        cleanEnd,
        status
      );
    const assignId = Number(info.lastInsertRowid);

    db.prepare(
      `INSERT INTO patti_movements (business_id, assignment_id, patti_id, customer_id, movement_date, movement_type, patti_qty, challan_no, notes)
       VALUES (?, ?, ?, ?, ?, 'receive', ?, ?, ?)`
    ).run(bizId, assignId, pattiId, custId, cleanStart, pattiQty, `RCV-${assignId}`, `Initial patti receiving (${commodity || 'Goods'})`);

    logAudit(bizId, req.auth!.username, 'CREATE', 'assignment', assignId, `Assigned Patti ${patti.patti_code} (${pattiQty} qty) to ${cust.name}`);
    return assignId;
  });

  res.status(201).json({ id });
});

apiRouter.post('/assignments/:id/close', requireBusinessAdmin, requirePermission('edit'), (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const assignmentId = Number(req.params.id);
  const { end_date } = req.body ?? {};
  const cleanEnd = typeof end_date === 'string' && end_date.trim() ? end_date.trim() : todayIsoDate();

  if (!isValidIsoDate(cleanEnd)) {
    res.status(400).json({ error: 'Valid end_date (YYYY-MM-DD) is required.' });
    return;
  }

  const assignment = db
    .prepare('SELECT * FROM storage_assignments WHERE id = ? AND business_id = ?')
    .get(assignmentId, bizId) as { id: number; start_date: string } | undefined;
  if (!assignment) {
    res.status(404).json({ error: 'Assignment not found.' });
    return;
  }
  if (cleanEnd < assignment.start_date) {
    res.status(400).json({ error: 'Closing date cannot be earlier than assignment start date.' });
    return;
  }

  db.prepare(`UPDATE storage_assignments SET end_date = ?, status = 'closed' WHERE id = ?`).run(cleanEnd, assignmentId);
  logAudit(bizId, req.auth!.username, 'UPDATE', 'assignment', assignmentId, `Closed assignment #${assignmentId} on ${cleanEnd}`);
  res.json({ ok: true });
});

apiRouter.get('/patti-movements', requireBusinessAdmin, (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const rows = db
    .prepare(
      `SELECT pm.*, p.patti_code, p.chamber, c.name AS customer_name, sa.commodity
       FROM patti_movements pm
       JOIN pattis p ON p.id = pm.patti_id
       JOIN customers c ON c.id = pm.customer_id
       JOIN storage_assignments sa ON sa.id = pm.assignment_id
       WHERE pm.business_id = ?
       ORDER BY pm.movement_date DESC, pm.id DESC`
    )
    .all(bizId);
  res.json({ movements: rows });
});

apiRouter.post('/patti-movements', requireBusinessAdmin, requirePermission('add'), (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const { assignment_id, movement_date, movement_type, patti_qty, weight_kg, challan_no, vehicle_no, notes } = req.body ?? {};
  const assignId = Number(assignment_id);
  const qty = Math.round(Number(patti_qty));
  const cleanDate = typeof movement_date === 'string' ? movement_date.trim() : todayIsoDate();

  if (!['receive', 'deliver', 'damage', 'missing'].includes(movement_type)) {
    res.status(400).json({ error: 'movement_type must be receive, deliver, damage, or missing.' });
    return;
  }
  if (!isValidIsoDate(cleanDate) || !Number.isFinite(qty) || qty <= 0) {
    res.status(400).json({ error: 'Valid movement_date and positive patti_qty required.' });
    return;
  }

  const sa = db
    .prepare('SELECT * FROM storage_assignments WHERE id = ? AND business_id = ?')
    .get(assignId, bizId) as { id: number; patti_id: number; customer_id: number; remaining_patti_qty: number } | undefined;
  if (!sa) {
    res.status(404).json({ error: 'Storage assignment not found.' });
    return;
  }

  if (movement_type !== 'receive' && qty > sa.remaining_patti_qty) {
    res.status(400).json({ error: `Requested quantity (${qty}) exceeds remaining balance (${sa.remaining_patti_qty}).` });
    return;
  }

  const nextRem = movement_type === 'receive' ? sa.remaining_patti_qty + qty : sa.remaining_patti_qty - qty;
  const id = runTransaction(() => {
    const ins = db
      .prepare(
        `INSERT INTO patti_movements
         (business_id, assignment_id, patti_id, customer_id, movement_date, movement_type, patti_qty, weight_kg, challan_no, vehicle_no, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        bizId,
        assignId,
        sa.patti_id,
        sa.customer_id,
        cleanDate,
        movement_type,
        qty,
        round2(Number(weight_kg ?? 0)),
        typeof challan_no === 'string' && challan_no.trim() ? challan_no.trim() : `${movement_type.toUpperCase()}-${Date.now().toString().slice(-5)}`,
        typeof vehicle_no === 'string' ? vehicle_no.trim() : '',
        typeof notes === 'string' ? notes.trim() : ''
      );
    db.prepare(`UPDATE storage_assignments SET remaining_patti_qty = ? WHERE id = ?`).run(nextRem, assignId);
    logAudit(bizId, req.auth!.username, 'CREATE', 'patti_movement', Number(ins.lastInsertRowid), `Patti ${movement_type} qty=${qty} (rem=${nextRem})`);
    return Number(ins.lastInsertRowid);
  });

  res.status(201).json({ id, remaining_patti_qty: nextRem });
});

apiRouter.get('/rent/entries', requireBusinessAdmin, (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const rows = db
    .prepare(
      `SELECT re.*, c.name AS customer_name, p.patti_code
       FROM rent_entries re
       JOIN customers c ON c.id = re.customer_id
       JOIN pattis p ON p.id = re.patti_id
       WHERE re.business_id = ?
       ORDER BY re.period_end DESC, re.id DESC`
    )
    .all(bizId);
  res.json({ entries: rows });
});

apiRouter.post('/rent/generate', requireBusinessAdmin, requirePermission('add'), (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const { assignment_id, period_start, period_end } = req.body ?? {};
  const cleanStart = typeof period_start === 'string' ? period_start.trim() : '';
  const cleanEnd = typeof period_end === 'string' ? period_end.trim() : '';

  if (!isValidIsoDate(cleanStart) || !isValidIsoDate(cleanEnd) || cleanEnd < cleanStart) {
    res.status(400).json({ error: 'Valid period_start and period_end (end >= start) are required.' });
    return;
  }

  const assignments = assignment_id
    ? (db
        .prepare('SELECT * FROM storage_assignments WHERE id = ? AND business_id = ?')
        .all(Number(assignment_id), bizId) as Array<{
        id: number;
        patti_id: number;
        customer_id: number;
        rent_mode: 'daily' | 'monthly';
        rate_per_patti: number;
        grace_days: number;
        start_date: string;
        end_date: string | null;
      }>)
    : (db
        .prepare('SELECT * FROM storage_assignments WHERE business_id = ?')
        .all(bizId) as Array<{
        id: number;
        patti_id: number;
        customer_id: number;
        rent_mode: 'daily' | 'monthly';
        rate_per_patti: number;
        grace_days: number;
        start_date: string;
        end_date: string | null;
      }>);

  if (assignment_id && assignments.length === 0) {
    res.status(404).json({ error: 'Assignment not found.' });
    return;
  }

  const result = runTransaction(() => {
    let createdCount = 0;
    let skippedDuplicates = 0;
    let totalAmount = 0;

    const checkDup = db.prepare(
      `SELECT id FROM rent_entries WHERE assignment_id = ? AND period_start = ? AND period_end = ?`
    );
    const insertEntry = db.prepare(
      `INSERT INTO rent_entries
       (business_id, assignment_id, customer_id, patti_id, rent_mode, period_start, period_end, occupied_days, rate_applied, amount, calculation_detail)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    for (const a of assignments) {
      const billableStart = a.grace_days > 0 ? addDaysIso(a.start_date, a.grace_days) : a.start_date;
      const effectiveStart = billableStart > cleanStart ? billableStart : cleanStart;
      const aEnd = a.end_date || cleanEnd;
      const effectiveEnd = aEnd < cleanEnd ? aEnd : cleanEnd;

      if (effectiveStart > effectiveEnd) continue;

      if (a.rent_mode === 'daily') {
        const days = enumerateDatesInclusive(effectiveStart, effectiveEnd);
        for (const day of days) {
          const dup = checkDup.get(a.id, day, day);
          if (dup) {
            skippedDuplicates++;
            continue;
          }
          const amt = round2(a.rate_per_patti);
          const detail = `1 day × Rs. ${a.rate_per_patti.toFixed(2)} = Rs. ${amt.toFixed(2)}`;
          const ins = insertEntry.run(bizId, a.id, a.customer_id, a.patti_id, 'daily', day, day, 1, a.rate_per_patti, amt, detail);
          postBalancedJournal({
            businessId: bizId,
            entryDate: day,
            voucherType: 'auto',
            narration: `Daily rent accrued (${detail})`,
            referenceType: 'rent_entry',
            referenceId: Number(ins.lastInsertRowid),
            createdBy: req.auth!.username,
            lines: [
              { accountKey: 'ar', debit: amt, credit: 0 },
              { accountKey: 'rent_revenue', debit: 0, credit: amt },
            ],
          });
          createdCount++;
          totalAmount = round2(totalAmount + amt);
        }
      } else {
        const slices = computeMonthlySlices(effectiveStart, effectiveEnd, a.rate_per_patti);
        for (const slice of slices) {
          const dup = checkDup.get(a.id, slice.periodStart, slice.periodEnd);
          if (dup) {
            skippedDuplicates++;
            continue;
          }
          const ins = insertEntry.run(
            bizId,
            a.id,
            a.customer_id,
            a.patti_id,
            'monthly',
            slice.periodStart,
            slice.periodEnd,
            slice.occupiedDays,
            a.rate_per_patti,
            slice.amount,
            slice.detail
          );
          postBalancedJournal({
            businessId: bizId,
            entryDate: slice.periodEnd,
            voucherType: 'auto',
            narration: `Monthly rent accrued (${slice.detail})`,
            referenceType: 'rent_entry',
            referenceId: Number(ins.lastInsertRowid),
            createdBy: req.auth!.username,
            lines: [
              { accountKey: 'ar', debit: slice.amount, credit: 0 },
              { accountKey: 'rent_revenue', debit: 0, credit: slice.amount },
            ],
          });
          createdCount++;
          totalAmount = round2(totalAmount + slice.amount);
        }
      }
    }

    if (createdCount > 0) {
      logAudit(bizId, req.auth!.username, 'CREATE', 'rent_generation', null, `Generated ${createdCount} rent entries (${cleanStart} to ${cleanEnd}) totaling ${totalAmount.toFixed(2)}`);
    }

    return { createdCount, skippedDuplicates, totalAmount };
  });

  res.status(201).json(result);
});

apiRouter.get('/rent/receipts', requireBusinessAdmin, (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const rows = db
    .prepare(
      `SELECT rr.*, c.name AS customer_name
       FROM rent_receipts rr
       JOIN customers c ON c.id = rr.customer_id
       WHERE rr.business_id = ?
       ORDER BY rr.receipt_date DESC, rr.id DESC`
    )
    .all(bizId);
  res.json({ receipts: rows });
});

apiRouter.post('/rent/receipts', requireBusinessAdmin, requirePermission('add'), (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const { customer_id, receipt_date, amount, method, notes } = req.body ?? {};
  const custId = Number(customer_id);
  const amt = round2(Number(amount));
  const cleanDate = typeof receipt_date === 'string' ? receipt_date.trim() : todayIsoDate();
  const cleanMethod = typeof method === 'string' && method.trim() ? method.trim() : 'Cash';
  const cleanNotes = typeof notes === 'string' ? notes.trim() : '';

  if (!isValidIsoDate(cleanDate) || !Number.isFinite(amt) || amt <= 0) {
    res.status(400).json({ error: 'Valid receipt_date and positive amount required.' });
    return;
  }

  const bal = getCustomerBalances(bizId, custId);
  if (!bal) {
    res.status(404).json({ error: 'Customer not found.' });
    return;
  }
  if (amt > bal.rentDue) {
    res.status(400).json({
      error: `Rent receipt (${amt.toFixed(2)}) exceeds customer's unpaid rent balance (${bal.rentDue.toFixed(2)}).`,
    });
    return;
  }

  const id = runTransaction(() => {
    const recInfo = db
      .prepare(`INSERT INTO rent_receipts (business_id, customer_id, receipt_date, amount, method, notes) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(bizId, custId, cleanDate, amt, cleanMethod, cleanNotes);
    const recId = Number(recInfo.lastInsertRowid);

    db.prepare(
      `INSERT INTO cashbook_entries (business_id, entry_date, entry_type, category, description, amount, reference_type, reference_id)
       VALUES (?, ?, 'receipt', 'Cold Store Rent Receipt', ?, ?, 'rent_receipt', ?)`
    ).run(bizId, cleanDate, `Rent receipt from ${bal.customer.name}`, amt, recId);

    postBalancedJournal({
      businessId: bizId,
      entryDate: cleanDate,
      voucherType: 'auto',
      narration: `Rent receipt from ${bal.customer.name}`,
      referenceType: 'rent_receipt',
      referenceId: recId,
      createdBy: req.auth!.username,
      lines: [
        { accountKey: cleanMethod.toLowerCase().includes('bank') ? 'bank' : 'cash', debit: amt, credit: 0 },
        { accountKey: 'ar', debit: 0, credit: amt },
      ],
    });

    logAudit(bizId, req.auth!.username, 'CREATE', 'rent_receipt', recId, `Received rent ${amt.toFixed(2)} from ${bal.customer.name}`);
    return recId;
  });

  res.status(201).json({ id });
});

// ==========================================
// ICE FACTORY: PRODUCTION, STOCK & SALES + RETURNS
// ==========================================

apiRouter.get('/production', requireBusinessAdmin, (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const rows = db
    .prepare(`SELECT * FROM ice_production_batches WHERE business_id = ? ORDER BY production_date DESC, id DESC`)
    .all(bizId);
  res.json({ batches: rows });
});

apiRouter.post('/production', requireBusinessAdmin, requirePermission('add'), (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const {
    production_date,
    shift,
    batch_no,
    unit,
    produced_qty,
    wastage_qty,
    damaged_qty,
    weight_kg,
    raw_material_note,
    utility_cost,
    notes,
  } = req.body ?? {};
  const cleanDate = typeof production_date === 'string' ? production_date.trim() : todayIsoDate();
  const cleanBatch = typeof batch_no === 'string' ? batch_no.trim() : '';
  const produced = round2(Number(produced_qty));
  const wastage = round2(Number(wastage_qty ?? 0));
  const damaged = round2(Number(damaged_qty ?? 0));
  const utilCost = round2(Number(utility_cost ?? 0));

  if (!isValidIsoDate(cleanDate) || !cleanBatch) {
    res.status(400).json({ error: 'Valid production_date and batch_no required.' });
    return;
  }
  if (unit !== 'block' && unit !== 'kg') {
    res.status(400).json({ error: 'Unit must be "block" or "kg".' });
    return;
  }
  if (!Number.isFinite(produced) || produced <= 0 || wastage < 0 || damaged < 0 || wastage + damaged > produced) {
    res.status(400).json({ error: 'Produced qty must be > 0 and wastage + damaged cannot exceed produced qty.' });
    return;
  }

  const goodQty = round2(produced - wastage - damaged);

  const id = runTransaction(() => {
    const info = db
      .prepare(
        `INSERT INTO ice_production_batches
         (business_id, production_date, shift, batch_no, unit, produced_qty, wastage_qty, damaged_qty, good_qty, weight_kg, raw_material_note, utility_cost, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        bizId,
        cleanDate,
        typeof shift === 'string' && shift.trim() ? shift.trim() : 'Day',
        cleanBatch,
        unit,
        produced,
        wastage,
        damaged,
        goodQty,
        round2(Number(weight_kg ?? 0)),
        typeof raw_material_note === 'string' ? raw_material_note.trim() : '',
        utilCost,
        typeof notes === 'string' ? notes.trim() : ''
      );
    const batchId = Number(info.lastInsertRowid);

    if (goodQty > 0) {
      db.prepare(
        `INSERT INTO stock_movements (business_id, movement_date, unit, movement_type, qty_delta, reference_id, notes)
         VALUES (?, ?, ?, 'production', ?, ?, ?)`
      ).run(bizId, cleanDate, unit, goodQty, batchId, `Batch ${cleanBatch} (waste ${wastage}, dmg ${damaged})`);
    }

    logAudit(bizId, req.auth!.username, 'CREATE', 'production_batch', batchId, `Logged batch ${cleanBatch}: ${goodQty} ${unit} good`);
    return batchId;
  });

  res.status(201).json({ id, good_qty: goodQty });
});

apiRouter.get('/stock/summary', requireBusinessAdmin, (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const block = getUnitStock(bizId, 'block');
  const kg = getUnitStock(bizId, 'kg');
  const movements = db
    .prepare(`SELECT * FROM stock_movements WHERE business_id = ? ORDER BY movement_date DESC, id DESC LIMIT 120`)
    .all(bizId);
  res.json({ block, kg, movements });
});

apiRouter.post('/stock/adjust', requireBusinessAdmin, requirePermission('add'), (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const { movement_date, unit, qty_delta, movement_type, notes } = req.body ?? {};
  const cleanDate = typeof movement_date === 'string' ? movement_date.trim() : todayIsoDate();
  const delta = round2(Number(qty_delta));
  const mType = movement_type === 'damage' ? 'damage' : 'adjustment';

  if (!isValidIsoDate(cleanDate) || (unit !== 'block' && unit !== 'kg') || !Number.isFinite(delta) || delta === 0) {
    res.status(400).json({ error: 'Valid date, unit (block/kg), and non-zero qty_delta required.' });
    return;
  }

  const effectiveDelta = mType === 'damage' && delta > 0 ? -delta : delta;
  const current = getUnitStock(bizId, unit);
  if (round2(current.balance + effectiveDelta) < 0) {
    res.status(400).json({ error: `Adjustment would result in negative ${unit} stock (current: ${current.balance}).` });
    return;
  }

  const info = db
    .prepare(
      `INSERT INTO stock_movements (business_id, movement_date, unit, movement_type, qty_delta, reference_id, notes)
       VALUES (?, ?, ?, ?, ?, NULL, ?)`
    )
    .run(bizId, cleanDate, unit, mType, effectiveDelta, typeof notes === 'string' ? notes.trim() : 'Stock adjustment');

  logAudit(bizId, req.auth!.username, 'CREATE', 'stock_adjustment', Number(info.lastInsertRowid), `${mType} ${unit} by ${effectiveDelta}`);
  res.status(201).json({ id: Number(info.lastInsertRowid) });
});

apiRouter.get('/sales', requireBusinessAdmin, (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const rows = db
    .prepare(
      `SELECT s.*, COALESCE(c.name, 'Walk-in Cash Customer') AS customer_name
       FROM ice_sales s
       LEFT JOIN customers c ON c.id = s.customer_id
       WHERE s.business_id = ?
       ORDER BY s.sale_date DESC, s.id DESC`
    )
    .all(bizId);
  res.json({ sales: rows });
});

apiRouter.post('/sales', requireBusinessAdmin, requirePermission('add'), (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const {
    customer_id,
    sale_date,
    unit,
    price_tier,
    quantity,
    rate_per_unit,
    discount_amount,
    paid_amount,
    payment_method,
    notes,
  } = req.body ?? {};
  const cleanDate = typeof sale_date === 'string' ? sale_date.trim() : todayIsoDate();
  const qty = round2(Number(quantity));
  const rate = round2(Number(rate_per_unit));
  const discount = Math.max(0, round2(Number(discount_amount ?? 0)));
  const gross = round2(qty * rate);
  const totalAmount = Math.max(0, round2(gross - discount));
  const paidAmt = round2(Number(paid_amount ?? 0));
  const custId = customer_id ? Number(customer_id) : null;
  const pMethod = typeof payment_method === 'string' && payment_method.trim() ? payment_method.trim() : 'Cash';
  const tier = price_tier === 'wholesale' ? 'wholesale' : 'retail';

  if (!isValidIsoDate(cleanDate) || (unit !== 'block' && unit !== 'kg')) {
    res.status(400).json({ error: 'Valid sale_date and unit (block/kg) required.' });
    return;
  }
  if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(rate) || rate <= 0) {
    res.status(400).json({ error: 'Quantity and rate must be greater than zero.' });
    return;
  }
  if (discount > gross || !Number.isFinite(paidAmt) || paidAmt < 0 || paidAmt > totalAmount) {
    res.status(400).json({ error: 'Invalid discount or paid_amount.' });
    return;
  }

  const balanceDue = Math.max(0, round2(totalAmount - paidAmt));
  if (balanceDue > 0 && !custId) {
    res.status(400).json({ error: 'Select a customer for credit sales (balance due > 0).' });
    return;
  }

  let customerName = 'Walk-in Cash Customer';
  if (custId) {
    const cust = db.prepare('SELECT id, name FROM customers WHERE id = ? AND business_id = ?').get(custId, bizId) as
      | { id: number; name: string }
      | undefined;
    if (!cust) {
      res.status(404).json({ error: 'Customer not found.' });
      return;
    }
    customerName = cust.name;
  }

  try {
    const saleId = runTransaction(() => {
      const stock = getUnitStock(bizId, unit);
      if (stock.hasMovements && stock.balance < qty) {
        throw new Error(`STOCK:Insufficient tracked ${unit} stock. Available: ${stock.balance}, Requested: ${qty}.`);
      }

      const saleInfo = db
        .prepare(
          `INSERT INTO ice_sales
           (business_id, customer_id, sale_date, unit, price_tier, quantity, rate_per_unit, discount_amount, total_amount, paid_amount, balance_due, payment_method, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          bizId,
          custId,
          cleanDate,
          unit,
          tier,
          qty,
          rate,
          discount,
          totalAmount,
          paidAmt,
          balanceDue,
          pMethod,
          typeof notes === 'string' ? notes.trim() : ''
        );
      const id = Number(saleInfo.lastInsertRowid);

      if (stock.hasMovements) {
        db.prepare(
          `INSERT INTO stock_movements (business_id, movement_date, unit, movement_type, qty_delta, reference_id, notes)
           VALUES (?, ?, ?, 'sale', ?, ?, ?)`
        ).run(bizId, cleanDate, unit, -qty, id, `Ice Sale #${id} (${customerName})`);
      }

      if (paidAmt > 0) {
        db.prepare(
          `INSERT INTO cashbook_entries
           (business_id, entry_date, entry_type, category, description, amount, reference_type, reference_id)
           VALUES (?, ?, 'receipt', 'Ice Sale Cash', ?, ?, 'ice_sale', ?)`
        ).run(bizId, cleanDate, `Ice Sale #${id} · ${customerName}`, paidAmt, id);
      }

      if (totalAmount > 0) {
        const cashKey = pMethod.toLowerCase().includes('bank') ? 'bank' : 'cash';
        postBalancedJournal({
          businessId: bizId,
          entryDate: cleanDate,
          voucherType: 'auto',
          narration: `Ice sale #${id} to ${customerName} (${qty} ${unit})`,
          referenceType: 'ice_sale',
          referenceId: id,
          createdBy: req.auth!.username,
          lines: [
            ...(paidAmt > 0 ? [{ accountKey: cashKey, debit: paidAmt, credit: 0 }] : []),
            ...(balanceDue > 0 ? [{ accountKey: 'ar', debit: balanceDue, credit: 0 }] : []),
            { accountKey: 'ice_revenue', debit: 0, credit: totalAmount },
          ],
        });
      }

      logAudit(bizId, req.auth!.username, 'CREATE', 'ice_sale', id, `Sold ${qty} ${unit} to ${customerName} (${totalAmount.toFixed(2)})`);
      return id;
    });

    res.status(201).json({ id: saleId, total_amount: totalAmount, balance_due: balanceDue });
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('STOCK:')) {
      res.status(400).json({ error: err.message.replace('STOCK:', '') });
      return;
    }
    throw err;
  }
});

apiRouter.post('/sales/:id/return', requireBusinessAdmin, requirePermission('add'), (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const saleId = Number(req.params.id);
  const { return_date, quantity, reason } = req.body ?? {};
  const cleanDate = typeof return_date === 'string' ? return_date.trim() : todayIsoDate();
  const qty = round2(Number(quantity));

  const sale = db
    .prepare('SELECT * FROM ice_sales WHERE id = ? AND business_id = ?')
    .get(saleId, bizId) as
    | {
        id: number;
        customer_id: number | null;
        unit: 'block' | 'kg';
        quantity: number;
        returned_qty: number;
        total_amount: number;
        balance_due: number;
        paid_amount: number;
      }
    | undefined;

  if (!sale) {
    res.status(404).json({ error: 'Sale invoice not found.' });
    return;
  }
  const returnableQty = round2(sale.quantity - (sale.returned_qty || 0));
  if (!isValidIsoDate(cleanDate) || !Number.isFinite(qty) || qty <= 0 || qty > returnableQty) {
    res.status(400).json({ error: `Return quantity must be > 0 and <= ${returnableQty}.` });
    return;
  }

  const unitEffectiveRate = sale.total_amount / sale.quantity;
  const refundTotal = round2(unitEffectiveRate * qty);
  const dueReduction = round2(Math.min(refundTotal, sale.balance_due));
  const cashRefund = round2(refundTotal - dueReduction);

  const retId = runTransaction(() => {
    const ins = db
      .prepare(
        `INSERT INTO ice_sale_returns (business_id, sale_id, customer_id, return_date, quantity, refund_amount, reason)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(bizId, saleId, sale.customer_id, cleanDate, qty, refundTotal, typeof reason === 'string' ? reason.trim() : '');
    const id = Number(ins.lastInsertRowid);

    db.prepare(
      `UPDATE ice_sales
       SET returned_qty = returned_qty + ?, returned_amount = returned_amount + ?, balance_due = MAX(0, balance_due - ?)
       WHERE id = ?`
    ).run(qty, refundTotal, dueReduction, saleId);

    const stock = getUnitStock(bizId, sale.unit);
    if (stock.hasMovements) {
      db.prepare(
        `INSERT INTO stock_movements (business_id, movement_date, unit, movement_type, qty_delta, reference_id, notes)
         VALUES (?, ?, ?, 'sale_return', ?, ?, ?)`
      ).run(bizId, cleanDate, sale.unit, qty, id, `Sale Return on Inv #${saleId}`);
    }

    if (cashRefund > 0) {
      db.prepare(
        `INSERT INTO cashbook_entries (business_id, entry_date, entry_type, category, description, amount, reference_type, reference_id)
         VALUES (?, ?, 'payment', 'Ice Sale Return Refund', ?, ?, 'sale_return', ?)`
      ).run(bizId, cleanDate, `Cash refund for Inv #${saleId}`, cashRefund, id);
    }

    postBalancedJournal({
      businessId: bizId,
      entryDate: cleanDate,
      voucherType: 'auto',
      narration: `Ice sale return on Inv #${saleId}`,
      referenceType: 'sale_return',
      referenceId: id,
      createdBy: req.auth!.username,
      lines: [
        { accountKey: 'sales_returns', debit: refundTotal, credit: 0 },
        ...(dueReduction > 0 ? [{ accountKey: 'ar', debit: 0, credit: dueReduction }] : []),
        ...(cashRefund > 0 ? [{ accountKey: 'cash', debit: 0, credit: cashRefund }] : []),
      ],
    });

    logAudit(bizId, req.auth!.username, 'CREATE', 'sale_return', id, `Returned ${qty} ${sale.unit} on Inv #${saleId}`);
    return id;
  });

  res.status(201).json({ id: retId, refund_amount: refundTotal });
});

// ==========================================
// SUPPLIERS, PURCHASES, RETURNS & SETTLEMENTS
// ==========================================

apiRouter.get('/suppliers', requireBusinessAdmin, (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const rows = db.prepare('SELECT * FROM suppliers WHERE business_id = ? ORDER BY name ASC').all(bizId) as Array<{
    id: number;
    name: string;
    phone: string;
    address: string;
    category: string;
    opening_payable: number;
    created_at: string;
  }>;

  const enriched = rows.map((s) => {
    const pay = getSupplierPayable(bizId, s.id)!;
    return { ...s, total_purchases: pay.totalPurchases, current_payable: pay.currentPayable };
  });
  res.json({ suppliers: enriched });
});

apiRouter.post('/suppliers', requireBusinessAdmin, requirePermission('add'), (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const { name, phone, address, category, opening_payable } = req.body ?? {};
  const cleanName = typeof name === 'string' ? name.trim() : '';
  const openPay = round2(Number(opening_payable ?? 0));
  if (!cleanName || !Number.isFinite(openPay) || openPay < 0) {
    res.status(400).json({ error: 'Supplier name and non-negative opening_payable required.' });
    return;
  }

  const info = db
    .prepare(`INSERT INTO suppliers (business_id, name, phone, address, category, opening_payable) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(
      bizId,
      cleanName,
      typeof phone === 'string' ? phone.trim() : '',
      typeof address === 'string' ? address.trim() : '',
      typeof category === 'string' ? category.trim() : '',
      openPay
    );
  logAudit(bizId, req.auth!.username, 'CREATE', 'supplier', Number(info.lastInsertRowid), `Added supplier "${cleanName}"`);
  res.status(201).json({ id: Number(info.lastInsertRowid) });
});

apiRouter.get('/purchases', requireBusinessAdmin, (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const rows = db
    .prepare(
      `SELECT p.*, s.name AS supplier_name
       FROM supplier_purchases p
       JOIN suppliers s ON s.id = p.supplier_id
       WHERE p.business_id = ?
       ORDER BY p.purchase_date DESC, p.id DESC`
    )
    .all(bizId);
  res.json({ purchases: rows });
});

apiRouter.post('/purchases', requireBusinessAdmin, requirePermission('add'), (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const { supplier_id, purchase_date, invoice_no, description, total_amount, paid_amount } = req.body ?? {};
  const supId = Number(supplier_id);
  const cleanDate = typeof purchase_date === 'string' ? purchase_date.trim() : todayIsoDate();
  const cleanDesc = typeof description === 'string' ? description.trim() : '';
  const total = round2(Number(total_amount));
  const paid = round2(Number(paid_amount ?? 0));

  if (!isValidIsoDate(cleanDate) || !cleanDesc || !Number.isFinite(total) || total <= 0 || paid < 0 || paid > total) {
    res.status(400).json({ error: 'Valid date, description, total_amount > 0, and paid_amount <= total required.' });
    return;
  }

  const sup = db.prepare('SELECT id, name FROM suppliers WHERE id = ? AND business_id = ?').get(supId, bizId) as
    | { id: number; name: string }
    | undefined;
  if (!sup) {
    res.status(404).json({ error: 'Supplier not found.' });
    return;
  }

  const payable = round2(total - paid);
  const id = runTransaction(() => {
    const info = db
      .prepare(
        `INSERT INTO supplier_purchases (business_id, supplier_id, purchase_date, invoice_no, description, total_amount, paid_amount, payable_amount)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(bizId, supId, cleanDate, typeof invoice_no === 'string' ? invoice_no.trim() : '', cleanDesc, total, paid, payable);
    const purchId = Number(info.lastInsertRowid);

    if (paid > 0) {
      db.prepare(
        `INSERT INTO cashbook_entries (business_id, entry_date, entry_type, category, description, amount, reference_type, reference_id)
         VALUES (?, ?, 'payment', 'Supplier Purchase Payment', ?, ?, 'supplier_purchase', ?)`
      ).run(bizId, cleanDate, `${sup.name} · ${cleanDesc}`, paid, purchId);
    }

    postBalancedJournal({
      businessId: bizId,
      entryDate: cleanDate,
      voucherType: 'auto',
      narration: `Purchase from ${sup.name}: ${cleanDesc}`,
      referenceType: 'supplier_purchase',
      referenceId: purchId,
      createdBy: req.auth!.username,
      lines: [
        { accountKey: 'purchases', debit: total, credit: 0 },
        ...(paid > 0 ? [{ accountKey: 'cash', debit: 0, credit: paid }] : []),
        ...(payable > 0 ? [{ accountKey: 'ap', debit: 0, credit: payable }] : []),
      ],
    });

    logAudit(bizId, req.auth!.username, 'CREATE', 'supplier_purchase', purchId, `Purchase from ${sup.name}: ${total.toFixed(2)}`);
    return purchId;
  });

  res.status(201).json({ id });
});

apiRouter.post('/purchases/:id/return', requireBusinessAdmin, requirePermission('add'), (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const purchId = Number(req.params.id);
  const { return_date, amount, reason } = req.body ?? {};
  const cleanDate = typeof return_date === 'string' ? return_date.trim() : todayIsoDate();
  const amt = round2(Number(amount));

  const purch = db
    .prepare('SELECT * FROM supplier_purchases WHERE id = ? AND business_id = ?')
    .get(purchId, bizId) as { id: number; supplier_id: number; payable_amount: number } | undefined;
  if (!purch) {
    res.status(404).json({ error: 'Purchase not found.' });
    return;
  }
  if (!isValidIsoDate(cleanDate) || !Number.isFinite(amt) || amt <= 0 || amt > purch.payable_amount) {
    res.status(400).json({ error: `Return amount must be > 0 and <= payable balance (${purch.payable_amount}).` });
    return;
  }

  const retId = runTransaction(() => {
    const ins = db
      .prepare(
        `INSERT INTO purchase_returns (business_id, purchase_id, supplier_id, return_date, amount, reason)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(bizId, purchId, purch.supplier_id, cleanDate, amt, typeof reason === 'string' ? reason.trim() : '');
    const id = Number(ins.lastInsertRowid);

    db.prepare(`UPDATE supplier_purchases SET returned_amount = returned_amount + ?, payable_amount = payable_amount - ? WHERE id = ?`).run(
      amt,
      amt,
      purchId
    );

    postBalancedJournal({
      businessId: bizId,
      entryDate: cleanDate,
      voucherType: 'auto',
      narration: `Purchase return on PUR-#${purchId}`,
      referenceType: 'purchase_return',
      referenceId: id,
      createdBy: req.auth!.username,
      lines: [
        { accountKey: 'ap', debit: amt, credit: 0 },
        { accountKey: 'purchases', debit: 0, credit: amt },
      ],
    });

    logAudit(bizId, req.auth!.username, 'CREATE', 'purchase_return', id, `Returned ${amt.toFixed(2)} on purchase #${purchId}`);
    return id;
  });

  res.status(201).json({ id: retId });
});

apiRouter.get('/supplier-payments', requireBusinessAdmin, (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const rows = db
    .prepare(
      `SELECT sp.*, s.name AS supplier_name
       FROM supplier_payments sp
       JOIN suppliers s ON s.id = sp.supplier_id
       WHERE sp.business_id = ?
       ORDER BY sp.payment_date DESC, sp.id DESC`
    )
    .all(bizId);
  res.json({ payments: rows });
});

apiRouter.post('/supplier-payments', requireBusinessAdmin, requirePermission('add'), (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const { supplier_id, payment_date, amount, method, notes } = req.body ?? {};
  const supId = Number(supplier_id);
  const cleanDate = typeof payment_date === 'string' ? payment_date.trim() : todayIsoDate();
  const amt = round2(Number(amount));
  const cleanMethod = typeof method === 'string' && method.trim() ? method.trim() : 'Cash';
  const cleanNotes = typeof notes === 'string' ? notes.trim() : '';

  if (!isValidIsoDate(cleanDate) || !Number.isFinite(amt) || amt <= 0) {
    res.status(400).json({ error: 'Valid payment_date and positive amount required.' });
    return;
  }

  const paySummary = getSupplierPayable(bizId, supId);
  if (!paySummary) {
    res.status(404).json({ error: 'Supplier not found.' });
    return;
  }
  if (amt > paySummary.currentPayable) {
    res.status(400).json({
      error: `Payment (${amt.toFixed(2)}) exceeds outstanding payable balance (${paySummary.currentPayable.toFixed(2)}).`,
    });
    return;
  }

  const id = runTransaction(() => {
    const info = db
      .prepare(`INSERT INTO supplier_payments (business_id, supplier_id, payment_date, amount, method, notes) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(bizId, supId, cleanDate, amt, cleanMethod, cleanNotes);
    const payId = Number(info.lastInsertRowid);

    db.prepare(
      `INSERT INTO cashbook_entries (business_id, entry_date, entry_type, category, description, amount, reference_type, reference_id)
       VALUES (?, ?, 'payment', 'Supplier Settlement', ?, ?, 'supplier_payment', ?)`
    ).run(bizId, cleanDate, `Paid supplier ${paySummary.supplier.name}`, amt, payId);

    postBalancedJournal({
      businessId: bizId,
      entryDate: cleanDate,
      voucherType: 'auto',
      narration: `Supplier settlement to ${paySummary.supplier.name}`,
      referenceType: 'supplier_payment',
      referenceId: payId,
      createdBy: req.auth!.username,
      lines: [
        { accountKey: 'ap', debit: amt, credit: 0 },
        { accountKey: cleanMethod.toLowerCase().includes('bank') ? 'bank' : 'cash', debit: 0, credit: amt },
      ],
    });

    logAudit(bizId, req.auth!.username, 'CREATE', 'supplier_payment', payId, `Paid ${amt.toFixed(2)} to ${paySummary.supplier.name}`);
    return payId;
  });

  res.status(201).json({ id });
});

apiRouter.get('/suppliers/:id/statement', requireBusinessAdmin, (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const supId = Number(req.params.id);
  const paySummary = getSupplierPayable(bizId, supId);
  if (!paySummary) {
    res.status(404).json({ error: 'Supplier not found.' });
    return;
  }

  interface SupItem {
    date: string;
    sortOrder: number;
    type: string;
    reference: string;
    description: string;
    billed: number;
    paid: number;
  }

  const items: SupItem[] = [];
  if (paySummary.openingPayable !== 0) {
    items.push({
      date: '0000-00-00',
      sortOrder: 0,
      type: 'Opening Payable',
      reference: 'OPEN',
      description: 'Opening payable balance',
      billed: paySummary.openingPayable,
      paid: 0,
    });
  }

  const purchases = db
    .prepare(`SELECT id, purchase_date, invoice_no, description, total_amount, paid_amount FROM supplier_purchases WHERE business_id = ? AND supplier_id = ?`)
    .all(bizId, supId) as Array<{ id: number; purchase_date: string; invoice_no: string; description: string; total_amount: number; paid_amount: number }>;

  for (const p of purchases) {
    items.push({
      date: p.purchase_date,
      sortOrder: 100 + p.id,
      type: 'Purchase',
      reference: p.invoice_no || `PUR-${p.id}`,
      description: p.description,
      billed: round2(p.total_amount),
      paid: 0,
    });
    if (p.paid_amount > 0) {
      items.push({
        date: p.purchase_date,
        sortOrder: 101 + p.id,
        type: 'Purchase Payment',
        reference: p.invoice_no || `PUR-${p.id}`,
        description: `Paid at purchase time`,
        billed: 0,
        paid: round2(p.paid_amount),
      });
    }
  }

  const returns = db
    .prepare(`SELECT id, purchase_id, return_date, amount, reason FROM purchase_returns WHERE business_id = ? AND supplier_id = ?`)
    .all(bizId, supId) as Array<{ id: number; purchase_id: number; return_date: string; amount: number; reason: string }>;
  for (const r of returns) {
    items.push({
      date: r.return_date,
      sortOrder: 150 + r.id,
      type: 'Purchase Return',
      reference: `PRET-${r.id}`,
      description: `Return on PUR-${r.purchase_id}${r.reason ? ` · ${r.reason}` : ''}`,
      billed: 0,
      paid: round2(r.amount),
    });
  }

  const payments = db
    .prepare(`SELECT id, payment_date, amount, method, notes FROM supplier_payments WHERE business_id = ? AND supplier_id = ?`)
    .all(bizId, supId) as Array<{ id: number; payment_date: string; amount: number; method: string; notes: string }>;

  for (const pm of payments) {
    items.push({
      date: pm.payment_date,
      sortOrder: 200 + pm.id,
      type: 'Settlement',
      reference: `SPAY-${pm.id}`,
      description: `${pm.method}${pm.notes ? ` · ${pm.notes}` : ''}`,
      billed: 0,
      paid: round2(pm.amount),
    });
  }

  items.sort((a, b) => (a.date !== b.date ? a.date.localeCompare(b.date) : a.sortOrder - b.sortOrder));

  let running = 0;
  const statement = items.map((item) => {
    running = round2(running + item.billed - item.paid);
    return {
      date: item.date === '0000-00-00' ? 'Opening' : item.date,
      type: item.type,
      reference: item.reference,
      description: item.description,
      billed: item.billed,
      paid: item.paid,
      runningPayable: running,
    };
  });

  res.json({
    supplier: paySummary.supplier,
    summary: {
      openingPayable: paySummary.openingPayable,
      totalPurchases: paySummary.totalPurchases,
      paidAtPurchase: paySummary.paidAtPurchase,
      settlements: paySummary.settlements,
      closingPayable: paySummary.currentPayable,
    },
    statement,
  });
});

// ==========================================
// EXPENSES, CASHBOOK, REPORTS, CSV EXPORTS & OFFLINE SYNC
// ==========================================

apiRouter.get('/expenses', requireBusinessAdmin, (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const rows = db.prepare('SELECT * FROM expenses WHERE business_id = ? ORDER BY expense_date DESC, id DESC').all(bizId);
  res.json({ expenses: rows });
});

apiRouter.post('/expenses', requireBusinessAdmin, requirePermission('add'), (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const { expense_date, category, description, amount, payment_method, payment_status } = req.body ?? {};
  const cleanDate = typeof expense_date === 'string' ? expense_date.trim() : todayIsoDate();
  const cleanCat = typeof category === 'string' && category.trim() ? category.trim() : 'General';
  const cleanDesc = typeof description === 'string' ? description.trim() : '';
  const amt = round2(Number(amount));
  const status = payment_status === 'unpaid' ? 'unpaid' : 'paid';
  const method = typeof payment_method === 'string' && payment_method.trim() ? payment_method.trim() : 'Cash';

  if (!isValidIsoDate(cleanDate) || !cleanDesc || !Number.isFinite(amt) || amt <= 0) {
    res.status(400).json({ error: 'Valid expense_date, description, and positive amount required.' });
    return;
  }

  const id = runTransaction(() => {
    const info = db
      .prepare(`INSERT INTO expenses (business_id, expense_date, category, description, amount, payment_method, payment_status) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(bizId, cleanDate, cleanCat, cleanDesc, amt, method, status);
    const expId = Number(info.lastInsertRowid);

    if (status === 'paid') {
      db.prepare(
        `INSERT INTO cashbook_entries (business_id, entry_date, entry_type, category, description, amount, reference_type, reference_id)
         VALUES (?, ?, 'payment', ?, ?, ?, 'expense', ?)`
      ).run(bizId, cleanDate, `Expense (${cleanCat})`, cleanDesc, amt, expId);

      postBalancedJournal({
        businessId: bizId,
        entryDate: cleanDate,
        voucherType: 'auto',
        narration: `Expense (${cleanCat}): ${cleanDesc}`,
        referenceType: 'expense',
        referenceId: expId,
        createdBy: req.auth!.username,
        lines: [
          { accountKey: 'expenses', debit: amt, credit: 0 },
          { accountKey: method.toLowerCase().includes('bank') ? 'bank' : 'cash', debit: 0, credit: amt },
        ],
      });
    } else {
      postBalancedJournal({
        businessId: bizId,
        entryDate: cleanDate,
        voucherType: 'auto',
        narration: `Accrued unpaid expense (${cleanCat}): ${cleanDesc}`,
        referenceType: 'expense',
        referenceId: expId,
        createdBy: req.auth!.username,
        lines: [
          { accountKey: 'expenses', debit: amt, credit: 0 },
          { accountKey: 'ap', debit: 0, credit: amt },
        ],
      });
    }

    logAudit(bizId, req.auth!.username, 'CREATE', 'expense', expId, `Logged ${status} expense (${cleanCat}): ${amt.toFixed(2)}`);
    return expId;
  });

  res.status(201).json({ id });
});

apiRouter.get('/cashbook', requireBusinessAdmin, (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const rows = db
    .prepare('SELECT * FROM cashbook_entries WHERE business_id = ? ORDER BY entry_date ASC, id ASC')
    .all(bizId) as Array<{
    id: number;
    entry_date: string;
    entry_type: 'receipt' | 'payment';
    category: string;
    description: string;
    amount: number;
    reference_type: string;
    reference_id: number | null;
    created_at: string;
  }>;

  let running = 0;
  const entriesWithBalance = rows.map((r) => {
    running = round2(running + (r.entry_type === 'receipt' ? r.amount : -r.amount));
    return { ...r, running_balance: running };
  });

  res.json({ entries: entriesWithBalance.reverse(), currentBalance: running });
});

apiRouter.post('/cashbook', requireBusinessAdmin, requirePermission('add'), (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const { entry_date, entry_type, category, description, amount } = req.body ?? {};
  const cleanDate = typeof entry_date === 'string' ? entry_date.trim() : todayIsoDate();
  const cleanCat = typeof category === 'string' && category.trim() ? category.trim() : 'Manual Entry';
  const cleanDesc = typeof description === 'string' ? description.trim() : '';
  const amt = round2(Number(amount));

  if (!isValidIsoDate(cleanDate) || (entry_type !== 'receipt' && entry_type !== 'payment') || !cleanDesc || amt <= 0) {
    res.status(400).json({ error: 'Valid date, type (receipt/payment), description, and amount > 0 required.' });
    return;
  }

  const info = runTransaction(() => {
    const ins = db
      .prepare(
        `INSERT INTO cashbook_entries (business_id, entry_date, entry_type, category, description, amount, reference_type, reference_id)
         VALUES (?, ?, ?, ?, ?, ?, 'manual', NULL)`
      )
      .run(bizId, cleanDate, entry_type, cleanCat, cleanDesc, amt);
    const id = Number(ins.lastInsertRowid);

    postBalancedJournal({
      businessId: bizId,
      entryDate: cleanDate,
      voucherType: entry_type === 'receipt' ? 'receipt' : 'payment',
      narration: `Cashbook ${entry_type}: ${cleanDesc}`,
      referenceType: 'manual_cashbook',
      referenceId: id,
      createdBy: req.auth!.username,
      lines:
        entry_type === 'receipt'
          ? [
              { accountKey: 'cash', debit: amt, credit: 0 },
              { accountKey: 'capital', debit: 0, credit: amt },
            ]
          : [
              { accountKey: 'expenses', debit: amt, credit: 0 },
              { accountKey: 'cash', debit: 0, credit: amt },
            ],
    });

    logAudit(bizId, req.auth!.username, 'CREATE', 'cashbook', id, `Manual cashbook ${entry_type}: ${amt.toFixed(2)}`);
    return id;
  });

  res.status(201).json({ id: info });
});

apiRouter.get('/reports/summary', requireBusinessAdmin, (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const today = todayIsoDate();
  const defaultStart = `${today.slice(0, 7)}-01`;
  const startDate = typeof req.query.start_date === 'string' && req.query.start_date.trim() ? req.query.start_date.trim() : defaultStart;
  const endDate = typeof req.query.end_date === 'string' && req.query.end_date.trim() ? req.query.end_date.trim() : today;

  if (!isValidIsoDate(startDate) || !isValidIsoDate(endDate) || startDate > endDate) {
    res.status(400).json({ error: 'Invalid date range: ensure start_date <= end_date (YYYY-MM-DD).' });
    return;
  }

  const salesRow = db
    .prepare(`SELECT COALESCE(SUM(total_amount), 0) AS total_billed FROM ice_sales WHERE business_id = ? AND sale_date >= ? AND sale_date <= ?`)
    .get(bizId, startDate, endDate) as { total_billed: number };
  const rentRow = db
    .prepare(`SELECT COALESCE(SUM(amount), 0) AS charged FROM rent_entries WHERE business_id = ? AND period_end >= ? AND period_end <= ?`)
    .get(bizId, startDate, endDate) as { charged: number };
  const rentRecRow = db
    .prepare(`SELECT COALESCE(SUM(amount), 0) AS direct_rent_collected FROM rent_receipts WHERE business_id = ? AND receipt_date >= ? AND receipt_date <= ?`)
    .get(bizId, startDate, endDate) as { direct_rent_collected: number };
  const custRecRow = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN target = 'ice' THEN amount ELSE 0 END), 0) AS ice_receipts,
         COALESCE(SUM(CASE WHEN target = 'rent' THEN amount ELSE 0 END), 0) AS rent_receipts
       FROM customer_receipts WHERE business_id = ? AND receipt_date >= ? AND receipt_date <= ?`
    )
    .get(bizId, startDate, endDate) as { ice_receipts: number; rent_receipts: number };
  const expRow = db
    .prepare(`SELECT COALESCE(SUM(amount), 0) AS total_expenses, COALESCE(SUM(CASE WHEN payment_status = 'paid' THEN amount ELSE 0 END), 0) AS paid_expenses FROM expenses WHERE business_id = ? AND expense_date >= ? AND expense_date <= ?`)
    .get(bizId, startDate, endDate) as { total_expenses: number; paid_expenses: number };
  const purchRow = db
    .prepare(`SELECT COALESCE(SUM(total_amount), 0) AS total_purchases, COALESCE(SUM(paid_amount), 0) AS paid_at_purchase FROM supplier_purchases WHERE business_id = ? AND purchase_date >= ? AND purchase_date <= ?`)
    .get(bizId, startDate, endDate) as { total_purchases: number; paid_at_purchase: number };
  const supPayRow = db
    .prepare(`SELECT COALESCE(SUM(amount), 0) AS settlements FROM supplier_payments WHERE business_id = ? AND payment_date >= ? AND payment_date <= ?`)
    .get(bizId, startDate, endDate) as { settlements: number };
  const salRow = db
    .prepare(`SELECT COALESCE(SUM(amount), 0) AS payroll_paid FROM salary_payments WHERE business_id = ? AND payment_date >= ? AND payment_date <= ?`)
    .get(bizId, startDate, endDate) as { payroll_paid: number };
  const cashRow = db
    .prepare(`SELECT COALESCE(SUM(CASE WHEN entry_type = 'receipt' THEN amount ELSE 0 END), 0) AS cash_in, COALESCE(SUM(CASE WHEN entry_type = 'payment' THEN amount ELSE 0 END), 0) AS cash_out FROM cashbook_entries WHERE business_id = ? AND entry_date >= ? AND entry_date <= ?`)
    .get(bizId, startDate, endDate) as { cash_in: number; cash_out: number };

  res.json({
    startDate,
    endDate,
    notice: 'Operational cash summary (see Accounting module for Double-Entry Trial Balance, P&L & Balance Sheet).',
    summary: {
      iceSalesBilled: round2(salesRow.total_billed),
      iceReceiptsCollected: round2(custRecRow.ice_receipts),
      rentCharged: round2(rentRow.charged),
      rentCollected: round2(rentRecRow.direct_rent_collected + custRecRow.rent_receipts),
      totalExpenses: round2(expRow.total_expenses),
      paidExpenses: round2(expRow.paid_expenses),
      totalPurchases: round2(purchRow.total_purchases),
      supplierCashPaid: round2(purchRow.paid_at_purchase + supPayRow.settlements),
      payrollPaid: round2(salRow.payroll_paid),
      cashIn: round2(cashRow.cash_in),
      cashOut: round2(cashRow.cash_out),
      netCashFlow: round2(cashRow.cash_in - cashRow.cash_out),
    },
  });
});

apiRouter.get('/reports/export', requireBusinessAdmin, requirePermission('export'), (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const type = typeof req.query.type === 'string' ? req.query.type.trim() : '';
  const today = todayIsoDate();
  const startDate = typeof req.query.start_date === 'string' && req.query.start_date.trim() ? req.query.start_date.trim() : '2000-01-01';
  const endDate = typeof req.query.end_date === 'string' && req.query.end_date.trim() ? req.query.end_date.trim() : today;

  if (!isValidIsoDate(startDate) || !isValidIsoDate(endDate) || startDate > endDate) {
    res.status(400).json({ error: 'Invalid date range for CSV export.' });
    return;
  }

  let csv = '';
  const filename = `${type || 'export'}_${startDate}_to_${endDate}.csv`;

  if (type === 'sales') {
    const rows = db
      .prepare(
        `SELECT s.id, s.sale_date, COALESCE(c.name, 'Walk-in Cash Customer') AS customer_name,
                s.unit, s.price_tier, s.quantity, s.rate_per_unit, s.discount_amount, s.total_amount, s.paid_amount, s.balance_due, s.payment_method, s.notes
         FROM ice_sales s LEFT JOIN customers c ON c.id = s.customer_id
         WHERE s.business_id = ? AND s.sale_date >= ? AND s.sale_date <= ?
         ORDER BY s.sale_date ASC, s.id ASC`
      )
      .all(bizId, startDate, endDate) as Array<Record<string, unknown>>;
    csv = buildCsv(
      ['ID', 'Date', 'Customer', 'Unit', 'Tier', 'Quantity', 'Rate', 'Discount', 'Total', 'Paid', 'Balance Due', 'Method', 'Notes'],
      rows.map((r) => [r.id, r.sale_date, r.customer_name, r.unit, r.price_tier, r.quantity, r.rate_per_unit, r.discount_amount, r.total_amount, r.paid_amount, r.balance_due, r.payment_method, r.notes])
    );
  } else if (type === 'rent') {
    const rows = db
      .prepare(
        `SELECT re.id, p.patti_code, c.name AS customer_name, re.rent_mode,
                re.period_start, re.period_end, re.occupied_days, re.rate_applied, re.amount, re.calculation_detail
         FROM rent_entries re JOIN pattis p ON p.id = re.patti_id JOIN customers c ON c.id = re.customer_id
         WHERE re.business_id = ? AND re.period_end >= ? AND re.period_end <= ?
         ORDER BY re.period_start ASC, re.id ASC`
      )
      .all(bizId, startDate, endDate) as Array<Record<string, unknown>>;
    csv = buildCsv(
      ['ID', 'Patti', 'Customer', 'Mode', 'Period Start', 'Period End', 'Occupied Days', 'Rate', 'Amount', 'Calculation'],
      rows.map((r) => [r.id, r.patti_code, r.customer_name, r.rent_mode, r.period_start, r.period_end, r.occupied_days, r.rate_applied, r.amount, r.calculation_detail])
    );
  } else if (type === 'expenses') {
    const rows = db
      .prepare(`SELECT id, expense_date, category, description, amount, payment_method, payment_status FROM expenses WHERE business_id = ? AND expense_date >= ? AND expense_date <= ? ORDER BY expense_date ASC`)
      .all(bizId, startDate, endDate) as Array<Record<string, unknown>>;
    csv = buildCsv(
      ['ID', 'Date', 'Category', 'Description', 'Amount', 'Method', 'Status'],
      rows.map((r) => [r.id, r.expense_date, r.category, r.description, r.amount, r.payment_method, r.payment_status])
    );
  } else if (type === 'purchases') {
    const rows = db
      .prepare(`SELECT p.id, p.purchase_date, s.name AS supplier_name, p.invoice_no, p.description, p.total_amount, p.paid_amount, p.payable_amount FROM supplier_purchases p JOIN suppliers s ON s.id = p.supplier_id WHERE p.business_id = ? AND p.purchase_date >= ? AND p.purchase_date <= ? ORDER BY p.purchase_date ASC`)
      .all(bizId, startDate, endDate) as Array<Record<string, unknown>>;
    csv = buildCsv(
      ['ID', 'Date', 'Supplier', 'Invoice No', 'Description', 'Total', 'Paid', 'Payable'],
      rows.map((r) => [r.id, r.purchase_date, r.supplier_name, r.invoice_no, r.description, r.total_amount, r.paid_amount, r.payable_amount])
    );
  } else if (type === 'cashbook') {
    const rows = db
      .prepare(`SELECT id, entry_date, entry_type, category, description, amount, reference_type FROM cashbook_entries WHERE business_id = ? AND entry_date >= ? AND entry_date <= ? ORDER BY entry_date ASC`)
      .all(bizId, startDate, endDate) as Array<Record<string, unknown>>;
    csv = buildCsv(
      ['ID', 'Date', 'Type', 'Category', 'Description', 'Amount', 'Source'],
      rows.map((r) => [r.id, r.entry_date, r.entry_type, r.category, r.description, r.amount, r.reference_type])
    );
  } else if (type === 'attendance') {
    const rows = db
      .prepare(`SELECT a.id, a.attendance_date, e.name AS employee_name, e.department, a.status, a.check_in, a.check_out, a.late_minutes, a.working_hours, a.source, a.notes FROM attendance_records a JOIN employees e ON e.id = a.employee_id WHERE a.business_id = ? AND a.attendance_date >= ? AND a.attendance_date <= ? ORDER BY a.attendance_date ASC, e.name ASC`)
      .all(bizId, startDate, endDate) as Array<Record<string, unknown>>;
    csv = buildCsv(
      ['ID', 'Date', 'Employee', 'Department', 'Status', 'Check In', 'Check Out', 'Late Minutes', 'Hours', 'Source', 'Notes'],
      rows.map((r) => [r.id, r.attendance_date, r.employee_name, r.department, r.status, r.check_in, r.check_out, r.late_minutes, r.working_hours, r.source, r.notes])
    );
  } else if (type === 'salary_payments') {
    const rows = db
      .prepare(`SELECT sp.id, sp.payment_date, sp.payroll_month, e.name AS employee_name, sp.amount, sp.overtime_amount, sp.advance_deduction, sp.other_deduction, sp.method, sp.notes FROM salary_payments sp JOIN employees e ON e.id = sp.employee_id WHERE sp.business_id = ? AND sp.payment_date >= ? AND sp.payment_date <= ? ORDER BY sp.payment_date ASC`)
      .all(bizId, startDate, endDate) as Array<Record<string, unknown>>;
    csv = buildCsv(
      ['ID', 'Payment Date', 'Month', 'Employee', 'Net Paid', 'Overtime', 'Advance Ded', 'Other Ded', 'Method', 'Notes'],
      rows.map((r) => [r.id, r.payment_date, r.payroll_month, r.employee_name, r.amount, r.overtime_amount, r.advance_deduction, r.other_deduction, r.method, r.notes])
    );
  } else {
    res.status(400).json({ error: 'Unsupported export type.' });
    return;
  }

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(csv);
});

apiRouter.post('/offline/sync', requireBusinessAdmin, requirePermission('add'), (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const { items } = req.body ?? {};
  if (!Array.isArray(items)) {
    res.status(400).json({ error: 'items array is required.' });
    return;
  }

  const results: Array<{ client_tx_id: string; status: 'synced' | 'duplicate' | 'conflict'; message: string }> = [];

  for (const item of items) {
    const txId = typeof item?.client_tx_id === 'string' ? item.client_tx_id : '';
    const actionType = typeof item?.action_type === 'string' ? item.action_type : '';
    const deviceTs = typeof item?.device_timestamp === 'string' ? item.device_timestamp : new Date().toISOString();
    const payload = (item?.payload ?? {}) as Record<string, unknown>;

    if (!txId || !actionType) {
      results.push({ client_tx_id: txId || 'unknown', status: 'conflict', message: 'Missing transaction ID or type.' });
      continue;
    }

    const dup = db
      .prepare('SELECT id FROM offline_sync_records WHERE business_id = ? AND client_tx_id = ?')
      .get(bizId, txId);
    if (dup) {
      results.push({ client_tx_id: txId, status: 'duplicate', message: 'Already synchronized.' });
      continue;
    }

    try {
      if (actionType === 'attendance') {
        const empId = Number(payload.employee_id);
        const attDate = String(payload.attendance_date || todayIsoDate());
        const checkIn = payload.check_in ? String(payload.check_in) : null;
        if (!isValidIsoDate(attDate) || (checkIn && !isValidTimeHHMM(checkIn))) {
          throw new Error('Invalid offline attendance date/time.');
        }
        const emp = db.prepare('SELECT id, shift_id FROM employees WHERE id = ? AND business_id = ?').get(empId, bizId) as
          | { id: number; shift_id: number | null }
          | undefined;
        if (!emp) throw new Error('Employee not found.');

        const defShiftId = ensureDefaultShift(bizId);
        const shift = db
          .prepare('SELECT arrival_deadline, grace_minutes FROM employee_shifts WHERE id = ?')
          .get(emp.shift_id || defShiftId) as { arrival_deadline: string; grace_minutes: number };

        const ev = evaluateAttendanceStatus({
          requestedStatus: 'present',
          checkIn,
          arrivalDeadline: shift.arrival_deadline,
          graceMinutes: shift.grace_minutes,
        });

        db.prepare(
          `INSERT INTO attendance_records
           (business_id, employee_id, attendance_date, status, check_in, late_minutes, source, modified_by, notes, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 'digital', ?, ?, datetime('now'))
           ON CONFLICT(employee_id, attendance_date) DO NOTHING`
        ).run(bizId, empId, attDate, ev.status, checkIn, ev.lateMinutes, req.auth!.username, `Offline sync (${deviceTs})`);

        db.prepare(
          `INSERT INTO offline_sync_records (business_id, client_tx_id, action_type, device_timestamp, status, result_id)
           VALUES (?, ?, ?, ?, 'synced', ?)`
        ).run(bizId, txId, actionType, deviceTs, empId);

        results.push({ client_tx_id: txId, status: 'synced', message: 'Attendance synced.' });
      } else if (actionType === 'expense') {
        const amt = round2(Number(payload.amount));
        const desc = String(payload.description || '').trim();
        const cat = String(payload.category || 'General');
        const dt = String(payload.expense_date || todayIsoDate());
        if (!desc || amt <= 0 || !isValidIsoDate(dt)) throw new Error('Invalid offline expense.');

        runTransaction(() => {
          const ins = db
            .prepare(`INSERT INTO expenses (business_id, expense_date, category, description, amount, payment_method, payment_status) VALUES (?, ?, ?, ?, ?, 'Cash', 'paid')`)
            .run(bizId, dt, cat, desc, amt);
          const expId = Number(ins.lastInsertRowid);
          db.prepare(
            `INSERT INTO cashbook_entries (business_id, entry_date, entry_type, category, description, amount, reference_type, reference_id)
             VALUES (?, ?, 'payment', ?, ?, ?, 'expense', ?)`
          ).run(bizId, dt, `Expense (${cat})`, desc, amt, expId);
          postBalancedJournal({
            businessId: bizId,
            entryDate: dt,
            voucherType: 'auto',
            narration: `Offline expense (${cat}): ${desc}`,
            referenceType: 'expense',
            referenceId: expId,
            createdBy: req.auth!.username,
            lines: [
              { accountKey: 'expenses', debit: amt, credit: 0 },
              { accountKey: 'cash', debit: 0, credit: amt },
            ],
          });
          db.prepare(
            `INSERT INTO offline_sync_records (business_id, client_tx_id, action_type, device_timestamp, status, result_id)
             VALUES (?, ?, ?, ?, 'synced', ?)`
          ).run(bizId, txId, actionType, deviceTs, expId);
        });
        results.push({ client_tx_id: txId, status: 'synced', message: 'Expense synced.' });
      } else {
        results.push({ client_tx_id: txId, status: 'conflict', message: `Unsupported offline action "${actionType}".` });
      }
    } catch (err) {
      results.push({
        client_tx_id: txId,
        status: 'conflict',
        message: err instanceof Error ? err.message : 'Sync failed',
      });
    }
  }

  res.json({ results });
});

apiRouter.get('/audit', requireBusinessAdmin, (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const logs = db
    .prepare(
      `SELECT id, actor_username, action, entity_type, entity_id, summary, created_at
       FROM audit_logs WHERE business_id = ? ORDER BY id DESC LIMIT 150`
    )
    .all(bizId);
  res.json({ logs });
});
