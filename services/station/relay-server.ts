import { createServer } from "node:http";
import type { IncomingMessage } from "node:http";
import {
  statusPath,
  streamPath,
} from "../../packages/station-contract/index.ts";
import { Fanout } from "./fanout.ts";
import { authorized, json, staticFile } from "./http.ts";

const token = process.env.RADIO_RELAY_TOKEN;
if (!token || token.length < 24)
  throw new Error(
    "Set RADIO_RELAY_TOKEN to a random secret of at least 24 characters",
  );
const fanout = new Fanout();
let name = process.env.RADIO_NAME ?? "Live Radio";
let publisher: IncomingMessage | undefined;
let explicitStop = false;

createServer((request, response) => {
  if (request.url === "/ingest" && request.method === "PUT") {
    if (!authorized(request, token)) {
      response.writeHead(401).end();
      return;
    }
    if (publisher) {
      response.writeHead(409).end();
      return;
    }
    const encoded = request.headers["x-station-name"];
    try {
      if (typeof encoded === "string")
        name = decodeURIComponent(encoded).slice(0, 100);
    } catch {
      response.writeHead(400).end();
      return;
    }
    publisher = request;
    explicitStop = false;
    request.setTimeout(5000, () => request.destroy());
    request.on("data", (chunk: Buffer) => fanout.write(chunk));
    request.on("error", () => request.destroy());
    request.once("close", () => {
      publisher = undefined;
      explicitStop = request.complete;
      fanout.stop();
      response.end();
    });
    response.writeHead(200).flushHeaders();
    return;
  }
  if (request.method !== "GET") {
    response.writeHead(405).end();
    return;
  }
  const path = (request.url ?? "/").split("?")[0];
  if (path === statusPath)
    json(
      response,
      { name, live: fanout.live, track: null },
      fanout.live || explicitStop ? 200 : 503,
    );
  else if (path === streamPath) fanout.join(response);
  else {
    void staticFile(
      response,
      "apps/listener/dist",
      path === "/" ? "/index.html" : path,
    );
  }
}).listen(Number(process.env.RADIO_RELAY_PORT ?? 8090), "127.0.0.1", () => {
  console.log(
    "Relay listening on loopback. Put it behind an HTTPS reverse proxy for internet use.",
  );
});
