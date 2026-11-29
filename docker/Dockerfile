# syntax=docker/dockerfile:1.7
# Installs a packed wt-tunnel-server CLI and runs `wt-tunnel-server start` with Caddy and frps baked
# in, so it never downloads a binary at runtime. The build context is this folder, and it needs the
# packed CLI in it as wt-tunnel-server.tgz. From the repository root:
#
#   pnpm --dir apps/server pack --out "$PWD/docker/wt-tunnel-server.tgz"
#   docker build --platform linux/amd64 -f docker/Dockerfile docker
#
# The release workflow packs the CLI once, stages that tarball on npm and builds this image from it.

# The version packages/binaries pins for hosts without Docker.
FROM caddy:2.11.7 AS caddy

FROM node:26-slim AS binaries
# frp v0.71.1 linux_amd64, the release packages/binaries pins; the checksum is the one in the
# release's frp_sha256_checksums.txt.
ADD --checksum=sha256:1d9875210972a5d1a62b2dc4c48df45ab0af05d3ca1b5e494a014428259df803 \
  https://github.com/fatedier/frp/releases/download/v0.71.1/frp_0.71.1_linux_amd64.tar.gz /frp.tar.gz
COPY --from=caddy /usr/bin/caddy /out/caddy
# Caddy binds 443 and 80. The capability on the binary lets it do so as the unprivileged node
# user, so nothing in the container runs as root.
RUN apt-get update \
  && apt-get install -y --no-install-recommends libcap2-bin \
  && tar -xzf /frp.tar.gz -C /out --strip-components=1 frp_0.71.1_linux_amd64/frps \
  && setcap cap_net_bind_service=+ep /out/caddy

FROM node:26-slim
# Links the GHCR package to the repository, so the release workflow's GITHUB_TOKEN may push to it.
LABEL org.opencontainers.image.source=https://github.com/tafrahq/wt-tunnel
ENV NODE_ENV=production
COPY --from=binaries /out/caddy /out/frps /usr/local/bin/
# The tarball's dependencies come from the public npm registry.
RUN --mount=type=bind,source=wt-tunnel-server.tgz,target=/tmp/wt-tunnel-server.tgz \
  --mount=type=cache,target=/root/.npm \
  npm install --global /tmp/wt-tunnel-server.tgz
USER node
EXPOSE 443 80 7000
# Arguments to `docker run` append, such as --config /etc/wt-tunnel-server. On Fly, the Machine's
# init.cmd appends the same.
ENTRYPOINT ["wt-tunnel-server", "start", "--caddy", "/usr/local/bin/caddy", "--frps", "/usr/local/bin/frps"]
