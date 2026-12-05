import { useEffect, useRef, useState } from "react";
import {
  AppState,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { StatusBar } from "expo-status-bar";
import {
  createController,
  initialView,
} from "../../../packages/station-contract/controller";
import { defaultName, endpoints, onStationLink } from "./endpoints";
import { openPlayer, webVolume } from "./playback";
import {
  parseStatus,
  statusPath,
} from "../../../packages/station-contract/index";
import { pairingEndpoint } from "../../../packages/station-contract/reconnect";

const labels = {
  ready: "Ready to listen",
  connecting: "Connecting",
  live: "Live",
  reconnecting: "Reconnecting to the station",
  offline: "Station unreachable",
  "off-air": "Station is off air",
  paused: "Playback paused",
};

export default function App() {
  const [view, setView] = useState(() => initialView(defaultName));
  const [focused, setFocused] = useState(false);
  const [muted, setMuted] = useState(false);
  const controller = useRef<ReturnType<typeof createController> | null>(null);
  useEffect(() => {
    const current = createController(setView, {
      name: defaultName,
      endpoints,
      openPlayer,
      async status(endpoint, signal) {
        const response = await fetch(endpoint + statusPath, { signal });
        if (!response.ok) throw new Error("Station unreachable");
        return parseStatus(await response.json());
      },
    });
    controller.current = current;
    if (Platform.OS === "web") current.stop();
    else current.start();
    const unsubscribe = onStationLink(() => current.refresh());
    const appState = AppState.addEventListener("change", (state) => {
      if (state === "active") current.checkConnection();
    });
    const online = () => current.checkConnection();
    if (Platform.OS === "web") window.addEventListener("online", online);
    return () => {
      current.close();
      unsubscribe();
      appState.remove();
      if (Platform.OS === "web") window.removeEventListener("online", online);
    };
  }, []);
  const localWeb = Platform.OS === "web" ? window.location.origin : undefined;
  const pair = localWeb
    ? "live-radio://station?url=" + encodeURIComponent(localWeb)
    : null;
  const stopping = view.wanted && view.phase !== "paused";
  const action = stopping ? "Stop listening" : "Listen live";
  return (
    <View style={styles.page}>
      <StatusBar style="light" />
      <View style={styles.panel}>
        <View
          style={styles.signal}
          accessibilityElementsHidden
          importantForAccessibility="no"
        >
          {[18, 32, 52, 36, 22].map((height) => (
            <View key={height} style={[styles.bar, { height }]} />
          ))}
        </View>
        <Text accessibilityRole="header" style={styles.title}>
          {view.name}
        </Text>
        <Text accessibilityLiveRegion="polite" style={styles.status}>
          {labels[view.phase]}
        </Text>
        {view.track ? <Text style={styles.detail}>{view.track}</Text> : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={action}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onPress={() =>
            stopping
              ? controller.current?.stop()
              : controller.current?.start(localWeb)
          }
          style={({ pressed }) => [
            styles.button,
            focused && styles.focus,
            pressed && styles.pressed,
          ]}
        >
          <Text style={styles.action}>{action}</Text>
        </Pressable>
        {webVolume && (
          <Pressable
            accessibilityRole="button"
            style={styles.volume}
            onPress={() => {
              controller.current?.volume(muted ? 1 : 0);
              setMuted(!muted);
            }}
          >
            <Text style={styles.detail}>{muted ? "Unmute" : "Mute"}</Text>
          </Pressable>
        )}
        {pair && pairingEndpoint(pair) && (
          <Pressable
            accessibilityRole="link"
            style={styles.volume}
            onPress={() => {
              void Linking.openURL(pair).catch(() => {});
            }}
          >
            <Text style={styles.detail}>Open in installed app</Text>
          </Pressable>
        )}
        {(view.phase === "offline" || view.phase === "reconnecting") && (
          <Text style={styles.detail}>
            Check your connection. On the station Wi-Fi, open the host’s pairing
            link again if the address changed.
          </Text>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: {
    flex: 1,
    minHeight: "100%",
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "#091820",
    padding: 22,
  },
  panel: {
    width: "100%",
    maxWidth: 460,
    padding: 30,
    borderRadius: 28,
    backgroundColor: "#112832",
    borderWidth: 1,
    borderColor: "#36535e",
    alignItems: "center",
    gap: 16,
  },
  signal: {
    height: 74,
    flexDirection: "row",
    gap: 7,
    alignItems: "center",
    justifyContent: "center",
  },
  bar: { backgroundColor: "#80dfbc", width: 6, borderRadius: 9 },
  title: {
    color: "#f3faf6",
    fontWeight: "800",
    fontSize: 42,
    textAlign: "center",
  },
  status: { color: "#a5efd2", fontSize: 17, textAlign: "center" },
  detail: { color: "#c5d6dd", fontSize: 15, textAlign: "center" },
  button: {
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 14,
    backgroundColor: "#94f1cb",
    minHeight: 56,
    paddingHorizontal: 25,
    marginTop: 8,
    borderWidth: 3,
    borderColor: "transparent",
  },
  focus: { borderColor: "#fff1a7" },
  pressed: { opacity: 0.8 },
  action: { color: "#112b27", fontWeight: "800", fontSize: 17 },
  volume: { minHeight: 44, justifyContent: "center", paddingHorizontal: 16 },
});
