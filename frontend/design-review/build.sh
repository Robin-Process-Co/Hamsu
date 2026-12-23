#!/usr/bin/env bash
# Builds the isolated Main design review as a static export (main-menu.md §7).
#
# Usage (Linux CI or the development VPS, never the Windows editor):
#   design-review/build.sh <frontend-dir> <output-dir>
#
# The review is assembled in a throwaway copy whose only page is design-review/page.tsx, with
# Next.js static export and no API routes, rewrites or server runtime. The production build of
# <frontend-dir> is untouched: its src/pages never contains the review, so no production
# route, chunk or precache entry can include it, and nothing is switched by a URL, query,
# cookie or storage flag. The output holds only synthetic data.
set -euo pipefail

src_dir=$(cd "${1:?frontend dir}" && pwd)
out_dir=${2:?output dir}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

tar -C "$src_dir" --exclude=./node_modules --exclude=./.next --exclude=./out -cf - . | tar -C "$work" -xf -

rm -rf "$work/src/pages"
mkdir -p "$work/src/pages"
cp "$src_dir/src/pages/_app.tsx" "$src_dir/src/pages/_document.tsx" "$work/src/pages/"
cat > "$work/src/pages/index.tsx" <<'PAGE'
import { serverSideTranslations } from "next-i18next/pages/serverSideTranslations";
import DesignReviewPage, { REVIEW_NAMESPACES } from "../../design-review/page";

export default DesignReviewPage;

export const getStaticProps = async () => ({
  props: { ...(await serverSideTranslations("fa", REVIEW_NAMESPACES, null, ["en"])) },
});
PAGE

cat > "$work/next.config.mjs" <<'CFG'
/** Design-review export only: one static page, no i18n routing, no server. */
const nextConfig = {
  output: "export",
  reactStrictMode: true,
  trailingSlash: true,
  images: { unoptimized: true },
};
export default nextConfig;
CFG

(
  cd "$work"
  npm ci --no-audit --no-fund --loglevel=error
  NEXT_TELEMETRY_DISABLED=1 npx next build
)

mkdir -p "$out_dir"
cp -a "$work/out/." "$out_dir/"
echo "design review exported to $out_dir"
