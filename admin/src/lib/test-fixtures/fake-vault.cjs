/**
 * Test-only stand-in for Vault AppRole login and KV v2 (data, ?version, metadata, check-and-set).
 * Synthetic values only. Mirrors services/identity-service/src/finnotech-fake-vault.test-helper.ts.
 */
const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");

async function startFakeVault(options = {}) {
  const entries = new Map();
  const issued = new Set();
  const writes = [];
  let down = false;
  let forbidWrites = false;
  const server = http.createServer((req, res) => {
    if (down) {
      req.socket.destroy();
      return;
    }
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const send = (status, body) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(body));
      };
      const url = new URL(req.url || "/", "http://fake");
      if (req.method === "POST" && url.pathname === "/v1/auth/approle/login") {
        const body = JSON.parse(raw || "{}");
        if (body.role_id !== "synthetic-role" || body.secret_id !== "synthetic-secret") return send(400, { errors: ["invalid"] });
        const token = `t-${issued.size + 1}`;
        issued.add(token);
        return send(200, { auth: { client_token: token, lease_duration: 3600 } });
      }
      if (!issued.has(String(req.headers["x-vault-token"]))) return send(403, { errors: ["permission denied"] });
      const data = url.pathname.match(/^\/v1\/secret\/data\/(.+)$/);
      const meta = url.pathname.match(/^\/v1\/secret\/metadata\/(.+)$/);
      if (data && req.method === "GET") {
        const list = entries.get(data[1]);
        if (!list) return send(404, { errors: [] });
        const v = Number(url.searchParams.get("version")) || list.length;
        const item = list[v - 1];
        if (!item) return send(404, { errors: [] });
        return send(200, { data: { data: item.data, metadata: { version: v, created_time: item.created } } });
      }
      if (data && req.method === "POST") {
        if (forbidWrites) return send(403, { errors: ["permission denied"] });
        const body = JSON.parse(raw || "{}");
        const list = entries.get(data[1]) || [];
        if (!body.options || body.options.cas !== list.length) {
          return send(400, { errors: ["check-and-set parameter did not match the current version"] });
        }
        list.push({ data: body.data, created: new Date().toISOString() });
        entries.set(data[1], list);
        writes.push({ path: data[1], raw });
        return send(200, { data: { version: list.length } });
      }
      if (meta && req.method === "GET") {
        const list = entries.get(meta[1]);
        if (!list) return send(404, { errors: [] });
        const versions = {};
        list.forEach((item, i) => {
          versions[String(i + 1)] = { created_time: item.created, deletion_time: "", destroyed: false };
        });
        return send(200, { data: { current_version: list.length, versions } });
      }
      return send(404, { errors: [] });
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hamsu-admin-fake-vault-"));
  fs.writeFileSync(path.join(dir, "role_id"), "synthetic-role");
  fs.writeFileSync(path.join(dir, "secret_id"), "synthetic-secret");
  process.env.VAULT_ADDR = `http://127.0.0.1:${port}`;
  process.env.FINNOTECH_VAULT_ROLE_ID_FILE = path.join(dir, "role_id");
  process.env.FINNOTECH_VAULT_SECRET_ID_FILE = path.join(dir, "secret_id");
  process.env.FINNOTECH_VAULT_PATH = options.prefix || "test/main/finnotech";
  return {
    addr: process.env.VAULT_ADDR,
    writes,
    get: (p) => {
      const list = entries.get(p);
      return list ? list[list.length - 1].data : null;
    },
    version: (p) => (entries.get(p) || []).length,
    put: (p, value) => {
      const list = entries.get(p) || [];
      list.push({ data: value, created: new Date().toISOString() });
      entries.set(p, list);
      return list.length;
    },
    setDown: (next) => {
      down = next;
    },
    setForbidWrites: (next) => {
      forbidWrites = next;
    },
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        if (typeof server.closeAllConnections === "function") server.closeAllConnections();
        fs.rmSync(dir, { recursive: true, force: true });
      }),
  };
}

module.exports = { startFakeVault };
