import Head from "next/head";
import { AdminShell } from "../components/AdminShell";
import { OperationalLanding } from "../components/dashboard/OperationalLanding";

/**
 * Authenticated Admin landing (catalog 3.1.1).
 * Middleware withholds this document until the Admin session is active.
 * KPI and BI widgets are not part of this page.
 */
export default function AdminHome() {
  return (
    <>
      <Head>
        <title>صفحه اصلی پنل · همسو ادمین</title>
      </Head>
      <AdminShell title="صفحه اصلی پنل" landing>
        <OperationalLanding />
      </AdminShell>
    </>
  );
}
