/**
 * Disposable-test helper only. The panel's own login cannot delete rows, change tables or touch the
 * audit trail; a test that has to clean up or break the database does it as the owner.
 * ADMIN_DB_OWNER_URL names a superuser of the disposable server: the append-only triggers are off
 * for this connection only.
 */
const { Client } = require("pg");

async function ownerQuery(text, params) {
  if (!process.env.ADMIN_DB_OWNER_URL) throw new Error("ADMIN_DB_OWNER_URL is required");
  const client = new Client({ connectionString: process.env.ADMIN_DB_OWNER_URL, options: "-c session_replication_role=replica" });
  await client.connect();
  try {
    return await client.query(text, params);
  } finally {
    await client.end();
  }
}

module.exports = { ownerQuery };
