import Head from "next/head";
import { AdminShell } from "../components/AdminShell";
import { rejectMainTokenOnAdmin } from "../lib/token-guard";

/**
 * Admin Panel — separate application/domain/DB/IdP (D-054–D-055).
 * Must never accept main-plane Keycloak (hamsu-main) tokens.
 */
export default function AdminHome() {
  const rejectsMainSample = rejectMainTokenOnAdmin({
    iss: "http://localhost:8080/realms/hamsu-main",
    azp: "hamsu-pwa",
  });

  return (
    <>
      <Head>
        <title>Hamsu Admin Panel</title>
      </Head>
      <AdminShell title="Support overview">
        <p>
          Isolated administrative surface for identity discrepancies and
          non-Iranian identity review handoffs. Incomplete-registration
          deactivation remains unavailable until Section 10 eligibility and D-124
          authorization can all be enforced.
        </p>
        <p>
          Final non-Iranian identity decisions require explicit <code>kyc:decide</code>{" "}
          (day-one <code>super_admin</code> per documented KYC decide). Admin
          operator scenarios beyond that documented boundary are unwritten and are
          not invented here. D-124 Permission Catalog keys for email replace and
          incomplete-registration deactivation remain OPEN.
        </p>
        <p>
          No mandatory video or telephone verification is required for all users.
        </p>
        <pre
          style={{
            background: "#e8eef1",
            padding: "1rem",
            overflow: "auto",
            fontSize: "0.85rem",
          }}
        >
          {JSON.stringify(
            {
              rejectMainKeycloak: true,
              rejectsMainSample,
              supportBff: "/api/support/* → /api/v1/identity/support/*",
            },
            null,
            2,
          )}
        </pre>
      </AdminShell>
    </>
  );
}
