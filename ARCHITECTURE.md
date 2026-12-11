# Live Radio architecture

The station on the Windows laptop owns the queue, song position, and broadcast state. It mixes music and push-to-talk audio into one continuous MP3 stream. Every listener receives that same program.

The diagram shows the default ports. Use the host console on the station laptop and the listener server from other devices.

```mermaid
flowchart TB
    subgraph laptop["Windows station laptop"]
        direction TB
        host["Host console and API<br/>127.0.0.1:8081"]
        station["Station<br/>Queue and playback state"]
        mix["Audio pipeline<br/>FFmpeg decodes music<br/>Node mixes music and mic<br/>FFmpeg encodes one MP3 stream"]
        listener["Listener server<br/>HTTP port 8080"]

        host -->|Uploads, playback controls, and mic audio| station
        station -->|Queued music and push-to-talk| mix
        mix -->|Live MP3| listener
    end

    listener -->|Wi-Fi or hotspot| lan["Local listeners<br/>Browser, Android, and iOS"]
    listener --> ngrok["ngrok tunnel<br/>Public HTTPS"]
    ngrok --> internet["Remote listeners<br/>Browser, Android, and iOS"]
    mix -->|Authenticated HTTPS PUT /ingest| relay["Optional hosted relay<br/>HTTPS proxy to 127.0.0.1:8090"]
    relay --> internet
    listener -->|Loopback MP3| ffplay["Optional FFplay<br/>Windows audio output"]
    ffplay -.-> transmitter["Optional external FM transmitter"]
```

## How the parts connect

| Component                                               | Interface                                                   | Responsibility                                                                                                                                                                                                                                                                   |
| ------------------------------------------------------- | ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Host console and API](services/station/server.ts)      | `127.0.0.1:8081`                                            | The browser console on the laptop uploads tracks, controls broadcast and song playback, and sends microphone audio while Talk is held. Host commands require a bearer token from the same-origin session endpoint.                                                               |
| [Station and mixer](services/station/program.ts)        | Inside the station process                                  | The station builds the program in real time. Pausing music keeps the broadcast on air for announcements. Seeking changes the current song position for the whole broadcast. The station keeps the queue in memory and stores uploads in a temporary directory.                   |
| [Listener server](services/station/server.ts)           | Port `8080`                                                 | Serves the browser UI at `/`, live status at `/api/station`, and the shared MP3 stream at `/live.mp3`. Works on the local network without internet access.                                                                                                                       |
| [Browser and mobile players](apps/listener/src/app.tsx) | Station or relay listener URL                               | The browser uses the origin that serves its page. Installed Android and iOS apps try their configured HTTPS origin first, with a paired Wi-Fi address as fallback. The [shared station contract](packages/station-contract/controller.ts) handles reconnecting at the live edge. |
| Internet delivery                                       | ngrok or a [hosted relay](services/station/relay-server.ts) | The demo tunnel forwards HTTPS to the laptop's listener port. The hosted relay is a separate option. It receives the already-encoded MP3 and serves its own listener URLs behind an HTTPS reverse proxy.                                                                         |
| Routed output                                           | FFplay on the laptop                                        | FFplay reads the loopback stream and sends audio to the selected Windows output. A separate transmitter can take that audio feed.                                                                                                                                                |

The host console stays loopback-only. The ngrok tunnel exposes port `8080`. LAN listeners can keep listening if the tunnel, relay, or routed output stops.

Keep this diagram current when the station's components, ports, or delivery paths change. See the [stream decision](progress/STREAM.md) for codec and latency details and the [progress log](progress/PROGRESS.md) for automated and physical device results.
