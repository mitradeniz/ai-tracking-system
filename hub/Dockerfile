# The hub as a container: one static binary on an empty image, run as a user without rights. There is
# no shell, no package and no library in it: nothing to patch but the hub itself (rebuild with a new
# Go for its own security fixes).
#   docker build --pull -t aitrack-hub --build-arg VERSION=$(git rev-parse --short HEAD) hub/
FROM golang:1.27-alpine AS build
# Older ones have holes that the hub reaches (docs/cloud/trial.md). The tag above moves on with each release, but a
# computer keeps the image it once fetched until it is told to fetch again.
RUN need=1.27.5; have="$(go env GOVERSION | sed 's/^go//; s/ .*//')"; \
    [ "$(printf '%s\n' "$need" "$have" | sort -V | head -n 1)" = "$need" ] || { \
      echo "The hub needs Go $need or newer, and this golang image has $have. Build it again with --pull; on a server set up with server-setup.sh, run sudo aitrack-hub-update once more." >&2; exit 1; }
WORKDIR /src
COPY . .
ARG VERSION=dev
# Standard library only: the build downloads nothing.
ENV GOTOOLCHAIN=local GOFLAGS=-mod=readonly GOPROXY=off
RUN CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -X main.version=${VERSION}" -o /out/aitrack-hub . && mkdir /out/data

FROM scratch
COPY --from=build /out/aitrack-hub /aitrack-hub
# The data folder belongs to the user the hub runs as: a new volume takes its owner from here.
COPY --from=build --chown=65532:65532 /out/data /data
USER 65532:65532
VOLUME ["/data"]
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD ["/aitrack-hub", "-healthcheck", "http://127.0.0.1:8080/v1/health"]
ENTRYPOINT ["/aitrack-hub", "-addr", "0.0.0.0:8080", "-data", "/data"]
