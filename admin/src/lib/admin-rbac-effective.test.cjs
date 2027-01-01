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
    // Statements only; the integration test proves the rollback.
    async withAdminTransaction(fn) {
      return fn(require.cache[dbPath].exports);
    },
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
      if (/INSERT INTO admin_permission_grant/.test(text)) {
        db.grants.push({ id: params[0], grantee: params[1], key: params[2] });
        return { rows: [], rowCount: 1 };
      }
      if (/UPDATE admin_permission_grant\s+SET revoked_at/.test(text)) {
        const g = db.grants.find((x) => x.id === params[0] && !x.revoked);
        if (!g) return { rows: [], rowCount: 0 };
        g.revoked = true;
        return { rows: [{ grant_id: g.id, permission_key: g.key, grantee_keycloak_user_id: g.grantee }], rowCount: 1 };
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

// Names whose function is not released (opportunity approval and rejection),
// the disabled offer invalidation (D-192) and internal command names: nobody can hold them.
const UNAPPROVED_MARKETPLACE = [
  "opportunity:approve", "opportunity:reject", "offer:invalidate",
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
      assert.ok(!rbac.hasGrantInterface(k) && !rbac.explicitGrantAllowed(k), `${k} is not delegable`);
    }
  }
  {
    // D-189: the Super Admin holds every active registered key without a grant, and nothing else.
    const r = rbac.effectivePermissions({ isSuperAdminSingleton: true, grants: [] });
    for (const k of ["kyc:decide", "audit:view", "audit:export", "opportunity:cancel", "fx:resolve_hold",
      "organizer:clear_under_review", "organizer:reset_self_cancel_count", rbac.SMTP_MANAGE, rbac.FINNOTECH_MANAGE,
      rbac.REGISTRATION_EMAIL_DELIVERY_VIEW, rbac.IDENTITY_USERS_VIEW, rbac.IDENTITY_ORGANIZATIONS_VIEW,
      rbac.KYC_QUEUE_VIEW, rbac.KYC_PRELIMINARY_REVIEW]) {
      assert.ok(r.permissions.includes(k), `super admin keeps ${k}`);
      assert.ok(rbac.isApprovedPermission(k), `${k} is in the approved catalog`);
    }
    // Written out on purpose: releasing a key must change this list too.
    assert.deepStrictEqual([...r.permissions].sort(), [
      "audit:export", "audit:view", "catalog:manage", "catalog:publish", "catalog:view", "communications:channels_manage",
      "communications:delivery_view", "communications:recipients_manage",
      "communications:templates_manage", "communications:templates_publish", "communications:view",
      "competition:monitor",
      "config:approve", "config:manage",
      "config:publish", "config:view", "confirmation_disruption:report", "confirmation_disruption:validate", "finnotech:manage", "fx:resolve_hold", "identity:organizations:view",
      "identity:users:view", "invoice:view", "kyc:decide", "kyc:evidence_policy:approve", "kyc:evidence_policy:prepare", "kyc:preliminary:review", "kyc:queue:view",
      "legal_text:manage", "legal_text:publish", "legal_text:view", "opportunity:cancel", "opportunity:review",
      "opportunity_document:review", "organizer:clear_under_review", "organizer:reset_self_cancel_count", "payment:confirm",
      "registration_email_delivery:view", "result_confirmation:extend", "result_confirmation:review", "result_confirmation:view",
      "smtp:manage", "support:assign", "support:handle", "support:manage",
      "support:reports_view", "support:view", "system_monitoring:view",
    ], "exactly the active registered keys");
    // Everybody else starts with nothing, whatever the registry holds. A key on the permissions page is still held by nobody.
    assert.ok(rbac.hasGrantInterface("kyc:decide") && rbac.classifyPermission("kyc:decide") === "delegable");
    assert.deepStrictEqual(rbac.effectivePermissions({ isSuperAdminSingleton: false, grants: [] }).permissions, []);
    // Not released or disabled: closed for the Super Admin too, also when a row was stored.
    for (const p of rbac.PERMISSION_REGISTRY.filter((x) => x.state !== "active")) {
      for (const s of [false, true]) {
        const stored = rbac.effectivePermissions({ isSuperAdminSingleton: s, grants: [{ grantId: "n", permissionKey: p.key }] });
        assert.ok(!stored.permissions.includes(p.key), `${p.key} is held by nobody (super admin: ${s})`);
        assert.deepStrictEqual(stored.ineffective, [{ grantId: "n", category: p.state }]);
      }
      assert.ok(!rbac.hasGrantInterface(p.key), `${p.key} cannot be granted`);
    }
  }
  {
    // The registry itself: one row per key, well-formed, with a decision; exclusive keys stay exclusive.
    const rows = rbac.PERMISSION_REGISTRY;
    assert.strictEqual(new Set(rows.map((p) => p.key)).size, rows.length, "one row per key");
    for (const p of rows) {
      assert.match(p.decision, /^D-\d{3}(, D-\d{3})*$/, p.key);
      assert.notStrictEqual(rbac.classifyPermission(p.key), "unknown", `${p.key} has the shape of a key`);
      if (p.grantPage) assert.ok(p.state === "active" && p.holder === "delegable", `${p.key} may be granted`);
    }
    const row = (key) => rows.find((p) => p.key === key);
    for (const key of ["fx:resolve_hold", "system:maintenance", "financial:invoice_issuance", "system_monitoring:configure"]) {
      assert.strictEqual(row(key).holder, "super_admin", `${key} is exclusive to the Super Admin`);
      assert.ok(!rbac.explicitGrantAllowed(key), key);
    }
    assert.strictEqual(row("offer:invalidate").state, "disabled", "D-192");
    // Releasing an exclusive function gives it to the Super Admin only.
    const released = { ...rbac.PERMISSION_CATALOG, awaiting: [], restricted: ["fx:resolve_hold", "system:maintenance"] };
    const grants = [{ grantId: "x", permissionKey: "system:maintenance" }];
    assert.ok(rbac.effectivePermissions({ isSuperAdminSingleton: true, grants: [], catalog: released }).permissions.includes("system:maintenance"));
    assert.deepStrictEqual(rbac.effectivePermissions({ isSuperAdminSingleton: false, grants, catalog: released }).permissions, []);
  }
  {
    // Grant lifecycle: approved, default assignment, delegation eligibility, grant interface and effective
    // grant are separate facts (Docs/rbac.md §15).
    const C = rbac.classifyPermission;
    const cat = rbac.PERMISSION_CATALOG;
    // D-075 opportunity:cancel: Super Admin by default; others only through a valid explicit grant.
    assert.ok(rbac.effectivePermissions({ isSuperAdminSingleton: true, grants: [] }).permissions.includes("opportunity:cancel"),
      "Super Admin holds opportunity:cancel by default");
    assert.ok(!rbac.effectivePermissions({ isSuperAdminSingleton: false, grants: [] }).permissions.includes("opportunity:cancel"),
      "a non-Super-Admin without a grant cannot cancel");
    assert.ok(rbac.effectivePermissions({ isSuperAdminSingleton: false, grants: [{ grantId: "c1", permissionKey: "opportunity:cancel" }] })
      .permissions.includes("opportunity:cancel"), "a non-Super-Admin with a valid explicit grant can cancel");
    // Approved and delegable, even though the permissions page has no grant workflow for it yet.
    for (const k of rbac.DELEGABLE_WITHOUT_GRANT_INTERFACE) {
      assert.strictEqual(C(k), "delegable", `${k} is eligible for explicit delegation`);
      assert.ok(!rbac.hasGrantInterface(k), `${k} has no grant interface yet`);
      assert.ok(rbac.explicitGrantAllowed(k), `an active explicit grant of ${k} is effective`);
    }
    // D-076 kyc:decide and the D-071, D-081 and D-005 keys follow the same explicit-grant rule.
    const r = rbac.effectivePermissions({ isSuperAdminSingleton: false, grants: [
      { grantId: "d1", permissionKey: "audit:view" }, { grantId: "d2", permissionKey: "kyc:decide" },
      { grantId: "d3", permissionKey: "opportunity:cancel" }, { grantId: "d4", permissionKey: "fx:resolve_hold" },
    ] });
    assert.deepStrictEqual(r.permissions.sort(), ["audit:view", "kyc:decide", "opportunity:cancel"]);
    // D-078: fx:resolve_hold cannot be delegated; only the singleton holds it.
    assert.deepStrictEqual(r.ineffective, [{ grantId: "d4", category: "restricted" }]);
    assert.deepStrictEqual(cat.restricted, ["fx:resolve_hold"]);
    assert.ok(!rbac.explicitGrantAllowed("fx:resolve_hold") && !rbac.hasGrantInterface("fx:resolve_hold"));
    assert.ok(rbac.effectivePermissions({ isSuperAdminSingleton: true, grants: [] }).permissions.includes("fx:resolve_hold"),
      "the singleton keeps fx:resolve_hold");
    // Grant-interface keys are a subset of the delegable keys.
    for (const k of rbac.GRANTABLE_PERMISSION_KEYS) assert.ok(rbac.hasGrantInterface(k) && C(k) === "delegable", `${k} has a grant interface`);
    // D-173: held by the Super Admin without a grant (D-189); others get them from the grant page only
    // where the deployment switch says exactly "true".
    assert.equal(rbac.COMMUNICATION_PERMISSIONS.length, 12);
    const inherent = rbac.effectivePermissions({ isSuperAdminSingleton: true, grants: [] }).permissions;
    // Retry is held by nobody until a retry policy is approved.
    const RETRY = "communications:delivery_retry";
    assert.equal(C(RETRY), "awaiting");
    assert.ok(!inherent.includes(RETRY) && !rbac.explicitGrantAllowed(RETRY));
    const released = rbac.COMMUNICATION_PERMISSIONS.filter((k) => k !== RETRY);
    for (const k of released) {
      assert.equal(C(k), "delegable", k);
      assert.equal(rbac.hasGrantInterface(k), false, k);
      assert.ok(inherent.includes(k), k);
    }
    assert.deepStrictEqual(rbac.effectivePermissions({ isSuperAdminSingleton: false, grants: [] }).permissions, []);
    const files = ["./permission-registry.ts", "./admin-rbac.ts"].map((name) => require.resolve(name));
    const closed = files.map((file) => require.cache[file]);
    files.forEach((file) => delete require.cache[file]);
    process.env.COMMUNICATION_GRANTS_ENABLED = "true";
    try {
      const open = require("./admin-rbac.ts");
      for (const k of released) assert.ok(open.hasGrantInterface(k), k);
      assert.ok(!open.hasGrantInterface(RETRY));
    } finally {
      delete process.env.COMMUNICATION_GRANTS_ENABLED;
      files.forEach((file, i) => { require.cache[file] = closed[i]; });
    }
    // Everyone but the Super Admin needs a grant per key, and one key brings no other.
    assert.deepStrictEqual(rbac.effectivePermissions({ isSuperAdminSingleton: false, grants: [{ grantId: "k1", permissionKey: "catalog:view" }] }).permissions, ["catalog:view"]);
    // D-024: organizer self-cancellation is not an Admin permission; no Admin key covers it, and the counter
    // reset (D-081), Under Review clearance and administrative cancel do not imply one another.
    assert.ok(!rbac.APPROVED_PERMISSION_KEYS.some((k) => /self_cancel(?!_count)|organizer:cancel/.test(k)), "no Admin key gates organizer self-cancel");
    for (const k of ["opportunity:cancel", "organizer:clear_under_review", "organizer:reset_self_cancel_count"]) {
      const only = rbac.effectivePermissions({ isSuperAdminSingleton: false, grants: [{ grantId: "o", permissionKey: k }] }).permissions;
      assert.deepStrictEqual(only, [k], `${k} implies no other key`);
    }
  }
  {
    // Each category is classified and enforced from the code allowlist only.
    const C = rbac.classifyPermission;
    assert.strictEqual(C(rbac.KYC_QUEUE_VIEW), "delegable");
    for (const k of ["super_admin", "admin", "*", "admin:*", "marketplace:*", "kyc:*"]) assert.strictEqual(C(k), "reserved", `${k} is reserved`);
    for (const k of ["opportunity:approve", "opportunity:reject"]) {
      assert.strictEqual(C(k), "awaiting", `${k} waits for its function`);
    }
    assert.strictEqual(C("offer:invalidate"), "disabled");
    assert.strictEqual(C("competition:view"), "unresolved");
    // D-149 and D-189: delegable, and held by the Super Admin without a grant.
    for (const k of ["catalog:view", "catalog:manage", "catalog:publish", "opportunity_document:review"]) {
      assert.strictEqual(C(k), "delegable", `${k} is delegable`);
      assert.ok(rbac.hasGrantInterface(k), `${k} has a grant interface`);
      assert.ok(rbac.effectivePermissions({ isSuperAdminSingleton: true, grants: [] }).permissions.includes(k), `${k} is held by the Super Admin`);
    }
    for (const k of ["superuser", "kyc:queue:veiw", "opportunity.review", "catalog.read", "catalog:veiw", " kyc:queue:view", "KYC:QUEUE:VIEW", "kyc:queue:view\u200c", "", null, 7, {}]) {
      assert.strictEqual(C(k), "unknown", `${JSON.stringify(k)} is unknown`);
    }
    const cat = rbac.PERMISSION_CATALOG;
    const all = [...cat.delegable, ...cat.restricted, ...cat.awaiting, ...cat.disabled, ...cat.proposed, ...cat.reserved, ...cat.unresolved];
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
      { grantId: "d", category: "disabled" }, { grantId: "e", category: "unknown" }]);
    // Approved = delegable + restricted, nothing else.
    for (const k of rbac.APPROVED_PERMISSION_KEYS) assert.ok(["delegable", "restricted"].includes(C(k)));
  }
  {
    // Supplementary consistency evidence only (runtime never reads documents): every registered key is
    // named in Docs/rbac.md §15, and no unresolved boundary is approved in code even if a document names it.
    const fs = require("fs");
    const doc = fs.readFileSync(path.join(__dirname, "../../../Docs/rbac.md"), "utf8").replace(/\r\n/g, "\n");
    const section = doc.slice(doc.indexOf("## 15. Permission Catalog"));
    // Keys appear as entry headings or in the catalog tables of §15, always in backticks.
    const documented = new Set([...section.matchAll(/`([a-z_]+(?::[a-z_*]+)+)`/g)].map((m) => m[1]));
    assert.ok(documented.size >= 10, "catalog headings found");
    for (const { key } of rbac.PERMISSION_REGISTRY) assert.ok(documented.has(key), `${key} is documented in rbac.md §15`);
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
  assert.ok(sup.includes("audit:view") && !sup.includes("offer:invalidate"), "super admin: rights kept, stored disabled key ignored");
  assert.strictEqual(db.audits.length, 3);

  // An audit failure never widens access and is retried later.
  db.grants.push({ id: "66666666-6666-4666-8666-666666666666", grantee: OPERATOR, key: "opportunity:reject" });
  db.failAudit = true;
  assert.deepStrictEqual(await rbac.resolveAdminPermissions(session(OPERATOR)), [rbac.KYC_QUEUE_VIEW]);
  db.failAudit = false;
  await rbac.resolveAdminPermissions(session(OPERATOR));
  assert.strictEqual(db.audits.filter((a) => a.target === "66666666-6666-4666-8666-666666666666").length, 1);

  // Permission checks: unapproved keys are refused, approved ones still work.
  assert.strictEqual(await rbac.sessionHasPermission(session(OPERATOR), rbac.KYC_QUEUE_VIEW), true);
  assert.strictEqual(await rbac.sessionHasPermission(session(OPERATOR), "opportunity:approve"), false);
  const before = db.statements.length;
  assert.strictEqual(await rbac.sessionHasPermission(session(SUPER), "opportunity:reject"), false);
  assert.strictEqual(db.statements.length, before, "an uncatalogued permission is refused before any lookup");

  // Grant listing keeps every row and flags the ineffective ones for revocation.
  const listed = await rbac.listActivePermissionGrants();
  assert.strictEqual(listed.length, 5);
  assert.deepStrictEqual(listed.filter((g) => !g.effective).map((g) => g.grantId).sort(),
    ["22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333", "55555555-5555-4555-8555-555555555555", "66666666-6666-4666-8666-666666666666"]);

  // The permissions page grants only keys with a grant interface; delegable keys without one are not added here.
  for (const k of [...UNAPPROVED_MARKETPLACE, "audit:view", "fx:resolve_hold"]) {
    await assert.rejects(rbac.grantPermission({ actor: session(SUPER), granteeKeycloakUserId: OPERATOR, permissionKey: k }), /PERMISSION_NOT_GRANTABLE/);
  }

  // Nothing is deleted or rewritten by resolution.
  assert.ok(!db.statements.some((s) => /^(DELETE|UPDATE|TRUNCATE)\b/i.test(s)), "no stored record is deleted or rewritten");

  // Grant and revoke stay audited; a revoked grant is no longer effective on the next request.
  db.audits.length = 0;
  const granted = await rbac.grantPermission({ actor: session(SUPER), granteeKeycloakUserId: OPERATOR, permissionKey: rbac.SMTP_MANAGE });
  assert.ok((await rbac.resolveAdminPermissions(session(OPERATOR))).includes(rbac.SMTP_MANAGE), "the new grant is effective");
  await rbac.revokePermission({ actor: session(SUPER), grantId: granted.grantId });
  assert.ok(!(await rbac.resolveAdminPermissions(session(OPERATOR))).includes(rbac.SMTP_MANAGE), "a revoked grant is no longer effective");
  assert.deepStrictEqual(db.audits.map((a) => [a.action, a.status]), [["admin.permission.grant", "success"], ["admin.permission.revoke", "success"]]);
  // A delegable row can still be revoked, so a stale or unwanted grant can always be withdrawn.
  db.grants.push({ id: "77777777-7777-4777-8777-777777777777", grantee: OPERATOR, key: "opportunity:cancel" });
  assert.ok(await rbac.sessionHasPermission(session(OPERATOR), "opportunity:cancel"), "an active explicit opportunity:cancel grant is effective");
  await rbac.revokePermission({ actor: session(SUPER), grantId: "77777777-7777-4777-8777-777777777777" });
  assert.ok(!(await rbac.sessionHasPermission(session(OPERATOR), "opportunity:cancel")), "after revocation it is not");
  // Only the singleton Super Admin administers grants.
  await assert.rejects(rbac.grantPermission({ actor: session(OPERATOR), granteeKeycloakUserId: SUPER, permissionKey: rbac.SMTP_MANAGE }), /FORBIDDEN_GRANT_ADMIN/);
  await assert.rejects(rbac.revokePermission({ actor: session(OPERATOR), grantId: granted.grantId }), /FORBIDDEN_GRANT_ADMIN/);
  console.log("admin-rbac-effective: ok");
})().catch((e) => { console.error(e); process.exit(1); });
