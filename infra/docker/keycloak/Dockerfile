# Keycloak (main + admin IdP): the official 26.8.4 image in its vendor rebuild 26.8.4-2 of 2026-12-23,
# with the vendor-fixed nspr, nss and sqlite-libs packages (D-132). Nothing is replaced here: the image
# keeps its files, its user (1000), its entrypoint and its Java distribution. It is published once to the
# private registry, scanned there, and deployed by digest (keycloak-image.yml).
#
# linux/amd64 by digest; index sha256:d6fa62cdbf02f731d58ecc23d26dc90d3696a7bd839d6452189ad19b454bb165.
# Verified 2026-12-30 (infra/security/IMAGE_PINS.md).
FROM quay.io/keycloak/keycloak:26.8.4-2@sha256:0e7db0ed311b10b5e379c6a6315a6c107b05e58e4b2eeb3ee551a9d2c8400f4f
LABEL org.opencontainers.image.title="hamsu-keycloak-hardened" \
      org.opencontainers.image.version="26.8.4" \
      org.opencontainers.image.base.name="quay.io/keycloak/keycloak:26.8.4-2@sha256:0e7db0ed311b10b5e379c6a6315a6c107b05e58e4b2eeb3ee551a9d2c8400f4f"
USER 1000
