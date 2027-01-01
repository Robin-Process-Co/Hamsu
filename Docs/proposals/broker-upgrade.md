# RabbitMQ 4.4: upgrade plan

**Status:** PROPOSED, 2026-12-30. Text only: no code, image or host is changed by it.
**Owner of the work:** Agent1. **Rules that apply:** D-132, D-208, TD-004, `architecture.md`, `operations-runbooks.md`.
**Limit set by the owner, 2026-12-30 (OD-113):** 3.13 stays on Test/Stage only, until **2027-02-28** at the latest. The work on this upgrade starts now.

## 1. Proposal

Move the broker from 3.13.7 to 4.4 in place, in two steps: 3.13.7 → 4.2.9 → 4.4.2. Before the second step, change how our consumers hand back a refused event (§3).

RabbitMQ supports no direct step from 3.13 to 4.3 or 4.4. Its [upgrade guide](https://www.rabbitmq.com/docs/upgrade) names 4.2 as the step between.

| Image (Docker Hub, read 2026-12-30) | Index digest |
|---|---|
| `rabbitmq:4.2.9-management-alpine` | `sha256:3c183621981f7b5535650833a7bb7abf79fcce7dec753bf31ff7d1d221fce2c2` |
| `rabbitmq:4.4.2-management-alpine` | `sha256:83234e1db7e689cc6cdc0bc1f2d05ca73262f172d5755964d02231332a996794` |

The versions are checked again on the day of the change (D-132). The final image joins the strict image scan.

**Why in place and not a new empty broker.** Some queues of `definitions.json` have no reader yet and can hold events. D-208 allows no event to be dropped without a decision, and an upgrade in place keeps them.

## 2. What we have

- One node, `rabbit@rabbitmq`, on the volume `rabbitmq-data`. No cluster, no mirrored queues, one policy: `consumer-queues` for the quorum queues (`infra/rabbitmq/definitions.json`). Its keys `dead-letter-strategy` and `overflow` are read again in the documentation of each target version before the step.
- One topic exchange, `hamsu.domain`. Seven durable classic queues come from `definitions.json`.
- Consumers declare quorum queues with a delivery limit and a classic dead-letter queue `<queue>.dlq`.
- Every client uses `amqplib` 2.4.5. RabbitMQ 4.1 and later need at least 0.10.7.
- Senders keep an event in their outbox until the broker confirms it, so a stopped broker delays events and loses none that were not confirmed.
- The recovery set does not contain broker messages.

## 3. Differences that touch us

| Version | Difference | What it means here |
|---|---|---|
| 4.0 | Quorum queues get a delivery limit of 20 by default | None: our consumers set their own |
| 4.2 | The feature flags of 3.13 must be on before the start. The Khepri store is optional | Check and enable them first. Khepri must be off on 3.13 and is switched on after the step to 4.2 |
| 4.3 | Only Khepri is supported. All flags up to 4.2 are required | Part of the step at 4.2 |
| **4.3** | **`basic.nack` with requeue no longer counts towards the delivery limit** | **Our consumers use exactly that. A refused event would return for ever and hold the queue, instead of reaching the dead-letter queue after `EVENT_MAX_DELIVERIES`** |
| 4.3 | Quorum queues apply the consumer timeout themselves | Compare it with the longest time a consumer keeps an event |

**Change needed first.** `basic.reject` with requeue still counts. Both consumers that hand back events have to use it: `packages/shared/src/event-consumer.ts` (Agent1) and `services/notification-service/src/infra/amqp.ts` (Agent3). Each event is handed back singly today, so the change is small. A CI test has to prove on the old and on the new broker that a refused event reaches the dead-letter queue after the configured number of deliveries.

## 4. Steps

Each step is its own pull request and its own release, on Test/Stage first.

1. **Consumers.** `reject` instead of `nack`, with the test above on 3.13.7 and 4.4.2.
2. **Upgrade test in CI**, with disposable containers: write events to every queue of `definitions.json` and to a quorum queue on 3.13.7, open the same volume with 4.2.9, switch on the flags, open it with 4.4.2, then compare the number and the content of the events. The same test tries the way back of §5.
3. **Broker 4.2.9.** The release first checks the flags, the free disk space and alarms, records the message count of each queue, stops the broker and copies its volume. After the start it compares the counts, then switches on the stable flags and Khepri.
4. **Broker 4.4.2**, at the earliest after one ordinary release on 4.2.9, with the same checks and copy.
5. **Afterwards:** pin record, runbook, CI brokers on the new version.

**Target dates.** They depend on review, CI and the release order, and leave three weeks before the limit:

| Step | Target |
|---|---|
| 1. Consumers | 2027-01-08 |
| 2. Upgrade test in CI | 2027-01-15 |
| 3. Broker 4.2.9 on Test/Stage | 2027-01-29 |
| 4. Broker 4.4.2 on Test/Stage | 2027-02-05 |

If step 2 finds a loss or a changed event, steps 3 and 4 wait and the owner is told at once, because the limit does not move by itself.

Steps 3 and 4 need an addition to `broker-provision.sh`: today it knows no version change.

**During the change** the broker is stopped for the copy and the start. Events wait in the outboxes. Consumers connect again by themselves; the runbook names the services that may need a restart. The duration is measured in step 2, not assumed here.

## 5. Way back

RabbitMQ does not support a downgrade. The way back is the volume copy with the former image.

- **Before the services send again:** restore the copy. Nothing is lost.
- **After they have sent:** events confirmed by the new broker are not in the copy. From then on the answer to a fault is a repair forward. A restore needs a decision under D-208 and a comparison with the outboxes.

So the release holds the senders back until the counts match and a test event has passed through. How to hold them is part of step 3.

## 6. Open points

1. Where the volume copy is kept, for how long, and who deletes it. Events can hold business data, so the copy is encrypted like the other backups.
2. Whether 4.2.9 is still the newest 4.2 patch on the day of the change.
3. Whether the production plan with several broker nodes needs a different path. This plan covers one node only.

## 7. Sources, read 2026-12-30

[Upgrade guide](https://www.rabbitmq.com/docs/upgrade); release notes of [4.0.1](https://github.com/rabbitmq/rabbitmq-server/releases/tag/v4.0.1), [4.1.0](https://github.com/rabbitmq/rabbitmq-server/releases/tag/v4.1.0), [4.2.0](https://github.com/rabbitmq/rabbitmq-server/releases/tag/v4.2.0), [4.3.0](https://github.com/rabbitmq/rabbitmq-server/releases/tag/v4.3.0) and [4.4.0](https://github.com/rabbitmq/rabbitmq-server/releases/tag/v4.4.0); Docker Hub.
