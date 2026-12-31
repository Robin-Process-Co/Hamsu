import Head from "next/head";
import { AdminShell } from "../components/AdminShell";
import { OperationalLanding } from "../components/dashboard/OperationalLanding";

/**
 * Authenticated Admin landing (catalog 3.1.1).
 * Middleware withholds this document until the Admin session is active.
 * It shows waiting work, counts and the condition of services that the account may already read elsewhere. Rates, trends
 * and money figures are not part of it: their definitions wait for the owner (D-312).
 */
export default function AdminHome() {
  return (
    <>
      <Head>
        <title>داشبورد · همسو ادمین</title>
      </Head>
      <AdminShell title="داشبورد" landing>
        <OperationalLanding />
      </AdminShell>
    </>
  );
}
