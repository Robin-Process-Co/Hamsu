#!/usr/bin/env node
/**
 * D-132 Keycloak Trivy exception enforcer.
 *
 * Keeps the scan mandatory: any scan failure, missing JSON, digest mismatch,
 * expired/unapproved exception, or finding not on the package+CVE allowlist
 * fails the job. CVE ID alone is not enough — package (and target class when
 * recorded) must match the approved occurrence.
 * Does not skip Trivy and does not use continue-on-error.
 */
import { readFileSync } from "node:fs";

function fail(message) {
  console.error(`keycloak_trivy_exception: FAIL — ${message}`);
  process.exit(1);
}

function loadJson(path, label) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (err) {
    fail(`cannot read ${label} (${path}): ${err instanceof Error ? err.message : String(err)}`);
  }
}

function normalizePkg(name) {
  return String(name || "")
    .trim()
    .toLowerCase()
    .replace(/\.jar$/i, "");
}

function classifyTarget(target, className) {
  const t = `${target || ""} ${className || ""}`.toLowerCase();
  if (t.includes("java") || t.includes(".jar") || t.includes("gobinary")) return "java";
  if (t.includes("redhat") || t.includes("os package") || t.includes("alma") || t.includes("centos")) {
    return "os";
  }
  if (t.includes("ubuntu") || t.includes("debian") || t.includes("alpine")) return "os";
  return "other";
}

function findingKey(cve, pkg, targetClass) {
  return `${String(cve).toUpperCase()}|${normalizePkg(pkg)}|${targetClass || "*"}`;
}

// --scope-only: used once, before the image is pushed and its digest exists (keycloak-image.yml).
// Everything except the digest/image_ref binding is still enforced. Every other caller passes the
// expected digest-pinned reference.
const args = process.argv.slice(2);
const scopeOnly = args[0] === "--scope-only";
if (scopeOnly) args.shift();
const [scanPath, exceptionPath, expectedImageRef] = args;
if (!scanPath || !exceptionPath || (!scopeOnly && !expectedImageRef)) {
  fail(
    "usage: enforce-keycloak-trivy-exception.mjs [--scope-only <trivy.json> <exception.json>] | <trivy.json> <exception.json> <expected-image-ref>",
  );
}

const scan = loadJson(scanPath, "trivy scan");

const observed = [];
const results = Array.isArray(scan.Results) ? scan.Results : [];
for (const result of results) {
  const targetClass = classifyTarget(result.Target, result.Class);
  const vulns = Array.isArray(result.Vulnerabilities) ? result.Vulnerabilities : [];
  for (const vuln of vulns) {
    const cve = String(vuln.VulnerabilityID || "").toUpperCase();
    if (!cve) continue;
    const pkg = vuln.PkgName || vuln.PkgID || "";
    observed.push({
      cve,
      pkg,
      target: result.Target || "",
      targetClass,
      severity: vuln.Severity || null,
      installed: vuln.InstalledVersion || "",
      pkgPath: vuln.PkgPath || "",
    });
  }
}

if (observed.length === 0) {
  console.log(
    JSON.stringify(
      {
        keycloak_trivy_exception: "PASS",
        reason: "no_fixable_findings",
        expected_image_ref: expectedImageRef,
        verdict: "clean_fixable_scan",
      },
      null,
      2,
    ),
  );
  process.exit(0);
}

const exception = loadJson(exceptionPath, "exception register");

if (exception.schema_version !== 1) {
  fail(`unsupported exception schema_version=${exception.schema_version}`);
}

if (exception.status !== "approved") {
  fail(
    `exception status is "${exception.status}" (must be "approved"). ` +
      `Observed: ${observed.map((o) => `${o.cve}@${o.pkg}`).join(", ")}`,
  );
}

for (const field of ["expires_at", "remediation_ticket", "activated_at"]) {
  if (!exception[field] || String(exception[field]).trim() === "") {
    fail(`exception field "${field}" is missing`);
  }
}

// Approver name/role/approval-date are optional when approval_metadata_required === false
// (Keycloak SE-132 activated under owner instruction 2026-12-14). Other exceptions default to required.
const requireApproverMetadata = exception.approval_metadata_required !== false;
if (requireApproverMetadata) {
  for (const field of ["owner_approval", "approved_at"]) {
    if (!exception[field] || String(exception[field]).trim() === "") {
      fail(`exception field "${field}" is missing`);
    }
  }
}

const expiresAt = Date.parse(exception.expires_at);
if (Number.isNaN(expiresAt)) {
  fail(`expires_at is not a valid ISO date: ${exception.expires_at}`);
}
if (Date.now() > expiresAt) {
  fail(`exception expired at ${exception.expires_at}`);
}

const activatedAt = Date.parse(exception.activated_at);
if (Number.isNaN(activatedAt)) {
  fail(`activated_at is not a valid ISO date: ${exception.activated_at}`);
}

if (!scopeOnly) {
const expectedDigest = expectedImageRef.includes("@")
  ? expectedImageRef.split("@").pop()
  : null;
if (!expectedDigest || !expectedDigest.startsWith("sha256:")) {
  fail(`expected image ref must include @sha256: digest (got ${expectedImageRef})`);
}
if (exception.digest !== expectedDigest) {
  fail(
    `exception digest ${exception.digest} does not match workflow/compose pin digest ${expectedDigest}`,
  );
}
if (exception.image_ref !== expectedImageRef) {
  fail(
    `exception image_ref mismatch.\n  exception: ${exception.image_ref}\n  expected:  ${expectedImageRef}`,
  );
}
}

const allowedFindings = Array.isArray(exception.allowed_findings)
  ? exception.allowed_findings
  : [];
if (allowedFindings.length === 0) {
  fail("exception allowed_findings is empty");
}

/**
 * Rows may also pin the exact installed version (`installed`) and the file the finding was
 * reported in (`pkg_path`). When present, both must match, so the same CVE in another version
 * or another jar is a new finding and fails.
 * @type {Map<string, Array<{installed: string | null, pkgPath: string | null}>>}
 */
const allowed = new Map();
for (const row of allowedFindings) {
  const cve = String(row.cve || "").toUpperCase();
  const targetClass = row.target_class || "*";
  const packages = Array.isArray(row.packages) ? row.packages : [];
  if (!cve || packages.length === 0) {
    fail(`invalid allowed_findings row: ${JSON.stringify(row)}`);
  }
  // A row may carry its own expiry (a second exception sharing this image file). An expired row
  // allows nothing, so its finding fails again.
  if (row.expires_at !== undefined) {
    const rowExpiry = Date.parse(row.expires_at);
    if (Number.isNaN(rowExpiry)) fail(`allowed_findings row expires_at is not a valid ISO date: ${JSON.stringify(row)}`);
    if (Date.now() > rowExpiry) continue;
  }
  const scope = {
    installed: row.installed ? String(row.installed) : null,
    pkgPath: row.pkg_path ? String(row.pkg_path) : null,
  };
  for (const pkg of packages) {
    const key = findingKey(cve, pkg, targetClass);
    allowed.set(key, [...(allowed.get(key) || []), scope]);
  }
}

for (const o of observed) {
  const scopes = [
    ...(allowed.get(findingKey(o.cve, o.pkg, o.targetClass)) || []),
    ...(allowed.get(findingKey(o.cve, o.pkg, "*")) || []),
  ];
  const matched = scopes.some(
    (scope) =>
      (scope.installed === null || scope.installed === o.installed) &&
      (scope.pkgPath === null || scope.pkgPath === o.pkgPath),
  );
  if (!matched) {
    fail(
      `out-of-scope or unmatched finding (CVE+package+target${scopes.length ? "+version+path" : ""} must match allowlist): ` +
        `${o.cve} pkg=${o.pkg || "?"} installed=${o.installed || "?"} path=${o.pkgPath || "?"} ` +
        `target=${o.target || "?"} class=${o.targetClass}. CVE ID alone is not sufficient.`,
    );
  }
}

console.log(
  JSON.stringify(
    {
      keycloak_trivy_exception: "PASS",
      verdict: scopeOnly
        ? "scope_passed_before_publish_digest_not_yet_bound"
        : "passed_with_temporary_d132_exception",
      exception_id: exception.exception_id,
      additional_exception_ids: (exception.additional_exceptions || []).map((e) => e.exception_id),
      digest: exception.digest,
      activated_at: exception.activated_at,
      expires_at: exception.expires_at,
      remediation_ticket: exception.remediation_ticket,
      approval_metadata_required: requireApproverMetadata,
      observed_finding_count: observed.length,
      observed: observed.map((o) => ({
        cve: o.cve,
        pkg: o.pkg,
        targetClass: o.targetClass,
        installed: o.installed,
        pkgPath: o.pkgPath,
      })),
      note: "Not a clean scan. Temporary D-132 exception applied to exact package+CVE+target allowlist only.",
    },
    null,
    2,
  ),
);
