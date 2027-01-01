# Read-only look: counts and states of the catalog. No address, number or secret is printed.
set -uo pipefail
export LC_ALL=C HAMSU_ROOT=/opt/hamsu
cd /opt/hamsu || exit 1
date -u '+now %F %T'
C="$(bash infra/scripts/compose-files.sh)"
q() { timeout 20 $C exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d '"$1"' -qAt -F " "' <<<"SET default_transaction_read_only = on; $2" 2>&1 | head -60 | cut -c1-160; }
echo "templates by state: $(q opportunity "SELECT status, count(*) FROM catalog_template_version GROUP BY 1 ORDER BY 1" | xargs)"
echo "active categories with a published template: $(q opportunity "SELECT count(*) FROM catalog_category c JOIN catalog_template_version t USING (category_id) WHERE c.active AND t.status = 'published'")"
echo "units by kind and state: $(q opportunity "SELECT * FROM catalog_unit LIMIT 3")"
echo "document requirements by party and required, published: $(q opportunity "SELECT d.party, d.required, count(*), count(DISTINCT t.category_id) FROM catalog_document_requirement d JOIN catalog_template_version t USING (template_version_id) WHERE t.status = 'published' GROUP BY 1, 2")"
echo "== end"
