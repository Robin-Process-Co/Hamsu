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
};

export type OwnReceipts = {
  invoiceId: string;
  upload: { open: boolean; reason: string | null };
  receipts: PayerReceipt[];
};
