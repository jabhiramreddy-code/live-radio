# Live Radio

A Windows laptop runs one station. The localhost console queues files and sends push-to-talk audio to the mixer. The Expo listener uses the same program on web, Android and iOS. Test and acceptance evidence lives in [progress/PROGRESS.md](progress/PROGRESS.md).

## Windows setup

Use Node 24 LTS, npm 11, PowerShell, FFmpeg 7.1 or later with libmp3lame, and a current Edge or Chrome. FFplay is needed only for routed output. The listener targets Expo SDK 55 and React Native 0.83.

```powershell
# Use npm ci once package-lock.json has been generated and committed.
npm install
npm run export:web
Copy-Item station.env.example station.env
node --env-file=station.env services/station/server.ts
```

The npm registry was unavailable in the implementation environment. A clean connected install must generate and commit the initial lockfile and verify the Expo export. The station and its API tests use Node and FFmpeg directly and can run without npm install. The exported app is served from `apps/listener/dist` and remains available with Expo, Metro and the internet disconnected.

1. Open **http://localhost:8081** on the host laptop. Select an owned audio file, add it to the queue and choose **Start broadcast**. Tracks advance automatically. After stopping, **Start broadcast** resumes the song at the station's saved position. **Next song** explicitly skips it while on air.
2. On a listener, open the **Join** URL printed for the host's Wi-Fi or hotspot adapter. Press **Listen live**. On the host itself use **http://localhost:8080**. The MP3 URL for direct software verification is the same address with `/live.mp3` appended.
3. In the host console choose **Enable microphone** and grant the browser permission. Hold **Talk** with the pointer, Space or Enter. Release it to mute. The mic works with an empty queue. Use headphones when listening near the mic. Routed output starts disabled.

### Manage the music queue

- Use **Pause music** for voice-only announcements. The broadcast stays live while music is paused. **Resume music** continues the track from its paused position.
- Choose **Repeat → Track** to replay the current song or **Repeat → Queue** to cycle the playlist. **Add MP3 folder** scans the selected folder and its subfolders, adds MP3s in path order, and sets repeat to **Queue** after the first successful upload. Individual audio files and drag-and-drop also work.
- Find upcoming tracks by file or folder name with **Search queue**. Drag a row by its grip to drop it above or below another track, or use the arrow buttons to move it one spot in the full queue. **Shuffle** randomizes upcoming tracks.
- While on air, use the **▶** button on a queued track to play it right away, including when music is paused. The interrupted track goes to the front of the queue and resumes from its saved position when it plays again.
- The station holds uploads for the current session. The queue can hold 1,000 tracks or 2 GiB of audio, with a 64 MiB limit per file. Keep local demo audio in the ignored `demo-audio/` directory.

The following generates a recognizable test track and plays the actual program on the host after a broadcast starts.

```powershell
ffmpeg -y -f lavfi -i "sine=frequency=440:duration=90" fixture.wav
.\scripts\Listen-Live.ps1
```

The PowerShell listener waits while off air and reconnects when the host starts broadcasting again. Press Ctrl+C to stop listening.

## Offline LAN and pairing

Keep the host and listeners on the same private network. If clients cannot reach one another, check guest isolation and select the host's actual Wi-Fi or hotspot IPv4 address from the printed URLs. Use the Windows Private profile on a trusted network. If Windows requests permission, allow Node on Private networks, or run this narrower rule in an elevated PowerShell. Adjust the port if configured.

```powershell
New-NetFirewallRule -DisplayName "Live Radio LAN" -Direction Inbound -Action Allow -Protocol TCP -LocalPort 8080 -RemoteAddress LocalSubnet -Profile Private
```

The listener app stores the local endpoint when you open the LAN website on the phone and tap **Open in installed app**. Use the new LAN website after the host address changes. Android and iOS accept only private or link-local IPv4 LAN pairing URLs. The app tries the build's configured public HTTPS origin first and falls back to the paired LAN address. To test a LAN-only build, leave the public URL unset.

Allow the iOS **Local Network** prompt or enable it in Settings if previously denied. The build declares the local network purpose and ATS exceptions for the private IPv4 ranges used by pairing. Android's build enables cleartext transport so it can use the local dynamic IP. The app validates the paired address and requires an HTTPS public origin. Keep the HTTP LAN on a trusted network. The host microphone requires a secure browser context, which Chrome and Edge provide on localhost. The host port binds to loopback and every command requires a bearer token acquired by the same-origin console. Never forward the host port or distribute the station environment file. [Apple ATS local networking](https://developer.apple.com/documentation/bundleresources/information-property-list/nsapptransportsecurity/nsallowslocalnetworking)

## Build the installed apps

Set `EXPO_PUBLIC_STATION_URL` to the public HTTPS origin and optionally set `EXPO_PUBLIC_STATION_NAME` before producing the bundle. These values are public. Use native builds with embedded JS for airplane-mode and screen-lock tests.

**Android from Windows.** Install Android Studio, Android SDK and platform tools, and JDK 17. Configure `ANDROID_HOME` and add the SDK platform-tools directory to PATH. Enable USB debugging on the test phone and authorize the computer. From the repository root after installing npm dependencies:

```powershell
Set-Location apps/listener
npx --yes @expo/agent-cli@latest --help
npx --yes @expo/agent-cli@latest prebuild --platform android
Set-Location android
.\gradlew.bat assembleRelease
adb install -r app\build\outputs\apk\release\app-release.apk
```

The generated project's default key can be used for local testing if Gradle configures it. For distribution use your own signing configuration or the EAS preview APK profile. Verify the installed build with Metro stopped.

**iOS from macOS.** Install Xcode and CocoaPods, select the Xcode command line tools and configure signing for your device. From `apps/listener`, run the agent CLI prebuild with `--platform ios`, open the generated workspace in Xcode, select your team and connected phone, then run the **Release** scheme configuration so it embeds the bundle. For Windows-only development, use a hosted macOS build with an Apple team and registered device. EAS setup and build commands, from `apps/listener`, are below. Run them only after approving the hosted upload and any account costs.

```powershell
npx --yes eas-cli@latest login
npx --yes eas-cli@latest init
npx --yes eas-cli@latest device:create
npx --yes eas-cli@latest build --platform ios --profile preview
```

For a hosted Android APK use `build --platform android --profile preview` after linking. Install the preview artifact, pair from the phone's LAN browser, lock the screen and check the play/pause controls. [Expo background audio](https://docs.expo.dev/versions/v55.0.0/sdk/audio/#playing-audio-in-the-background) · [EAS internal distribution](https://docs.expo.dev/build/internal-distribution/)

## Internet relay

On your relay machine, copy the repository and web export. Generate a separate strong random `RADIO_RELAY_TOKEN`, set it in both station and relay environments, and run `npm run relay` on the relay machine. Keep its HTTP service on loopback and put it behind your HTTPS reverse proxy. Point the station's `RADIO_RELAY_INGEST` to `https://radio.example.com/ingest`. The station pushes its already mixed MP3 over a streaming PUT. Configure the proxy to stream the request and response without buffering or caching. Example Nginx location inside an existing TLS-enabled server block:

```nginx
location / {
    proxy_pass http://127.0.0.1:8090;
    proxy_http_version 1.1;
    proxy_request_buffering off;
    proxy_buffering off;
    proxy_read_timeout 1h;
    proxy_send_timeout 1h;
}
```

Expose the same origin to the website and installed clients. Relay interruptions trigger bounded reconnects and live rejoin. For the first remote check, use cellular on one listener and leave another on station Wi-Fi. Restart the relay while both are listening.

## Routed audio and India FM checks

During a live broadcast, choose **Enable routed output**. Windows **Settings → System → Sound → Volume mixer** lets you select the output device for the FFplay process while it is running. Select headphones or an audio interface and record the mixed program on an independent recorder first. Disable routed output when finished. RF frequency is configured on the separate transmitter and does not enter the station or listener configuration.

For an India deployment, identify the applicable permission route for the proposed use, equipment, antenna and site before connecting a transmitter. The Department of Telecommunications describes WPC terrestrial FM licensing. The Ministry of Information and Broadcasting's community-radio agreement specifies frequency and SACFA clearance and authorized station particulars. Verify the current permissions for your own transmitter class, site coordinates, power and assigned frequency with the authorities. After approval, log the separate receiver result in the stage record. [DoT terrestrial broadcast licensing](https://eservices.dot.gov.in/network-terrestrial-broadcast-fmcrsswmw) · [MIB community-radio permission agreement](https://mib.gov.in/sites/default/files/Revised%20GOPA%20format%20as%20per%20New%20Policy%20Guidelines%20dated%2013.02.2024.pdf)

## Checks

```powershell
npm run format:check
npm run lint
npm run typecheck
npm test
npm run export:web
npx playwright install chromium
npm run test:browser
```

Use `$env:RADIO_BROWSER_CHANNEL = 'msedge'` to run browser checks with installed Edge. `npm run test:browser -- --host-only` exercises the browser-host workflow without an Expo export. See [the stream decision](progress/STREAM.md) for the format and timing assumptions.
