# ICE & COLD STORE PRO — Multi-Tenant SaaS ERP Guide

## 1. Runtime Architecture Disclosure
- **Backend**: Node.js (`v22+`) + Express + TypeScript (`server.ts`, `server/*.ts`) serving REST APIs under `/api/*` and mounting Vite in development (`dist/` static bundle in production).
- **Database**: Node built-in SQLite (`node:sqlite` / `DatabaseSync`) stored on disk at `DATABASE_PATH` (default `./data/erp.sqlite`) with strict WAL mode, foreign-key enforcement, and `business_id` tenant isolation across all tenant tables.
- **Note**: While the Master Development Prompt originally references Python FastAPI + PostgreSQL, this container runtime executes Node.js + Express + built-in SQLite (`node:sqlite`) on port `3000`. All functional ERP modules, multi-tenant isolation, RBAC, double-entry accounting, payroll, offline PWA sync, bilingual EN/UR RTL UI, and print/PDF reports are fully implemented on this stack.

---

## 2. Environment Variables & Deployment
Copy `.env.example` to `.env` for local or production deployment:

```bash
PORT=3000
DATABASE_PATH=./data/erp.sqlite
# Required in production so signed Bearer tokens remain valid across server restarts
AUTH_SECRET=replace-with-a-long-random-secret-key
# Optional: set to require a setup secret during initial Platform Owner registration
PLATFORM_SETUP_KEY=
```

### Build & Run
```bash
npm install
npm run build
npm run start
```
In development:
```bash
npm run dev
```

---

## 3. Platform Owner (Super Admin) Manual
1. **First-Time Initialization**: Open the app when no Platform Owner exists yet; the Setup screen prompts for a Platform Owner username and password (min 8 chars). No external setup key is required unless `PLATFORM_SETUP_KEY` is explicitly configured on the server.
2. **Tenant Businesses**: Create independent customer businesses (`Cold Store Only`, `Ice Factory Only`, or `Cold Store + Ice Factory`), assign an initial Business Admin account, edit module scope/plan/expiry, activate or suspend access, reset Business Admin passwords, or delete a business.
3. **Subscriptions & Payments**: Record tenant subscription payments (`Starter`, `Pro`, `Enterprise`, `period_months`) which automatically update `subscription_expiry`.
4. **Announcements & Support Tickets**: Broadcast platform-wide announcements (`info`, `warning`, `urgent`) to all active tenants, and reply/resolve support tickets submitted by businesses.
5. **System Settings & Backup**: Configure platform branding and download a full authenticated JSON snapshot backup (`GET /api/platform/backup`).

---

## 4. Business Admin & Staff RBAC Manual
Business Admins manage their own isolated tenant (`business_id`) and can create Staff accounts with 8 role presets (`Business Admin`, `Manager`, `Accountant`, `Cashier`, `Cold Store Operator`, `Ice Factory Operator`, `Attendance Manager`, `Viewer`) plus per-module access (`dashboard`, `customers`, `cold_store`, `ice_factory`, `suppliers`, `accounting`, `hr`, `finance`, `support`) and granular action permissions (`view`, `add`, `edit`, `delete`, `approve`, `print`, `export`, `attendance`).

---

## 5. Core Business Rules

### Cold Storage & Rent
- **Patti Assignments**: Overlap validation prevents double-booking a Patti during overlapping dates. Tracks `initial_patti_qty`, `remaining_patti_qty`, `location_note`, `grace_days`, `daily` or `monthly` rent mode.
- **Patti Movements**: Logs `receive`, `deliver`, `damage`, and `missing` movements with balance guards and printable delivery/receiving challans.
- **Rent Calculation**: Inclusive calendar day count, deducting configured `grace_days`. `daily` mode bills `billableDays * rate_per_patti`; `monthly` mode prorates per calendar month (`sliceDays / daysInCalendarMonth * rate_per_patti`). Duplicate period generation is blocked.

### Ice Factory & Stock
- **Production Batches**: Tracks `produced_qty`, `wastage_qty`, `damaged_qty`, `good_qty`, `weight_kg`, `shift`, and `utility_cost`. Good production automatically credits `stock_movements`.
- **Sales & Returns**: Supports `retail`/`wholesale` tiers, `discount_amount`, partial/full/credit payments, stock depletion checks, and `POST /api/sales/:id/return` (restores stock, lowers due or issues cash refund, and posts a balanced return journal).

### Double-Entry Accounting
- Seeded Chart of Accounts (`1000 Cash`, `1020 Bank`, `1100 AR`, `2000 AP`, `3000 Capital`, `4000 Ice Sales`, `4010 Cold Store Rent`, `4020 Sales Returns`, `5000 Purchases`, `5100 Salaries`, `5200 Expenses`, `5210 Utilities`).
- Every ERP financial transaction (Ice Sale, Sale Return, Customer Receipt, Rent Charge, Rent Receipt, Supplier Purchase, Purchase Return, Supplier Payment, Expense, Cashbook Manual Entry, Salary Advance, Salary Payment) automatically posts a balanced double-entry journal (`SUM(debit) === SUM(credit)`).
- Supports Manual Journal/Receipt/Payment/Contra vouchers, General Ledger, Trial Balance, Profit & Loss, and Balance Sheet with Print/PDF output.

### HR, Shift Attendance & Payroll
- **Arrival Rules**: Default shift (`08:00` start, `09:00` deadline + `5m` grace -> through `09:05` = `present`; `09:06`+ = `late` with exact minutes after grace).
- **Digital Check-In / Out**: Prevents duplicate digital check-ins on the same date (`409 Conflict`) and calculates `working_hours` on check-out. Manual updates create immutable records in `attendance_corrections`.
- **Payroll**: Supports both `monthly` salaried and `daily` wage employees, paid/unpaid leaves, optional late deduction policy, salary advances, overtime, other deductions, and overpayment guards.

### Offline PWA & Bilingual Support
- **Offline Mode**: Cached dashboard snapshots (`localStorage` keyed by `businessId`) allow offline viewing. Offline attendance check-ins and paid expenses queue locally with unique `client_tx_id`s and synchronize idempotently via `POST /api/offline/sync`.
- **Languages & Theme**: Switch between English (LTR) and Urdu (`اردو` RTL) plus Light/Dark mode from the header bar.
