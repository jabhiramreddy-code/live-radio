import { createAudioPlayer, setAudioModeAsync } from "expo-audio";
import type {
  Player,
  PlayerEvents,
} from "../../../packages/station-contract/playback-types";

export const webVolume = false;

export function openPlayer(
  url: string,
  name: string,
  events: PlayerEvents,
): Player {
  const player = createAudioPlayer(url, { updateInterval: 500 });
  let closed = false;
  let played = false;
  const subscription = player.addListener("playbackStatusUpdate", (status) => {
    if (closed) return;
    if (status.playing && !status.isBuffering) {
      played = true;
      events.playing();
    } else if (
      status.didJustFinish ||
      status.playbackState === "error" ||
      status.isBuffering
    ) {
      events.stalled();
    } else if (
      played &&
      status.isLoaded &&
      status.timeControlStatus === "paused"
    ) {
      events.paused();
    }
  });
  void setAudioModeAsync({
    playsInSilentMode: true,
    shouldPlayInBackground: true,
    interruptionMode: "doNotMix",
  })
    .then(() => {
      if (closed) return;
      player.setActiveForLockScreen(
        true,
        { title: name, artist: "Live radio" },
        { showSeekBackward: false, showSeekForward: false },
      );
      player.play();
    })
    .catch(() => {
      if (!closed) events.stalled();
    });
  return {
    close() {
      closed = true;
      subscription.remove();
      player.setActiveForLockScreen(false);
      player.remove();
    },
    volume(value) {
      player.volume = value;
    },
  };
}
