/**
 * Channel adapter boundary (proposals/T15-communications.md §3A.6). An
 * adapter translates and reports exactly one outcome; it holds no business rule.
 */
/** Refusals of the number itself, or by its holder: another provider is not asked. */
const RECIPIENT_REFUSED = new Set(["MAGFA_1", "MAGFA_27", "MAGFA_28", "MAGFA_33", "FINNOTECH_NUMBER_REFUSED"]);

/** Whether a second provider may try (D-358): the first definitely did not take the message. */
export const secondMayTry = (result: SendResult): boolean =>
  result.outcome === "unavailable" || (result.outcome === "refused" && !RECIPIENT_REFUSED.has(result.errorCode));

export type SendResult =
  /** The provider took the message. Not proof of delivery. */
  | { outcome: "accepted"; providerMessageId: string | null }
  /** The provider definitely did not take it. */
  | { outcome: "refused"; errorCode: string }
  /** It may have been sent: timeout or unreadable answer. */
  | { outcome: "unknown"; errorCode: string }
  /** No call was made: not configured, disabled or not entitled. */
  | { outcome: "unavailable"; errorCode: string };

export type OutboundMessage = {
  to: string;
  subject: string | null;
  text: string;
  /** Stable per notification, for providers that offer duplicate protection. */
  messageKey: string;
};

/** What a provider says later about a message. `unknown` changes nothing and resends nothing. */
export type DeliveryReport = { state: "submitted" | "delivered" | "failed" | "unknown" };

export type ChannelProvider = {
  name: string;
  /** False while the channel is switched off: its queued records are then not claimed. */
  enabled?(): boolean;
  send(message: OutboundMessage): Promise<SendResult>;
  /**
   * Reconciliation, only where a provider document offers a status query. `messageKey` finds a
   * message whose send gave no id. No adapter has it yet and nothing calls it.
   */
  report?(ref: { providerMessageId: string | null; messageKey: string }): Promise<DeliveryReport>;
};

export type Providers = {
  sms: ChannelProvider;
  email: ChannelProvider;
  /** Set only while an SMS may go to the second provider after a definite failure (D-358). */
  smsFallback?: ChannelProvider | null;
};
