/** What a payer reads of its own fee invoice (Decision D-179). Amounts are decimal strings in IRR. */
export type PayerInvoice = {
  invoiceId: string;
  invoiceNumber: string;
  opportunityId: string;
  opportunityTitle: string | null;
  liableSide: string;
  feeBasisAmount: string;
  feeAmount: string;
  feeRatePercent: string;
  status: string;
  outstanding: boolean;
  /** The whole fee while unpaid, otherwise 0. */
  outstandingAmount: string;
  issuedAt: string;
  settledAt: string | null;
  /** `payment_confirmation_withdrawn` while unpaid after a withdrawal. */
  statusNotice: string | null;
  /** A test invoice of a listed test account (D-362 item 4). Absent from a service that does not say it yet. */
  syntheticTest?: boolean;
};

export type PayerConfirmation = {
  sequence: number;
  paidAt: string | null;
  confirmedAt: string;
  state: string;
  withdrawnAt: string | null;
};

export type PayerInvoiceDetail = PayerInvoice & {
  confirmations: PayerConfirmation[];
  history: { previousStatus: string; resultingStatus: string; recordedAt: string }[];
};

/** One receipt as its sender reads it (`Docs/proposals/payment-receipt-routes.md` §2). Evidence only, never a payment. */
export type PayerReceipt = {
  receiptId: string;
  transactionReference: string | null;
  reviewStatus: string;
  uploadedAt: string;
  rejectionReason: string | null;
  /** The entered text of that reason in each language. Absent or null where none was entered: the page has its own. */
  rejectionReasonText?: { fa: string | null; en: string | null } | null;
};

/** Where the fee is paid, as entered in the Admin panel. Plain text, and never shown without the mark of a test. */
export type FeeAccount = { text: string; test: boolean };

export type OwnReceipts = {
  invoiceId: string;
  /** The deadline of the open debt; null while it is paused and where none is stated. */
  dueAt?: string | null;
  /** True while the deadline is not running. The payer is told that, and nothing about why. */
  restrictionPaused?: boolean | null;
  feeAccount?: FeeAccount | null;
  /** The server clock less this browser's when the answer arrived; null where the answer carried no time. */
  offsetMs?: number | null;
  upload: { open: boolean; reason: string | null };
  receipts: PayerReceipt[];
};
