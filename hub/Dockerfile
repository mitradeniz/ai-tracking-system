# The hub as a container: a static binary on a minimal, non-root base image with no shell.
#   docker build -t aitrack-hub --build-arg VERSION=$(git rev-parse --short HEAD) hub/
FROM golang:1.24-alpine AS build
WORKDIR /src
COPY go.mod ./
COPY . .
ARG VERSION=dev
RUN CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -X main.version=${VERSION}" -o /out/aitrack-hub .

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /out/aitrack-hub /aitrack-hub
USER nonroot:nonroot
VOLUME ["/data"]
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD ["/aitrack-hub", "-healthcheck", "http://127.0.0.1:8080/v1/health"]
ENTRYPOINT ["/aitrack-hub", "-addr", "0.0.0.0:8080", "-data", "/data"]
