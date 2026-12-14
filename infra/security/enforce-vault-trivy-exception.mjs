#!/usr/bin/env node
/**
 * D-132 Vault Trivy exception enforcer (separate from Keycloak).
 *
 * Keeps the scan mandatory: any scan failure, missing JSON, digest mismatch,
 * expired/unapproved exception, or finding not on the package+CVE+target
 * allowlist fails the job. CVE ID alone is not enough.
 */
import { readFileSync } from "node:fs";

function fail(message) {
  console.error(`vault_trivy_exception: FAIL — ${message}`);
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
    .toLowerCase();
}

function classifyTarget(target, className, typeName) {
  const t = `${target || ""} ${className || ""} ${typeName || ""}`.toLowerCase();
  // Trivy JSON often uses Target "bin/vault" with Type "gobinary" (Class may be lang-pkgs).
  if (t.includes("gobinary") || t.includes("go-module") || t.includes("go module")) {
    return "gobinary";
  }
  if (
    t.includes("alpine") ||
    t.includes("redhat") ||
    t.includes("os-pkgs") ||
    t.includes("os package") ||
    t.includes("ubuntu") ||
    t.includes("debian") ||
    t.includes("alma") ||
    t.includes("centos")
  ) {
    return "os";
  }
  if (t.includes("java") || t.includes(".jar")) return "java";
  // Heuristic: Vault binary path without type metadata still maps to gobinary allowlist.
  if (/(^|[\\/])bin[\\/]vault\b/.test(t) || t.trim() === "bin/vault") return "gobinary";
  return "other";
}

function findingKey(cve, pkg, targetClass) {
  return `${String(cve).toUpperCase()}|${normalizePkg(pkg)}|${targetClass || "*"}`;
}

const [, , scanPath, exceptionPath, expectedImageRef] = process.argv;
if (!scanPath || !exceptionPath || !expectedImageRef) {
  fail(
    "usage: enforce-vault-trivy-exception.mjs <trivy.json> <exception.json> <expected-image-ref>",
  );
}

const scan = loadJson(scanPath, "trivy scan");

const observed = [];
const results = Array.isArray(scan.Results) ? scan.Results : [];
for (const result of results) {
  const targetClass = classifyTarget(result.Target, result.Class, result.Type);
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
    });
  }
}

if (observed.length === 0) {
  console.log(
    JSON.stringify(
      {
        vault_trivy_exception: "PASS",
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
if (String(exception.remediation_ticket).includes("PLACEHOLDER")) {
  fail("remediation_ticket is still a placeholder — link the Vault remediation issue");
}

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

const allowedFindings = Array.isArray(exception.allowed_findings)
  ? exception.allowed_findings
  : [];
if (allowedFindings.length === 0) {
  fail("exception allowed_findings is empty");
}

/** @type {Set<string>} */
const allowedKeys = new Set();
for (const row of allowedFindings) {
  const cve = String(row.cve || "").toUpperCase();
  const targetClass = row.target_class || "*";
  const packages = Array.isArray(row.packages) ? row.packages : [];
  if (!cve || packages.length === 0) {
    fail(`invalid allowed_findings row: ${JSON.stringify(row)}`);
  }
  for (const pkg of packages) {
    allowedKeys.add(findingKey(cve, pkg, targetClass));
  }
}

for (const o of observed) {
  const exact = findingKey(o.cve, o.pkg, o.targetClass);
  const wildcard = findingKey(o.cve, o.pkg, "*");
  if (!allowedKeys.has(exact) && !allowedKeys.has(wildcard)) {
    fail(
      `out-of-scope or unmatched finding (CVE+package+target must match allowlist): ` +
        `${o.cve} pkg=${o.pkg || "?"} target=${o.target || "?"} class=${o.targetClass}. ` +
        `CVE ID alone is not sufficient.`,
    );
  }
}

console.log(
  JSON.stringify(
    {
      vault_trivy_exception: "PASS",
      verdict: "passed_with_temporary_vault_d132_exception",
      exception_id: exception.exception_id,
      digest: exception.digest,
      activated_at: exception.activated_at,
      expires_at: exception.expires_at,
      approval_metadata_required: requireApproverMetadata,
      remediation_ticket: exception.remediation_ticket,
      observed_finding_count: observed.length,
      observed: observed.map((o) => ({
        cve: o.cve,
        pkg: o.pkg,
        targetClass: o.targetClass,
      })),
      note: "Not a clean scan. Temporary Vault D-132 exception applied to exact package+CVE+target allowlist only. Does not cover Keycloak.",
    },
    null,
    2,
  ),
);
