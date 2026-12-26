# Step 1 of 2: package updates and Docker from its official repository. No restart, no SSH or firewall change.
set -uo pipefail
export LC_ALL=C
UNIT=hamsu-prepare LOG=/var/log/hamsu-prepare.log
if [ "$(systemctl is-active $UNIT)" != active ] && [ ! -e "$LOG" ]; then
  cp -p /etc/ssh/sshd_config /etc/ssh/sshd_config.before-hamsu
  systemd-run --quiet --unit=$UNIT bash -c "$(cat <<'JOB'
exec >/var/log/hamsu-prepare.log 2>&1; chmod 600 /var/log/hamsu-prepare.log
set -euo pipefail
export LC_ALL=C DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=l
apt_() { apt-get -y -q -o DPkg::Lock::Timeout=900 -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold "$@"; }
apt_ update
apt_ upgrade --with-new-pkgs
apt_ install ca-certificates curl gnupg
install -m 0755 -d /etc/apt/keyrings
curl -fsSL -m 60 https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
test "$(gpg --show-keys --with-colons /etc/apt/keyrings/docker.asc | awk -F: '$1=="fpr"{print $10; exit}')" = 9DC858229FC7DD38854AE2D88D81803C0EBFCD88
chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=amd64 signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu jammy stable" >/etc/apt/sources.list.d/docker.list
apt_ update
apt_ install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
systemctl enable --now docker
echo HAMSU-PREPARE-DONE
JOB
)"
fi
for _ in $(seq 1 150); do sleep 8; case "$(systemctl is-active $UNIT)" in active|activating) ;; *) break ;; esac; done
grep -q '^HAMSU-PREPARE-DONE' $LOG && echo "job: done" || { echo "job: $(systemctl is-active $UNIT)"; tail -25 $LOG; }
grep -E '^[0-9]+ upgraded' $LOG
echo "left to upgrade: $(apt list --upgradable 2>/dev/null | grep -c /)"; dpkg --audit | head -5
docker version --format 'docker client {{.Client.Version}} server {{.Server.Version}}'; docker compose version; docker buildx version; containerd --version
sshd -t && echo "sshd settings: valid"; sshd -T | grep -E '^(port|permitrootlogin|passwordauthentication) '; cmp /etc/ssh/sshd_config /etc/ssh/sshd_config.before-hamsu && echo "sshd_config unchanged"; ls /etc/ssh/sshd_config.d; systemctl is-enabled ssh.service ssh.socket | paste -sd' '
[ -f /var/run/reboot-required ] && echo "restart needed"; uname -r; ls -1 /boot/vmlinuz-* | tail -2
echo "== end"
