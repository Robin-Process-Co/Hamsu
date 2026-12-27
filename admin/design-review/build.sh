#!/usr/bin/env bash
# Builds the isolated Admin design review (admin-design-system.md §1.8 acceptance evidence).
#
# Usage (Linux CI or the development VPS, never the Windows editor):
#   design-review/build.sh <admin-dir> <work-dir>
#
# The review is a throwaway copy of the Admin app in <work-dir>. Every real BFF route under
# src/pages/api is deleted and replaced by design-review/synthetic-api.ts, which answers with
# invented records only, so the real Admin pages render their authenticated layouts without any
# identity service, Keycloak, Vault, SMTP or Finnotech connection. A fixed label marks every page
# as synthetic. Serve it only on loopback (`next start -H 127.0.0.1`); it is never deployed, and
# the production build of <admin-dir> is untouched.
set -euo pipefail

src_dir=$(cd "${1:?admin dir}" && pwd)
work=${2:?work dir}
rm -rf "$work"
mkdir -p "$work"
tar -C "$src_dir" --exclude=./node_modules --exclude=./.next -cf - . | tar -C "$work" -xf -

rm -rf "$work/src/pages/api"
mkdir -p "$work/src/pages/api"
cp "$src_dir/design-review/synthetic-api.ts" "$work/src/pages/api/[...path].ts"

# Preview-only pages (TASK 15). A preview never replaces a real page.
if [ -d "$src_dir/design-review/pages" ]; then
  (cd "$src_dir/design-review/pages" && find . -type f) | while read -r page; do
    [ ! -e "$work/src/pages/$page" ] || { echo "preview page would hide a real page: $page" >&2; exit 1; }
    mkdir -p "$work/src/pages/$(dirname "$page")"
    cp "$src_dir/design-review/pages/$page" "$work/src/pages/$page"
  done
fi

cat > "$work/src/pages/_app.tsx" <<'APP'
import type { AppProps } from "next/app";
import Head from "next/head";
import "../styles/globals.css";

/** Design-review wrapper: the production app plus a fixed synthetic-data label. */
export default function AdminReviewApp({ Component, pageProps }: AppProps) {
  return (
    <>
      <Head>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex, nofollow" />
      </Head>
      <Component {...pageProps} />
      <p
        role="note"
        // Content side (left in RTL), clear of the sidebar footer.
        style={{
          position: "fixed", insetInlineEnd: 8, insetBlockEnd: 8, zIndex: 9999, margin: 0,
          padding: "2px 10px", borderRadius: 6, background: "#ffd772", color: "#2a2003",
          font: "600 12px/1.8 system-ui, sans-serif",
        }}
      >
        بازبینی طراحی · داده‌های ساختگی ·{" "}
        {/* Plain link on purpose: the API route sets the synthetic cookie and redirects. */}
        <a href="/api/auth/review-enter" style={{ color: "inherit" }}>
          ورود ساختگی
        </a>
      </p>
    </>
  );
}
APP

(
  cd "$work"
  npm ci --no-audit --no-fund --loglevel=error
  NEXT_TELEMETRY_DISABLED=1 npx next build
)
echo "admin design review built in $work (serve with: PORT=3100 npx next start -p 3100 -H 127.0.0.1)"
