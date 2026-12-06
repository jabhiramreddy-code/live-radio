# Acceptance progress

Workspace inspected on 2026-11-29. It contained no source or Git metadata. Local verification used Windows PowerShell, Node 24.18.0, npm 11.16.0, FFmpeg 7.1.1 and Edge 158.

| Stage              | Changed                                                                                                   | Commands and observed result                                                                                                                                                                                                                                                                                                                                                      | Pending and next action                                                                                                                                                                                      |
| ------------------ | --------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1. First broadcast | Added the queue, one FFmpeg MP3 encoder, loopback host, push-to-talk and the Expo listener.               | `npm test` exercised generated tracks, mid-song join, mic lease and release, and decoded the mix. Final run had encoder ready in 246 ms. First MP3 bytes arrived 104 ms after the request. Mixed fixture verified in a 1.20 s capture window. `npm run test:browser -- --host-only` passed in Edge with a fake mic and direct HTML audio in desktop and mobile-emulated contexts. | **Awaiting verification** for Expo player, actual speech and audible timing. Enable npm access, export web, install a native build and run the tests below.                                                  |
| 2. No internet     | Added local static serving and durable native LAN pairing. Listener and host have independent HTTP ports. | `npm test` verified private IPv4 pairing inputs, one-player handoff and LAN fallback. The station emitted local join URLs on Windows.                                                                                                                                                                                                                                             | **Awaiting verification** on a real isolated Wi-Fi or hotspot in a fresh browser, and a cold start on each installed app.                                                                                    |
| 3. Mobile playback | Configured Expo Audio background playback, lock-screen media controls and OS volume.                      | `npm run export:web` could not find the Expo CLI after dependency install failed. No Android device through ADB and no iOS build host were available.                                                                                                                                                                                                                             | **Awaiting verification** for installed Android and iOS builds, five-minute lock, new speech, controls and interruption recovery.                                                                            |
| 4. Remote recovery | Added HTTPS push relay with isolated buffering and retry.                                                 | `npm test` stopped and restarted a loopback relay while the same LAN MP3 response stayed open. Relay and shared playback recovery passed.                                                                                                                                                                                                                                         | **Awaiting verification** on a separate internet connection through a real HTTPS proxy. Obtain approval before hosting or publishing.                                                                        |
| 5. FM and release  | Added opt-in FFplay routing and documented India permission checks.                                       | `npm test` captured and decoded the same mixed MP3 used by the hardware output. Cached Prettier and the station TypeScript check passed. A clean npm install and lockfile generation failed with registry EACCES; offline resolution also lacked cached metadata.                                                                                                                 | **Awaiting verification** for full lint, Expo type checking, full browser smoke, installed apps, routed hardware capture and physical receiver. Resolve npm access, generate the lockfile and run CI checks. |

## Short equipment checks

1. **Web and first broadcast.** Export web, start a broadcast with the README fixture, open the printed LAN URL in a desktop browser and a mobile browser, then start each installed app. Join mid-track and hold Talk to say a new phrase. Record elapsed time from tap to first audio and from speaking to hearing the phrase on each target.
2. **Offline.** Disconnect the WAN uplink and turn off mobile data. Start the local station with Metro stopped. Open the LAN link in a private browser window. Cold-start each paired installed app and verify a newly spoken phrase. Repeat pairing after a host IPv4 change.
3. **Android and iOS.** On each phone, use an installed release or preview build. Lock for five minutes and speak a new phrase during the lock. Try the lock-screen controls. Interrupt audio with a call or by moving off Wi-Fi, then return and confirm a new phrase.
4. **Remote.** With a configured HTTPS relay, listen over cellular and on the LAN. Stop the relay, confirm LAN audio stays live and the remote client reports reconnecting, then restart it and hear a fresh phrase remotely.
5. **Hardware and RF.** Keep the transmitter disconnected while verifying music and speech through headphones or a recorder on the selected output. After verifying site, equipment and frequency permissions, log a separate FM receiver result.

| Target                   | Device, OS and build                                    | Result                                                                    |
| ------------------------ | ------------------------------------------------------- | ------------------------------------------------------------------------- |
| Desktop listener website | Edge 158, Windows                                       | Direct MP3 advanced. Expo website awaiting verification.                  |
| Mobile listener website  | Edge 158 mobile emulation                               | Direct MP3 advanced. Physical mobile browser awaiting verification.       |
| Android                  | Pending                                                 | Awaiting verification                                                     |
| iOS                      | Pending                                                 | Awaiting verification                                                     |
| Public relay             | Windows loopback integration                            | Passed loopback failure and recovery. Public HTTPS awaiting verification. |
| Routed output            | Headphone or recorder pending                           | Awaiting verification                                                     |
| FM receiver              | Location, transmitter, permission and frequency pending | Awaiting verification                                                     |

## Playback timing follow-up

Replaced the fixed timer with a monotonic audio clock and bounded catch-up after the host reported stutter. All three tests passed with npm test. Audible playback on the host is awaiting verification.

Compared the host's running station with a fresh test process. The running process predated the timing change and delivered about 0.77 seconds of MP3 per second. Added a realtime delivery assertion. The fresh process delivered 0.98x and all three tests passed. Restart and listening verification on the host are pending.

Stop/start now restarts the current track from the beginning. Tests cover repeated stop, preserved queue order, restart and explicit skip. All three tests passed at 1.02x realtime. FFmpeg decoded a four-second sample from the running station at -11.2 dB mean volume. Local speaker playback is awaiting verification.

Added a PowerShell listener that waits off air and reopens FFplay after the broadcast restarts. All three automated tests passed. The restart test decoded music from a fresh MP3 connection. Listening through the Windows output device is awaiting verification.

Stop/start now resumes from the amount of audio mixed by the station. An integration fixture with a quiet intro verified that the restarted stream resumes past the intro. All three tests passed.

## Host console music controls

Added music pause and resume, track and queue repeat, recursive MP3 folder import, queue search, shuffle, and reordering. Folder import enables queue repeat. The console now puts the microphone directly below the broadcast controls at phone widths.

**Automated results.** All four station and playback tests passed. An existing MP3 connection delivered silence with music paused, speech with push-to-talk, and music again after resume. Repeat tests advanced through the queue and discarded an unreadable file. The Edge host smoke test verified folder import, search, shuffle, reorder, repeat controls, push-to-talk with music paused, and direct MP3 playback. The Expo listener export still requires the Expo dependencies.

**Device and RF.** A real microphone, the selected audio output, and an FM receiver remain to be checked on the demo hardware.

Added drag-and-drop queue ordering and **Play now**. Switching tracks puts the interrupted song first in the queue and retains its playback position. The Edge host smoke test exercised a real drag and selected a track while music was paused. The station test decoded audio after the interrupted track returned and verified playback resumed beyond its quiet intro. All four automated tests passed.

The running station returned HTTP 404 for **Play now** after the console files had been updated. The console now explains that the station requires a restart in this case. The Edge smoke test reproduced the HTTP 404 and verified that **Play now** worked against the updated server.

## Windows Actions checks

Reproduced GitHub Actions job 146150974724 in a fresh Windows checkout. Git wrote CRLF line endings and Prettier expected LF. Added a repository line-ending rule, excluded the generated npm lockfile from formatting, and switched the workflow to `npm ci` with the lockfile.

Local checks passed for formatting, lint, TypeScript, all four automated tests, Expo web export, and the full Edge browser smoke test at desktop and mobile viewport sizes. The listener now declares the shared station contract as a local workspace dependency so that Expo can resolve it. These checks used generated audio and a fake microphone.
