/**
 * The panel refuses a database that is not provisioned and a login that could rewrite the audit trail,
 * and starts to work without a restart once its login file has been delivered (D-190).
 * Requires a disposable, provisioned database: ADMIN_DB_URL (the panel's login) and ADMIN_DB_OWNER_URL.
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Client } = require("pg");
require("ts-node").register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
  project: path.join(__dirname, "../../tsconfig.json"),
});
const { ownerQuery } = require("./test-fixtures/admin-owner-db.cjs");

const { ADMIN_DB_URL: PANEL, ADMIN_DB_OWNER_URL: OWNER } = process.env;
if (!PANEL || !OWNER) throw new Error("ADMIN_DB_URL and ADMIN_DB_OWNER_URL are required");

/** A panel process of its own: the module keeps its pool and its verdict. */
async function panel(env, fn) {
  delete process.env.ADMIN_DB_URL;
  delete process.env.ADMIN_DB_URL_FILE;
  Object.assign(process.env, env);
  delete require.cache[require.resolve("./admin-db.ts")];
  const db = require("./admin-db.ts");
  try {
    await fn(db);
  } finally {
    await db.getAdminPool().end();
  }
}

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "admin-db-login-"));
  try {
    const read = (db) => db.query("SELECT count(*)::int AS n FROM admin_panel_audit");
    await panel({ ADMIN_DB_URL: PANEL }, async (db) => {
      assert.equal(typeof (await read(db)).rows[0].n, "number");
    });
    await panel({ ADMIN_DB_URL: OWNER }, async (db) => {
      await assert.rejects(read(db), /ADMIN_DATABASE_LOGIN_CAN_CHANGE_AUDIT/);
      await assert.rejects(db.withAdminTransaction(async () => assert.fail("nothing may run")), /ADMIN_DATABASE_LOGIN_CAN_CHANGE_AUDIT/);
    });
    // A database restart ends every connection: idle ones and one in use. The panel goes on without a restart.
    await panel({ ADMIN_DB_URL: PANEL }, async (db) => {
      await read(db);
      const other = new Client({ connectionString: PANEL });
      await other.connect();
      const ended = await other.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = current_user AND pid <> pg_backend_pid()");
      await other.end();
      assert.ok(ended.rowCount > 0, "the panel held an idle connection");
      await new Promise((done) => setTimeout(done, 500));
      assert.equal(typeof (await read(db)).rows[0].n, "number", "an idle connection may go");
      await assert.rejects(db.withAdminTransaction((client) => client.query("SELECT pg_terminate_backend(pg_backend_pid())")));
      assert.equal(typeof (await read(db)).rows[0].n, "number", "a connection in use may go");
    });
    const role = new URL(PANEL).username;
    await ownerQuery(`GRANT UPDATE (status) ON admin_panel_audit TO ${role}`);
    try {
      await panel({ ADMIN_DB_URL: PANEL }, (db) => assert.rejects(read(db), /ADMIN_DATABASE_LOGIN_CAN_CHANGE_AUDIT/));
    } finally {
      await ownerQuery(`REVOKE UPDATE (status) ON admin_panel_audit FROM ${role}`);
    }

    await ownerQuery("ALTER TABLE admin_config_approval RENAME TO admin_config_approval_away");
    try {
      await panel({ ADMIN_DB_URL: PANEL }, (db) => assert.rejects(read(db), /ADMIN_DATABASE_NOT_PROVISIONED/));
    } finally {
      await ownerQuery("ALTER TABLE admin_config_approval_away RENAME TO admin_config_approval");
    }

    const file = path.join(dir, "admin_database_url");
    await panel({ ADMIN_DB_URL_FILE: file }, async (db) => {
      await assert.rejects(read(db), /ENOENT/);
      fs.writeFileSync(file, "\n");
      await assert.rejects(read(db), /ADMIN_DB_URL is required/);
      fs.writeFileSync(file, `${PANEL}\n`);
      assert.equal(typeof (await read(db)).rows[0].n, "number", "no restart is needed");
    });
    console.log("admin-database-login: ok");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
