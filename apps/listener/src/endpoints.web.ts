export const defaultName = process.env.EXPO_PUBLIC_STATION_NAME ?? "Live Radio";
export async function endpoints() {
  return [window.location.origin];
}
export function onStationLink() {
  return () => {};
}
