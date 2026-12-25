import Head from "next/head";
import { DesignReviewApp } from "./DesignReviewApp";

/**
 * Entry of the separate design-review export. `build.sh` mounts it as the only page of a
 * throwaway copy; the production `src/pages` tree never contains it.
 */
export default function DesignReviewPage() {
  return (
    <>
      <Head>
        <title>Hamsu · design review (synthetic)</title>
        <meta name="robots" content="noindex, nofollow" />
      </Head>
      <DesignReviewApp />
    </>
  );
}

/**
 * Namespaces the review loads. Both locales are loaded so the toolbar can switch language without
 * routing; `build.sh` writes the `getStaticProps` that reads them, because Next.js only strips
 * data functions from the client bundle when the page file defines them itself.
 */
export const REVIEW_NAMESPACES = ["common", "dashboard", "navigation", "verification", "communications"];
