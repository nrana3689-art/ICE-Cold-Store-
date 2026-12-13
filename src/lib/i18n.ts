export type LangCode = 'en' | 'ur';
export type ThemeMode = 'light' | 'dark';

const DICTIONARY: Record<string, { en: string; ur: string }> = {
  appTitle: { en: 'ICE & COLD STORE PRO', ur: 'آئس اینڈ کولڈ اسٹور پرو' },
  appSubtitle: { en: 'Multi-Tenant SaaS ERP', ur: 'ملٹی ٹیننٹ ای آر پی سسٹم' },
  signIn: { en: 'Sign In', ur: 'لاگ ان کریں' },
  signOut: { en: 'Sign Out', ur: 'لاگ آؤٹ' },
  setupOwner: { en: 'Initialize Platform Owner', ur: 'پلیٹ فارم اونر سیٹ اپ' },
  username: { en: 'Username', ur: 'صارف نام' },
  password: { en: 'Password', ur: 'پاس ورڈ' },
  lightMode: { en: 'Light', ur: 'لائٹ' },
  darkMode: { en: 'Dark', ur: 'ڈارک' },
  installApp: { en: 'Install App', ur: 'ایپ انسٹال کریں' },
  offlineMode: { en: 'Offline Mode', ur: 'آف لائن موڈ' },
  onlineMode: { en: 'Online', ur: 'آن لائن' },
  syncNow: { en: 'Sync Queue', ur: 'سنک کریں' },
  print: { en: 'Print', ur: 'پرنٹ' },
  cancel: { en: 'Cancel', ur: 'منسوخ' },
  save: { en: 'Save', ur: 'محفوظ کریں' },
  close: { en: 'Close', ur: 'بند کریں' },
  search: { en: 'Search...', ur: 'تلاش کریں...' },
  date: { en: 'Date', ur: 'تاریخ' },
  amount: { en: 'Amount', ur: 'رقم' },
  status: { en: 'Status', ur: 'حیثیت' },
  actions: { en: 'Actions', ur: 'اقدامات' },
  notes: { en: 'Notes', ur: 'نوٹس' },
  method: { en: 'Method', ur: 'طریقہ' },

  // Navigation modules
  navDashboard: { en: 'Dashboard', ur: 'ڈیش بورڈ' },
  navCustomers: { en: 'Customers & Receipts', ur: 'کسٹمرز اور وصولیاں' },
  navColdStore: { en: 'Cold Store & Rent', ur: 'کولڈ اسٹور اور کرایہ' },
  navIceFactory: { en: 'Ice Factory & Stock', ur: 'آئس فیکٹری اور اسٹاک' },
  navSuppliers: { en: 'Suppliers & Purchases', ur: 'سپلائرز اور خریداری' },
  navAccounting: { en: 'Accounting & Ledgers', ur: 'اکاؤنٹنگ اور لیجر' },
  navHr: { en: 'HR, Attendance & Payroll', ur: 'حاضری اور تنخواہیں' },
  navFinance: { en: 'Cashbook, Expenses & Exports', ur: 'کیش بک اور اخراجات' },
  navStaff: { en: 'Staff & Support', ur: 'اسٹاف اور سپورٹ' },

  // Dashboard
  totalCustomers: { en: 'Total Customers', ur: 'کل کسٹمرز' },
  storedPatti: { en: 'Stored Patti Qty', ur: 'محفوظ پٹی تعداد' },
  occupiedPattis: { en: 'Occupied / Total Pattis', ur: 'مصروف / کل پٹیاں' },
  todayPattiActivity: { en: "Today's Patti Flow", ur: 'آج کی پٹی آمد و ترسیل' },
  monthlyRent: { en: 'Monthly Rent Billed', ur: 'ماہانہ کرایہ بل' },
  pendingRent: { en: 'Pending Rent', ur: 'واجب الادا کرایہ' },
  monthlyProduction: { en: 'Monthly Ice Production', ur: 'ماہانہ برف پیداوار' },
  dailyIceSales: { en: "Today's Ice Sales", ur: 'آج کی برف فروخت' },
  dailyExpenses: { en: "Today's Expenses", ur: 'آج کے اخراجات' },
  monthlyNetProfit: { en: 'Monthly Net Profit', ur: 'ماہانہ خالص منافع' },
  customerReceivables: { en: 'Customer Receivables', ur: 'کسٹمر واجبات' },
  supplierPayables: { en: 'Supplier Payables', ur: 'سپلائر واجبات' },
  cashbookBalance: { en: 'Cashbook Net Balance', ur: 'کیش بک بیلنس' },
  attendanceToday: { en: 'Attendance Today', ur: 'آج کی حاضری' },
  importantAlerts: { en: 'Operational Alerts', ur: 'اہم الرٹس' },
  announcements: { en: 'Platform Announcements', ur: 'پلیٹ فارم اعلانات' },

  // Accounting
  chartOfAccounts: { en: 'Chart of Accounts', ur: 'چارٹ آف اکاؤنٹس' },
  vouchers: { en: 'Journal & Vouchers', ur: 'جرنل اور واؤچرز' },
  generalLedger: { en: 'General Ledger', ur: 'جنرل لیجر' },
  trialBalance: { en: 'Trial Balance', ur: 'ٹرائل بیلنس' },
  profitLoss: { en: 'Profit & Loss', ur: 'نفع و نقصان' },
  balanceSheet: { en: 'Balance Sheet', ur: 'بیلنس شیٹ' },

  // HR & Attendance
  dailyAttendance: { en: 'Daily Attendance', ur: 'روزانہ حاضری' },
  monthlySheet: { en: 'Monthly Matrix', ur: 'ماہانہ حاضری شیٹ' },
  leaves: { en: 'Leaves', ur: 'رخصتیں' },
  payroll: { en: 'Payroll & Advances', ur: 'تنخواہیں اور ایڈوانس' },
  employees: { en: 'Employees', ur: 'ملازمین' },
  shifts: { en: 'Shifts & Policy', ur: 'شفٹ اور پالیسی' },
};

export function translate(lang: LangCode, key: string, fallback?: string): string {
  const entry = DICTIONARY[key];
  if (!entry) return fallback ?? key;
  return entry[lang] || entry.en;
}

export function getSavedLang(): LangCode {
  try {
    const val = localStorage.getItem('erp_lang');
    return val === 'ur' ? 'ur' : 'en';
  } catch {
    return 'en';
  }
}

export function applyLangToDocument(lang: LangCode): void {
  try {
    localStorage.setItem('erp_lang', lang);
  } catch {
    // ignore storage quota errors
  }
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'ur' ? 'rtl' : 'ltr';
}

export function getSavedTheme(): ThemeMode {
  try {
    const val = localStorage.getItem('erp_theme');
    return val === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export function applyThemeToDocument(theme: ThemeMode): void {
  try {
    localStorage.setItem('erp_theme', theme);
  } catch {
    // ignore
  }
  if (theme === 'dark') {
    document.documentElement.classList.add('dark');
  } else {
    document.documentElement.classList.remove('dark');
  }
}
