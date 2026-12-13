import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const defaultDbPath = path.resolve(process.cwd(), 'data', 'erp.sqlite');
const dbPath = process.env.DATABASE_PATH?.trim() || defaultDbPath;

const dbDir = path.dirname(dbPath);
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

export const db = new DatabaseSync(dbPath);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
`);

function addColumnIfMissing(table: string, column: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

function migrateUsersAndAttendanceChecks(): void {
  const usersMeta = db
    .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'`)
    .get() as { sql: string } | undefined;

  if (usersMeta && !usersMeta.sql.includes(`'staff'`)) {
    db.exec(`PRAGMA foreign_keys = OFF;`);
    db.exec(`
      BEGIN IMMEDIATE;
      CREATE TABLE users_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE COLLATE NOCASE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('platform_owner', 'business_admin', 'staff')),
        business_id INTEGER REFERENCES businesses(id) ON DELETE CASCADE,
        staff_role TEXT NOT NULL DEFAULT 'Business Admin',
        permissions_json TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT INTO users_new (id, username, password_hash, role, business_id, created_at)
      SELECT id, username, password_hash, role, business_id, created_at FROM users;
      DROP TABLE users;
      ALTER TABLE users_new RENAME TO users;
      COMMIT;
    `);
    db.exec(`PRAGMA foreign_keys = ON;`);
  }

  const attMeta = db
    .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'attendance_records'`)
    .get() as { sql: string } | undefined;

  if (attMeta && !attMeta.sql.includes(`'half_day'`)) {
    db.exec(`PRAGMA foreign_keys = OFF;`);
    db.exec(`
      BEGIN IMMEDIATE;
      CREATE TABLE attendance_records_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
        employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
        attendance_date TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('present', 'late', 'absent', 'half_day', 'paid_leave', 'unpaid_leave', 'weekly_off', 'holiday', 'on_duty', 'leave', 'pending')),
        check_in TEXT,
        check_out TEXT,
        late_minutes INTEGER NOT NULL DEFAULT 0,
        working_hours REAL NOT NULL DEFAULT 0,
        source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'digital')),
        shift_id INTEGER,
        approved INTEGER NOT NULL DEFAULT 1,
        modified_by TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(employee_id, attendance_date)
      );
      INSERT INTO attendance_records_new (id, business_id, employee_id, attendance_date, status, check_in, check_out, late_minutes, source, notes, updated_at)
      SELECT id, business_id, employee_id, attendance_date, status, check_in, check_out, late_minutes, source, notes, updated_at FROM attendance_records;
      DROP TABLE attendance_records;
      ALTER TABLE attendance_records_new RENAME TO attendance_records;
      COMMIT;
    `);
    db.exec(`PRAGMA foreign_keys = ON;`);
  }
}

export function seedDefaultAccounts(businessId: number): void {
  const defaults = [
    { code: '1001', name: 'Cash in Hand', type: 'asset', key: 'cash' },
    { code: '1002', name: 'Bank Account', type: 'asset', key: 'bank' },
    { code: '1100', name: 'Accounts Receivable', type: 'asset', key: 'ar' },
    { code: '2001', name: 'Accounts Payable', type: 'liability', key: 'ap' },
    { code: '2100', name: 'Accrued Salaries Payable', type: 'liability', key: 'salaries_payable' },
    { code: '3001', name: 'Owner Capital', type: 'equity', key: 'capital' },
    { code: '4001', name: 'Ice Sales Revenue', type: 'revenue', key: 'ice_revenue' },
    { code: '4002', name: 'Cold Store Rent Revenue', type: 'revenue', key: 'rent_revenue' },
    { code: '5001', name: 'Purchases & Raw Materials', type: 'expense', key: 'purchases' },
    { code: '5002', name: 'Operating & Utility Expenses', type: 'expense', key: 'expenses' },
    { code: '5003', name: 'Staff Salaries Expense', type: 'expense', key: 'salaries_expense' },
    { code: '5004', name: 'Sales Returns & Allowances', type: 'expense', key: 'sales_returns' },
  ];

  const stmt = db.prepare(
    `INSERT OR IGNORE INTO accounts (business_id, code, name, account_type, system_key, is_system)
     VALUES (?, ?, ?, ?, ?, 1)`
  );
  for (const acc of defaults) {
    stmt.run(businessId, acc.code, acc.name, acc.type, acc.key);
  }
}

export function ensureDefaultShift(businessId: number): number {
  const existing = db
    .prepare(`SELECT id FROM employee_shifts WHERE business_id = ? AND is_default = 1 LIMIT 1`)
    .get(businessId) as { id: number } | undefined;
  if (existing) return existing.id;

  const legacy = db
    .prepare(`SELECT duty_start, arrival_deadline, grace_minutes FROM shift_settings WHERE business_id = ?`)
    .get(businessId) as { duty_start: string; arrival_deadline: string; grace_minutes: number } | undefined;

  const info = db
    .prepare(
      `INSERT INTO employee_shifts
       (business_id, name, duty_start, arrival_deadline, grace_minutes, closing_time, late_deduction_enabled, late_grace_count, late_penalty_fraction, is_default)
       VALUES (?, 'Default Shift', ?, ?, ?, '18:00', 0, 3, 0.5, 1)`
    )
    .run(
      businessId,
      legacy?.duty_start || '08:00',
      legacy?.arrival_deadline || '09:00',
      legacy?.grace_minutes ?? 5
    );
  return Number(info.lastInsertRowid);
}

export function postBalancedJournal(params: {
  businessId: number;
  entryDate: string;
  voucherType: 'journal' | 'receipt' | 'payment' | 'contra' | 'auto';
  narration: string;
  referenceType?: string;
  referenceId?: number | null;
  createdBy: string;
  lines: Array<{ accountKey?: string; accountId?: number; debit: number; credit: number }>;
}): number | null {
  const { businessId, entryDate, voucherType, narration, referenceType, referenceId, createdBy, lines } = params;

  seedDefaultAccounts(businessId);

  if (referenceType && referenceId !== undefined && referenceId !== null) {
    const dup = db
      .prepare(
        `SELECT id FROM journal_entries WHERE business_id = ? AND reference_type = ? AND reference_id = ?`
      )
      .get(businessId, referenceType, referenceId) as { id: number } | undefined;
    if (dup) return dup.id;
  }

  let totalDebit = 0;
  let totalCredit = 0;
  const resolvedLines: Array<{ accountId: number; debit: number; credit: number }> = [];

  for (const line of lines) {
    const d = Math.round((line.debit + Number.EPSILON) * 100) / 100;
    const c = Math.round((line.credit + Number.EPSILON) * 100) / 100;
    if (d === 0 && c === 0) continue;
    let accId = line.accountId;
    if (!accId && line.accountKey) {
      const row = db
        .prepare(`SELECT id FROM accounts WHERE business_id = ? AND system_key = ? LIMIT 1`)
        .get(businessId, line.accountKey) as { id: number } | undefined;
      accId = row?.id;
    }
    if (!accId) throw new Error(`Account not found for journal line`);
    totalDebit = Math.round((totalDebit + d + Number.EPSILON) * 100) / 100;
    totalCredit = Math.round((totalCredit + c + Number.EPSILON) * 100) / 100;
    resolvedLines.push({ accountId: accId, debit: d, credit: c });
  }

  if (resolvedLines.length < 2) return null;
  if (Math.abs(totalDebit - totalCredit) > 0.01) {
    throw new Error(`Unbalanced journal entry: debit=${totalDebit}, credit=${totalCredit}`);
  }

  const countRow = db
    .prepare(`SELECT COUNT(*) AS cnt FROM journal_entries WHERE business_id = ?`)
    .get(businessId) as { cnt: number };
  const prefix = voucherType.slice(0, 2).toUpperCase();
  const voucherNo = `${prefix}-${String(countRow.cnt + 1).padStart(5, '0')}`;

  const info = db
    .prepare(
      `INSERT INTO journal_entries (business_id, entry_date, voucher_type, voucher_no, narration, reference_type, reference_id, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(businessId, entryDate, voucherType, voucherNo, narration, referenceType || 'manual', referenceId ?? null, createdBy);

  const jeId = Number(info.lastInsertRowid);
  const lineStmt = db.prepare(
    `INSERT INTO journal_lines (journal_entry_id, account_id, debit, credit) VALUES (?, ?, ?, ?)`
  );
  for (const rl of resolvedLines) {
    lineStmt.run(jeId, rl.accountId, rl.debit, rl.credit);
  }
  return jeId;
}

export function initDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS businesses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      module_scope TEXT NOT NULL DEFAULT 'Cold Store + Ice Factory',
      plan TEXT NOT NULL DEFAULT 'Pro',
      status TEXT NOT NULL DEFAULT 'active',
      subscription_expiry TEXT,
      low_stock_block_threshold REAL NOT NULL DEFAULT 20,
      low_stock_kg_threshold REAL NOT NULL DEFAULT 200,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('platform_owner', 'business_admin', 'staff')),
      business_id INTEGER REFERENCES businesses(id) ON DELETE CASCADE,
      staff_role TEXT NOT NULL DEFAULT 'Business Admin',
      permissions_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS subscription_payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      payment_date TEXT NOT NULL,
      amount REAL NOT NULL,
      plan TEXT NOT NULL,
      period_months INTEGER NOT NULL DEFAULT 1,
      method TEXT NOT NULL DEFAULT 'Bank Transfer',
      reference_no TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS announcements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'info',
      active INTEGER NOT NULL DEFAULT 1,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS support_tickets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      submitted_by TEXT NOT NULL,
      subject TEXT NOT NULL,
      message TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'resolved')),
      owner_reply TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS platform_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS shift_settings (
      business_id INTEGER PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE,
      duty_start TEXT NOT NULL DEFAULT '08:00',
      arrival_deadline TEXT NOT NULL DEFAULT '09:00',
      grace_minutes INTEGER NOT NULL DEFAULT 5,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS employee_shifts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      duty_start TEXT NOT NULL DEFAULT '08:00',
      arrival_deadline TEXT NOT NULL DEFAULT '09:00',
      grace_minutes INTEGER NOT NULL DEFAULT 5,
      closing_time TEXT NOT NULL DEFAULT '18:00',
      late_deduction_enabled INTEGER NOT NULL DEFAULT 0,
      late_grace_count INTEGER NOT NULL DEFAULT 3,
      late_penalty_fraction REAL NOT NULL DEFAULT 0.5,
      is_default INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      customer_code TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      cnic TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      opening_balance REAL NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS pattis (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      patti_code TEXT NOT NULL,
      chamber TEXT NOT NULL DEFAULT '',
      capacity_note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(business_id, patti_code)
    );

    CREATE TABLE IF NOT EXISTS storage_assignments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      patti_id INTEGER NOT NULL REFERENCES pattis(id) ON DELETE RESTRICT,
      customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
      commodity TEXT NOT NULL DEFAULT '',
      quantity_note TEXT NOT NULL DEFAULT '',
      location_note TEXT NOT NULL DEFAULT '',
      initial_patti_qty INTEGER NOT NULL DEFAULT 1,
      remaining_patti_qty INTEGER NOT NULL DEFAULT 1,
      rent_mode TEXT NOT NULL CHECK (rent_mode IN ('daily', 'monthly')),
      rate_per_patti REAL NOT NULL,
      grace_days INTEGER NOT NULL DEFAULT 0,
      start_date TEXT NOT NULL,
      end_date TEXT,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS patti_movements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      assignment_id INTEGER NOT NULL REFERENCES storage_assignments(id) ON DELETE CASCADE,
      patti_id INTEGER NOT NULL REFERENCES pattis(id) ON DELETE RESTRICT,
      customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
      movement_date TEXT NOT NULL,
      movement_type TEXT NOT NULL CHECK (movement_type IN ('receive', 'deliver', 'damage', 'missing')),
      patti_qty INTEGER NOT NULL,
      weight_kg REAL NOT NULL DEFAULT 0,
      challan_no TEXT NOT NULL DEFAULT '',
      vehicle_no TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS rent_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      assignment_id INTEGER NOT NULL REFERENCES storage_assignments(id) ON DELETE CASCADE,
      customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
      patti_id INTEGER NOT NULL REFERENCES pattis(id) ON DELETE RESTRICT,
      rent_mode TEXT NOT NULL CHECK (rent_mode IN ('daily', 'monthly')),
      period_start TEXT NOT NULL,
      period_end TEXT NOT NULL,
      occupied_days INTEGER NOT NULL,
      rate_applied REAL NOT NULL,
      amount REAL NOT NULL,
      calculation_detail TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(assignment_id, period_start, period_end)
    );

    CREATE TABLE IF NOT EXISTS rent_receipts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
      receipt_date TEXT NOT NULL,
      amount REAL NOT NULL,
      method TEXT NOT NULL DEFAULT 'Cash',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS ice_sales (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      customer_id INTEGER REFERENCES customers(id) ON DELETE RESTRICT,
      sale_date TEXT NOT NULL,
      unit TEXT NOT NULL CHECK (unit IN ('block', 'kg')),
      price_tier TEXT NOT NULL DEFAULT 'retail',
      quantity REAL NOT NULL,
      rate_per_unit REAL NOT NULL,
      discount_amount REAL NOT NULL DEFAULT 0,
      total_amount REAL NOT NULL,
      paid_amount REAL NOT NULL DEFAULT 0,
      balance_due REAL NOT NULL DEFAULT 0,
      payment_method TEXT NOT NULL DEFAULT 'Cash',
      returned_qty REAL NOT NULL DEFAULT 0,
      returned_amount REAL NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS ice_sale_returns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      sale_id INTEGER NOT NULL REFERENCES ice_sales(id) ON DELETE CASCADE,
      customer_id INTEGER REFERENCES customers(id) ON DELETE RESTRICT,
      return_date TEXT NOT NULL,
      quantity REAL NOT NULL,
      refund_amount REAL NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS customer_receipts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
      receipt_date TEXT NOT NULL,
      target TEXT NOT NULL CHECK (target IN ('ice', 'rent')),
      amount REAL NOT NULL,
      method TEXT NOT NULL DEFAULT 'Cash',
      allocation_summary TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS ice_production_batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      production_date TEXT NOT NULL,
      shift TEXT NOT NULL DEFAULT 'Day',
      batch_no TEXT NOT NULL,
      unit TEXT NOT NULL CHECK (unit IN ('block', 'kg')),
      produced_qty REAL NOT NULL,
      wastage_qty REAL NOT NULL DEFAULT 0,
      damaged_qty REAL NOT NULL DEFAULT 0,
      good_qty REAL NOT NULL,
      weight_kg REAL NOT NULL DEFAULT 0,
      raw_material_note TEXT NOT NULL DEFAULT '',
      utility_cost REAL NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS stock_movements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      movement_date TEXT NOT NULL,
      unit TEXT NOT NULL CHECK (unit IN ('block', 'kg')),
      movement_type TEXT NOT NULL CHECK (movement_type IN ('production', 'sale', 'sale_return', 'adjustment', 'damage')),
      qty_delta REAL NOT NULL,
      reference_id INTEGER,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS suppliers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT '',
      opening_payable REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS supplier_purchases (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      supplier_id INTEGER NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
      purchase_date TEXT NOT NULL,
      invoice_no TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL,
      total_amount REAL NOT NULL,
      paid_amount REAL NOT NULL DEFAULT 0,
      payable_amount REAL NOT NULL DEFAULT 0,
      returned_amount REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS purchase_returns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      purchase_id INTEGER NOT NULL REFERENCES supplier_purchases(id) ON DELETE CASCADE,
      supplier_id INTEGER NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
      return_date TEXT NOT NULL,
      amount REAL NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS supplier_payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      supplier_id INTEGER NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
      payment_date TEXT NOT NULL,
      amount REAL NOT NULL,
      method TEXT NOT NULL DEFAULT 'Cash',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS employees (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      employee_code TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL,
      designation TEXT NOT NULL DEFAULT '',
      department TEXT NOT NULL DEFAULT 'Operations',
      phone TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      joining_date TEXT NOT NULL DEFAULT '',
      salary_type TEXT NOT NULL DEFAULT 'monthly' CHECK (salary_type IN ('monthly', 'daily')),
      monthly_salary REAL NOT NULL DEFAULT 0,
      daily_wage REAL NOT NULL DEFAULT 0,
      shift_id INTEGER,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS attendance_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      attendance_date TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('present', 'late', 'absent', 'half_day', 'paid_leave', 'unpaid_leave', 'weekly_off', 'holiday', 'on_duty', 'leave', 'pending')),
      check_in TEXT,
      check_out TEXT,
      late_minutes INTEGER NOT NULL DEFAULT 0,
      working_hours REAL NOT NULL DEFAULT 0,
      source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'digital')),
      shift_id INTEGER,
      approved INTEGER NOT NULL DEFAULT 1,
      modified_by TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(employee_id, attendance_date)
    );

    CREATE TABLE IF NOT EXISTS attendance_corrections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      attendance_id INTEGER NOT NULL REFERENCES attendance_records(id) ON DELETE CASCADE,
      employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      attendance_date TEXT NOT NULL,
      old_status TEXT NOT NULL,
      new_status TEXT NOT NULL,
      old_check_in TEXT,
      new_check_in TEXT,
      old_check_out TEXT,
      new_check_out TEXT,
      reason TEXT NOT NULL DEFAULT '',
      corrected_by TEXT NOT NULL,
      corrected_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS leave_applications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      leave_type TEXT NOT NULL CHECK (leave_type IN ('paid', 'unpaid')),
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      days_count INTEGER NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
      reviewed_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS salary_advances (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      payroll_month TEXT NOT NULL,
      advance_date TEXT NOT NULL,
      amount REAL NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS salary_payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
      payroll_month TEXT NOT NULL,
      payment_date TEXT NOT NULL,
      amount REAL NOT NULL,
      overtime_amount REAL NOT NULL DEFAULT 0,
      advance_deduction REAL NOT NULL DEFAULT 0,
      other_deduction REAL NOT NULL DEFAULT 0,
      late_deduction REAL NOT NULL DEFAULT 0,
      method TEXT NOT NULL DEFAULT 'Cash',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      expense_date TEXT NOT NULL,
      category TEXT NOT NULL,
      description TEXT NOT NULL,
      amount REAL NOT NULL,
      payment_method TEXT NOT NULL DEFAULT 'Cash',
      payment_status TEXT NOT NULL DEFAULT 'paid' CHECK (payment_status IN ('paid', 'unpaid')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS cashbook_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      entry_date TEXT NOT NULL,
      entry_type TEXT NOT NULL CHECK (entry_type IN ('receipt', 'payment')),
      category TEXT NOT NULL,
      description TEXT NOT NULL,
      amount REAL NOT NULL,
      reference_type TEXT NOT NULL DEFAULT 'manual',
      reference_id INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      account_type TEXT NOT NULL CHECK (account_type IN ('asset', 'liability', 'equity', 'revenue', 'expense')),
      system_key TEXT,
      is_system INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(business_id, code)
    );

    CREATE TABLE IF NOT EXISTS journal_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      entry_date TEXT NOT NULL,
      voucher_type TEXT NOT NULL CHECK (voucher_type IN ('journal', 'receipt', 'payment', 'contra', 'auto')),
      voucher_no TEXT NOT NULL,
      narration TEXT NOT NULL,
      reference_type TEXT NOT NULL DEFAULT 'manual',
      reference_id INTEGER,
      created_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS journal_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      journal_entry_id INTEGER NOT NULL REFERENCES journal_entries(id) ON DELETE CASCADE,
      account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
      debit REAL NOT NULL DEFAULT 0 CHECK (debit >= 0),
      credit REAL NOT NULL DEFAULT 0 CHECK (credit >= 0)
    );

    CREATE TABLE IF NOT EXISTS offline_sync_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      client_tx_id TEXT NOT NULL,
      action_type TEXT NOT NULL,
      device_timestamp TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'synced',
      result_id INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(business_id, client_tx_id)
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_id INTEGER REFERENCES businesses(id) ON DELETE CASCADE,
      actor_username TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id INTEGER,
      summary TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  migrateUsersAndAttendanceChecks();

  // Additive column upgrades for existing databases
  addColumnIfMissing('businesses', 'low_stock_block_threshold', 'REAL NOT NULL DEFAULT 20');
  addColumnIfMissing('businesses', 'low_stock_kg_threshold', 'REAL NOT NULL DEFAULT 200');
  addColumnIfMissing('users', 'staff_role', "TEXT NOT NULL DEFAULT 'Business Admin'");
  addColumnIfMissing('users', 'permissions_json', "TEXT NOT NULL DEFAULT '{}'");
  addColumnIfMissing('users', 'status', "TEXT NOT NULL DEFAULT 'active'");
  addColumnIfMissing('customers', 'customer_code', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('customers', 'cnic', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('storage_assignments', 'location_note', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('storage_assignments', 'initial_patti_qty', 'INTEGER NOT NULL DEFAULT 1');
  addColumnIfMissing('storage_assignments', 'remaining_patti_qty', 'INTEGER NOT NULL DEFAULT 1');
  addColumnIfMissing('storage_assignments', 'grace_days', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('rent_entries', 'calculation_detail', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('ice_sales', 'price_tier', "TEXT NOT NULL DEFAULT 'retail'");
  addColumnIfMissing('ice_sales', 'discount_amount', 'REAL NOT NULL DEFAULT 0');
  addColumnIfMissing('ice_sales', 'payment_method', "TEXT NOT NULL DEFAULT 'Cash'");
  addColumnIfMissing('ice_sales', 'returned_qty', 'REAL NOT NULL DEFAULT 0');
  addColumnIfMissing('ice_sales', 'returned_amount', 'REAL NOT NULL DEFAULT 0');
  addColumnIfMissing('ice_production_batches', 'shift', "TEXT NOT NULL DEFAULT 'Day'");
  addColumnIfMissing('ice_production_batches', 'damaged_qty', 'REAL NOT NULL DEFAULT 0');
  addColumnIfMissing('ice_production_batches', 'weight_kg', 'REAL NOT NULL DEFAULT 0');
  addColumnIfMissing('ice_production_batches', 'raw_material_note', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('ice_production_batches', 'utility_cost', 'REAL NOT NULL DEFAULT 0');
  addColumnIfMissing('supplier_purchases', 'returned_amount', 'REAL NOT NULL DEFAULT 0');
  addColumnIfMissing('employees', 'employee_code', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('employees', 'address', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('employees', 'joining_date', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('employees', 'salary_type', "TEXT NOT NULL DEFAULT 'monthly'");
  addColumnIfMissing('employees', 'daily_wage', 'REAL NOT NULL DEFAULT 0');
  addColumnIfMissing('employees', 'shift_id', 'INTEGER');
  addColumnIfMissing('salary_payments', 'overtime_amount', 'REAL NOT NULL DEFAULT 0');
  addColumnIfMissing('salary_payments', 'advance_deduction', 'REAL NOT NULL DEFAULT 0');
  addColumnIfMissing('salary_payments', 'other_deduction', 'REAL NOT NULL DEFAULT 0');
  addColumnIfMissing('salary_payments', 'late_deduction', 'REAL NOT NULL DEFAULT 0');
  addColumnIfMissing('expenses', 'payment_method', "TEXT NOT NULL DEFAULT 'Cash'");

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_customers_biz ON customers(business_id);
    CREATE INDEX IF NOT EXISTS idx_assignments_biz ON storage_assignments(business_id, patti_id);
    CREATE INDEX IF NOT EXISTS idx_rent_entries_biz ON rent_entries(business_id, customer_id);
    CREATE INDEX IF NOT EXISTS idx_ice_sales_biz ON ice_sales(business_id, sale_date);
    CREATE INDEX IF NOT EXISTS idx_stock_movements_biz ON stock_movements(business_id, unit);
    CREATE INDEX IF NOT EXISTS idx_purchases_biz ON supplier_purchases(business_id, supplier_id);
    CREATE INDEX IF NOT EXISTS idx_attendance_biz_date ON attendance_records(business_id, attendance_date);
    CREATE INDEX IF NOT EXISTS idx_cashbook_biz_date ON cashbook_entries(business_id, entry_date);
    CREATE INDEX IF NOT EXISTS idx_journal_biz_date ON journal_entries(business_id, entry_date);
  `);

  // Ensure existing businesses have default accounts & default shift
  const bizList = db.prepare('SELECT id FROM businesses').all() as Array<{ id: number }>;
  for (const b of bizList) {
    seedDefaultAccounts(b.id);
    ensureDefaultShift(b.id);
  }
}

export function logAudit(
  businessId: number | null,
  actorUsername: string,
  action: string,
  entityType: string,
  entityId: number | null,
  summary: string
): void {
  db.prepare(
    `INSERT INTO audit_logs (business_id, actor_username, action, entity_type, entity_id, summary)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(businessId, actorUsername, action, entityType, entityId, summary);
}
