import type { ServerResponse } from "node:http";

export class Fanout {
  private listeners = new Set<ServerResponse>();
  live = false;

  join(response: ServerResponse) {
    if (!this.live || this.listeners.size >= 100) {
      response.writeHead(503).end();
      return;
    }
    response.writeHead(200, {
      "Content-Type": "audio/mpeg",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    });
    response.flushHeaders();
    this.listeners.add(response);
    response.once("close", () => this.listeners.delete(response));
    response.on("error", () => response.destroy());
  }

  write(chunk: Buffer) {
    this.live = true;
    for (const response of this.listeners) {
      if (response.writableLength > 65536) response.destroy();
      else response.write(chunk);
    }
  }

  stop() {
    this.live = false;
    for (const response of this.listeners) response.end();
    this.listeners.clear();
  }
}
