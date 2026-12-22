# Running the hub

The hub needs very little: one small Linux server (for example AWS Lightsail, 1–2 GB, Frankfurt).
Two ways to reach it: on your own domain with HTTPS (Caddy), or only inside a private Tailscale
network. Nothing runs AI on the server: chats and the manager run on your computers.

## On your own domain (Caddy)

1. Create the server (Ubuntu 24.04 LTS). In its firewall open only 80 and 443. Install Docker.
2. Point a DNS `A` record for the hub's host (e.g. `hub.aitrackingsystem.com`) at the server.
3. Copy this repository's `hub/` and `deploy/` folders to the server, then:

   ```sh
   cp deploy/hub.env.example deploy/hub.env   # set HUB_HOST
   docker compose -f deploy/compose.yaml --env-file deploy/hub.env up -d --build
   ```

   Caddy gets the certificate by itself. Check: `curl https://<host>/v1/health`.
4. **First device**: read the one-time setup code from the hub's data volume:

   ```sh
   docker compose -f deploy/compose.yaml exec hub cat /data/setup-code   # distroless has no cat: use the line below
   docker run --rm -v aitrack_hub-data:/data busybox cat /data/setup-code
   ```

   On your main computer: Settings → Cloud, with the hub's address and this code (or
   `aitrack cloud init --hub https://<host> --name "Mac mini" --setup-code <code>`). The code works once
   and is deleted.
5. **Other devices** register without the code and wait. Each shows a code of its own (16 characters);
   type it on an active computer: Settings → Cloud → Approve a device (or `aitrack cloud approve
   <code>`). Take it from the device's own screen, not from anywhere else.

`aitrack` is not put on the PATH by the desktop app yet: from a built clone, use
`node packages/server/dist/cli.js cloud …`.

## Only inside Tailscale (no public port)

Install Tailscale on the server, your computers and your phone. On the server, run only the `hub`
service (no Caddy), publish it on `127.0.0.1:8080`, and let Tailscale give it HTTPS:

```sh
tailscale serve --bg --https=443 http://127.0.0.1:8080
```

The hub's id is then the server's Tailscale name (`<name>.<tailnet>.ts.net`): start it with
`AITRACK_HUB_ID=<name>.<tailnet>.ts.net`. Close every port in the server's firewall; SSH goes
through Tailscale too.

## Backups

The hub's data is one folder (the `hub-data` volume). Take daily server snapshots (Lightsail can do
this automatically), and/or copy the folder to object storage with a nightly job. Restoring is
putting the folder back and starting the hub.

## Updates

Pull the new code and `docker compose … up -d --build`. The hub keeps its data across restarts;
devices reconnect by themselves and catch up from where they were.

## Trying it on one computer

```sh
cd hub && go run . -data /tmp/aitrack-hub -id localhost     # prints where the setup code is
aitrack cloud init --hub http://127.0.0.1:8080 --hub-id localhost --name "This Mac" --setup-code "$(cat /tmp/aitrack-hub/setup-code)"
```

Then restart the app: it connects, sends its projects' events and listens for commands.
