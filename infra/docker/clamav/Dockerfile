# Malware scanner of uploaded files (architecture.md §8.2). The official image without signatures: they come from the
# service malware-signatures. Package fixes of the distribution are added at build time.
FROM clamav/clamav:1.5.5_base@sha256:ee425afd8686954aa1cb6588d92d38ede7b26323e8a1c16b4a9fa1d05032463a
RUN apk upgrade --no-cache
LABEL org.opencontainers.image.base.name="docker.io/clamav/clamav:1.5.5_base"
COPY clamd.conf freshclam.conf /etc/hamsu/
USER clamav
ENTRYPOINT []
CMD ["clamd", "--config-file=/etc/hamsu/clamd.conf"]
