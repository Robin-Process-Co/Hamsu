# Read-only look: kinds and times of the error lines in the log of Vault. Values and identifiers are masked.
set -uo pipefail
export LC_ALL=C
date -u '+now %F %T'
L="$(docker logs hamsu-dev-vault-1 2>&1 </dev/null)"
echo "lines: $(wc -l <<<"$L")"
mask() { sed -E 's/(hvs|hvb|s)\.[A-Za-z0-9_-]{8,}/TOKEN/g; s/[0-9a-f]{8}-[0-9a-f-]{20,}/ID/g; s/[A-Za-z0-9+\/=_-]{32,}/LONG/g; s/([0-9]{1,3}\.){3}[0-9]{1,3}(:[0-9]+)?/ADDR/g' | cut -c1-260; }
echo "== error lines"; grep '\[ERROR\]' <<<"$L" | mask
echo "== warnings, by kind"; grep '\[WARN\]' <<<"$L" | sed -E 's/^[^[]*//' | mask | sort | uniq -c | sort -rn | head -12
echo "== unsealed"; grep -iE 'vault is unsealed|post-unseal setup complete|core: unsealed' <<<"$L" | mask
echo "== end"
