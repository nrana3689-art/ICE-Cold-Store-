import { Router } from 'express';
import type { Response } from 'express';
import { db, logAudit, seedDefaultAccounts, postBalancedJournal } from './db.ts';
import {
  requireBusinessAdmin,
  requirePermission,
  todayIsoDate,
  type AuthenticatedRequest,
} from './auth.ts';
import { isValidIsoDate, round2 } from './erpLogic.ts';

export const accountingRouter = Router();

accountingRouter.get('/accounts', requireBusinessAdmin, (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  seedDefaultAccounts(bizId);

  const rows = db
    .prepare(
      `SELECT a.*,
              COALESCE(SUM(jl.debit), 0) AS total_debit,
              COALESCE(SUM(jl.credit), 0) AS total_credit
       FROM accounts a
       LEFT JOIN journal_lines jl ON jl.account_id = a.id
       WHERE a.business_id = ?
       GROUP BY a.id
       ORDER BY a.code ASC`
    )
    .all(bizId) as Array<{
    id: number;
    code: string;
    name: string;
    account_type: 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';
    system_key: string | null;
    is_system: number;
    total_debit: number;
    total_credit: number;
  }>;

  const enriched = rows.map((a) => {
    const isDebitNormal = a.account_type === 'asset' || a.account_type === 'expense';
    const balance = isDebitNormal
      ? round2(a.total_debit - a.total_credit)
      : round2(a.total_credit - a.total_debit);
    return { ...a, balance };
  });

  res.json({ accounts: enriched });
});

accountingRouter.post(
  '/accounts',
  requireBusinessAdmin,
  requirePermission('add'),
  (req: AuthenticatedRequest, res: Response) => {
    const bizId = req.auth!.businessId!;
    const { code, name, account_type } = req.body ?? {};
    const cleanCode = typeof code === 'string' ? code.trim() : '';
    const cleanName = typeof name === 'string' ? name.trim() : '';
    if (!cleanCode || !cleanName) {
      res.status(400).json({ error: 'Account code and name are required.' });
      return;
    }
    if (!['asset', 'liability', 'equity', 'revenue', 'expense'].includes(account_type)) {
      res.status(400).json({ error: 'Invalid account type.' });
      return;
    }

    try {
      const ins = db
        .prepare(
          `INSERT INTO accounts (business_id, code, name, account_type, is_system)
           VALUES (?, ?, ?, ?, 0)`
        )
        .run(bizId, cleanCode, cleanName, account_type);
      logAudit(bizId, req.auth!.username, 'CREATE', 'account', Number(ins.lastInsertRowid), `Created account ${cleanCode} ${cleanName}`);
      res.status(201).json({ id: Number(ins.lastInsertRowid) });
    } catch {
      res.status(409).json({ error: `Account code "${cleanCode}" already exists.` });
    }
  }
);

accountingRouter.get('/journals', requireBusinessAdmin, (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const entries = db
    .prepare(
      `SELECT * FROM journal_entries WHERE business_id = ? ORDER BY entry_date DESC, id DESC LIMIT 150`
    )
    .all(bizId) as Array<{
    id: number;
    entry_date: string;
    voucher_type: string;
    voucher_no: string;
    narration: string;
    reference_type: string;
    created_by: string;
  }>;

  const lineStmt = db.prepare(
    `SELECT jl.id, jl.account_id, a.code, a.name, jl.debit, jl.credit
     FROM journal_lines jl
     JOIN accounts a ON a.id = jl.account_id
     WHERE jl.journal_entry_id = ?`
  );

  const full = entries.map((e) => ({
    ...e,
    lines: lineStmt.all(e.id),
  }));

  res.json({ journals: full });
});

accountingRouter.post(
  '/journals',
  requireBusinessAdmin,
  requirePermission('add'),
  (req: AuthenticatedRequest, res: Response) => {
    const bizId = req.auth!.businessId!;
    const { entry_date, voucher_type, narration, lines } = req.body ?? {};
    const cleanDate = typeof entry_date === 'string' ? entry_date.trim() : todayIsoDate();
    const cleanNarration = typeof narration === 'string' ? narration.trim() : '';
    const vType =
      voucher_type === 'receipt' || voucher_type === 'payment' || voucher_type === 'contra'
        ? voucher_type
        : 'journal';

    if (!isValidIsoDate(cleanDate)) {
      res.status(400).json({ error: 'Valid entry_date (YYYY-MM-DD) is required.' });
      return;
    }
    if (!cleanNarration) {
      res.status(400).json({ error: 'Narration is required.' });
      return;
    }
    if (!Array.isArray(lines) || lines.length < 2) {
      res.status(400).json({ error: 'At least two balanced journal lines are required.' });
      return;
    }

    const mappedLines: Array<{ accountId: number; debit: number; credit: number }> = [];
    for (const l of lines) {
      const accId = Number(l.account_id);
      const debit = round2(Number(l.debit ?? 0));
      const credit = round2(Number(l.credit ?? 0));
      const acc = db
        .prepare('SELECT id FROM accounts WHERE id = ? AND business_id = ?')
        .get(accId, bizId);
      if (!acc) {
        res.status(400).json({ error: 'Invalid account selected in journal line.' });
        return;
      }
      if (debit < 0 || credit < 0 || (debit > 0 && credit > 0)) {
        res.status(400).json({ error: 'Each journal line must have either debit or credit >= 0.' });
        return;
      }
      mappedLines.push({ accountId: accId, debit, credit });
    }

    db.exec('BEGIN IMMEDIATE');
    try {
      const jeId = postBalancedJournal({
        businessId: bizId,
        entryDate: cleanDate,
        voucherType: vType,
        narration: cleanNarration,
        createdBy: req.auth!.username,
        lines: mappedLines,
      });
      db.exec('COMMIT');
      logAudit(bizId, req.auth!.username, 'CREATE', 'journal_entry', jeId, `Posted ${vType} voucher: ${cleanNarration}`);
      res.status(201).json({ id: jeId });
    } catch (err) {
      db.exec('ROLLBACK');
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to post voucher.' });
    }
  }
);

accountingRouter.get('/accounting/ledger', requireBusinessAdmin, (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  const accountId = Number(req.query.account_id);
  const startDate = typeof req.query.start_date === 'string' && req.query.start_date ? req.query.start_date : '2000-01-01';
  const endDate = typeof req.query.end_date === 'string' && req.query.end_date ? req.query.end_date : todayIsoDate();

  const acc = db
    .prepare('SELECT * FROM accounts WHERE id = ? AND business_id = ?')
    .get(accountId, bizId) as { id: number; code: string; name: string; account_type: string } | undefined;

  if (!acc) {
    res.status(404).json({ error: 'Account not found.' });
    return;
  }

  const rows = db
    .prepare(
      `SELECT je.entry_date, je.voucher_no, je.voucher_type, je.narration, jl.debit, jl.credit
       FROM journal_lines jl
       JOIN journal_entries je ON je.id = jl.journal_entry_id
       WHERE je.business_id = ? AND jl.account_id = ? AND je.entry_date >= ? AND je.entry_date <= ?
       ORDER BY je.entry_date ASC, je.id ASC`
    )
    .all(bizId, accountId, startDate, endDate) as Array<{
    entry_date: string;
    voucher_no: string;
    voucher_type: string;
    narration: string;
    debit: number;
    credit: number;
  }>;

  const isDebitNormal = acc.account_type === 'asset' || acc.account_type === 'expense';
  let running = 0;
  const ledger = rows.map((r) => {
    running = round2(running + (isDebitNormal ? r.debit - r.credit : r.credit - r.debit));
    return { ...r, runningBalance: running };
  });

  res.json({ account: acc, ledger, closingBalance: running });
});

accountingRouter.get('/accounting/trial-balance', requireBusinessAdmin, (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  seedDefaultAccounts(bizId);
  const asOf = typeof req.query.as_of === 'string' && isValidIsoDate(req.query.as_of) ? req.query.as_of : todayIsoDate();

  const rows = db
    .prepare(
      `SELECT a.id, a.code, a.name, a.account_type,
              COALESCE(SUM(CASE WHEN je.entry_date <= ? THEN jl.debit ELSE 0 END), 0) AS debit_sum,
              COALESCE(SUM(CASE WHEN je.entry_date <= ? THEN jl.credit ELSE 0 END), 0) AS credit_sum
       FROM accounts a
       LEFT JOIN journal_lines jl ON jl.account_id = a.id
       LEFT JOIN journal_entries je ON je.id = jl.journal_entry_id AND je.business_id = a.business_id
       WHERE a.business_id = ?
       GROUP BY a.id
       ORDER BY a.code ASC`
    )
    .all(asOf, asOf, bizId) as Array<{
    id: number;
    code: string;
    name: string;
    account_type: string;
    debit_sum: number;
    credit_sum: number;
  }>;

  let totalDebit = 0;
  let totalCredit = 0;
  const lines = rows.map((r) => {
    const net = round2(r.debit_sum - r.credit_sum);
    const debitBal = net > 0 ? net : 0;
    const creditBal = net < 0 ? Math.abs(net) : 0;
    totalDebit = round2(totalDebit + debitBal);
    totalCredit = round2(totalCredit + creditBal);
    return {
      id: r.id,
      code: r.code,
      name: r.name,
      account_type: r.account_type,
      debit: debitBal,
      credit: creditBal,
    };
  });

  res.json({ asOf, lines, totalDebit, totalCredit, balanced: Math.abs(totalDebit - totalCredit) < 0.02 });
});

accountingRouter.get('/accounting/profit-loss', requireBusinessAdmin, (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  seedDefaultAccounts(bizId);
  const today = todayIsoDate();
  const startDate = typeof req.query.start_date === 'string' && isValidIsoDate(req.query.start_date)
    ? req.query.start_date
    : `${today.slice(0, 7)}-01`;
  const endDate = typeof req.query.end_date === 'string' && isValidIsoDate(req.query.end_date)
    ? req.query.end_date
    : today;

  const rows = db
    .prepare(
      `SELECT a.id, a.code, a.name, a.account_type,
              COALESCE(SUM(jl.debit), 0) AS debit_sum,
              COALESCE(SUM(jl.credit), 0) AS credit_sum
       FROM accounts a
       LEFT JOIN journal_lines jl ON jl.account_id = a.id
       LEFT JOIN journal_entries je ON je.id = jl.journal_entry_id AND je.business_id = a.business_id
         AND je.entry_date >= ? AND je.entry_date <= ?
       WHERE a.business_id = ? AND a.account_type IN ('revenue', 'expense')
       GROUP BY a.id
       ORDER BY a.code ASC`
    )
    .all(startDate, endDate, bizId) as Array<{
    id: number;
    code: string;
    name: string;
    account_type: 'revenue' | 'expense';
    debit_sum: number;
    credit_sum: number;
  }>;

  const revenues = rows
    .filter((r) => r.account_type === 'revenue')
    .map((r) => ({ code: r.code, name: r.name, amount: round2(r.credit_sum - r.debit_sum) }));
  const expenses = rows
    .filter((r) => r.account_type === 'expense')
    .map((r) => ({ code: r.code, name: r.name, amount: round2(r.debit_sum - r.credit_sum) }));

  const totalRevenue = round2(revenues.reduce((s, x) => s + x.amount, 0));
  const totalExpense = round2(expenses.reduce((s, x) => s + x.amount, 0));
  const netProfit = round2(totalRevenue - totalExpense);

  res.json({ startDate, endDate, revenues, expenses, totalRevenue, totalExpense, netProfit });
});

accountingRouter.get('/accounting/balance-sheet', requireBusinessAdmin, (req: AuthenticatedRequest, res: Response) => {
  const bizId = req.auth!.businessId!;
  seedDefaultAccounts(bizId);
  const asOf = typeof req.query.as_of === 'string' && isValidIsoDate(req.query.as_of) ? req.query.as_of : todayIsoDate();

  const rows = db
    .prepare(
      `SELECT a.code, a.name, a.account_type,
              COALESCE(SUM(CASE WHEN je.entry_date <= ? THEN jl.debit ELSE 0 END), 0) AS debit_sum,
              COALESCE(SUM(CASE WHEN je.entry_date <= ? THEN jl.credit ELSE 0 END), 0) AS credit_sum
       FROM accounts a
       LEFT JOIN journal_lines jl ON jl.account_id = a.id
       LEFT JOIN journal_entries je ON je.id = jl.journal_entry_id AND je.business_id = a.business_id
       WHERE a.business_id = ?
       GROUP BY a.id
       ORDER BY a.code ASC`
    )
    .all(asOf, asOf, bizId) as Array<{
    code: string;
    name: string;
    account_type: 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';
    debit_sum: number;
    credit_sum: number;
  }>;

  const assets = rows
    .filter((r) => r.account_type === 'asset')
    .map((r) => ({ code: r.code, name: r.name, amount: round2(r.debit_sum - r.credit_sum) }));
  const liabilities = rows
    .filter((r) => r.account_type === 'liability')
    .map((r) => ({ code: r.code, name: r.name, amount: round2(r.credit_sum - r.debit_sum) }));
  const equityItems = rows
    .filter((r) => r.account_type === 'equity')
    .map((r) => ({ code: r.code, name: r.name, amount: round2(r.credit_sum - r.debit_sum) }));

  const totalRev = rows
    .filter((r) => r.account_type === 'revenue')
    .reduce((s, r) => s + (r.credit_sum - r.debit_sum), 0);
  const totalExp = rows
    .filter((r) => r.account_type === 'expense')
    .reduce((s, r) => s + (r.debit_sum - r.credit_sum), 0);
  const retainedEarnings = round2(totalRev - totalExp);

  const equity = [...equityItems, { code: '3999', name: 'Current Period Net Profit / (Loss)', amount: retainedEarnings }];
  const totalAssets = round2(assets.reduce((s, a) => s + a.amount, 0));
  const totalLiabilities = round2(liabilities.reduce((s, l) => s + l.amount, 0));
  const totalEquity = round2(equity.reduce((s, e) => s + e.amount, 0));

  res.json({
    asOf,
    assets,
    liabilities,
    equity,
    totalAssets,
    totalLiabilities,
    totalEquity,
    totalLiabilitiesAndEquity: round2(totalLiabilities + totalEquity),
  });
});
