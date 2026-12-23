// Effective Admin permissions are validated against the approved Permission Catalog (TASK 13F).
// A key stored in admin_permission_grant is never valid merely because it is stored.
const assert = require("assert");
const path = require("path");

const { register } = require("ts-node");
register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
  project: path.join(__dirname, "../../tsconfig.json"),
});

// In-memory stand-in for admin-db: records every statement and answers the RBAC lookups.
const db = { singleton: [], grants: [], statements: [], audits: [], failAudit: false };
const dbPath = require.resolve("./admin-db.ts");
require.cache[dbPath] = {
  id: dbPath,
  filename: dbPath,
  loaded: true,
  exports: {
    async query(text, params = []) {
      db.statements.push(text.replace(/\s+/g, " ").trim());
      if (/FROM admin_super_admin_singleton/.test(text)) {
        return { rows: db.singleton.filter((id) => id === params[0]).map((id) => ({ keycloak_user_id: id })), rowCount: 0 };
      }
      if (/SELECT grant_id, permission_key FROM admin_permission_grant/.test(text)) {
        const rows = db.grants.filter((g) => g.grantee === params[0] && !g.revoked).map((g) => ({ grant_id: g.id, permission_key: g.key }));
        return { rows, rowCount: rows.length };
      }
      if (/FROM admin_permission_grant\s+WHERE revoked_at IS NULL\s+ORDER BY/.test(text)) {
        const rows = db.grants.filter((g) => !g.revoked).map((g) => ({
          grant_id: g.id, grantee_keycloak_user_id: g.grantee, permission_key: g.key,
          granted_by_keycloak_user_id: "00000000-0000-4000-8000-0000000000aa", granted_at: new Date("2026-12-01T00:00:00Z"),
        }));
        return { rows, rowCount: rows.length };
      }
      if (/INSERT INTO admin_panel_audit/.test(text)) {
        if (db.failAudit) throw new Error("audit store unavailable");
        db.audits.push({ actor: params[1], action: params[2], target: params[3], status: params[5], detail: JSON.parse(params[6]) });
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
  },
};

const rbac = require("./admin-rbac.ts");

const SUPER = "00000000-0000-4000-8000-000000000001";
const OPERATOR = "00000000-0000-4000-8000-000000000002";
const session = (id) => ({ keycloakUserId: id });

// Command boundaries with no approved Permission Catalog key (opportunity review, approval, rejection,
// competition monitoring, offer invalidation) and internal command names: never permission keys.
const UNAPPROVED_MARKETPLACE = [
  "opportunity:review", "opportunity:approve", "opportunity:reject", "competition:monitor", "offer:invalidate",
  "opportunity.review", "competition.monitor", "offer.invalidate", "catalog.read", "marketplace:*",
];
const UNKNOWN = ["superuser", "*", "admin:*", "smtp:manage ", " kyc:queue:view", "KYC:QUEUE:VIEW", "kyc:queue:view\u200c", "", null, 7, {}];

(async () => {
  // ---- pure rule ----
  {
    const r = rbac.effectivePermissions({ isSuperAdminSingleton: false, grants: [
      { grantId: "g1", permissionKey: rbac.KYC_QUEUE_VIEW },
      { grantId: "g2", permissionKey: rbac.IDENTITY_USERS_VIEW },
    ] });
    assert.deepStrictEqual(r.permissions.sort(), [rbac.IDENTITY_USERS_VIEW, rbac.KYC_QUEUE_VIEW].sort(), "approved explicit grants are effective");
    assert.deepStrictEqual(r.ineffective.map((g) => g.grantId), []);
  }
  {
    const grants = UNKNOWN.map((k, i) => ({ grantId: `u${i}`, permissionKey: k }));
    const r = rbac.effectivePermissions({ isSuperAdminSingleton: false, grants });
    assert.deepStrictEqual(r.permissions, [], "unknown or malformed persisted keys never become effective");
    assert.deepStrictEqual(r.ineffective.map((g) => g.grantId), grants.map((g) => g.grantId));
  }
  {
    const grants = UNAPPROVED_MARKETPLACE.map((k, i) => ({ grantId: `m${i}`, permissionKey: k }));
    for (const s of [false, true]) {
      const r = rbac.effectivePermissions({ isSuperAdminSingleton: s, grants });
      for (const k of UNAPPROVED_MARKETPLACE) assert.ok(!r.permissions.includes(k), `unapproved marketplace key ${k} is not effective (super admin: ${s})`);
      assert.strictEqual(r.ineffective.map((g) => g.grantId).length, UNAPPROVED_MARKETPLACE.length);
    }
    for (const k of UNAPPROVED_MARKETPLACE) {
      assert.ok(!rbac.isApprovedPermission(k), `${k} is not in the approved catalog`);
      assert.ok(!rbac.isGrantablePermission(k), `${k} is not grantable`);
    }
  }
  {
    // Super Admin day-one defaults are preserved and imply no marketplace permission.
    const r = rbac.effectivePermissions({ isSuperAdminSingleton: true, grants: [] });
    for (const k of ["kyc:decide", "audit:view", "audit:export", "opportunity:cancel", "fx:resolve_hold",
      "organizer:clear_under_review", "organizer:reset_self_cancel_count", rbac.SMTP_MANAGE, rbac.FINNOTECH_MANAGE,
      rbac.REGISTRATION_EMAIL_DELIVERY_VIEW, rbac.IDENTITY_USERS_VIEW, rbac.IDENTITY_ORGANIZATIONS_VIEW,
      rbac.KYC_QUEUE_VIEW, rbac.KYC_PRELIMINARY_REVIEW]) {
      assert.ok(r.permissions.includes(k), `super admin keeps day-one ${k}`);
      assert.ok(rbac.isApprovedPermission(k), `${k} is in the approved catalog`);
    }
    assert.ok(!r.permissions.some((k) => /^(catalog|opportunity_document|competition|offer|marketplace)[:.]/.test(k)), "no implicit marketplace permission");
  }
  {
    // Restricted keys: an explicit grant (D-076 kyc:decide, D-071 audit, D-075 cancel, D-081 organizer, D-005
    // payment) stays effective as on main; the Super-Admin-only fx:resolve_hold (D-078) does not.
    const r = rbac.effectivePermissions({ isSuperAdminSingleton: false, grants: [
      { grantId: "d1", permissionKey: "audit:view" }, { grantId: "d2", permissionKey: "kyc:decide" },
      { grantId: "d3", permissionKey: "opportunity:cancel" }, { grantId: "d4", permissionKey: "fx:resolve_hold" },
    ] });
    assert.deepStrictEqual(r.permissions.sort(), ["audit:view", "kyc:decide", "opportunity:cancel"]);
    assert.deepStrictEqual(r.ineffective, [{ grantId: "d4", category: "restricted" }]);
    const sa = rbac.effectivePermissions({ isSuperAdminSingleton: true, grants: [] });
    assert.ok(sa.permissions.includes("fx:resolve_hold"), "the singleton keeps fx:resolve_hold");
  }
  for (const k of rbac.GRANTABLE_PERMISSION_KEYS) assert.ok(rbac.isApprovedPermission(k), `grantable ${k} is catalogued`);
  {
    // Six categories, each classified and enforced from the code allowlist only.
    const C = rbac.classifyPermission;
    assert.strictEqual(C(rbac.KYC_QUEUE_VIEW), "grantable");
    for (const k of ["kyc:decide", "audit:view", "audit:export", "opportunity:cancel", "fx:resolve_hold",
      "organizer:clear_under_review", "organizer:reset_self_cancel_count", "payment:confirm"]) {
      assert.strictEqual(C(k), "restricted", `${k} is approved with special grant restrictions`);
    }
    for (const k of ["super_admin", "admin", "*", "admin:*", "marketplace:*", "kyc:*"]) assert.strictEqual(C(k), "reserved", `${k} is reserved`);
    for (const k of ["opportunity:review", "opportunity:approve", "opportunity:reject", "competition:monitor", "competition:view", "offer:invalidate"]) {
      assert.strictEqual(C(k), "unresolved", `${k} is an unresolved marketplace boundary`);
    }
    for (const k of ["superuser", "kyc:queue:veiw", "opportunity.review", "catalog.read", " kyc:queue:view", "KYC:QUEUE:VIEW", "kyc:queue:view\u200c", "", null, 7, {}]) {
      assert.strictEqual(C(k), "unknown", `${JSON.stringify(k)} is unknown`);
    }
    const cat = rbac.PERMISSION_CATALOG;
    const all = [...cat.grantable, ...cat.restricted, ...cat.proposed, ...cat.reserved, ...cat.unresolved];
    for (const k of cat.superAdminOnly) assert.ok(cat.restricted.includes(k), `${k} Super-Admin-only is a restricted key`);
    assert.strictEqual(new Set(all).size, all.length, "categories are disjoint");
    assert.deepStrictEqual(cat.proposed, [], "no proposed key on this revision");
    // A proposed key is never effective, even when it is also stored as a grant (synthetic catalog).
    const synthetic = { ...cat, proposed: ["catalog:view"] };
    assert.strictEqual(C("catalog:view", synthetic), "proposed");
    const pr = rbac.effectivePermissions({ isSuperAdminSingleton: true, grants: [{ grantId: "p1", permissionKey: "catalog:view" }], catalog: synthetic });
    assert.ok(!pr.permissions.includes("catalog:view"));
    assert.deepStrictEqual(pr.ineffective, [{ grantId: "p1", category: "proposed" }]);
    // Each refused grant carries its category for the audit trail.
    const mixed = rbac.effectivePermissions({ isSuperAdminSingleton: false, grants: [
      { grantId: "a", permissionKey: rbac.SMTP_MANAGE }, { grantId: "b", permissionKey: "fx:resolve_hold" },
      { grantId: "c", permissionKey: "admin" }, { grantId: "d", permissionKey: "offer:invalidate" }, { grantId: "e", permissionKey: "x:y:z" } ] });
    assert.deepStrictEqual(mixed.permissions, [rbac.SMTP_MANAGE]);
    assert.deepStrictEqual(mixed.ineffective, [{ grantId: "b", category: "restricted" }, { grantId: "c", category: "reserved" },
      { grantId: "d", category: "unresolved" }, { grantId: "e", category: "unknown" }]);
    // Approved = grantable + restricted, nothing else.
    for (const k of rbac.APPROVED_PERMISSION_KEYS) assert.ok(["grantable", "restricted"].includes(C(k)));
  }
  {
    // Supplementary consistency evidence only (runtime never reads documents): every approved code key is
    // named in Docs/rbac.md §15, and no unresolved boundary is approved in code even if a document names it.
    const fs = require("fs");
    const doc = fs.readFileSync(path.join(__dirname, "../../../Docs/rbac.md"), "utf8").replace(/\r\n/g, "\n");
    const section = doc.slice(doc.indexOf("## 15. Permission Catalog"));
    // Keys appear as entry headings or in the catalog tables of §15, always in backticks.
    const documented = new Set([...section.matchAll(/`([a-z_]+(?::[a-z_*]+)+)`/g)].map((m) => m[1]));
    assert.ok(documented.size >= 10, "catalog headings found");
    for (const k of rbac.APPROVED_PERMISSION_KEYS) assert.ok(documented.has(k), `${k} is documented in rbac.md §15`);
    for (const k of rbac.PERMISSION_CATALOG.unresolved) assert.ok(!rbac.isApprovedPermission(k));
  }

  // ---- resolution through the database path ----
  db.singleton = [SUPER];
  db.grants = [
    { id: "11111111-1111-4111-8111-111111111111", grantee: OPERATOR, key: rbac.KYC_QUEUE_VIEW },
    { id: "22222222-2222-4222-8222-222222222222", grantee: OPERATOR, key: "opportunity:approve" },
    { id: "33333333-3333-4333-8333-333333333333", grantee: OPERATOR, key: "<script>secret-value</script>" },
    { id: "44444444-4444-4444-8444-444444444444", grantee: OPERATOR, key: "old:key", revoked: true },
    { id: "55555555-5555-4555-8555-555555555555", grantee: SUPER, key: "offer:invalidate" },
  ];
  const op = await rbac.resolveAdminPermissions(session(OPERATOR));
  assert.deepStrictEqual(op, [rbac.KYC_QUEUE_VIEW], "only the approved grant is effective");
  assert.deepStrictEqual(db.audits.map((a) => a.target).sort(), ["22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333"]);
  for (const a of db.audits) {
    assert.strictEqual(a.action, "admin.permission.grant_ineffective");
    assert.strictEqual(a.status, "denied");
    assert.strictEqual(a.actor, OPERATOR);
    assert.deepStrictEqual(Object.keys(a.detail).sort(), ["category", "grantId", "reason"], "the stored key is not copied into the audit");
    assert.ok(!JSON.stringify(a).includes("secret-value") && !JSON.stringify(a).includes("opportunity:approve"));
  }
  await rbac.resolveAdminPermissions(session(OPERATOR));
  assert.strictEqual(db.audits.length, 2, "an ignored row is audited once per process, not per request");

  const sup = await rbac.resolveAdminPermissions(session(SUPER));
  assert.ok(sup.includes("audit:view") && !sup.includes("offer:invalidate"), "super admin: defaults kept, stored marketplace key ignored");
  assert.strictEqual(db.audits.length, 3);

  // An audit failure never widens access and is retried later.
  db.grants.push({ id: "66666666-6666-4666-8666-666666666666", grantee: OPERATOR, key: "competition:monitor" });
  db.failAudit = true;
  assert.deepStrictEqual(await rbac.resolveAdminPermissions(session(OPERATOR)), [rbac.KYC_QUEUE_VIEW]);
  db.failAudit = false;
  await rbac.resolveAdminPermissions(session(OPERATOR));
  assert.strictEqual(db.audits.filter((a) => a.target === "66666666-6666-4666-8666-666666666666").length, 1);

  // Permission checks: unapproved keys are refused, approved ones still work.
  assert.strictEqual(await rbac.sessionHasPermission(session(OPERATOR), rbac.KYC_QUEUE_VIEW), true);
  assert.strictEqual(await rbac.sessionHasPermission(session(OPERATOR), "opportunity:approve"), false);
  const before = db.statements.length;
  assert.strictEqual(await rbac.sessionHasPermission(session(SUPER), "competition:monitor"), false);
  assert.strictEqual(db.statements.length, before, "an uncatalogued permission is refused before any lookup");

  // Grant listing keeps every row and flags the ineffective ones for revocation.
  const listed = await rbac.listActivePermissionGrants();
  assert.strictEqual(listed.length, 5);
  assert.deepStrictEqual(listed.filter((g) => !g.effective).map((g) => g.grantId).sort(),
    ["22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333", "55555555-5555-4555-8555-555555555555", "66666666-6666-4666-8666-666666666666"]);

  // The permissions page can still grant only operationally grantable keys.
  for (const k of [...UNAPPROVED_MARKETPLACE, "audit:view", "kyc:decide", "fx:resolve_hold"]) {
    await assert.rejects(rbac.grantPermission({ actor: session(SUPER), granteeKeycloakUserId: OPERATOR, permissionKey: k }), /PERMISSION_NOT_GRANTABLE/);
  }

  // Nothing is deleted or rewritten by resolution.
  assert.ok(!db.statements.some((s) => /^(DELETE|UPDATE|TRUNCATE)\b/i.test(s)), "no stored record is deleted or rewritten");
  console.log("admin-rbac-effective: ok");
})().catch((e) => { console.error(e); process.exit(1); });
