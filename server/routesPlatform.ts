import { Router } from 'express';
import type { Request, Response } from 'express';
import { db, logAudit, seedDefaultAccounts, ensureDefaultShift } from './db.ts';
import {
  hashPassword,
  signToken,
  requirePlatformOwner,
  rateLimitAuth,
  todayIsoDate,
  type AuthenticatedRequest,
} from './auth.ts';
import { isValidIsoDate, round2 } from './erpLogic.ts';

export const platformRouter = Router();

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

platformRouter.get('/status', (_req: Request, res: Response) => {
  const row = db
    .prepare(`SELECT COUNT(*) AS cnt FROM users WHERE role = 'platform_owner'`)
    .get() as { cnt: number };
  res.json({
    ownerConfigured: row.cnt > 0,
    requiresSetupKey: false,
  });
});

platformRouter.post('/setup', rateLimitAuth(15, 60_000), (req: Request, res: Response) => {
  const { username, password } = req.body ?? {};
  const existing = db
    .prepare(`SELECT COUNT(*) AS cnt FROM users WHERE role = 'platform_owner'`)
    .get() as { cnt: number };
  if (existing.cnt > 0) {
    res.status(409).json({ error: 'Platform Owner is already configured.' });
    return;
  }

  const cleanUser = typeof username === 'string' ? username.trim() : '';
  const cleanPass = typeof password === 'string' ? password : '';
  if (cleanUser.length < 3) {
    res.status(400).json({ error: 'Username must be at least 3 characters.' });
    return;
  }
  if (cleanPass.length < 12) {
    res.status(400).json({ error: 'Password must be at least 12 characters.' });
    return;
  }

  try {
    const result = runTransaction(() => {
      const checkAgain = db
        .prepare(`SELECT COUNT(*) AS cnt FROM users WHERE role = 'platform_owner'`)
        .get() as { cnt: number };
      if (checkAgain.cnt > 0) throw new Error('ALREADY_CONFIGURED');

      const insert = db
        .prepare(
          `INSERT INTO users (username, password_hash, role, business_id, staff_role)
           VALUES (?, ?, 'platform_owner', NULL, 'Business Admin')`
        )
        .run(cleanUser, hashPassword(cleanPass));

      logAudit(null, cleanUser, 'CREATE', 'platform_owner', Number(insert.lastInsertRowid), 'Initialized Platform Owner account');
      return Number(insert.lastInsertRowid);
    });

    const token = signToken({
      uid: result,
      username: cleanUser,
      role: 'platform_owner',
      businessId: null,
    });

    res.status(201).json({
      token,
      user: { id: result, username: cleanUser, role: 'platform_owner', businessId: null },
    });
  } catch (err) {
    if (err instanceof Error && err.message === 'ALREADY_CONFIGURED') {
      res.status(409).json({ error: 'Platform Owner is already configured.' });
      return;
    }
    res.status(400).json({ error: 'Could not create Platform Owner account.' });
  }
});

platformRouter.get('/businesses', requirePlatformOwner, (_req: AuthenticatedRequest, res: Response) => {
  const rows = db
    .prepare(
      `SELECT b.id, b.name, b.module_scope, b.plan, b.status, b.subscription_expiry, b.created_at,
              u.username AS admin_username,
              (SELECT COUNT(*) FROM customers c WHERE c.business_id = b.id) AS customer_count,
              (SELECT COUNT(*) FROM pattis p WHERE p.business_id = b.id) AS patti_count,
              (SELECT COUNT(*) FROM ice_sales s WHERE s.business_id = b.id) AS sales_count,
              (SELECT COUNT(*) FROM employees e WHERE e.business_id = b.id) AS employee_count
       FROM businesses b
       LEFT JOIN users u ON u.business_id = b.id AND u.role = 'business_admin'
       ORDER BY b.id DESC`
    )
    .all();
  res.json({ businesses: rows });
});

platformRouter.post('/businesses', requirePlatformOwner, (req: AuthenticatedRequest, res: Response) => {
  const { name, module_scope, plan, subscription_expiry, admin_username, admin_password } = req.body ?? {};
  const cleanName = typeof name === 'string' ? name.trim() : '';
  const cleanAdmin = typeof admin_username === 'string' ? admin_username.trim() : '';
  const cleanPass = typeof admin_password === 'string' ? admin_password : '';
  const scope =
    module_scope === 'Cold Store Only' || module_scope === 'Ice Factory Only'
      ? module_scope
      : 'Cold Store + Ice Factory';
  const cleanPlan = typeof plan === 'string' && plan.trim() ? plan.trim() : 'Pro';
  const expiry =
    typeof subscription_expiry === 'string' && subscription_expiry.trim()
      ? subscription_expiry.trim()
      : null;

  if (!cleanName) {
    res.status(400).json({ error: 'Business name is required.' });
    return;
  }
  if (cleanAdmin.length < 3) {
    res.status(400).json({ error: 'Admin username must be at least 3 characters.' });
    return;
  }
  if (cleanPass.length < 12) {
    res.status(400).json({ error: 'Admin password must be at least 12 characters.' });
    return;
  }
  if (expiry && !isValidIsoDate(expiry)) {
    res.status(400).json({ error: 'Subscription expiry must be YYYY-MM-DD.' });
    return;
  }

  const dupUser = db
    .prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE')
    .get(cleanAdmin);
  if (dupUser) {
    res.status(409).json({ error: 'Admin username already exists.' });
    return;
  }

  const businessId = runTransaction(() => {
    const bizRes = db
      .prepare(
        `INSERT INTO businesses (name, module_scope, plan, status, subscription_expiry)
         VALUES (?, ?, ?, 'active', ?)`
      )
      .run(cleanName, scope, cleanPlan, expiry);
    const id = Number(bizRes.lastInsertRowid);

    db.prepare(
      `INSERT INTO users (username, password_hash, role, business_id, staff_role)
       VALUES (?, ?, 'business_admin', ?, 'Business Admin')`
    ).run(cleanAdmin, hashPassword(cleanPass), id);

    db.prepare(
      `INSERT INTO shift_settings (business_id, duty_start, arrival_deadline, grace_minutes)
       VALUES (?, '08:00', '09:00', 5)`
    ).run(id);

    ensureDefaultShift(id);
    seedDefaultAccounts(id);

    logAudit(
      null,
      req.auth!.username,
      'CREATE',
      'business',
      id,
      `Created tenant "${cleanName}" (${scope}, ${cleanPlan}) with admin "${cleanAdmin}"`
    );
    return id;
  });

  res.status(201).json({ id: businessId });
});

platformRouter.patch('/businesses/:id', requirePlatformOwner, (req: AuthenticatedRequest, res: Response) => {
  const businessId = Number(req.params.id);
  const { name, status, plan, subscription_expiry, module_scope } = req.body ?? {};
  const existing = db.prepare('SELECT * FROM businesses WHERE id = ?').get(businessId) as
    | { id: number; name: string; status: string; plan: string; subscription_expiry: string | null; module_scope: string }
    | undefined;

  if (!existing) {
    res.status(404).json({ error: 'Business not found.' });
    return;
  }

  const nextName = typeof name === 'string' && name.trim() ? name.trim() : existing.name;
  const nextStatus = status === 'suspended' ? 'suspended' : status === 'active' ? 'active' : existing.status;
  const nextPlan = typeof plan === 'string' && plan.trim() ? plan.trim() : existing.plan;
  const nextScope =
    module_scope === 'Cold Store + Ice Factory' ||
    module_scope === 'Cold Store Only' ||
    module_scope === 'Ice Factory Only'
      ? module_scope
      : existing.module_scope;

  let nextExpiry = existing.subscription_expiry;
  if (subscription_expiry === null || subscription_expiry === '') {
    nextExpiry = null;
  } else if (typeof subscription_expiry === 'string') {
    if (!isValidIsoDate(subscription_expiry.trim())) {
      res.status(400).json({ error: 'Subscription expiry must be YYYY-MM-DD.' });
      return;
    }
    nextExpiry = subscription_expiry.trim();
  }

  db.prepare(
    `UPDATE businesses SET name = ?, status = ?, plan = ?, subscription_expiry = ?, module_scope = ? WHERE id = ?`
  ).run(nextName, nextStatus, nextPlan, nextExpiry, nextScope, businessId);

  logAudit(
    null,
    req.auth!.username,
    'UPDATE',
    'business',
    businessId,
    `Updated tenant "${nextName}": status=${nextStatus}, plan=${nextPlan}, expiry=${nextExpiry ?? 'none'}`
  );

  res.json({ ok: true });
});

platformRouter.delete('/businesses/:id', requirePlatformOwner, (req: AuthenticatedRequest, res: Response) => {
  const businessId = Number(req.params.id);
  const existing = db.prepare('SELECT id, name FROM businesses WHERE id = ?').get(businessId) as
    | { id: number; name: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Business not found.' });
    return;
  }

  runTransaction(() => {
    db.exec('PRAGMA foreign_keys = OFF');
    db.prepare('DELETE FROM businesses WHERE id = ?').run(businessId);
    const tables = [
      'users', 'subscription_payments', 'support_tickets', 'shift_settings', 'employee_shifts',
      'customers', 'pattis', 'storage_assignments', 'patti_movements', 'rent_entries',
      'rent_receipts', 'ice_sales', 'ice_sale_returns', 'customer_receipts',
      'ice_production_batches', 'stock_movements', 'suppliers', 'supplier_purchases',
      'purchase_returns', 'supplier_payments', 'employees', 'attendance_records',
      'attendance_corrections', 'leave_applications', 'salary_advances', 'salary_payments',
      'expenses', 'cashbook_entries', 'accounts', 'journal_entries', 'offline_sync_records',
      'audit_logs',
    ];
    for (const t of tables) {
      db.prepare(`DELETE FROM ${t} WHERE business_id = ?`).run(businessId);
    }
    db.exec('PRAGMA foreign_keys = ON');
    logAudit(null, req.auth!.username, 'DELETE', 'business', businessId, `Deleted tenant "${existing.name}"`);
  });

  res.json({ ok: true });
});

platformRouter.post(
  '/businesses/:id/reset-password',
  requirePlatformOwner,
  (req: AuthenticatedRequest, res: Response) => {
    const businessId = Number(req.params.id);
    const { new_password } = req.body ?? {};
    if (typeof new_password !== 'string' || new_password.length < 12) {
      res.status(400).json({ error: 'New password must be at least 12 characters.' });
      return;
    }

    const adminUser = db
      .prepare(`SELECT id, username FROM users WHERE business_id = ? AND role = 'business_admin'`)
      .get(businessId) as { id: number; username: string } | undefined;

    if (!adminUser) {
      res.status(404).json({ error: 'Business admin account not found.' });
      return;
    }

    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(
      hashPassword(new_password),
      adminUser.id
    );

    logAudit(
      null,
      req.auth!.username,
      'UPDATE',
      'user_password',
      adminUser.id,
      `Reset password for tenant admin "${adminUser.username}"`
    );

    res.json({ ok: true });
  }
);

platformRouter.get('/payments', requirePlatformOwner, (_req: AuthenticatedRequest, res: Response) => {
  const rows = db
    .prepare(
      `SELECT sp.*, b.name AS business_name
       FROM subscription_payments sp
       JOIN businesses b ON b.id = sp.business_id
       ORDER BY sp.payment_date DESC, sp.id DESC`
    )
    .all();
  res.json({ payments: rows });
});

platformRouter.post('/payments', requirePlatformOwner, (req: AuthenticatedRequest, res: Response) => {
  const { business_id, payment_date, amount, plan, period_months, method, reference_no, notes, extend_expiry } =
    req.body ?? {};
  const bizId = Number(business_id);
  const cleanDate = typeof payment_date === 'string' ? payment_date.trim() : todayIsoDate();
  const amt = round2(Number(amount));
  const months = Number(period_months ?? 1);

  const biz = db.prepare('SELECT id, name, plan, subscription_expiry FROM businesses WHERE id = ?').get(bizId) as
    | { id: number; name: string; plan: string; subscription_expiry: string | null }
    | undefined;
  if (!biz) {
    res.status(404).json({ error: 'Business not found.' });
    return;
  }
  if (!isValidIsoDate(cleanDate) || !Number.isFinite(amt) || amt <= 0) {
    res.status(400).json({ error: 'Valid payment date and positive amount required.' });
    return;
  }

  const nextPlan = typeof plan === 'string' && plan.trim() ? plan.trim() : biz.plan;
  const info = runTransaction(() => {
    const ins = db
      .prepare(
        `INSERT INTO subscription_payments (business_id, payment_date, amount, plan, period_months, method, reference_no, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        bizId,
        cleanDate,
        amt,
        nextPlan,
        Number.isInteger(months) && months > 0 ? months : 1,
        typeof method === 'string' && method.trim() ? method.trim() : 'Bank Transfer',
        typeof reference_no === 'string' ? reference_no.trim() : '',
        typeof notes === 'string' ? notes.trim() : ''
      );

    if (extend_expiry) {
      const baseDate =
        biz.subscription_expiry && biz.subscription_expiry > todayIsoDate()
          ? new Date(`${biz.subscription_expiry}T00:00:00Z`)
          : new Date(`${todayIsoDate()}T00:00:00Z`);
      baseDate.setUTCMonth(baseDate.getUTCMonth() + (Number.isInteger(months) && months > 0 ? months : 1));
      const newExpiry = baseDate.toISOString().slice(0, 10);
      db.prepare(`UPDATE businesses SET plan = ?, status = 'active', subscription_expiry = ? WHERE id = ?`).run(
        nextPlan,
        newExpiry,
        bizId
      );
    }

    logAudit(null, req.auth!.username, 'CREATE', 'subscription_payment', Number(ins.lastInsertRowid), `Recorded subscription payment ${amt.toFixed(2)} for ${biz.name}`);
    return Number(ins.lastInsertRowid);
  });

  res.status(201).json({ id: info });
});

platformRouter.get('/announcements', requirePlatformOwner, (_req: AuthenticatedRequest, res: Response) => {
  const rows = db.prepare('SELECT * FROM announcements ORDER BY id DESC').all();
  res.json({ announcements: rows });
});

platformRouter.post('/announcements', requirePlatformOwner, (req: AuthenticatedRequest, res: Response) => {
  const { title, message, severity } = req.body ?? {};
  const cleanTitle = typeof title === 'string' ? title.trim() : '';
  const cleanMsg = typeof message === 'string' ? message.trim() : '';
  if (!cleanTitle || !cleanMsg) {
    res.status(400).json({ error: 'Title and message are required.' });
    return;
  }
  const sev = severity === 'warning' || severity === 'urgent' ? severity : 'info';
  const ins = db
    .prepare(`INSERT INTO announcements (title, message, severity, active, created_by) VALUES (?, ?, ?, 1, ?)`)
    .run(cleanTitle, cleanMsg, sev, req.auth!.username);
  logAudit(null, req.auth!.username, 'CREATE', 'announcement', Number(ins.lastInsertRowid), `Published announcement "${cleanTitle}"`);
  res.status(201).json({ id: Number(ins.lastInsertRowid) });
});

platformRouter.patch('/announcements/:id', requirePlatformOwner, (req: AuthenticatedRequest, res: Response) => {
  const id = Number(req.params.id);
  const { active } = req.body ?? {};
  db.prepare('UPDATE announcements SET active = ? WHERE id = ?').run(active ? 1 : 0, id);
  res.json({ ok: true });
});

platformRouter.get('/tickets', requirePlatformOwner, (_req: AuthenticatedRequest, res: Response) => {
  const rows = db
    .prepare(
      `SELECT st.*, b.name AS business_name
       FROM support_tickets st
       JOIN businesses b ON b.id = st.business_id
       ORDER BY st.id DESC`
    )
    .all();
  res.json({ tickets: rows });
});

platformRouter.patch('/tickets/:id', requirePlatformOwner, (req: AuthenticatedRequest, res: Response) => {
  const id = Number(req.params.id);
  const { status, owner_reply } = req.body ?? {};
  const st = status === 'in_progress' || status === 'resolved' ? status : 'open';
  db.prepare(
    `UPDATE support_tickets SET status = ?, owner_reply = ?, updated_at = datetime('now') WHERE id = ?`
  ).run(st, typeof owner_reply === 'string' ? owner_reply.trim() : '', id);
  logAudit(null, req.auth!.username, 'UPDATE', 'support_ticket', id, `Updated ticket #${id} (${st})`);
  res.json({ ok: true });
});

platformRouter.get('/settings', requirePlatformOwner, (_req: AuthenticatedRequest, res: Response) => {
  const rows = db.prepare('SELECT key, value FROM platform_settings').all() as Array<{ key: string; value: string }>;
  const settings: Record<string, string> = {
    support_email: 'support@icecoldpro.local',
    default_plan: 'Pro',
    backup_retention_days: '30',
  };
  for (const r of rows) settings[r.key] = r.value;
  res.json({ settings });
});

platformRouter.put('/settings', requirePlatformOwner, (req: AuthenticatedRequest, res: Response) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const stmt = db.prepare(
    `INSERT INTO platform_settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
  );
  for (const [k, v] of Object.entries(body)) {
    if (typeof v === 'string' || typeof v === 'number') {
      stmt.run(k, String(v));
    }
  }
  logAudit(null, req.auth!.username, 'UPDATE', 'platform_settings', null, 'Updated platform settings');
  res.json({ ok: true });
});

platformRouter.get('/summary', requirePlatformOwner, (_req: AuthenticatedRequest, res: Response) => {
  const totals = db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM businesses) AS total_businesses,
         (SELECT COUNT(*) FROM businesses WHERE status = 'active') AS active_businesses,
         (SELECT COUNT(*) FROM businesses WHERE status = 'suspended') AS suspended_businesses,
         (SELECT COALESCE(SUM(amount), 0) FROM subscription_payments) AS subscription_revenue,
         (SELECT COUNT(*) FROM support_tickets WHERE status != 'resolved') AS open_tickets,
         (SELECT COUNT(*) FROM customers) AS total_customers,
         (SELECT COUNT(*) FROM employees) AS total_employees`
    )
    .get();
  res.json({ summary: totals });
});

platformRouter.get('/backup', requirePlatformOwner, (req: AuthenticatedRequest, res: Response) => {
  const tables = [
    'businesses', 'subscription_payments', 'announcements', 'support_tickets', 'platform_settings',
    'customers', 'pattis', 'storage_assignments', 'patti_movements', 'rent_entries', 'rent_receipts',
    'ice_sales', 'ice_sale_returns', 'customer_receipts', 'ice_production_batches', 'stock_movements',
    'suppliers', 'supplier_purchases', 'purchase_returns', 'supplier_payments', 'employees',
    'employee_shifts', 'attendance_records', 'attendance_corrections', 'leave_applications',
    'salary_advances', 'salary_payments', 'expenses', 'cashbook_entries', 'accounts',
    'journal_entries', 'journal_lines',
  ];
  const dump: Record<string, unknown[]> = {};
  for (const t of tables) {
    dump[t] = db.prepare(`SELECT * FROM ${t}`).all();
  }
  logAudit(null, req.auth!.username, 'EXPORT', 'database_backup', null, 'Generated JSON database backup');
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', `attachment; filename="ice_cold_pro_backup_${todayIsoDate()}.json"`);
  res.send(JSON.stringify({ exportedAt: new Date().toISOString(), tables: dump }, null, 2));
});

platformRouter.get('/audit', requirePlatformOwner, (_req: AuthenticatedRequest, res: Response) => {
  const logs = db
    .prepare(
      `SELECT id, actor_username, action, entity_type, entity_id, summary, created_at
       FROM audit_logs WHERE business_id IS NULL ORDER BY id DESC LIMIT 150`
    )
    .all();
  res.json({ logs });
});
