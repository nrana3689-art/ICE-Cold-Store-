export type UserRole = 'platform_owner' | 'business_admin' | 'staff';

export type StaffRoleName =
  | 'Business Admin'
  | 'Manager'
  | 'Accountant'
  | 'Cashier'
  | 'Cold Store Operator'
  | 'Ice Factory Operator'
  | 'Attendance Manager'
  | 'Viewer';

export interface UserPermissions {
  view: boolean;
  add: boolean;
  edit: boolean;
  delete: boolean;
  approve: boolean;
  print: boolean;
  export: boolean;
  attendance: boolean;
  modules: string[];
}

export interface AuthUser {
  id: number;
  username: string;
  role: UserRole;
  staffRole?: StaffRoleName;
  permissions?: UserPermissions;
  businessId: number | null;
  businessName?: string | null;
  moduleScope?: string | null;
  plan?: string | null;
  subscriptionExpiry?: string | null;
}

export interface TenantBusiness {
  id: number;
  name: string;
  module_scope: string;
  plan: string;
  status: 'active' | 'suspended';
  subscription_expiry: string | null;
  admin_username: string | null;
  created_at: string;
  customer_count?: number;
  patti_count?: number;
  sales_count?: number;
  employee_count?: number;
}

export interface SubscriptionPaymentRow {
  id: number;
  business_id: number;
  business_name: string;
  payment_date: string;
  amount: number;
  plan: string;
  period_months: number;
  method: string;
  reference_no: string;
  notes: string;
}

export interface AnnouncementRow {
  id: number;
  title: string;
  message: string;
  severity: 'info' | 'warning' | 'urgent';
  active: number;
  created_by: string;
  created_at: string;
}

export interface SupportTicketRow {
  id: number;
  business_id: number;
  business_name?: string;
  submitted_by: string;
  subject: string;
  message: string;
  status: 'open' | 'in_progress' | 'resolved';
  owner_reply: string;
  created_at: string;
  updated_at: string;
}

export interface CustomerRow {
  id: number;
  customer_code: string;
  name: string;
  phone: string;
  cnic: string;
  address: string;
  opening_balance: number;
  notes: string;
  ice_due: number;
  rent_due: number;
  total_due: number;
}

export interface PattiRow {
  id: number;
  patti_code: string;
  chamber: string;
  capacity_note: string;
  active_assignment_id: number | null;
  occupant_name: string | null;
}

export interface AssignmentRow {
  id: number;
  patti_id: number;
  patti_code: string;
  chamber: string;
  customer_id: number;
  customer_name: string;
  commodity: string;
  quantity_note: string;
  location_note: string;
  initial_patti_qty: number;
  remaining_patti_qty: number;
  rent_mode: 'daily' | 'monthly';
  rate_per_patti: number;
  grace_days: number;
  start_date: string;
  end_date: string | null;
  status: 'active' | 'closed';
}

export interface PattiMovementRow {
  id: number;
  assignment_id: number;
  patti_code: string;
  chamber: string;
  customer_name: string;
  commodity: string;
  movement_date: string;
  movement_type: 'receive' | 'deliver' | 'damage' | 'missing';
  patti_qty: number;
  weight_kg: number;
  challan_no: string;
  vehicle_no: string;
  notes: string;
}

export interface SupplierRow {
  id: number;
  name: string;
  phone: string;
  address: string;
  category: string;
  opening_payable: number;
  total_purchases: number;
  current_payable: number;
}

export interface ShiftRow {
  id: number;
  name: string;
  duty_start: string;
  arrival_deadline: string;
  grace_minutes: number;
  closing_time: string;
  late_deduction_enabled: number;
  late_grace_count: number;
  late_penalty_fraction: number;
  is_default: number;
}

export interface EmployeeRow {
  id: number;
  employee_code: string;
  name: string;
  designation: string;
  department: string;
  phone: string;
  address: string;
  joining_date: string;
  salary_type: 'monthly' | 'daily';
  monthly_salary: number;
  daily_wage: number;
  shift_id: number | null;
  shift_name?: string;
  shift_duty_start?: string;
  status: 'active' | 'inactive';
}

export type AttendanceStatusType =
  | 'present'
  | 'late'
  | 'absent'
  | 'half_day'
  | 'paid_leave'
  | 'unpaid_leave'
  | 'weekly_off'
  | 'holiday'
  | 'on_duty'
  | 'leave'
  | 'pending';

export interface DailyAttendanceRow {
  id: number | null;
  employee_id: number;
  employee_code: string;
  name: string;
  designation: string;
  department: string;
  duty_start: string;
  attendance_date: string;
  status: AttendanceStatusType;
  check_in: string | null;
  check_out: string | null;
  late_minutes: number;
  working_hours: number;
  source: string;
  modified_by: string;
  notes: string;
}

export interface PayrollPreviewRow {
  employee_id: number;
  employee_code: string;
  name: string;
  designation: string;
  department: string;
  salary_type: 'monthly' | 'daily';
  daily_wage: number;
  status: string;
  payroll_month: string;
  days_in_month: number;
  present_days: number;
  late_days: number;
  absent_days: number;
  half_days: number;
  paid_leave_days: number;
  unpaid_leave_days: number;
  weekly_off_days: number;
  holiday_days: number;
  on_duty_days: number;
  pending_days: number;
  paid_working_days: number;
  total_late_minutes: number;
  total_working_hours: number;
  base_salary: number;
  absent_deduction: number;
  late_deduction: number;
  advances_taken: number;
  net_salary: number;
  paid_to_date: number;
  remaining_balance: number;
}

export interface AccountRow {
  id: number;
  code: string;
  name: string;
  account_type: 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';
  system_key: string | null;
  is_system: number;
  total_debit: number;
  total_credit: number;
  balance: number;
}

export interface JournalEntryRow {
  id: number;
  entry_date: string;
  voucher_type: string;
  voucher_no: string;
  narration: string;
  reference_type: string;
  created_by: string;
  lines: Array<{
    id: number;
    account_id: number;
    code: string;
    name: string;
    debit: number;
    credit: number;
  }>;
}
