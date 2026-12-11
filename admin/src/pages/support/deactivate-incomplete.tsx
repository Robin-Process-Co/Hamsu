import Head from "next/head";
import { AdminShell } from "../../components/AdminShell";

/**
 * §10 incomplete-registration deactivation — intentionally unavailable.
 * Do not present a submit action that implies the operation can succeed while
 * obligation/contract/finance eligibility and D-124 authorization remain unenforceable.
 * Admin operator scenarios are unwritten; do not invent permissions here.
 */
export default function DeactivateIncompletePage() {
  return (
    <>
      <Head>
        <title>Incomplete registration · Admin</title>
      </Head>
      <AdminShell title="Incomplete-registration deactivation">
        <p role="status">
          This operation is <strong>unavailable</strong>. Incomplete-registration
          deactivation must remain blocked until every Section 10 eligibility
          condition can be established (no completed verification, obligations,
          contracts, or financial history) and the approved authorization (D-124
          Permission Catalog key) can be enforced.
        </p>
        <p>
          Missing integrations or unknown eligibility results are not treated as
          proof that an account has no obligations or history. A support ticket
          alone does not authorize deactivation.
        </p>
        <p>
          Admin Panel user scenarios for operator roles remain unwritten. This
          screen does not substitute <code>super_admin</code>, a generic
          administrative role, or an invented permission for that undefined
          authorization requirement.
        </p>
        <p>
          The identity-service endpoint{" "}
          <code>POST /api/v1/identity/support/registration/deactivate-incomplete</code>{" "}
          responds with <code>DEACTIVATION_UNAVAILABLE</code> (HTTP 503) and does
          not mutate registration state.
        </p>
      </AdminShell>
    </>
  );
}
