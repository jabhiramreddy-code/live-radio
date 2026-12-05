# Stream decision

Use one real-time stereo 48 kHz PCM mix in a dependency-free Node 24 TypeScript process. FFmpeg decodes queued files and encodes one 128 kbps MP3 stream. The loopback console sends short mono PCM packets from a 48 kHz AudioWorklet while Talk is held. The mixer applies a smooth duck and drops mic audio when the lease expires. The LAN fan-out, optional HTTPS relay and optional FFplay output all consume the same encoded feed.

Continuous MP3 supports a standard HTML audio element on web and uses Expo Audio's native player on Android and iOS. Disable the encoder bit reservoir so a late join can begin at the next complete frame. The HTTP stream has no content length or seek window. Reconnecting creates a new request at the live edge. The station starts and runs with stock Windows Node and FFmpeg after installing the tooling and exporting the static listener once.

The encoder integration showed first MP3 bytes arriving in roughly 0.06–0.12 seconds on loopback for a running stream. The automated mic fixture was confirmed in an approximately 1.2–1.4 second capture window. Actual listening delay includes the player's startup buffer and network; budget several seconds until measured on each target. [Expo Audio SDK 55](https://docs.expo.dev/versions/v55.0.0/sdk/audio/)

## Backlog

Add scheduling, queue persistence, discovery beyond pairing and audience metrics only when requested.
