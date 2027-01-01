/**
 * Switch of the payer's receipt routes. Off unless the environment says exactly "true"; read from
 * the environment only, never from mutable configuration, and nothing in the repository sets it.
 * While it is off the routes answer 503 and read nothing. A receipt is evidence only: this switch
 * confirms no payment and activates no financial operation.
 */
export const receiptRoutesEnabled = (): boolean => process.env.PAYMENT_RECEIPT_ROUTES_ENABLED === "true";
