# Step 2: adds the deployment key beside the password, then restarts once. Refuses if the host would not come back.
set -euo pipefail
export LC_ALL=C
KEY='ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGLsZ8CIbcj2N5S+8El3qtxgTgib2lNzUTBf+5hpsZGo hamsu-deploy'
new=$(ls -1 /boot/vmlinuz-* | sort -V | tail -1); v=${new#/boot/vmlinuz-}
[ -s "/boot/initrd.img-$v" ] && [ -d "/lib/modules/$v" ] && grep -q "vmlinuz-$v" /boot/grub/grub.cfg || { echo "kernel $v is not complete, no restart"; exit 1; }
sshd -t; [ "$(systemctl is-enabled ssh.service)" = enabled ]; dpkg --audit | grep -q . && { echo "packages are not complete, no restart"; exit 1; }
port=$(sshd -T | awk '$1=="port"{print $2}'); ss -Hltn "sport = :$port" | grep -q . || { echo "sshd does not listen on its configured port, no restart"; exit 1; }
install -d -m 700 /root/.ssh; touch /root/.ssh/authorized_keys; chmod 600 /root/.ssh/authorized_keys
grep -qxF "$KEY" /root/.ssh/authorized_keys || { [ -z "$(tail -c1 /root/.ssh/authorized_keys)" ] || echo >>/root/.ssh/authorized_keys; echo "$KEY" >>/root/.ssh/authorized_keys; }
echo "keys allowed: $(grep -c '^[^#]' /root/.ssh/authorized_keys)"
echo "restart into $v, boot id before: $(cat /proc/sys/kernel/random/boot_id)"
systemd-run --quiet --on-active=5 systemctl reboot
echo "== end"
