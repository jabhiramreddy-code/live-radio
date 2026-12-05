import assert from "node:assert/strict";
import test from "node:test";
import { createController } from "../packages/station-contract/controller.ts";
import type { View } from "../packages/station-contract/controller.ts";
import type { PlayerEvents } from "../packages/station-contract/playback-types.ts";

test("player rejoins after connection loss and closes the old player before handoff", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const settle = async () => {
    for (let i = 0; i < 12; i++) await Promise.resolve();
  };
  const players: { url: string; events: PlayerEvents; closed: boolean }[] = [];
  const views: View[] = [];
  let publicReachable = true;
  let localReachable = true;
  let live = true;
  const publicUrl = "https://station.example";
  const lanUrl = "http://192.168.1.5:8080";
  const controller = createController((view) => views.push(view), {
    name: "Radio",
    endpoints: async () => [publicUrl, lanUrl],
    async status(endpoint) {
      if (!(endpoint === publicUrl ? publicReachable : localReachable))
        throw new Error("Network unavailable");
      return { name: "Radio", live, track: null };
    },
    openPlayer(url, _name, events) {
      assert.ok(players.every((player) => player.closed));
      const player = { url, events, closed: false };
      players.push(player);
      return {
        close() {
          player.closed = true;
        },
        volume() {},
      };
    },
  });
  t.after(controller.close);
  controller.start();
  await settle();
  assert.ok(players[0].url.startsWith(publicUrl));
  players[0].events.playing();
  assert.equal(views.at(-1)?.phase, "live");
  publicReachable = false;
  t.mock.timers.tick(3000);
  await settle();
  assert.ok(players[0].closed);
  assert.ok(players[1].url.startsWith(lanUrl));
  players[0].events.playing();
  assert.equal(views.at(-1)?.phase, "connecting");
  players[1].events.playing();
  assert.equal(views.at(-1)?.phase, "live");

  localReachable = false;
  t.mock.timers.tick(3000);
  await settle();
  assert.ok(players[1].closed);
  assert.equal(views.at(-1)?.phase, "reconnecting");

  publicReachable = true;
  live = false;
  t.mock.timers.tick(500);
  await settle();
  assert.equal(views.at(-1)?.phase, "off-air");
  live = true;
  t.mock.timers.tick(1000);
  await settle();
  assert.ok(players[2].url.startsWith(publicUrl));
  players[2].events.playing();
  assert.equal(views.at(-1)?.phase, "live");
  controller.stop();
  await settle();
  assert.ok(players[2].closed);
  assert.equal(views.at(-1)?.wanted, false);
  assert.equal(players.length, 3);
});
