export const FINANCE_PURPOSES = [
  'Tuition Fee Payment (Full / Installment)',
  'Downpayment / Enrollment Assessment',
  'Miscellaneous & Lab Fees',
  'Graduation & Diploma Clearance',
  'Transcript of Records (TOR) & Certification Fee',
  'Scholarship & Grant Verification',
  'Refund & Account Overpayment Inquiries',
  'Special Assessment / Late Exam Permit',
];

export const TIME_SLOTS = [
  '08:00 AM - 08:30 AM',
  '08:30 AM - 09:00 AM',
  '09:00 AM - 09:30 AM',
  '09:30 AM - 10:00 AM',
  '10:00 AM - 10:30 AM',
  '10:30 AM - 11:00 AM',
  '11:00 AM - 11:30 AM',
  '11:30 AM - 12:00 PM',
  '01:00 PM - 01:30 PM',
  '01:30 PM - 02:00 PM',
  '02:00 PM - 02:30 PM',
  '02:30 PM - 03:00 PM',
  '03:00 PM - 03:30 PM',
  '03:30 PM - 04:00 PM',
  '04:00 PM - 04:30 PM',
  '04:30 PM - 05:00 PM',
];

export const SERVICE_COUNTERS = [
  'Window 1 - Tuition & Cash Collections',
  'Window 2 - Check Payments & Bank Transfers',
  'Window 3 - Scholarships & Discounts',
  'Window 4 - Clearance & Document Validation',
];

// Maximum allowed student bookings per 30-minute time slot
export const MAX_SLOT_CAPACITY = 10;

export const PAYMENT_STATUSES = [
  { value: 'PAID', label: 'Paid (Full)' },
  { value: 'PARTIAL', label: 'Partial Payment' },
  { value: 'UNPAID', label: 'Unpaid / No Payment' },
  { value: 'FOR_FOLLOW_UP', label: 'For Follow-Up' },
] as const;

export function getDisplayReferenceNumber(appt: { id: string; referenceNumber?: string | null }) {
  return appt.referenceNumber || `UA-${appt.id.slice(-8).toUpperCase()}`;
}

export const SAFE_USER_SELECT = {
  id: true,
  email: true,
  firstName: true,
  lastName: true,
  phone: true,
  studentId: true,
  role: true,
  createdAt: true,
} as const;

