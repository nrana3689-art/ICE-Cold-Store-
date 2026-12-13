# ICE & COLD STORE PRO ERP

A separate multi-tenant ERP starter for businesses that operate an ice factory, a cold store, or both. This project is independent from NAVEED SOFT ERP.

## Account structure

- **Platform Owner / Super Admin:** the software provider. Controls tenant registration, activation/suspension, plan, subscription expiry and business-admin password resets. The platform owner is not the owner of any tenant's factory or cold store.
- **Business Admin:** each customer business has its own admin login. One admin manages both its Cold Storage and Ice Factory operations.
- **Tenant isolation:** operational records are scoped to the business ID. Business admins cannot access platform-owner endpoints or another tenant's records.

## Implemented in this package

- Platform owner bootstrap and separate login role
- Owner dashboard at `/owner`
- Create customer businesses and their first admin login
- Activate/suspend tenants; set plan and subscription expiry
- Reset a tenant admin password
- Subscription expiry and suspended-account login/API blocking
- Business-admin login and tenant-scoped records
- Customers and customer ledger
- Customer receipts allocated against oldest outstanding ice invoices or cold-storage rent; overpayments are rejected and receipts post to cashbook
- Patti register, storage assignments, daily/monthly rent generation and rent receipts
- Ice sales by block/silli or kg
- Employee profiles, manual/digital attendance, configurable shift and grace rules, daily attendance sheet, automatic late detection and payroll preview
- Expense records and dashboard
- Audit entries for core business create/update operations
- SQLite local mode and PostgreSQL connection support

## Additional modules in development build v6

- Supplier register, supplier purchases, supplier payments and payable balances
- Ice production batches, wastage, block/kg stock ledger and stock adjustments
- Stock deduction on sales after stock tracking has been initialized; insufficient tracked stock is rejected
- Cashbook receipts/payments and a management finance summary
- Paid sales, rent receipts, customer receipts, expenses, supplier payments and payroll payments can create cashbook entries
- Monthly payroll preview includes salary paid-to-date and remaining balance; overpayments beyond the calculated net salary are rejected
- Customer and supplier statement screens with running balances
- Date-range financial summary and authenticated CSV exports for sales, rent, expenses, purchases, cashbook, attendance and salary payments

## Important: not yet a complete commercial release

This is an **updated SaaS foundation + the operational MVP with additional reporting**, not a finished enterprise ERP. The following are still outstanding and must be developed and tested before commercial production use:

- Full double-entry accounting, chart of accounts, trial balance, balance sheet and finalized profit/loss
- Raw-material consumption, production costing, production planning and advanced stock valuation
- Purchase line items, purchase returns, complete supplier settlement allocation and payable aging
- Payroll finalization/locking, advances, overtime and payslips (salary payments and overpayment protection are now implemented)
- Electricity meter readings, bills and year-wise comparisons
- Per-employee/department shifts, complete tenant staff roles and granular permissions
- Subscription invoices, payment collection, renewals and automated reminders
- Urdu translations and right-to-left UI
- Offline-first PWA, local transaction queue and conflict-safe synchronization
- PDF reports, native XLSX exports and professional print layouts (core register CSV exports are available)
- OCR/import workflow for scanned documents and spreadsheets
- Automated backup/restore, production database migrations, rate limiting, MFA and external security review
- Automated full acceptance test suite and cloud deployment verification

Do not use this package as a production accounting system until these milestones and the deployment/security checks are completed.

## Windows 11 local setup

1. Extract the ZIP.
2. Open PowerShell in the `ice-cold-store-pro` folder.
3. Create and activate the virtual environment:

   ```powershell
   py -m venv .venv
   .\.venv\Scripts\Activate.ps1
   pip install -r requirements.txt
   ```

4. Set new private secrets for this installation (do not reuse example values):

   ```powershell
   $env:APP_SECRET = "put-a-long-random-secret-here"
   $env:OWNER_SETUP_KEY = "put-a-different-long-random-key-here"
   uvicorn app.main:app --reload
   ```

5. Open `http://127.0.0.1:8000/docs`.
6. Create the **Platform Owner** once using `POST /api/platform/setup`:

   ```json
   {
     "setup_key": "the-OWNER_SETUP_KEY-you-set-in-PowerShell",
     "username": "your-platform-owner-login",
     "password": "a-unique-password-at-least-12-characters"
   }
   ```

7. Open `http://127.0.0.1:8000`, sign in with the platform owner credentials, and the browser will open `/owner`.
8. From the Owner Panel, create each customer business and its Business Admin login. Give the admin credentials privately to that customer.
9. Each customer signs in at the same login page using their own business admin username/password. Their panel contains both Cold Store and Ice Factory modules.

### Existing MVP database

The app adds the new tenant status/plan/expiry columns when it starts. Back up the existing SQLite database before upgrading. Existing business users remain business users; create the separate Platform Owner account using the one-time setup endpoint.

## Attendance rules in this milestone

- Default duty start: 08:00.
- Arrival deadline: 09:00 with 5-minute grace.
- Arrival through 09:05 is Present; 09:06 onward is Late.
- Late minutes are calculated after the grace cutoff (09:15 = 10 late minutes).
- Both manual admin entry and digital check-in are supported.
- Daily attendance sheet shows check-in, check-out, late minutes and status.
- Missing records remain Pending Verification, not automatically Absent.
- Late days count as paid days in payroll preview; no automatic late salary deduction is enabled by default.
- Current milestone uses one default shift per business; employee/department-specific shifts remain future work.

See `docs/ATTENDANCE.md` for API details and examples.

## Cloud deployment

Use PostgreSQL and a managed web host. Set:

- `DATABASE_URL` to a SQLAlchemy PostgreSQL URL (`postgresql+psycopg://...`)
- `APP_SECRET` to a strong random secret
- `OWNER_SETUP_KEY` to a different strong random secret
- `APP_NAME` optionally

Build: `pip install -r requirements.txt`

Start: `uvicorn app.main:app --host 0.0.0.0 --port $PORT`

Before exposing this app to customers, add managed backups, HTTPS, database migration management, rate limiting, MFA, monitoring, secret management and an independent security review. Do not commit `.env` or share owner credentials.

## Rent rules in this milestone

- Rent mode is selected per patti assignment: daily or monthly.
- Daily rent is per-patti daily rate × occupied calendar days.
- Monthly rent is prorated by occupied calendar days in each calendar month.
- Assignment start/end dates are inclusive.
- A patti cannot have overlapping assignments within the same business.
- Duplicate generation for the same assignment and exact period is skipped.
- Rent generation and rent receipt are separate events.
- Rate changes should close the old assignment and create a new assignment with the new effective rate.

## API docs

While the server is running: `http://127.0.0.1:8000/docs`
