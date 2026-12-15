const assert = require("assert");

/** Mirrors admin/src/middleware.ts middlewareMeOrigin (keep in sync). */
function middlewareMeOrigin(_request, env) {
  const configured = String(env.ADMIN_MIDDLEWARE_ORIGIN || "")
    .trim()
    .replace(/\/$/, "");
  if (configured) return configured;
  const port = String(env.PORT || "3100").trim() || "3100";
  return `http://127.0.0.1:${port}`;
}

assert.equal(
  middlewareMeOrigin({}, { ADMIN_MIDDLEWARE_ORIGIN: "http://127.0.0.1:3100" }),
  "http://127.0.0.1:3100",
);
assert.equal(
  middlewareMeOrigin({}, { ADMIN_MIDDLEWARE_ORIGIN: "http://127.0.0.1:3100/" }),
  "http://127.0.0.1:3100",
);
assert.equal(middlewareMeOrigin({}, { PORT: "3100" }), "http://127.0.0.1:3100");
assert.equal(middlewareMeOrigin({}, {}), "http://127.0.0.1:3100");
// Must not default to a public HTTPS origin (hairpin regression).
assert.equal(
  middlewareMeOrigin(
    {},
    { ADMIN_PANEL_ORIGIN: "https://admin.example.sslip.io" },
  ).startsWith("https://"),
  false,
);

console.log("middleware-me-origin.test.cjs: ok");
