import AsyncStorage from "@react-native-async-storage/async-storage";
import { Linking } from "react-native";
import { pairingEndpoint } from "../../../packages/station-contract/reconnect";

const key = "station-lan";
const configuredPublicEndpoint = process.env.EXPO_PUBLIC_STATION_URL ?? "";
const publicEndpoint =
  /^https:\/\/[a-z0-9][a-z0-9.-]*(?::[1-9]\d{0,4})?\/?$/i.test(
    configuredPublicEndpoint,
  )
    ? configuredPublicEndpoint.replace(/\/$/, "")
    : "";
const defaultName = process.env.EXPO_PUBLIC_STATION_NAME ?? "Live Radio";

export { defaultName };
export async function endpoints() {
  const paired = await AsyncStorage.getItem(key);
  return [
    ...new Set(
      [publicEndpoint, paired].filter((value): value is string =>
        Boolean(value),
      ),
    ),
  ];
}
export async function rememberLink(url: string | null) {
  const endpoint = url && pairingEndpoint(url);
  if (!endpoint) return false;
  await AsyncStorage.setItem(key, endpoint);
  return true;
}
export function onStationLink(update: () => void) {
  const receive = (url: string | null) => {
    void rememberLink(url)
      .then((changed) => {
        if (changed) update();
      })
      .catch(() => {});
  };
  void Linking.getInitialURL()
    .then(receive)
    .catch(() => {});
  const subscription = Linking.addEventListener("url", ({ url }) =>
    receive(url),
  );
  return () => subscription.remove();
}
