import Head from "next/head";
import { rejectMainTokenOnAdmin } from "../lib/token-guard";

/**
 * Admin Panel — separate application/domain/DB/IdP (D-054–D-055).
 * Must never accept main-plane Keycloak (hamsu-main) tokens.
 */
export default function AdminHome() {
  return (
    <>
      <Head>
        <title>Hamsu Admin Panel</title>
      </Head>
      <main style={{ fontFamily: "Georgia, serif", padding: "3rem", maxWidth: 720 }}>
        <h1>Hamsu Admin Panel</h1>
        <p>
          Isolated administrative surface. Main PWA users and main Keycloak tokens
          are rejected here (Decision D-055).
        </p>
        <p style={{ color: "#555" }}>
          Connect the Admin IdP separately. Do not configure the main{" "}
          <code>hamsu-main</code> realm for this application.
        </p>
        <pre style={{ background: "#f4f4f4", padding: "1rem" }}>
          {JSON.stringify(
            {
              rejectMainKeycloak: true,
              sampleRejection: rejectMainTokenOnAdmin({
                iss: "http://localhost:8080/realms/hamsu-main",
                azp: "hamsu-pwa",
              }),
            },
            null,
            2,
          )}
        </pre>
      </main>
    </>
  );
}
