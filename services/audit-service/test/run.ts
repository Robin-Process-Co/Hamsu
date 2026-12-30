import { readdirSync } from "fs";
import { join } from "path";
import { runAll } from "./harness";

const suite = "integration";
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
