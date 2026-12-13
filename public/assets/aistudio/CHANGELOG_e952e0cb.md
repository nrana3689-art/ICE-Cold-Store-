# Changelog

## SaaS foundation update
- Added a separate Platform Owner account/token and `/owner` console.
- Added tenant creation with one Business Admin per customer business.
- Added tenant plan, expiry, activate/suspend and admin-password reset controls.
- Added tenant access checks and an additive migration for existing MVP databases.
- Retained the existing Cold Store and Ice Factory MVP modules.
- Verified tenant isolation and platform/business role boundaries with local integration checks.

## Attendance upgrade — 2026-12-13
- Added configurable business attendance shift settings (default 08:00 start, 09:00 deadline, 5-minute grace).
- Added check-in/check-out time fields, manual/digital source, and calculated late minutes.
- Arrival through 09:05 is Present; 09:06 onward is Late. Late minutes count after the grace cutoff.
- Added daily attendance sheet API and dashboard table with Present/Late/Absent/Pending summary.
- Missing attendance remains Pending Verification; it is not automatically marked Absent.
- Late days count as paid working days in the existing payroll preview; no late salary deduction is enabled by default.
- Added additive database migrations for existing SQLite/PostgreSQL databases.

## Development build v4 — 2026-12-13
- Added supplier register, supplier purchases, supplier settlements and payable balances.
- Added ice production batches with wastage posting to a block/kg stock movement ledger.
- Added stock adjustment and stock summary screens; tracked stock is consumed on ice sales and insufficient stock is rejected.
- Added cashbook, supplier payment/receipt records and a finance management summary.
- Paid ice sales, rent receipts and paid expenses now post matching cashbook entries.
- Added UI sections for Production & Stock, Suppliers & Purchases, and Cashbook & Finance.
- Verified Python compilation, JavaScript syntax and integration checks for tenant isolation, attendance late detection, stock accounting, supplier balances and cashbook.


## Customer receipts and payroll payment controls — 2026-12-13
- Added customer receipt records and a Business Admin form to receive payments against ice invoices or cold-storage rent.
- Ice receipts are allocated to oldest outstanding invoices first; rent receipts are recorded against the customer rent account.
- Customer receipt overpayments are rejected rather than leaving unallocated money in the account. Applied receipts post to the cashbook.
- Payroll preview now shows paid-to-date and remaining salary for each employee.
- Salary payment form added; the API blocks a payment that exceeds the remaining calculated net payroll for that employee and month.
- Verified customer receipt allocation, ledger balance, overpayment handling, payroll balances and salary overpayment rejection with integration tests.


## Development build v6 — 2026-12-13
- Added customer statement view with dated transactions and running balances in the Business Admin panel.
- Added supplier statement view with opening payable, purchases, purchase-time payments and later supplier settlements.
- Added date-range financial summary endpoint.
- Added authenticated, tenant-scoped CSV exports for sales, rent, expenses, purchases, cashbook, attendance and salary payments.
- Added report date filters and download controls to the Finance screen.
- Verified report APIs, CSV response headers, date-range validation and supplier closing payable against a fresh SQLite test database.
