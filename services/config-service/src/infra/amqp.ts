import { createEventPublisher } from "@hamsu/shared";
import type { Envelope, Publisher } from "./outbox";

const EXCHANGE = "hamsu.domain";

/** Publisher for the outbox poller: persistent messages, broker-confirmed (Decision D-065); the shared implementation. */
export async function createPublisher(): Promise<{ publish: Publisher; close: () => Promise<void> }> {
  const url = process.env.RABBITMQ_URL;
  if (!url) throw new Error("RABBITMQ_URL missing");
  // amqplib is loaded lazily so unit tests never need a broker.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  return createEventPublisher<Envelope>({ url, exchange: EXCHANGE, connect: (to, socketOptions) => require("amqplib").connect(to, socketOptions) });
}
