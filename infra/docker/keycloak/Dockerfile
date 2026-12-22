# Hardened Keycloak (main + admin IdP): official 26.8.4 image + vendor-fixed sqlite-libs (D-132).
#
# Follows Keycloak's documented UBI multi-stage customization ("Installing additional RPM
# packages"): a full UBI 9 builder changes the micro image's root filesystem, and only the
# changed files land on the unmodified official image. The official image keeps its user
# (1000), entrypoint and Java distribution; no Java dependency is replaced here.
#
# Every input is immutable: both images by digest, and the RPM by exact NEVRA, SHA-256 and
# Red Hat release-key signature (checked in the builder; the shipped rpmdb gets no new key).
# The build fails if any check fails or if anything other than sqlite-libs would change. Pins verified 2026-12-22 (infra/security/IMAGE_PINS.md).
FROM quay.io/keycloak/keycloak:26.8.4@sha256:7cc5baee489034dfc342026693464fb19fb184b40322e312fd4f63673452a276 AS upstream

FROM registry.access.redhat.com/ubi9/ubi:9.9-1797914121@sha256:a4b526ded4838f37fb5a3dc14ff242e61444b765ca261caf7ce8a40061f476d5 AS patch
ARG SQLITE_NEVRA=sqlite-libs-3.34.1-13.el9_9.x86_64
ARG SQLITE_SHA256=9f6bdd5ce5baba81c12a3e2dd7eaff26fa5c4c33a15045a1d5606d434f24c70a
COPY --from=upstream / /mnt/rootfs
RUN set -eux; \
    test "$(uname -m)" = x86_64; \
    rpm --root /mnt/rootfs -qa --qf '%{NAME}-%{VERSION}-%{RELEASE}.%{ARCH}\n' | grep -v '^gpg-pubkey-' | sort > /tmp/before; \
    rpm --root /mnt/rootfs -ql sqlite-libs | sort > /tmp/old-files; \
    mkdir /tmp/rpms; \
    dnf -q download --destdir /tmp/rpms "${SQLITE_NEVRA}"; \
    echo "${SQLITE_SHA256}  /tmp/rpms/${SQLITE_NEVRA}.rpm" | sha256sum -c -; \
    rpm --import /etc/pki/rpm-gpg/RPM-GPG-KEY-redhat-release; \
    rpm -Kv "/tmp/rpms/${SQLITE_NEVRA}.rpm" | grep -q 'Signature, key ID fd431d51: OK'; \
    rpm --root /mnt/rootfs -U --nodocs "/tmp/rpms/${SQLITE_NEVRA}.rpm"; \
    rpm --root /mnt/rootfs -V sqlite-libs; \
    test "$(rpm --root /mnt/rootfs -q sqlite-libs)" = "${SQLITE_NEVRA}"; \
    rpm --root /mnt/rootfs -qa --qf '%{NAME}-%{VERSION}-%{RELEASE}.%{ARCH}\n' | grep -v '^gpg-pubkey-' | sort > /tmp/after; \
    comm -23 /tmp/before /tmp/after | grep -qx 'sqlite-libs-3\.34\.1-12\.el9_9\.x86_64'; \
    test "$(comm -23 /tmp/before /tmp/after | wc -l)" = 1; \
    test "$(comm -13 /tmp/before /tmp/after)" = "${SQLITE_NEVRA}"; \
    mkdir -p /out/var/lib /out/etc; \
    rpm --root /mnt/rootfs -ql sqlite-libs | while read -r f; do \
      if [ -L "/mnt/rootfs$f" ] || [ -f "/mnt/rootfs$f" ]; then \
        mkdir -p "/out$(dirname "$f")"; cp -a "/mnt/rootfs$f" "/out$f"; fi; done; \
    cp -a /mnt/rootfs/var/lib/rpm /out/var/lib/; \
    cp -a /mnt/rootfs/etc/ld.so.cache /out/etc/; \
    # COPY would otherwise reset parent directories (e.g. /usr/lib64 is 0555 on RHEL). \
    (cd /out && find . -mindepth 1 -type d | while read -r d; do chmod --reference="/mnt/rootfs/${d#./}" "$d"; done); \
    # Files the old package owned and the upgrade removed (its build-id link), for the last stage. \
    rpm --root /mnt/rootfs -ql sqlite-libs | sort > /tmp/new-files; \
    comm -23 /tmp/old-files /tmp/new-files | while read -r f; do \
      if [ ! -e "/mnt/rootfs$f" ] && [ ! -L "/mnt/rootfs$f" ]; then echo "$f"; fi; done > /removed-files

FROM upstream
COPY --from=patch /out/ /
COPY --from=patch /removed-files /tmp/hamsu-removed-files
USER root
RUN while read -r f; do rm -f -- "$f"; done < /tmp/hamsu-removed-files && rm -f /tmp/hamsu-removed-files
LABEL org.opencontainers.image.title="hamsu-keycloak-hardened" \
      org.opencontainers.image.version="26.8.4" \
      org.opencontainers.image.base.name="quay.io/keycloak/keycloak:26.8.4@sha256:7cc5baee489034dfc342026693464fb19fb184b40322e312fd4f63673452a276" \
      com.hamsu.d132.patched-rpm="sqlite-libs-3.34.1-13.el9_9.x86_64"
USER 1000
