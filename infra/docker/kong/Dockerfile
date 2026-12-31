# Gateway: official Kong 3.9.5 + Ubuntu package upgrades (D-132). Published once to the private registry,
# scanned there, and deployed by digest (kong-image.yml); a server never builds it.
# Kong itself is not in an Ubuntu repository, so the upgrade leaves it alone; the build checks that.
FROM kong:3.9.5@sha256:f39e2df1b00f104c8c430f423e6753b669a901da7bb420803524dafdf6594683
USER root
RUN set -eux; \
    apt-get update; \
    DEBIAN_FRONTEND=noninteractive apt-get -y upgrade; \
    rm -rf /var/lib/apt/lists/*; \
    test "$(kong version)" = 3.9.5
USER kong
