import { execFile, spawn } from "node:child_process";
import { randomInt } from "node:crypto";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import type { StationStatus } from "../../packages/station-contract/index.ts";

export const sampleRate = 48000;
const frames = 960;
const blockBytes = frames * 4;
const blockMs = (frames / sampleRate) * 1000;
const musicBytesPerSecond = sampleRate * 4;
const inputOptions = [
  "-protocol_whitelist",
  "file,pipe",
  "-format_whitelist",
  "mp3,wav,flac,ogg,mov,aac,matroska,webm,aiff",
];
export interface Track {
  id: string;
  name: string;
  file: string;
  size: number;
  source?: string;
  playedBytes?: number;
  durationSeconds?: number | null;
}
export type RepeatMode = "off" | "track" | "queue";
type Sink = (chunk: Buffer) => void;

export class Program {
  queue: Track[] = [];
  current: Track | null = null;
  onAir = false;
  ready = false;
  musicPaused = false;
  repeat: RepeatMode = "off";
  sinks = new Set<Sink>();
  ended = new Set<() => void>();
  trackEnded?: (track: Track) => void;
  private encoder?: ChildProcessWithoutNullStreams;
  private decoder?: ChildProcessWithoutNullStreams;
  private decoderFinished = false;
  private playbackId = 0;
  private timer?: NodeJS.Timeout;
  private music: Buffer[] = [];
  private musicBytes = 0;
  private mic = Buffer.alloc(0);
  private micUntil = 0;
  private gain = 1;

  readonly name: string;
  private readonly ffmpeg: string;

  constructor(name: string, ffmpeg = "ffmpeg") {
    this.name = name;
    this.ffmpeg = ffmpeg;
  }

  status(): StationStatus {
    return {
      name: this.name,
      live: this.ready,
      track: this.musicPaused ? null : (this.current?.name ?? null),
    };
  }

  get playback() {
    const track = this.current;
    if (!track) return null;
    return {
      id: this.playbackId,
      positionSeconds: (track.playedBytes ?? 0) / musicBytesPerSecond,
      durationSeconds: track.durationSeconds ?? null,
    };
  }

  start() {
    if (this.onAir) return;
    this.onAir = true;
    this.gain = 1;
    const encoder = spawn(
      this.ffmpeg,
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "s16le",
        "-ar",
        "48000",
        "-ac",
        "2",
        "-probesize",
        "32",
        "-analyzeduration",
        "0",
        "-i",
        "pipe:0",
        "-c:a",
        "libmp3lame",
        "-b:a",
        "128k",
        "-reservoir",
        "0",
        "-write_xing",
        "0",
        "-id3v2_version",
        "0",
        "-flush_packets",
        "1",
        "-f",
        "mp3",
        "pipe:1",
      ],
      { windowsHide: true },
    );
    this.encoder = encoder;
    const failed = () => {
      if (this.encoder !== encoder) return;
      console.error("Station encoder stopped unexpectedly");
      this.stop();
    };
    encoder.on("error", failed).on("exit", failed);
    encoder.stdin.on("error", failed);
    encoder.stderr.resume();
    encoder.stdout.on("data", (chunk: Buffer) => {
      if (this.encoder !== encoder) return;
      this.ready = true;
      for (const sink of this.sinks) sink(chunk);
    });
    this.next();
    let deadline = performance.now() + blockMs;
    const pump = () => {
      const now = performance.now();
      // Recover from short timer delays without replaying a long machine sleep.
      deadline = Math.max(deadline, now - blockMs * 4);
      while (deadline <= now && this.encoder === encoder) {
        this.tick();
        deadline += blockMs;
      }
      if (this.encoder === encoder) {
        this.timer = setTimeout(
          pump,
          Math.max(1, deadline - performance.now()),
        );
      }
    };
    this.timer = setTimeout(pump, blockMs);
  }

  stop() {
    this.onAir = false;
    this.ready = false;
    clearTimeout(this.timer);
    this.release();
    if (this.current) this.queue.unshift(this.current);
    this.clearTrack(false);
    const encoder = this.encoder;
    this.encoder = undefined;
    encoder?.kill();
    for (const end of this.ended) end();
  }

  private clearTrack(discard = true) {
    const decoder = this.decoder;
    this.decoder = undefined;
    this.decoderFinished = false;
    decoder?.kill();
    const track = this.current;
    if (track && discard) {
      if (decoder) decoder.once("close", () => this.trackEnded?.(track));
      else this.trackEnded?.(track);
    }
    this.current = null;
    this.music = [];
    this.musicBytes = 0;
  }

  moveQueuedTrack(id: string, direction: -1 | 1) {
    const index = this.queue.findIndex((track) => track.id === id);
    if (index === -1) return false;
    const target = index + direction;
    if (target >= 0 && target < this.queue.length) {
      [this.queue[index], this.queue[target]] = [
        this.queue[target],
        this.queue[index],
      ];
    }
    return true;
  }

  placeQueuedTrack(id: string, anchorId: string, position: "before" | "after") {
    const from = this.queue.findIndex((track) => track.id === id);
    const anchor = this.queue.findIndex((track) => track.id === anchorId);
    if (from === -1 || anchor === -1) return false;
    if (from === anchor) return true;
    const [track] = this.queue.splice(from, 1);
    const anchorIndex = from < anchor ? anchor - 1 : anchor;
    this.queue.splice(anchorIndex + (position === "after" ? 1 : 0), 0, track);
    return true;
  }

  playQueuedTrack(id: string) {
    if (!this.onAir) return false;
    const index = this.queue.findIndex((track) => track.id === id);
    if (index === -1) return false;
    const [track] = this.queue.splice(index, 1);
    if (this.current) this.queue.unshift(this.current);
    this.clearTrack(false);
    this.musicPaused = false;
    this.playTrack(track);
    return true;
  }

  seekTrack(id: number, seconds: number) {
    const track = this.current;
    if (!this.onAir || !track || id !== this.playbackId) return "stale";
    const offset = Math.floor(seconds * sampleRate) * 4;
    if (
      !Number.isSafeInteger(offset) ||
      seconds < 0 ||
      (seconds > 0 && seconds >= (track.durationSeconds ?? 0))
    ) {
      return "out-of-range";
    }
    this.clearTrack(false);
    track.playedBytes = offset;
    this.current = track;
    this.decodeTrack(track);
    return "ok";
  }

  shuffleQueue() {
    for (let index = this.queue.length - 1; index > 0; index--) {
      const target = randomInt(index + 1);
      [this.queue[index], this.queue[target]] = [
        this.queue[target],
        this.queue[index],
      ];
    }
  }

  next(completed = false) {
    if (!this.onAir) return;
    const previous = this.current;
    const canRepeat = previous && (!completed || this.decoderFinished);
    if (canRepeat && this.repeat === "queue") {
      previous.playedBytes = 0;
      this.queue.push(previous);
      this.clearTrack(false);
    } else if (canRepeat && completed && this.repeat === "track") {
      previous.playedBytes = 0;
      this.queue.unshift(previous);
      this.clearTrack(false);
    } else {
      this.clearTrack();
    }
    const track = this.queue.shift();
    if (track) this.playTrack(track);
  }

  private playTrack(track: Track) {
    this.playbackId++;
    this.current = track;
    if (track.durationSeconds === undefined) {
      track.durationSeconds = null;
      execFile(
        "ffprobe",
        [
          "-v",
          "error",
          ...inputOptions,
          "-show_entries",
          "format=duration",
          "-of",
          "default=noprint_wrappers=1:nokey=1",
          "-i",
          track.file,
        ],
        { windowsHide: true, timeout: 3000, maxBuffer: 8192 },
        (error, stdout) => {
          const duration = Number(stdout.trim());
          if (!error && Number.isFinite(duration) && duration > 0)
            track.durationSeconds = duration;
        },
      );
    }
    this.decodeTrack(track);
  }

  private decodeTrack(track: Track) {
    const decoder = spawn(
      this.ffmpeg,
      [
        "-nostdin",
        "-hide_banner",
        "-loglevel",
        "error",
        ...inputOptions,
        ...(track.playedBytes
          ? ["-ss", (track.playedBytes / musicBytesPerSecond).toFixed(6)]
          : []),
        "-i",
        track.file,
        "-vn",
        "-f",
        "s16le",
        "-ar",
        "48000",
        "-ac",
        "2",
        "pipe:1",
      ],
      { windowsHide: true },
    );
    this.decoder = decoder;
    let decodedAudio = false;
    decoder.stderr.resume();
    decoder.on("error", () => {
      if (this.decoder !== decoder) return;
      console.error("Track decoder could not start");
      this.decoder = undefined;
    });
    decoder.on("close", (code) => {
      if (this.decoder !== decoder) return;
      if (code !== 0) console.error("Track decoder failed");
      this.decoderFinished = code === 0 && decodedAudio;
      this.decoder = undefined;
    });
    decoder.stdout.on("data", (chunk: Buffer) => {
      if (this.decoder !== decoder) return;
      decodedAudio = true;
      this.music.push(chunk);
      this.musicBytes += chunk.length;
      if (this.musicBytes >= blockBytes * 25) decoder.stdout.pause();
    });
  }

  speak(pcm: Buffer) {
    if (!this.onAir) return;
    this.micUntil = Date.now() + 300;
    this.mic = Buffer.concat([this.mic, pcm]).subarray(-frames * 2 * 8);
  }

  release() {
    this.micUntil = 0;
    this.mic = Buffer.alloc(0);
  }

  isSpeaking() {
    return this.onAir && Date.now() < this.micUntil;
  }

  private mixMusic(block: Buffer) {
    if (this.musicPaused) return;
    let offset = 0;
    while (offset < blockBytes && this.music.length) {
      const chunk = this.music[0];
      const copied = chunk.copy(block, offset, 0, blockBytes - offset);
      offset += copied;
      this.musicBytes -= copied;
      if (copied === chunk.length) this.music.shift();
      else this.music[0] = chunk.subarray(copied);
    }
    if (this.current) {
      this.current.playedBytes = (this.current.playedBytes ?? 0) + offset;
    }
    if (this.musicBytes < blockBytes * 10) this.decoder?.stdout.resume();
    if (
      !this.decoder &&
      this.musicBytes === 0 &&
      (this.current || this.queue.length)
    )
      this.next(true);
  }

  private tick() {
    const encoder = this.encoder;
    if (!encoder) return;
    if (encoder.stdin.writableLength > blockBytes * 50) {
      console.error("Station encoder output stalled");
      this.stop();
      return;
    }
    const block = Buffer.alloc(blockBytes);
    this.mixMusic(block);
    const talking = this.isSpeaking();
    if (!talking) this.release();
    const target = talking ? 0.22 : 1;
    const voice = this.mic.subarray(0, frames * 2);
    this.mic = this.mic.subarray(voice.length);
    for (let frame = 0; frame < frames; frame++) {
      this.gain += (target - this.gain) * (talking ? 0.0007 : 0.00016);
      const speech =
        frame * 2 < voice.length ? voice.readInt16LE(frame * 2) : 0;
      for (let channel = 0; channel < 2; channel++) {
        const index = frame * 4 + channel * 2;
        const value = block.readInt16LE(index) * this.gain * 0.82 + speech;
        block.writeInt16LE(
          Math.round(Math.max(-32768, Math.min(32767, value))),
          index,
        );
      }
    }
    encoder.stdin.write(block);
  }
}
