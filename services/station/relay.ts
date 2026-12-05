import { request as httpsRequest } from "node:https";
import { request as httpRequest } from "node:http";
import type { ClientRequest } from "node:http";

export class Relay {
  private connection?: ClientRequest;
  private nextAttempt = 0;
  private readonly url: URL;
  private readonly token: string;
  private readonly name: string;

  constructor(url: URL, token: string, name: string) {
    this.url = url;
    this.token = token;
    this.name = name;
  }

  write(chunk: Buffer) {
    if (!this.connection && Date.now() >= this.nextAttempt) this.connect();
    const connection = this.connection;
    if (!connection) return;
    if (connection.writableLength > 65536)
      connection.destroy(new Error("Backpressure"));
    else connection.write(chunk);
  }

  private connect() {
    const request = this.url.protocol === "https:" ? httpsRequest : httpRequest;
    const connection = request(
      this.url,
      {
        method: "PUT",
        headers: {
          Authorization: "Bearer " + this.token,
          "Content-Type": "audio/mpeg",
          "X-Station-Name": encodeURIComponent(this.name),
          "Transfer-Encoding": "chunked",
        },
      },
      (response) => {
        response.resume();
        if (response.statusCode !== 200)
          connection.destroy(new Error("Relay rejected stream"));
      },
    );
    this.connection = connection;
    connection.setTimeout(5000, () =>
      connection.destroy(new Error("Relay timed out")),
    );
    connection.on("error", () => {
      if (this.connection === connection)
        console.error("Relay connection failed. Local broadcast continues.");
    });
    connection.on("close", () => {
      if (this.connection !== connection) return;
      this.connection = undefined;
      this.nextAttempt = Date.now() + 3000;
    });
  }

  stop() {
    const connection = this.connection;
    this.connection = undefined;
    connection?.end();
    this.nextAttempt = 0;
  }
}
