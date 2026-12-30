/** The security schemes controllers refer to exist in every generated document. Runs against dist. */
const assert = require("node:assert/strict");
const { test } = require("node:test");
const path = require("node:path");

const { openApiConfig } = require(path.join(__dirname, "..", "dist", "index.js"));

test("OpenAPI head: the bearer scheme and the session cookie under both names controllers use", () => {
  const config = openApiConfig({ serviceName: "test-service", description: "test" });
  const schemes = config.components.securitySchemes;
  assert.deepEqual(Object.keys(schemes).sort(), ["__Host-hamsu_session", "bearer", "cookie"]);
  for (const name of ["cookie", "__Host-hamsu_session"]) {
    assert.deepEqual([schemes[name].type, schemes[name].in, schemes[name].name], ["apiKey", "cookie", "__Host-hamsu_session"], name);
  }
  assert.deepEqual([schemes.bearer.type, schemes.bearer.scheme], ["http", "bearer"]);
  assert.deepEqual([config.info.title, config.info.version], ["Hamsu — test-service", "0.1.0"]);
});
