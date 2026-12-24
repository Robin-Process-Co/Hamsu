/**
 * Channel adapter boundary (proposals/external-verification-and-messaging.md §2.3). An
 * adapter translates and reports exactly one outcome; it holds no business rule.
 */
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
  send(message: OutboundMessage): Promise<SendResult>;
  /**
   * Reconciliation, only where a provider document offers a status query. `messageKey` finds a
   * message whose send gave no id. No adapter has it yet and nothing calls it.
   */
  report?(ref: { providerMessageId: string | null; messageKey: string }): Promise<DeliveryReport>;
};

export type Providers = { sms: ChannelProvider; email: ChannelProvider };

/**
 * Stands in for an SMS provider whose contract has not been supplied. Finnotech and Magfa
 * are both required; their adapters are written from their documentation, never guessed.
 * The authentication OTP path of identity-service is not used for operational messages.
 */
export const unconfiguredSms: ChannelProvider = {
  name: "none",
  send: async () => ({ outcome: "unavailable", errorCode: "SMS_PROVIDER_NOT_CONFIGURED" }),
};
