export type UserRole = 'STUDENT' | 'PARENT' | 'STAFF' | 'CASHIER' | 'ADMIN' | 'KIOSK';

export type AppointmentStatus =
  | 'PENDING'
  | 'CONFIRMED'
  | 'CHECKED_IN'
  | 'SERVING'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'MISSED'
  | 'EXPIRED';

export type PaymentStatus = 'PAID' | 'PARTIAL' | 'UNPAID' | 'FOR_FOLLOW_UP';

export interface UserSession {
  id: string;
  email: string | null;
  phone?: string | null;
  phoneVerified?: boolean;
  role: UserRole;
  firstName: string;
  lastName: string;
  studentId?: string | null;
  tokenVersion?: number;
}

export interface AppointmentWithUser {
  id: string;
  referenceNumber?: string | null;
  userId: string;
  purpose: string;
  appointmentDate: string | Date;
  timeSlot: string;
  status: AppointmentStatus;
  qrToken: string;
  queueNumber?: number | null;
  counterName?: string | null;
  remarks?: string | null;
  paymentStatus?: PaymentStatus | string | null;
  staffRemarks?: string | null;
  reminderSent?: boolean;
  checkInTime?: string | Date | null;
  servedTime?: string | Date | null;
  completedTime?: string | Date | null;
  createdAt: string | Date;
  updatedAt: string | Date;
  user: {
    id: string;
    email: string;
    firstName: string;
    lastName: string;
    phone?: string | null;
    studentId?: string | null;
    role: string;
  };
}

export interface QueueSummary {
  nowServing: AppointmentWithUser | null;
  servingList: AppointmentWithUser[];
  waitingQueue: AppointmentWithUser[];
  completedTodayCount: number;
  totalWaitingCount: number;
  estimatedWaitMinutes: number;
}

