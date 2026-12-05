export interface Player {
  close(): void;
  volume(value: number): void;
}
export interface PlayerEvents {
  playing(): void;
  stalled(): void;
  paused(): void;
  blocked(): void;
}
