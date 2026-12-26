/** Minimal sequential test runner (same style as the other services: plain node + ts-node). */
type Case = { name: string; fn: () => Promise<void> | void };
const cases: Case[] = [];

export function test(name: string, fn: Case["fn"]): void {
  cases.push({ name, fn });
}

export async function runAll(after?: () => Promise<void>): Promise<void> {
  let failed = 0;
  for (const c of cases) {
    try {
      await c.fn();
      console.log(`ok   ${c.name}`);
    } catch (err) {
      failed++;
      console.log(`FAIL ${c.name}\n     ${(err as Error).stack || err}`);
    }
  }
  if (after) await after().catch(() => undefined);
  console.log(`\n${cases.length - failed}/${cases.length} passed`);
  process.exit(failed === 0 ? 0 : 1);
}
