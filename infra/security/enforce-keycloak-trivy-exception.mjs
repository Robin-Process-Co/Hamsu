#!/usr/bin/env node
/**
 * D-132 Keycloak Trivy exception enforcer.
 *
 * Keeps the scan mandatory: any scan failure, missing JSON, digest mismatch,
 * expired/unapproved exception, or CVE not on the allowlist fails the job.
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

const [, , scanPath, exceptionPath, expectedImageRef] = process.argv;
if (!scanPath || !exceptionPath || !expectedImageRef) {
  fail(
    "usage: enforce-keycloak-trivy-exception.mjs <trivy.json> <exception.json> <expected-image-ref>",
  );
}

const scan = loadJson(scanPath, "trivy scan");

const found = new Set();
const results = Array.isArray(scan.Results) ? scan.Results : [];
for (const result of results) {
  const vulns = Array.isArray(result.Vulnerabilities) ? result.Vulnerabilities : [];
  for (const vuln of vulns) {
    const id = String(vuln.VulnerabilityID || "").toUpperCase();
    if (!id) continue;
    found.add(id);
  }
}

// Clean fixable scan: no exception required.
if (found.size === 0) {
  console.log(
    JSON.stringify(
      {
        keycloak_trivy_exception: "PASS",
        reason: "no_fixable_findings",
        expected_image_ref: expectedImageRef,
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
      "Owner approval, approved_at, expires_at, and remediation_ticket are required before this gate can pass. " +
      `Observed fixable CVEs: ${[...found].sort().join(", ")}`,
  );
}

for (const field of ["owner_approval", "approved_at", "expires_at", "remediation_ticket"]) {
  if (!exception[field] || String(exception[field]).trim() === "") {
    fail(`exception field "${field}" is missing — cannot invent owner approval or expiry`);
  }
}

const expiresAt = Date.parse(exception.expires_at);
if (Number.isNaN(expiresAt)) {
  fail(`expires_at is not a valid ISO date: ${exception.expires_at}`);
}
if (Date.now() > expiresAt) {
  fail(`exception expired at ${exception.expires_at}`);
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

const allowed = new Set(
  (exception.allowed_cves || []).map((c) => String(c).toUpperCase()),
);
if (allowed.size === 0) {
  fail("exception allowed_cves is empty");
}

for (const id of found) {
  if (!allowed.has(id)) {
    fail(`new fixable finding not on exception allowlist: ${id}`);
  }
}

const missingFromScan = [...allowed].filter((cve) => !found.has(cve));
console.log(
  JSON.stringify(
    {
      keycloak_trivy_exception: "PASS",
      exception_id: exception.exception_id,
      digest: exception.digest,
      expires_at: exception.expires_at,
      owner_approval: exception.owner_approval,
      remediation_ticket: exception.remediation_ticket,
      allowed_cve_count: allowed.size,
      observed_cve_count: found.size,
      observed_cves: [...found].sort(),
      allowlisted_but_absent_this_scan: missingFromScan.sort(),
      note: "Absent allowlisted CVEs are OK (scanner/DB drift cleared a finding); new CVEs are not.",
    },
    null,
    2,
  ),
);
