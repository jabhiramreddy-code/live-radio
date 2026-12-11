import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { randomBytes, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdtemp, rm, unlink } from "node:fs/promises";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { spawn } from "node:child_process";
import {
  statusPath,
  streamPath,
} from "../../packages/station-contract/index.ts";
import { Program } from "./program.ts";
import { Relay } from "./relay.ts";
import { Fanout } from "./fanout.ts";
import { authorized, BodyLimit, json, staticFile } from "./http.ts";

const listenerPort = Number(process.env.RADIO_PORT ?? 8080);
const hostPort = Number(process.env.RADIO_HOST_PORT ?? 8081);
const token = process.env.RADIO_HOST_TOKEN ?? randomBytes(24).toString("hex");
if (token.length < 24)
  throw new Error("Host token must have at least 24 characters");
const directory = await mkdtemp(
  join(process.env.RADIO_TEMP_ROOT ?? tmpdir(), "live-radio-"),
);
const station = new Program(
  process.env.RADIO_NAME ?? "Live Radio",
  process.env.RADIO_FFMPEG,
);
const fanout = new Fanout();
station.sinks.add((chunk) => fanout.write(chunk));
station.ended.add(() => fanout.stop());

const relayAddress = process.env.RADIO_RELAY_INGEST;
if (relayAddress) {
  const url = new URL(relayAddress);
  const secret = process.env.RADIO_RELAY_TOKEN;
  const localTest = url.protocol === "http:" && url.hostname === "127.0.0.1";
  if (
    (!localTest && url.protocol !== "https:") ||
    url.username ||
    url.password ||
    !secret ||
    secret.length < 24
  ) {
    throw new Error("Relay requires HTTPS and a relay token");
  }
  const relay = new Relay(url, secret, station.name);
  station.sinks.add((chunk) => relay.write(chunk));
  station.ended.add(() => relay.stop());
}

const listener = createServer((request, response) => {
  if (request.method !== "GET") {
    response.writeHead(405).end();
    return;
  }
  const path = (request.url ?? "/").split("?")[0];
  if (path === statusPath) json(response, station.status());
  else if (path === streamPath) fanout.join(response);
  else
    void staticFile(
      response,
      "apps/listener/dist",
      path === "/" ? "/index.html" : path,
    );
});

let uploadInProgress = false;
let queuedBytes = 0;
const maxTracks = 1000;
const maxTrackBytes = 64 * 1024 * 1024;
const maxQueueBytes = 2 * 1024 * 1024 * 1024;
station.trackEnded = (track) => {
  void unlink(track.file).then(
    () => {
      queuedBytes -= track.size;
    },
    () => console.error("Could not remove a finished upload"),
  );
};
let micSession: string | undefined;
let microphonePacket = 0;
let micDeadline = 0;
let monitor: ReturnType<typeof spawn> | undefined;

function release() {
  micSession = undefined;
  micDeadline = 0;
  station.release();
}

function trackLabel(value: string) {
  return decodeURIComponent(value)
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim();
}
station.ended.add(release);
station.ended.add(() => {
  monitor?.kill();
  monitor = undefined;
});

async function hostRoute(request: IncomingMessage, response: ServerResponse) {
  if (
    request.headers.host !== "localhost:" + hostPort &&
    request.headers.host !== "127.0.0.1:" + hostPort
  ) {
    response.writeHead(403).end();
    return;
  }
  const path = request.url;
  if (
    request.method === "GET" &&
    ["/", "/host.js", "/mic.js", "/host.css"].includes(path ?? "")
  ) {
    await staticFile(
      response,
      "apps/host",
      path === "/" ? "/index.html" : path!,
    );
    return;
  }
  if (
    request.method === "POST" &&
    request.headers.origin === "http://" + request.headers.host &&
    path === "/session" &&
    request.headers["sec-fetch-site"] === "same-origin"
  ) {
    json(response, { token });
    return;
  }
  if (!authorized(request, token)) {
    json(response, { error: "Unauthorized" }, 401);
    return;
  }
  if (request.method === "GET" && path === "/state") {
    json(response, {
      ...station.status(),
      track: station.current?.name ?? null,
      playback: station.playback,
      running: station.onAir,
      mic: station.isSpeaking(),
      queue: station.queue.map((track) => track.name),
      upNext: station.queue.map(({ id, name, source }) => ({
        id,
        name,
        source,
      })),
      musicPaused: station.musicPaused,
      repeat: station.repeat,
      monitor: Boolean(monitor),
    });
    return;
  }
  if (request.method !== "POST") {
    response.writeHead(405).end();
    return;
  }
  switch (path) {
    case "/start":
      station.start();
      break;
    case "/stop":
      station.stop();
      break;
    case "/next":
      station.next();
      break;
    case "/music/pause":
      station.musicPaused = true;
      break;
    case "/music/resume":
      station.musicPaused = false;
      break;
    case "/music/seek": {
      const id = Number(request.headers["x-playback-id"]);
      const position = request.headers["x-position-seconds"];
      if (
        !Number.isSafeInteger(id) ||
        id < 1 ||
        typeof position !== "string" ||
        !position.trim()
      ) {
        json(response, { error: "Choose a song position" }, 400);
        return;
      }
      const result = station.seekTrack(id, Number(position));
      if (result === "stale") {
        json(response, { error: "The current song has changed" }, 409);
        return;
      }
      if (result === "out-of-range") {
        json(
          response,
          { error: "Choose a position within the current song" },
          400,
        );
        return;
      }
      json(response, { playback: station.playback });
      return;
    }
    case "/repeat": {
      const mode = request.headers["x-repeat-mode"];
      if (mode !== "off" && mode !== "track" && mode !== "queue") {
        json(response, { error: "Choose a repeat mode" }, 400);
        return;
      }
      station.repeat = mode;
      break;
    }
    case "/queue/shuffle":
      station.shuffleQueue();
      break;
    case "/queue/move": {
      const id = request.headers["x-track-id"];
      const direction = request.headers["x-track-direction"];
      if (
        typeof id !== "string" ||
        (direction !== "up" && direction !== "down")
      ) {
        json(response, { error: "Choose a queued track and direction" }, 400);
        return;
      }
      if (!station.moveQueuedTrack(id, direction === "up" ? -1 : 1)) {
        json(response, { error: "That track has already left the queue" }, 409);
        return;
      }
      break;
    }
    case "/queue/place": {
      const id = request.headers["x-track-id"];
      const anchor = request.headers["x-anchor-id"];
      const position = request.headers["x-track-position"];
      if (
        typeof id !== "string" ||
        typeof anchor !== "string" ||
        (position !== "before" && position !== "after")
      ) {
        json(
          response,
          { error: "Choose two queued tracks and a drop position" },
          400,
        );
        return;
      }
      if (!station.placeQueuedTrack(id, anchor, position)) {
        json(response, { error: "A track has already left the queue" }, 409);
        return;
      }
      break;
    }
    case "/queue/play": {
      const id = request.headers["x-track-id"];
      if (typeof id !== "string") {
        json(response, { error: "Choose a queued track" }, 400);
        return;
      }
      if (!station.onAir) {
        json(
          response,
          { error: "Start broadcasting to play a queued track" },
          409,
        );
        return;
      }
      if (!station.playQueuedTrack(id)) {
        json(response, { error: "That track has already left the queue" }, 409);
        return;
      }
      break;
    }
    case "/mic/start":
      if (!station.onAir) {
        json(response, { error: "Start the broadcast first" }, 409);
        return;
      }
      release();
      micSession = randomUUID();
      micDeadline = Date.now() + 500;
      microphonePacket = 0;
      json(response, { session: micSession });
      return;
    case "/mic/stop":
      if (micSession === request.headers["x-mic-session"]) release();
      break;
    case "/mic/pcm": {
      const session = request.headers["x-mic-session"];
      const packet = Number(request.headers["x-mic-packet"]);
      const length = Number(request.headers["content-length"]);
      if (
        !session ||
        session !== micSession ||
        Date.now() >= micDeadline ||
        !Number.isSafeInteger(packet) ||
        packet <= 0 ||
        !Number.isInteger(length) ||
        length <= 0 ||
        length > 7680 ||
        length % 2
      ) {
        response.writeHead(409).end();
        return;
      }
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      if (
        micSession === session &&
        Date.now() < micDeadline &&
        packet > microphonePacket
      ) {
        micDeadline = Date.now() + 300;
        microphonePacket = packet;
        station.speak(Buffer.concat(chunks, length));
      }
      break;
    }
    case "/queue": {
      const length = Number(request.headers["content-length"]);
      const label = request.headers["x-track-name"];
      const sourceLabel = request.headers["x-track-source"];
      if (uploadInProgress) {
        json(response, { error: "Another upload is in progress" }, 409);
        return;
      }
      if (
        typeof label !== "string" ||
        label.length > 3200 ||
        (sourceLabel !== undefined &&
          (typeof sourceLabel !== "string" || sourceLabel.length > 7200)) ||
        !Number.isSafeInteger(length) ||
        length <= 0 ||
        length > maxTrackBytes
      ) {
        json(
          response,
          { error: "Choose a nonempty audio file up to 64 MiB" },
          400,
        );
        return;
      }
      if (
        station.queue.length + Number(Boolean(station.current)) >= maxTracks ||
        queuedBytes + length > maxQueueBytes
      ) {
        json(
          response,
          { error: "Queue limit reached (1,000 tracks or 2 GiB)" },
          413,
        );
        return;
      }
      const name = trackLabel(label).slice(0, 180);
      const source = sourceLabel
        ? trackLabel(sourceLabel).slice(0, 600)
        : undefined;
      if (!name) {
        json(response, { error: "Track name is empty" }, 400);
        return;
      }
      const id = randomUUID();
      const file = join(directory, id);
      uploadInProgress = true;
      try {
        await pipeline(
          request,
          new BodyLimit(length),
          createWriteStream(file, { flags: "wx" }),
        );
        queuedBytes += length;
        station.queue.push({ id, name, file, source, size: length });
      } catch {
        await unlink(file).catch(() => undefined);
        if (!response.destroyed)
          json(response, { error: "Upload interrupted" }, 400);
        return;
      } finally {
        uploadInProgress = false;
      }
      break;
    }
    case "/monitor/start": {
      if (monitor || !station.onAir) break;
      const player = spawn(
        process.env.RADIO_FFPLAY ?? "ffplay",
        [
          "-nodisp",
          "-autoexit",
          "-loglevel",
          "error",
          "http://127.0.0.1:" + listenerPort + streamPath,
        ],
        { windowsHide: true, stdio: "ignore" },
      );
      monitor = player;
      player.once("error", () =>
        console.error("Audio monitor could not start"),
      );
      player.once("close", () => {
        if (monitor === player) monitor = undefined;
      });
      break;
    }
    case "/monitor/stop":
      monitor?.kill();
      monitor = undefined;
      break;
    default:
      response.writeHead(404).end();
      return;
  }
  json(response, { ok: true });
}

const host = createServer((request, response) => {
  void hostRoute(request, response).catch(() => {
    if (!response.headersSent && !response.destroyed)
      json(response, { error: "Request failed" }, 400);
  });
});
listener.on("error", shutdown);
host.on("error", shutdown);
listener.listen(listenerPort, process.env.RADIO_BIND ?? "0.0.0.0", () => {
  console.log("Listen locally http://localhost:" + listenerPort);
  for (const addresses of Object.values(networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (address.family !== "IPv4" || address.internal) continue;
      const url = "http://" + address.address + ":" + listenerPort;
      console.log(
        "Join " +
          url +
          "   Pair live-radio://station?url=" +
          encodeURIComponent(url),
      );
    }
  }
});
host.listen(hostPort, "127.0.0.1", () =>
  console.log("Host console http://localhost:" + hostPort),
);

let closing = false;
function shutdown(error?: Error) {
  if (closing) return;
  closing = true;
  if (error) {
    console.error("Could not bind station servers");
    process.exitCode = 1;
  }
  station.stop();
  host.close();
  listener.close();
  host.closeAllConnections();
  listener.closeAllConnections();
  void rm(directory, {
    recursive: true,
    force: true,
    maxRetries: 8,
    retryDelay: 150,
  }).catch(() => {
    console.error("Could not clean the station upload directory");
  });
}
process.on("SIGINT", () => shutdown());
process.on("SIGTERM", () => shutdown());
