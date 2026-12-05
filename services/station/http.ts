import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { Transform } from "node:stream";

export function authorized(request: IncomingMessage, token: string) {
  const actual = Buffer.from(request.headers.authorization ?? "");
  const expected = Buffer.from("Bearer " + token);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function json(response: ServerResponse, value: unknown, code = 200) {
  response.writeHead(code, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(value));
}

export class BodyLimit extends Transform {
  private received = 0;
  private readonly limit: number;
  constructor(limit: number) {
    super();
    this.limit = limit;
  }
  _transform(
    chunk: Buffer,
    _encoding: BufferEncoding,
    done: (error?: Error | null, data?: Buffer) => void,
  ) {
    this.received += chunk.length;
    if (this.received > this.limit) done(new Error("Body too large"));
    else done(null, chunk);
  }
}

export async function staticFile(
  response: ServerResponse,
  root: string,
  name: string,
) {
  const directory = resolve(root);
  const file = resolve(directory, "." + name);
  if (
    !file.startsWith(directory + sep) ||
    !(await stat(file).catch(() => null))?.isFile()
  ) {
    response.writeHead(404).end();
    return;
  }
  const types: Record<string, string> = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json",
    ".png": "image/png",
    ".woff2": "font/woff2",
    ".ico": "image/x-icon",
    ".svg": "image/svg+xml",
  };
  response.writeHead(200, {
    "Content-Type": types[extname(file)] ?? "application/octet-stream",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-cache",
  });
  const source = createReadStream(file);
  source.on("error", () => response.destroy());
  response.once("close", () => source.destroy());
  source.pipe(response);
}
