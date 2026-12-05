import type {
  Player,
  PlayerEvents,
} from "../../../packages/station-contract/playback-types";
export const webVolume = true;

export function openPlayer(
  url: string,
  name: string,
  events: PlayerEvents,
): Player {
  const audio = new Audio(url);
  let closed = false;
  audio.preload = "none";
  audio.addEventListener("playing", events.playing);
  for (const event of ["error", "ended", "waiting", "stalled"])
    audio.addEventListener(event, events.stalled);
  if ("mediaSession" in navigator)
    navigator.mediaSession.metadata = new MediaMetadata({ title: name });
  void audio.play().catch((error: DOMException) => {
    if (closed) return;
    if (error.name === "NotAllowedError") events.blocked();
    else events.stalled();
  });
  return {
    close() {
      closed = true;
      audio.removeEventListener("playing", events.playing);
      for (const event of ["error", "ended", "waiting", "stalled"])
        audio.removeEventListener(event, events.stalled);
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
    },
    volume(value) {
      audio.muted = value === 0;
      if (value > 0) audio.volume = value;
    },
  };
}
