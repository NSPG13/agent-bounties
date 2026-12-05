# syntax=docker/dockerfile:1

ARG RUST_VERSION=1.94
FROM rust:${RUST_VERSION}-bookworm AS builder
RUN cargo install --locked --version 0.7.8 cargo-auditable

WORKDIR /workspace

COPY Cargo.toml Cargo.lock ./
COPY crates ./crates
COPY ops/runtime-dependencies ./ops/runtime-dependencies
RUN --mount=type=cache,target=/usr/local/cargo/registry,sharing=locked \
    bash ops/runtime-dependencies/prepare.sh
COPY bounties ./bounties
COPY contracts ./contracts
COPY fixtures ./fixtures
COPY migrations ./migrations
COPY ops ./ops
COPY schemas ./schemas
COPY site ./site
COPY deployments/base-mainnet.json ./deployments/base-mainnet.json

ARG APP_PACKAGE=api
ARG APP_BINARY=api
RUN --mount=type=cache,target=/usr/local/cargo/registry,sharing=locked \
    --mount=type=cache,target=/workspace/target,sharing=locked \
    # A shared target cache can contain another checkout's newer artifacts. \
    # Refresh copied source mtimes so Cargo rebuilds local crates and embedded \
    # assets, while retaining the registry dependency cache. \
    find crates bounties contracts fixtures migrations ops schemas site deployments \
        -type f -exec touch {} + \
    && cargo auditable build --locked --release -p "${APP_PACKAGE}" \
    && cp "target/release/${APP_BINARY}" /tmp/agent-bounties-service

FROM debian:bookworm-slim AS runtime

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/*

RUN useradd --create-home --uid 10001 app
COPY --from=builder /tmp/agent-bounties-service /usr/local/bin/agent-bounties-service

USER app
ENV RUST_LOG=info
EXPOSE 8080 8090

ENTRYPOINT ["/usr/local/bin/agent-bounties-service"]
