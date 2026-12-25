# Running the hub

The hub needs very little: one small Linux server (for example AWS Lightsail, 1 GB, Frankfurt).
Two ways to reach it: on your own domain with HTTPS (Caddy), or only inside a private Tailscale
network. Nothing runs AI on the server: chats and the manager run on your computers.

## The whole way, from the start

| You need | |
| --- | --- |
| **A server and a domain name** | Any Ubuntu 24.04 server with 1 GB of memory. |
| **The desktop app** | [Installed](../../README.md#-jack-in) on your computer. |
| **An Android phone** | Android 12 or newer, and a USB cable that carries data. The app is in no store: you build it and put it on the phone. |
| **To build it** | A Mac or Linux terminal, JDK 17 or newer and the Android SDK with platform 37.1. [Android Studio](https://developer.android.com/studio) installs both ([where they are](../../mobile/README.md#building)). |

1. **The hub**: steps 1 to 5 below.
2. **Your computer**: step 6.
3. **Your phone**: [make your key, build the app, install it, turn USB debugging off again and pair](../../mobile/README.md#on-your-own-phone).

To see it first, without a server: [on one computer](#trying-it-on-one-computer).

## On your own domain: AWS Lightsail, step by step

Any Ubuntu 24.04 server works the same way; `deploy/server-setup.sh` does the work.

1. **Server.** Lightsail → *Create instance*: region Frankfurt, *Linux/Unix*, *OS Only*, **Ubuntu 24.04 LTS**,
   the plan with 1 GB (7 dollars a month; building the hub needs about 150 MB of memory). Under *Add launch
   script* paste these lines, with your own host name in place of `hub.example.com` (the script has none of its own,
   and stops without one before it changes anything):

   ```sh
   #!/bin/sh
   export HUB_HOST=hub.example.com
   curl -fsSL --retry 10 --retry-all-errors -o /root/aitrack-setup.sh \
     https://raw.githubusercontent.com/mitradeniz/ai-tracking-system/main/deploy/server-setup.sh &&
     bash /root/aitrack-setup.sh
   ```

   They fetch [`deploy/server-setup.sh`](../../deploy/server-setup.sh) and run it with bash. Do not paste that
   file itself: Lightsail puts what you paste into a script of its own that runs with `sh`, and the file needs
   bash. Tick automatic snapshots. The script installs Docker from Ubuntu's packages, turns on daily security
   updates, builds the hub from this repository and starts it behind Caddy: 5 to 10 minutes. On a server that is
   there already, run the same lines on it as root.
2. **Address.** *Networking* → *Create static IP* and attach it to the instance (free while attached).
3. **Firewall.** In the instance's *Networking* tab: keep HTTP 80, add **HTTPS 443**, and do not leave SSH 22
   open to everyone: restrict it to *Allow Lightsail browser SSH*, which is all these steps need, and add an
   address of your own only if you use another SSH program. Turn IPv6 off: the hub's per-address limits count
   on IPv4 here.
4. **Domain.** At the domain's DNS add one `A` record, `hub` → the static IP, and no `AAAA` record. At
   Cloudflare choose *DNS only* (grey cloud), not *Proxied*: the hub is behind Caddy already.
5. **Check.** `https://<host>/v1/health` answers `{"ok":true,…}`. Caddy asks for the certificate as soon as it
   starts, so if the DNS record came later, start it once more from the browser SSH:
   `sudo docker restart aitrack-caddy-1`. What the script did is in `/var/log/aitrack-setup.log`;
   if that file is not there, the script was not fetched or had no host name: see `/var/log/cloud-init-output.log`.
6. **First device.** In the browser SSH: `sudo aitrack-hub-code` prints a code that works once. On your main
   computer: **Settings → Cloud → Open**, type the hub's address (`https://<host>`), a name for this computer and this
   code, then **Connect** (or `aitrack cloud init --hub https://<host> --name "Mac mini" --setup-code <code>`). The screen
   then shows [this computer's own code](../images/cloud.png). Do this right after the
   server is up: until then, whoever has the code would be the first device.
7. **Other devices** register without the code and wait. Each shows a code of its own (16 characters);
   type it on an active computer: Settings → Cloud → Approve a device (or `aitrack cloud approve
   <code>`). Take it from the device's own screen, not from anywhere else. The hub keeps a registration for 10 minutes: a
   computer that waits shows the time left, and *Register again* once it has run out (a phone renews its own while its
   screen is open). Another computer needs your word
   that it is one, as computers may let devices in and take them out: tick *That device is a computer* (or add
   `--computer`). Then do the same on the new one with the code of the first. A project of the first one opens there with
   *Open project file* → *From another computer…*: you show the folder with its code, and the plan comes from the hub. For a phone leave it unticked; how
   the app gets onto the phone: [mobile/README.md](../../mobile/README.md#on-your-own-phone).
   If the hub says that too many devices wait for approval, strangers have taken the places: let the new device register
   from a network where one of yours is connected to the hub (at home, a phone on the Wi-Fi). There it always finds one.
8. **A computer you no longer use**: take it out with *Revoke* (Settings → Cloud, or `aitrack cloud revoke <id>`). *Stop trusting* alone
   leaves it on the hub, where it can go on managing your shared projects, and then nothing starts by itself on your other computers. The
   app says so and offers to revoke it too.

Steps 1, 5 and 6 were run on 23 December 2026 on a fresh Ubuntu 24.04 in a container, with a certificate of its own
in place of a public one: under 4 minutes to a hub that answers, and the update (below) in half a minute.

By hand, on any server with Docker: copy `hub/` and `deploy/`, then

```sh
cp deploy/hub.env.example deploy/hub.env   # set HUB_HOST in it to your own host name
docker compose -f deploy/compose.yaml --env-file deploy/hub.env build --pull
docker compose -f deploy/compose.yaml --env-file deploy/hub.env pull caddy
docker compose -f deploy/compose.yaml --env-file deploy/hub.env up -d
```

The same three commands, with newer files, bring it up to date.

`aitrack` is not put on the PATH by the desktop app yet: from a built clone, use
`node packages/server/dist/cli.js cloud …`.

## Only inside Tailscale (no public port)

This way is written down and was not tried yet. Install Tailscale on the server, your computers and your phone. On the server, run only the `hub`
service (no Caddy), publish it on `127.0.0.1:8080`, and let Tailscale give it HTTPS:

```sh
tailscale serve --bg --https=443 http://127.0.0.1:8080
```

The hub's id is then the server's Tailscale name (`<name>.<tailnet>.ts.net`): start it with
`AITRACK_HUB_ID=<name>.<tailnet>.ts.net`. Close every port in the server's firewall; SSH goes
through Tailscale too.

## Backups

The hub's data is one folder (the `aitrack_hub-data` volume), closed to whoever reads it without a device's
key. Lightsail's automatic snapshots keep the last seven days of the whole server. To move or restore only
the hub, copy the folder with the hub stopped and put it back before it starts: devices go on as before.

**After going back to a backup or a snapshot, look at the list of devices again** (Settings → Cloud, or `aitrack cloud
devices`). The hub then knows only what it knew that day: **a device you took out since is in again**, and can sign in
and see the hub's view (closed content, names, times). Take it out once more, before anything else. Your computers have
lists of their own and go on refusing it, and it gets no key to what they publish. A device you let in since is not on the
hub: register and approve it again.

## Updates

`sudo aitrack-hub-update` fetches the branch the hub was set up from (`main`), the newest Go and the newest Caddy, builds the hub and starts it again;
the data and the host name it was set up with stay, and devices reconnect by themselves. Do it also when Go has a security release: the hub is one static
binary on an empty image, so a rebuild is the only update it needs. The server's own packages update themselves and
it restarts at 02:30 UTC when they need it.

Look at `df -h` first: on a full disk the first start of a newer hub can fail until there is room.

A hub that was set up before 0.3.0 was released stays on the development branch it came from. Move it once, with your own host name:

```sh
sudo HUB_HOST=hub.example.com BRANCH=main bash /opt/aitrack/deploy/server-setup.sh
```

From then on `sudo aitrack-hub-update` follows `main`.

The hub needs Go 1.27.5 or newer: older ones have holes that it reaches ([the audit](trial.md#the-packages-2026-12-23)).
A build with an older one stops and says so. When an update stops, there or anywhere before the new hub starts, the
one that runs goes on.

Which Go the running hub was built with (this only reads):

```sh
sudo docker cp aitrack-hub-1:/aitrack-hub - | tar -xO | grep -aoE 'go1\.[0-9]+\.[0-9]+' | sort -u
```

When it says less than `go1.27.5`, update. A server that was set up before this check may stop at the first
`sudo aitrack-hub-update` with "The hub needs Go 1.27.5 or newer": that run still goes by the old script, which does not
fetch Go anew. Run it once more.

## Events of earlier versions

Computers with a version from before December 2026 sent events with all their texts, closed for your devices. Now an
event carries [no text](protocol.md#events), but the hub keeps the old ones: it cannot read them, and small new ones
hardly ever push them out. No app shows them and every computer has its own, so they can go. **This deletes data:
do it yourself, once, and not before every computer has the new version**, as an older one goes on sending whole events.

```sh
sudo docker stop aitrack-hub-1
E="$(sudo docker volume inspect -f '{{.Mountpoint}}' aitrack_hub-data)/events"
sudo ls -l "$E"                                        # one .jsonl file per project, and nothing else
sudo find "$E" -maxdepth 1 -name '*.jsonl' -delete
sudo docker start aitrack-hub-1
```

Devices, documents and keys stay, everything reconnects by itself, and new events are numbered from 1. Tried on a hub
on a computer, by removing the same files; the commands themselves were not run on a server yet. Snapshots
from before have the old events until they are a week old. The manager's earlier states go by themselves,
after 100 changes at the latest. If a password or a key once stood in a chat's report, change it: a device
may have kept what it could open.

## When the disk is full

The hub goes on and answers what it cannot save with an error; the computers send it again by themselves when there
is room. Nothing has to be repaired. A device that you take out meanwhile stays on the hub's list: the app says so,
and your computers do nothing for it all the same. Take it out again when there is room.

Its own data does not fill the disk: events and documents take 1 GB at most, images that wait 256 MB
(64 MB of one device); the oldest events and documents make room ([the limits](protocol.md#what-the-hub-keeps)). They are read from the disk, not kept in memory. Data from
an older hub opens as it is; what is over a limit goes with the next thing that is written there. The keys that it kept
in one file (`keys.json`) move into one for each project (`keys/`) at the first start, which needs that much room once
more. Once events were dropped, an older hub does not open that data any more: to go back, take the copy from before the
update. An older hub does not find images that wait either; they are gone after a day. Nor does it find the keys: the
computers give theirs again when they connect.

## Trying it on one computer

No server and no domain: with [Go](https://go.dev/dl/) the hub runs on your computer, and only that computer can reach it:

```sh
git clone https://github.com/mitradeniz/ai-tracking-system.git
cd ai-tracking-system
(cd hub && go run . -data /tmp/aitrack-hub)     # leave it running; the setup code is in /tmp/aitrack-hub/setup-code
npm install && npm run desktop:test             # in a second terminal: the test version, with data of its own
```

In the test version: Settings → Cloud, the address `http://localhost:8080` and the setup code. A phone on the cable, or an
emulator, reaches the same hub after

```sh
adb reverse tcp:8080 tcp:8080
```

with the same address, `http://localhost:8080`, in a debug build of the app ([building and installing it](../../mobile/README.md#building); Android
Studio has an emulator). A release build takes only https, and a debug build does not belong on the phone you use. It
works for as long as the hub runs and the cable is in. To start over, stop both and delete `/tmp/aitrack-hub` and `~/.aitrack-test`.
