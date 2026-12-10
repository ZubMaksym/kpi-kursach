FROM livekit/livekit-server:v1.13.11 AS media
FROM debian:bookworm-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates socat tini \
    && rm -rf /var/lib/apt/lists/*
COPY --from=media /livekit-server /usr/local/bin/livekit-server
COPY --chmod=755 start.sh /usr/local/bin/start-livekit
ENV PORT=7880
EXPOSE 7880 7881
USER 65532:65532
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["/usr/local/bin/start-livekit"]
