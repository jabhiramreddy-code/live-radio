import { streamPath } from "./index.ts";
import type { StationStatus } from "./index.ts";
import { retryDelay } from "./reconnect.ts";
import type { Player, PlayerEvents } from "./playback-types.ts";

export type Phase =
  | "ready"
  | "connecting"
  | "live"
  | "reconnecting"
  | "offline"
  | "off-air"
  | "paused";
export interface View {
  phase: Phase;
  name: string;
  track: string | null;
  wanted: boolean;
}
export const initialView = (name: string): View => ({
  phase: "ready",
  name,
  track: null,
  wanted: false,
});

interface Dependencies {
  name: string;
  endpoints(): Promise<string[]>;
  status(endpoint: string, signal: AbortSignal): Promise<StationStatus>;
  openPlayer(url: string, name: string, events: PlayerEvents): Player;
}

export function createController(
  update: (view: View) => void,
  dependencies: Dependencies,
) {
  let view = initialView(dependencies.name);
  let player: Player | undefined;
  let request: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;
  let attempt = 0;
  let activeEndpoint: string | undefined;
  let volume = 1;

  function publish(change: Partial<View>) {
    view = { ...view, ...change };
    update(view);
  }
  function reset() {
    generation++;
    clearTimeout(timer);
    clearTimeout(watchdog);
    watchdog = undefined;
    request?.abort();
    player?.close();
    player = undefined;
    activeEndpoint = undefined;
  }
  function stop() {
    reset();
    publish({ wanted: false, phase: "ready" });
    void check();
  }
  function retry(phase: Phase) {
    reset();
    publish({ phase });
    timer = setTimeout(() => void check(), retryDelay(attempt++));
  }
  function attach(endpoint: string) {
    activeEndpoint = endpoint;
    const current = generation;
    const stalled = () => {
      if (generation !== current || watchdog || view.phase === "paused") return;
      watchdog = setTimeout(() => retry("reconnecting"), 6500);
    };
    player = dependencies.openPlayer(
      endpoint + streamPath + "?join=" + Date.now(),
      view.name,
      {
        playing() {
          if (generation !== current) return;
          clearTimeout(watchdog);
          watchdog = undefined;
          attempt = 0;
          if (view.phase !== "live") publish({ phase: "live" });
        },
        stalled,
        paused() {
          if (generation !== current) return;
          clearTimeout(watchdog);
          watchdog = undefined;
          publish({ phase: "paused" });
        },
        blocked: stop,
      },
    );
    player.volume(volume);
    stalled();
  }
  async function status(endpoint: string): Promise<StationStatus> {
    const controller = new AbortController();
    request = controller;
    const timeout = setTimeout(() => controller.abort(), 1800);
    try {
      return await dependencies.status(endpoint, controller.signal);
    } finally {
      clearTimeout(timeout);
    }
  }
  async function check() {
    const current = generation;
    const available = await dependencies.endpoints().catch(() => []);
    if (generation !== current) return;
    let offAir: StationStatus | undefined;
    for (const endpoint of available) {
      const state = await status(endpoint).catch(() => undefined);
      if (generation !== current) return;
      if (!state) continue;
      if (!state.live) {
        offAir ??= state;
        continue;
      }
      publish({
        name: state.name,
        track: state.track,
        phase: view.wanted ? view.phase : "ready",
      });
      if (
        view.wanted &&
        endpoint !== activeEndpoint &&
        view.phase !== "paused"
      ) {
        reset();
        publish({ phase: "connecting" });
        attach(endpoint);
      }
      timer = setTimeout(() => void check(), 3000);
      return;
    }
    if (offAir) {
      publish({ name: offAir.name, track: offAir.track });
      retry("off-air");
    } else retry(view.wanted ? "reconnecting" : "offline");
  }
  function start(immediateEndpoint?: string) {
    reset();
    attempt = 0;
    publish({ wanted: true, phase: "connecting" });
    if (immediateEndpoint) attach(immediateEndpoint);
    void check();
  }
  function refresh() {
    if (view.wanted) start();
    else stop();
  }
  return {
    stop,
    start,
    close: reset,
    refresh,
    checkConnection() {
      if (view.phase !== "live" && view.phase !== "paused") refresh();
    },
    volume(value: number) {
      volume = value;
      player?.volume(value);
    },
  };
}
