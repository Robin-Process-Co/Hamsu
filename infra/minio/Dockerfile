# MinIO from official binary (Docker Hub minio/minio pulls are unavailable on some hosts).
FROM alpine:3.20
RUN apk add --no-cache ca-certificates curl && \
    curl -fsSL https://dl.min.io/server/minio/release/linux-amd64/minio -o /usr/bin/minio && \
    chmod +x /usr/bin/minio
EXPOSE 9000 9001
ENTRYPOINT ["minio"]
CMD ["server", "/data", "--console-address", ":9001"]
