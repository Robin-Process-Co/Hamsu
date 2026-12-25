import { readdirSync } from "fs";
import { join } from "path";
import { runAll } from "./harness";

// The tests written before the redelivery pause measure redelivery without it; the pause has a test of its own.
process.env.EVENT_REDELIVERY_DELAY_MS ??= "0";

const suite = process.argv[2] === "integration" ? "integration" : "unit";
const dir = join(__dirname, suite);
for (const file of readdirSync(dir).sort()) {
  if (file.endsWith(".test.ts")) require(join(dir, file));
}
void runAll(async () => {
  if (suite === "integration") {
    const { closePool } = require("../src/infra/db");
    await closePool();
  }
});
