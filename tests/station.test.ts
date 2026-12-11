import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import {
  pairingEndpoint,
  retryDelay,
} from "../packages/station-contract/reconnect.ts";

const token = "integration-only-012345678901234567890123";
const authorization = { Authorization: "Bearer " + token };

async function port() {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  server.close();
  await once(server, "close");
  return address.port;
}

function launch(file: string, env: Record<string, string>) {
  const child = spawn(process.execPath, [file], {
    env: { ...process.env, ...env },
    windowsHide: true,
  });
  child.stdout.resume();
  child.stderr.resume();
  return child;
}

async function kill(child: ChildProcessWithoutNullStreams) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const closed = once(child, "close");
  child.kill();
  await closed;
}

async function until(check: () => Promise<unknown>, ms = 7000) {
  const start = Date.now();
  do {
    if (await check().catch(() => false)) return;
    await delay(75);
  } while (Date.now() - start < ms);
  assert.fail("Timed out waiting for station state");
}

function decodeMp3(chunks: Buffer[]) {
  const pcm = execFileSync(
    "ffmpeg",
    [
      "-loglevel",
      "error",
      "-f",
      "mp3",
      "-i",
      "pipe:0",
      "-f",
      "s16le",
      "-ac",
      "1",
      "pipe:1",
    ],
    { input: Buffer.concat(chunks), windowsHide: true },
  );
  return new Int16Array(Uint8Array.from(pcm).buffer);
}

test("pairing validates private addresses and retry delay is bounded", () => {
  assert.equal(
    pairingEndpoint("live-radio://station?url=http%3A%2F%2F192.168.1.3%3A8080"),
    "http://192.168.1.3:8080",
  );
  for (const endpoint of [
    "https://192.168.1.3",
    "http://example.org",
    "http://172.32.1.3",
    "http://a@10.0.0.1",
    "http://10.0.0.1/private",
    "http://10.0.0.256",
    "http://10.010.0.1",
    "http://10.0.0.1:65536",
  ]) {
    assert.equal(
      pairingEndpoint(
        "live-radio://station?url=" + encodeURIComponent(endpoint),
      ),
      null,
    );
  }
  assert.deepEqual(
    [0, 1, 2, 3, 4, 500].map(retryDelay),
    [500, 1000, 2000, 4000, 8000, 8000],
  );
});

test(
  "Windows-compatible broadcast controls, continuous mixed MP3, lease expiration and relay recovery",
  { timeout: 35000 },
  async (t) => {
    const localPort = await port();
    const hostPort = await port();
    const relayPort = await port();
    const listener = "http://127.0.0.1:" + localPort;
    const host = "http://127.0.0.1:" + hostPort;
    const remote = "http://127.0.0.1:" + relayPort;
    const relayConfig = {
      RADIO_RELAY_PORT: String(relayPort),
      RADIO_RELAY_TOKEN: token,
    };
    let relay = launch("services/station/relay-server.ts", relayConfig);
    const dir = await mkdtemp(join(tmpdir(), "radio-check-"));
    const station = launch("services/station/server.ts", {
      RADIO_BIND: "127.0.0.1",
      RADIO_PORT: String(localPort),
      RADIO_HOST_PORT: String(hostPort),
      RADIO_HOST_TOKEN: token,
      RADIO_RELAY_INGEST: remote + "/ingest",
      RADIO_RELAY_TOKEN: token,
      RADIO_TEMP_ROOT: dir,
    });
    t.after(async () => {
      await Promise.all([kill(station), kill(relay)]);
      await rm(dir, {
        recursive: true,
        force: true,
        maxRetries: 10,
        retryDelay: 300,
      });
    });
    const post = (
      path: string,
      headers: Record<string, string> = {},
      body?: Uint8Array<ArrayBuffer>,
    ) =>
      fetch(host + path, {
        method: "POST",
        headers: { ...authorization, ...headers },
        body,
      });
    const state = () =>
      fetch(host + "/state", { headers: authorization }).then((res) =>
        res.json(),
      );
    const status = (base: string) =>
      fetch(base + "/api/station").then((res) => res.json());
    await until(async () => (await status(listener)).live === false);
    for (const path of [
      "/start",
      "/stop",
      "/next",
      "/queue",
      "/queue/move",
      "/queue/place",
      "/queue/play",
      "/queue/shuffle",
      "/repeat",
      "/music/pause",
      "/music/resume",
      "/music/seek",
      "/mic/start",
      "/mic/stop",
      "/mic/pcm",
      "/monitor/start",
    ]) {
      assert.equal((await fetch(host + path, { method: "POST" })).status, 401);
    }
    assert.equal(
      (
        await fetch(host + "/session", {
          method: "POST",
          headers: { Origin: "http://example.com" },
        })
      ).status,
      401,
    );
    assert.equal(
      (
        await fetch(listener + "/start", {
          method: "POST",
          headers: authorization,
        })
      ).status,
      405,
    );
    assert.equal((await fetch(listener + "/live.mp3")).status, 503);

    for (const [name, seconds, frequency] of [
      ["First.wav", 1.5, 440],
      ["Second.wav", 12, 620],
    ] as const) {
      const file = join(dir, name);
      execFileSync(
        "ffmpeg",
        [
          "-loglevel",
          "error",
          "-f",
          "lavfi",
          "-i",
          "sine=frequency=" + frequency + ":duration=" + seconds,
          ...(name === "Second.wav"
            ? ["-af", "volume=0.05:enable='lt(t,2)'"]
            : []),
          file,
        ],
        { windowsHide: true },
      );
      assert.equal(
        (
          await post(
            "/queue",
            { "X-Track-Name": name },
            Uint8Array.from(readFileSync(file)),
          )
        ).status,
        200,
      );
    }
    const start = Date.now();
    assert.equal((await post("/start")).status, 200);
    assert.equal((await post("/start")).status, 200);
    await until(async () => (await status(listener)).live);
    assert.equal((await state()).track, "First.wav");
    t.diagnostic("Encoder ready in " + (Date.now() - start) + " ms");
    await until(async () => (await state()).track === "Second.wav");
    await until(async () => (await status(remote)).live);
    const controller = new AbortController();
    t.after(() => controller.abort());
    const joinedAt = Date.now();
    const stream = await fetch(listener + "/live.mp3", {
      signal: controller.signal,
    });
    assert.equal(stream.status, 200);
    assert.equal(stream.headers.get("content-type"), "audio/mpeg");
    assert.ok(stream.body);
    const reader = stream.body.getReader();
    const first = await reader.read();
    assert.ok(first.value?.length);
    t.diagnostic(
      "Mid-song HTTP join to first MP3 bytes in " +
        (Date.now() - joinedAt) +
        " ms",
    );
    const chunks = [Buffer.from(first.value)];
    const sampleCount = 960;
    const tone = new Uint8Array(sampleCount * 2);
    const samples = new DataView(tone.buffer);
    for (let i = 0; i < sampleCount; i++)
      samples.setInt16(
        i * 2,
        12000 * Math.sin((i * 2 * Math.PI * 1200) / 48000),
        true,
      );
    const { session } = await (await post("/mic/start")).json();
    const micHeaders = { "X-Mic-Session": session, "X-Mic-Packet": "1" };
    const spokenAt = Date.now();
    assert.equal((await post("/mic/pcm", micHeaders, tone)).status, 200);
    assert.ok((await state()).mic);
    for (let i = 0; i < 20; i++) {
      await post(
        "/mic/pcm",
        { ...micHeaders, "X-Mic-Packet": String(i + 2) },
        tone,
      );
      const result = await reader.read();
      assert.ok(result.value?.length);
      chunks.push(Buffer.from(result.value));
    }
    const decoded = decodeMp3(chunks);
    assert.ok(decoded.length > 500);
    assert.ok(
      decoded.some((sample) => Math.abs(sample) > 5500),
      "Decoded live stream contains speech fixture amplitude above music alone",
    );
    t.diagnostic(
      "Mixed tone confirmed in MP3 collected within " +
        (Date.now() - spokenAt) +
        " ms of submission",
    );
    assert.equal((await post("/mic/stop", micHeaders)).status, 200);
    assert.equal((await state()).mic, false);
    assert.equal((await post("/mic/pcm", micHeaders, tone)).status, 409);
    const renewed = await (await post("/mic/start")).json();
    await post(
      "/mic/pcm",
      { ...micHeaders, "X-Mic-Session": renewed.session },
      tone,
    );
    await until(async () => (await state()).mic === false, 1200);
    assert.equal(
      (
        await post(
          "/mic/pcm",
          {
            ...micHeaders,
            "X-Mic-Session": renewed.session,
            "X-Mic-Packet": "2",
          },
          tone,
        )
      ).status,
      409,
    );

    await kill(relay);
    await delay(350);
    assert.ok((await status(listener)).live);
    assert.ok((await reader.read()).value?.length);
    relay = launch("services/station/relay-server.ts", relayConfig);
    await until(async () => (await status(remote)).live);
    assert.ok((await reader.read()).value?.length);
    const pace = await fetch(listener + "/live.mp3", {
      signal: controller.signal,
    });
    assert.ok(pace.body);
    const meter = pace.body.getReader();
    assert.ok((await meter.read()).value?.length);
    const began = performance.now();
    let bytes = 0;
    while (performance.now() - began < 3000) {
      const { value } = await meter.read();
      assert.ok(value?.length);
      bytes += value.length;
    }
    await meter.cancel();
    const ratio = bytes / (16 * (performance.now() - began));
    t.diagnostic(`MP3 delivery rate: ${ratio.toFixed(2)}x realtime`);
    assert.ok(
      ratio >= 0.95 && ratio <= 1.05,
      "MP3 must arrive at realtime pace",
    );
    assert.equal((await state()).track, "Second.wav");
    await post("/stop");
    await post("/stop");
    assert.deepEqual((await state()).queue, ["Second.wav"]);
    await post("/start");
    await until(async () => (await status(listener)).live);
    assert.equal((await state()).track, "Second.wav");
    const restarted = await fetch(listener + "/live.mp3", {
      signal: controller.signal,
    });
    assert.ok(restarted.body);
    const restartedReader = restarted.body.getReader();
    const restartedChunks: Buffer[] = [];
    while (restartedChunks.length < 20) {
      const { value } = await restartedReader.read();
      assert.ok(value?.length);
      restartedChunks.push(Buffer.from(value));
    }
    await restartedReader.cancel();
    assert.ok(
      decodeMp3(restartedChunks).some((sample) => Math.abs(sample) > 500),
      "Restarted stream should resume past the quiet intro",
    );
    await until(async () => (await status(remote)).live);
    assert.equal((await post("/music/pause")).status, 200);
    assert.equal((await state()).track, "Second.wav");
    assert.equal((await state()).musicPaused, true);
    assert.deepEqual(await status(listener), {
      name: (await state()).name,
      live: true,
      track: null,
    });
    await delay(300); // Let already encoded music leave the live edge.
    const paused = await fetch(listener + "/live.mp3", {
      signal: controller.signal,
    });
    assert.ok(paused.body);
    const pausedReader = paused.body.getReader();
    const collectAudio = async (
      audioReader = pausedReader,
      sendMic?: (packet: number) => Promise<Response>,
    ) => {
      const samples: Buffer[] = [];
      for (let i = 0; i < 16; i++) {
        if (sendMic) assert.equal((await sendMic(i + 1)).status, 200);
        const { value } = await audioReader.read();
        assert.ok(
          value?.length,
          "The same connection stays live during music controls",
        );
        samples.push(Buffer.from(value));
      }
      return decodeMp3(samples);
    };
    const silence = await collectAudio();
    assert.ok(
      silence.length > 0 && silence.every((sample) => Math.abs(sample) < 80),
    );
    const voiceSession = await (await post("/mic/start")).json();
    const speech = await collectAudio(pausedReader, (packet) =>
      post(
        "/mic/pcm",
        {
          "X-Mic-Session": voiceSession.session,
          "X-Mic-Packet": String(packet),
        },
        tone,
      ),
    );
    assert.ok(speech.some((sample) => Math.abs(sample) > 5500));
    await post("/mic/stop", { "X-Mic-Session": voiceSession.session });
    await collectAudio(); // Clear speech already emitted by the encoder.
    assert.equal((await post("/music/resume")).status, 200);
    const resumed = await collectAudio();
    assert.ok(resumed.some((sample) => Math.abs(sample) > 500));
    assert.equal((await state()).track, "Second.wav");
    const { playback } = await state();
    assert.equal(playback.durationSeconds, 12);
    const seek = (position: string) =>
      post("/music/seek", {
        "X-Playback-Id": String(playback.id),
        "X-Position-Seconds": position,
      });
    assert.equal((await seek("12")).status, 400);
    assert.equal((await seek("0")).status, 200);
    await collectAudio(); // Clear audio already encoded before the restart.
    const intro = await collectAudio();
    assert.ok(
      intro.every((sample) => Math.abs(sample) < 300),
      "Restart returns to the quiet intro",
    );
    await post("/music/pause");
    assert.equal((await seek("3")).status, 200);
    const pausedAtCue = await state();
    assert.equal(pausedAtCue.playback.positionSeconds, 3);
    assert.equal(pausedAtCue.musicPaused, true);
    await post("/music/resume");
    await collectAudio();
    assert.ok(
      (await collectAudio()).some((sample) => Math.abs(sample) > 500),
      "Seeking skips the quiet intro on the same listener connection",
    );
    await pausedReader.cancel();

    const cue = Uint8Array.from(readFileSync(join(dir, "First.wav")));
    assert.equal(
      (await post("/queue", { "X-Track-Name": "Cue.wav" }, cue)).status,
      200,
    );
    const [queuedCue] = (await state()).upNext;
    await post("/music/pause");
    assert.equal(
      (await post("/queue/play", { "X-Track-Id": queuedCue.id })).status,
      200,
    );
    assert.equal((await state()).musicPaused, false);
    assert.equal((await state()).track, "Cue.wav");
    assert.deepEqual((await state()).queue, ["Second.wav"]);
    assert.equal((await seek("0")).status, 409);
    assert.equal(
      (await post("/queue/play", { "X-Track-Id": queuedCue.id })).status,
      409,
    );
    await until(async () => (await state()).track === "Second.wav");
    await delay(300);
    const afterCue = await fetch(listener + "/live.mp3", {
      signal: controller.signal,
    });
    assert.ok(afterCue.body);
    const afterCueReader = afterCue.body.getReader();
    assert.ok(
      (await collectAudio(afterCueReader)).some(
        (sample) => Math.abs(sample) > 500,
      ),
      "The interrupted track should resume past its quiet intro",
    );
    await afterCueReader.cancel();

    await post("/next");
    await until(async () => (await state()).track === null);
    const speechOnly = await (await post("/mic/start")).json();
    await post(
      "/mic/pcm",
      { ...micHeaders, "X-Mic-Session": speechOnly.session },
      tone,
    );
    assert.ok((await state()).mic);
    await post("/stop");
    await post("/stop");
    await until(async () => !(await status(listener)).live);
    assert.equal((await state()).mic, false);
    await until(async () => {
      const response = await fetch(remote + "/api/station");
      return response.ok && (await response.json()).live === false;
    });
    controller.abort();
  },
);

test(
  "track and queue repeat preserve order and discard unreadable audio",
  { timeout: 15000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "radio-repeat-"));
    const hostPort = await port();
    const host = "http://127.0.0.1:" + hostPort;
    const station = launch("services/station/server.ts", {
      RADIO_BIND: "127.0.0.1",
      RADIO_PORT: "0",
      RADIO_HOST_PORT: String(hostPort),
      RADIO_HOST_TOKEN: token,
      RADIO_RELAY_INGEST: "",
      RADIO_TEMP_ROOT: dir,
    });
    t.after(async () => {
      await kill(station);
      await rm(dir, {
        recursive: true,
        force: true,
        maxRetries: 10,
        retryDelay: 300,
      });
    });

    const fixture = join(dir, "repeat.wav");
    execFileSync(
      "ffmpeg",
      [
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:duration=0.9",
        fixture,
      ],
      { windowsHide: true },
    );
    const audio = Uint8Array.from(readFileSync(fixture));
    const post = (
      path: string,
      headers: Record<string, string> = {},
      body?: Uint8Array<ArrayBuffer>,
    ) =>
      fetch(host + path, {
        method: "POST",
        headers: { ...authorization, ...headers },
        body,
      });
    const state = () =>
      fetch(host + "/state", { headers: authorization }).then((res) =>
        res.json(),
      );

    await until(async () => (await state()).running === false);
    for (const name of ["First.wav", "Broken.mp3", "Second.wav"]) {
      const body =
        name === "Broken.mp3" ? new TextEncoder().encode("unreadable") : audio;
      assert.equal(
        (await post("/queue", { "X-Track-Name": name }, body)).status,
        200,
      );
    }
    const [first, broken, second] = (await state()).upNext;
    assert.equal(
      (await post("/queue/play", { "X-Track-Id": first.id })).status,
      409,
    );
    assert.equal(
      (
        await post("/queue/place", {
          "X-Track-Id": second.id,
          "X-Anchor-Id": first.id,
          "X-Track-Position": "before",
        })
      ).status,
      200,
    );
    assert.deepEqual((await state()).upNext, [second, first, broken]);
    assert.equal(
      (
        await post("/queue/place", {
          "X-Track-Id": second.id,
          "X-Anchor-Id": broken.id,
          "X-Track-Position": "after",
        })
      ).status,
      200,
    );
    assert.deepEqual((await state()).upNext, [first, broken, second]);
    assert.equal(
      (await post("/repeat", { "X-Repeat-Mode": "track" })).status,
      200,
    );
    await post("/start");
    await until(async () => (await state()).live);
    await delay(1200);
    assert.equal((await state()).track, "First.wav");
    assert.deepEqual((await state()).queue, ["Broken.mp3", "Second.wav"]);

    assert.equal(
      (await post("/repeat", { "X-Repeat-Mode": "queue" })).status,
      200,
    );
    await until(async () => (await state()).track === "Second.wav");
    assert.deepEqual((await state()).upNext, [first]);
    await until(async () => (await state()).track === "First.wav");
    assert.equal((await post("/next")).status, 200);
    assert.equal((await state()).track, "Second.wav");
    assert.deepEqual((await state()).upNext, [first]);
  },
);
