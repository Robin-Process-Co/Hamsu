import { Injectable, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { logInfo } from "@hamsu/shared";
import { publishPending, startEventWorker, type Publisher } from "../outbox/event-worker";
import { applyPassportExpiry, PARTY_RESTRICTION_CHANGED } from "./party-restriction";

const SERVICE = "identity-service";

export const publishRestrictions = (publisher: Pick<Publisher, "publish">): Promise<number> =>
  publishPending(PARTY_RESTRICTION_CHANGED, publisher);

/** Checks the passports every minute, and sends what is recorded only when `events` is true. */
export function startPartyRestrictionWorker(events: boolean): () => Promise<void> {
  let undecided = 0;
  return startEventWorker({
    eventType: PARTY_RESTRICTION_CHANGED,
    events,
    failureEvent: "party_restriction_failed",
    check: async () => {
      const outcome = await applyPassportExpiry();
      if (outcome.changed > 0 || outcome.undecided !== undecided) logInfo(SERVICE, "party_restriction_check", outcome);
      undecided = outcome.undecided;
    },
  });
}

/**
 * The passports are always checked, so a renewal ends a recorded expiry whether or not anybody is told. Sending is off unless
 * the switch is exactly "true"; changes recorded meanwhile wait in the outbox.
 */
@Injectable()
export class PartyRestrictionWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private stop: (() => Promise<void>) | null = null;

  onApplicationBootstrap(): void {
    const enabled = process.env.PARTY_RESTRICTION_EVENTS_ENABLED === "true";
    logInfo(SERVICE, "party_restriction_events", { enabled });
    this.stop = startPartyRestrictionWorker(enabled);
  }

  async onModuleDestroy(): Promise<void> {
    await this.stop?.();
    this.stop = null;
  }
}
