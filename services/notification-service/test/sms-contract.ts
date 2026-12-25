import { strict as assert } from "assert";
import { ChannelProvider, DeliveryReport, SendResult } from "../src/delivery/providers";
import { test } from "./harness";

/** SIMULATED provider: it follows the interface, not any vendor's API. */
export function syntheticSms(behavior: "accept" | "refuse" | "timeout"): ChannelProvider {
  const sent = new Set<string>();
  return {
    name: "synthetic",
    async send({ messageKey }): Promise<SendResult> {
      if (behavior === "refuse") return { outcome: "refused", errorCode: "SYNTHETIC_REFUSED" };
      sent.add(messageKey);
      if (behavior === "timeout") return { outcome: "unknown", errorCode: "SYNTHETIC_TIMEOUT" };
      return { outcome: "accepted", providerMessageId: `syn-${messageKey}` };
    },
    async report({ messageKey }): Promise<DeliveryReport> {
      return { state: sent.has(messageKey) ? "delivered" : "unknown" };
    },
  };
}

/** Every SMS adapter, Finnotech and Magfa included, must pass this before it is bound. */
export function smsContract(label: string, provider: () => ChannelProvider): void {
  const message = { to: "+989000000000", subject: null, text: "sample", messageKey: "key-1" };

  test(`sms contract (${label}): one send gives one declared outcome without echoing the message`, async () => {
    const result = await provider().send(message);
    assert.ok(["accepted", "refused", "unknown", "unavailable"].includes(result.outcome));
    const errorCode = "errorCode" in result ? result.errorCode : "";
    assert.ok(!errorCode.includes(message.to) && !errorCode.includes(message.text));
  });

  test(`sms contract (${label}): a status query never claims delivery of a message it was not given`, async () => {
    const adapter = provider();
    if (!adapter.report) return;
    const report = await adapter.report({ providerMessageId: null, messageKey: "never-sent" });
    assert.notEqual(report.state, "delivered");
  });
}
