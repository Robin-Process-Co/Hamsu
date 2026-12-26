# Read-only look at a host. Changes nothing, installs nothing, prints no credential and no environment.
export LC_ALL=C PATH="$PATH:/usr/sbin:/sbin"
root() { if [ "$(id -u)" = 0 ]; then "$@"; else sudo -n "$@"; fi; }
h() { echo; echo "== $1"; }
h user; id -un; [ "$(id -u)" = 0 ] && echo "is root" || { sudo -n true 2>/dev/null && echo "sudo without password" || echo "sudo needs a password or is missing"; }
h system; grep -E '^(PRETTY_NAME|VERSION_CODENAME)=' /etc/os-release; uname -rm; uptime -p; systemd-detect-virt
h resources; nproc; free -h | sed -n '1,3p'; df -hT -x tmpfs -x devtmpfs -x overlay
h clock; timedatectl show -p Timezone -p NTPSynchronized
h sshd; root sshd -T 2>/dev/null | grep -E '^(port|passwordauthentication|permitrootlogin|pubkeyauthentication|maxauthtries|kbdinteractiveauthentication|allowusers) '; systemctl is-active ssh.socket ssh.service sshd.service 2>/dev/null | paste -sd' '
h listening; root ss -Hltnup 2>/dev/null | awk '{print $1,$5,$7}' | sed -E 's/users:\(\("([^"]+)".*/\1/' | sort -u
h firewall; root ufw status verbose 2>/dev/null | head -25 || true; echo "nft lines: $(root nft list ruleset 2>/dev/null | wc -l)"; root iptables -S 2>/dev/null | head -15; systemctl is-active fail2ban 2>/dev/null
h docker; docker --version 2>&1 | head -1; docker compose version 2>&1 | head -1; root docker ps -a --format '{{.Names}} {{.Status}}' 2>/dev/null | head; root docker volume ls -q 2>/dev/null | wc -l
h packages; root dpkg --audit 2>/dev/null | head -3; echo "upgradable by the known lists: $(apt list --upgradable 2>/dev/null | grep -c '/')"; stat -c 'lists of %y' /var/lib/apt/lists 2>/dev/null | cut -c1-19; [ -f /var/run/reboot-required ] && echo "reboot required"; systemctl is-enabled unattended-upgrades 2>/dev/null
h "existing data"; ls -A /opt /srv /home 2>/dev/null; [ -e /opt/hamsu ] && echo "/opt/hamsu exists" || echo "no /opt/hamsu"; for t in git python3 openssl curl jq; do command -v $t >/dev/null && echo "has $t" || echo "no $t"; done
h accounts; awk -F: '($3==0||$3>=1000)&&$7!~/nologin|false/{print $1}' /etc/passwd; echo "failed sign-ins today: $(root journalctl -q --since today -t sshd 2>/dev/null | grep -c 'Failed password')"
h "outgoing HTTPS, no credentials"
for u in https://api.finnotech.ir/ https://sandboxapi.finnotech.ir/ https://sms.magfa.com/ https://github.com/ https://ghcr.io/v2/ https://pkg-containers.githubusercontent.com/ https://registry-1.docker.io/v2/ https://production.cloudfront.docker.com/ https://registry.npmjs.org/ https://acme-v02.api.letsencrypt.org/directory https://archive.ubuntu.com/ https://download.docker.com/ https://pypi.org/simple/pip/ https://repo.maven.apache.org/maven2/; do
  ( r=$(curl -sS -o /dev/null -m 15 -w '%{http_code} tls=%{ssl_verify_result} %{time_total}s' "$u" 2>&1 | tail -1 | cut -c1-110); echo "$u $r" ) &
done; wait
echo; echo "== end"
