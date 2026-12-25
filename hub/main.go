// Command aitrack-hub is the cloud hub of AI Tracking System. It uses Go's standard library only.
//
//	aitrack-hub -addr 127.0.0.1:8080 -data ./data -id hub.example.com
//
// Every flag can also be set in the environment (AITRACK_HUB_ADDR, AITRACK_HUB_DATA, AITRACK_HUB_ID,
// AITRACK_HUB_TRUST_PROXY, AITRACK_HUB_HSTS). Serve it behind a TLS-terminating reverse proxy
// (Caddy, see deploy/) or inside a private network (Tailscale); see docs/cloud/deploy.md.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"github.com/mitradeniz/ai-tracking-system/hub/server"
)

// version is set at build time: -ldflags "-X main.version=…".
var version = "dev"

func env(name, def string) string {
	if v := os.Getenv(name); v != "" {
		return v
	}
	return def
}

func main() {
	addr := flag.String("addr", env("AITRACK_HUB_ADDR", "127.0.0.1:8080"), "address to listen on")
	data := flag.String("data", env("AITRACK_HUB_DATA", "./data"), "folder for the hub's data")
	id := flag.String("id", env("AITRACK_HUB_ID", "localhost"), "the hub's name: sign-in envelopes are for it (its public host name)")
	trustProxy := flag.Bool("trust-proxy", env("AITRACK_HUB_TRUST_PROXY", "") == "1", "read the client address from X-Forwarded-For (only behind your own reverse proxy)")
	hsts := flag.Bool("hsts", env("AITRACK_HUB_HSTS", "") == "1", "send Strict-Transport-Security (only when served over HTTPS)")
	openLimit := flag.Int("open-limit", 0, "requests per address in a burst on the open endpoints (register, sign in); 0: 10")
	deviceLimit := flag.Int("device-limit", 0, "requests a signed-in device may make in a burst (ten times that a minute); 0: 60")
	check := flag.String("healthcheck", "", "only check that a hub answers at this URL (for container health checks), then exit")
	setupCode := flag.Bool("setup-code", false, "only print the code that registers the first device, then exit (the container has no shell to read it with)")
	flag.Parse()
	if *setupCode {
		raw, err := os.ReadFile(filepath.Join(*data, "setup-code"))
		if err != nil {
			fmt.Fprintln(os.Stderr, "There is no setup code: a device is registered already. Approve others from it.")
			os.Exit(1)
		}
		fmt.Print(string(raw))
		return
	}
	if *check != "" {
		client := &http.Client{Timeout: 5 * time.Second}
		res, err := client.Get(*check)
		if err != nil || res.StatusCode != http.StatusOK {
			os.Exit(1)
		}
		os.Exit(0)
	}

	logger := log.New(os.Stderr, "aitrack-hub ", log.LstdFlags|log.LUTC)
	srv, err := server.New(server.Config{DataDir: *data, HubID: *id, TrustProxy: *trustProxy, HSTS: *hsts, OpenLimit: *openLimit, DeviceLimit: *deviceLimit, Version: version, Logger: logger})
	if err != nil {
		logger.Fatal(err)
	}
	defer srv.Close()
	httpServer := &http.Server{
		Addr:              *addr,
		Handler:           srv.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       60 * time.Second,
		// Streams give each piece they write its own.
		WriteTimeout:   60 * time.Second,
		IdleTimeout:    120 * time.Second,
		MaxHeaderBytes: 16 << 10,
		ErrorLog:       logger,
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	go func() {
		logger.Printf("version %s, hub %q, listening on %s", version, *id, *addr)
		if err := httpServer.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			logger.Fatal(err)
		}
	}()
	<-ctx.Done()
	// Before the open streams are waited for: a container is given 10 seconds to stop.
	srv.SaveSeen()
	shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_ = httpServer.Shutdown(shutdown)
	logger.Print("stopped")
}
