/**
 * Serializable shapes returned by the customer account dashboard loader.
 * Kept free of `server-only` so client components can consume them.
 */

export type AccountEnquiry = {
  id: string;
  reference: string;
  status: string;
  enquiryType: string;
  serviceName: string | null;
  serviceSlug: string | null;
  propertyType: string | null;
  projectArea: string | null;
  expectedBudget: string | null;
  expectedTimeline: string | null;
  quoteAmount: number | null;
  quoteToken: string | null;
  quotationNumber: string | null;
  quotationStatus: string | null;
  customerDecision: string | null;
  validUntil: string | null;
  createdAt: string;
  updatedAt: string;
  orderId: string | null;
  orderReference: string | null;
  orderStatus: string | null;
  paidPaise: number;
  duePaise: number;
  latestInvoiceId: string | null;
};

export type AccountPayment = {
  id: string;
  status: string;
  gatewayStatus: string | null;
  amountPaise: number;
  method: string | null;
  utr: string | null;
  failureReason: string | null;
  createdAt: string;
  confirmedAt: string | null;
  orderReference: string;
  enquiryReference: string;
};

export type AccountInvoice = {
  id: string;
  invoiceNumber: string;
  docType: string;
  totalPaise: number;
  paidPaise: number;
  issuedAt: string;
  enquiryReference: string;
};

export type AccountProjectHistory = {
  id: string;
  fromStatus: string | null;
  toStatus: string;
  toLabel: string;
  note: string | null;
  changedBy: string | null;
  createdAt: string;
};

export type AccountProject = {
  id: string;
  projectCode: string;
  title: string;
  status: string;
  statusLabel: string;
  startDate: string | null;
  estimatedEndDate: string | null;
  actualEndDate: string | null;
  assignedManagerEmail: string | null;
  notes: string | null;
  orderReference: string | null;
  enquiryReference: string | null;
  updatedAt: string;
  history: AccountProjectHistory[];
};

export type AccountNotification = {
  id: string;
  eventType: string;
  title: string;
  message: string;
  link: string | null;
  readAt: string | null;
  createdAt: string;
};

export type AccountOverview = {
  enquiries: AccountEnquiry[];
  payments: AccountPayment[];
  invoices: AccountInvoice[];
  projects: AccountProject[];
  notifications: AccountNotification[];
  unreadCount: number;
};
