import "reflect-metadata";
import { strict as assert } from "assert";
import { randomUUID } from "crypto";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { test } from "../harness";
import { query } from "../../src/infra/db";
import { setIdentityPort } from "../../src/infra/identity";
import { unauthorized } from "../../src/infra/errors";
import { NotificationsController } from "../../src/http/notifications.controller";

const mine = randomUUID();
const theirs = randomUUID();

async function item(account: string, body: string): Promise<string> {
  const notification = randomUUID();
  const id = randomUUID();
  await query(
    `INSERT INTO notification_record (notification_id, class, event_type, dedupe_key, recipient_kind, recipient_account_id,
       channel, locale, template_version, body, status, expires_at)
     VALUES ($1, 'non_critical', 'synthetic', $4, 'account', $2, 'in_app', 'fa-IR', 1, $3, 'delivered', now())`,
    [notification, account, body, notification],
  );
  await query("INSERT INTO in_app_inbox_item (inbox_item_id, notification_id, recipient_account_id) VALUES ($1, $2, $3)",
    [id, notification, account]);
  return id;
}

test("center: closed by default; own items only; CSRF on changes; paging and counts", async () => {
  await query("TRUNCATE in_app_inbox_item, delivery_attempt, notification_record");
  const first = await item(mine, "one");
  await item(mine, "two");
  const foreign = await item(theirs, "secret");
  setIdentityPort({
    resolveSession: async (cookie) => {
      if (cookie !== "s=mine") throw unauthorized();
      return { userAccountId: mine };
    },
    sessionCsrfToken: async () => "token",
  });

  @Module({ controllers: [NotificationsController] })
  class TestModule {}
  const app = await NestFactory.create(TestModule, { logger: false });
  await app.listen(0, "127.0.0.1");
  const base = `${await app.getUrl()}/api/v1/notifications`;
  const call = (path: string, init: { method?: string; headers?: Record<string, string> } = {}) =>
    fetch(`${base}${path}`, { method: init.method, headers: { cookie: "s=mine", ...init.headers } });
  try {
    delete process.env.NOTIFICATION_CENTER_ENABLED;
    assert.equal((await call("")).status, 404);
    process.env.NOTIFICATION_CENTER_ENABLED = "true";
    assert.equal((await fetch(base)).status, 401);

    const page = (await (await call("?limit=1")).json()) as { items: { body: string }[]; nextCursor: string };
    assert.deepEqual(page.items.map((i) => i.body), ["two"]);
    const next = (await (await call(`?limit=1&cursor=${page.nextCursor}`)).json()) as { items: { body: string }[]; nextCursor: null };
    assert.deepEqual([next.items.map((i) => i.body), next.nextCursor], [["one"], null]);
    assert.equal((await call("?limit=999")).status, 400);

    const csrf = { "x-hamsu-csrf": "token" };
    assert.equal((await call(`/${first}/read`, { method: "POST" })).status, 403);
    assert.equal((await call(`/${foreign}/read`, { method: "POST", headers: csrf })).status, 404);
    assert.equal((await call(`/${first}/read`, { method: "POST", headers: csrf })).status, 204);
    assert.deepEqual(await (await call("/unread-count")).json(), { unread: 1 });
    assert.equal((await call("/read-all", { method: "POST", headers: csrf })).status, 204);
    assert.deepEqual(await (await call("/unread-count")).json(), { unread: 0 });
    const others = await query<{ read_at: Date | null }>("SELECT read_at FROM in_app_inbox_item WHERE inbox_item_id = $1", [foreign]);
    assert.equal(others[0].read_at, null);
  } finally {
    delete process.env.NOTIFICATION_CENTER_ENABLED;
    await app.close();
  }
});
