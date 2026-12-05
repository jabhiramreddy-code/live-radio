export const statusPath = "/api/station";
export const streamPath = "/live.mp3";
export interface StationStatus {
  name: string;
  live: boolean;
  track: string | null;
}
export function parseStatus(value: unknown): StationStatus {
  if (
    !value ||
    typeof value !== "object" ||
    !("name" in value) ||
    typeof value.name !== "string" ||
    !("live" in value) ||
    typeof value.live !== "boolean" ||
    !("track" in value) ||
    (value.track !== null && typeof value.track !== "string")
  ) {
    throw new Error("Invalid station status");
  }
  return { name: value.name, live: value.live, track: value.track };
}
