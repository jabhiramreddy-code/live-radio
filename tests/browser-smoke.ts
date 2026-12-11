import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { chromium, devices } from "playwright";

const dir = await mkdtemp(join(tmpdir(), "radio-browser-"));
const song = join(dir, "Browser fixture.wav");
const host = "http://127.0.0.1:18081";
const listener = "http://127.0.0.1:18080";
const child = spawn(process.execPath, ["services/station/server.ts"], {
  env: {
    ...process.env,
    RADIO_BIND: "127.0.0.1",
    RADIO_PORT: "18080",
    RADIO_HOST_PORT: "18081",
    RADIO_RELAY_INGEST: "",
    RADIO_TEMP_ROOT: dir,
  },
  windowsHide: true,
  stdio: ["ignore", "pipe", "inherit"],
});
child.stdout.resume();
const exit = once(child, "close");
try {
  execFileSync("ffmpeg", [
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:duration=60",
    song,
  ]);
  const folder = join(dir, "Demo MP3s");
  const nested = join(folder, "Set two");
  await mkdir(nested, { recursive: true });
  for (const file of [
    join(folder, "01 Groove.mp3"),
    join(nested, "02 Bed.MP3"),
  ]) {
    execFileSync("ffmpeg", [
      "-loglevel",
      "error",
      "-i",
      song,
      "-t",
      "8",
      "-f",
      "mp3",
      file,
    ]);
  }
  await writeFile(join(folder, "notes.txt"), "Skip non-MP3 files");
  const browser = await chromium.launch({
    channel: process.env.RADIO_BROWSER_CHANNEL || undefined,
    args: [
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
    ],
  });
  try {
    const consolePage = await browser.newPage({ permissions: ["microphone"] });
    await consolePage.goto(host);
    await consolePage.getByText("Off air", { exact: false }).waitFor();
    await consolePage.getByLabel("Choose local audio").setInputFiles(song);
    await consolePage.getByRole("button", { name: "Add to queue" }).click();
    await consolePage
      .locator("#tracks")
      .getByText("Browser fixture.wav")
      .waitFor();
    await consolePage.locator("#folder").setInputFiles(folder);
    await consolePage
      .getByText("Added 2 of 2 tracks.", { exact: true })
      .waitFor();
    await consolePage.getByText("3 tracks", { exact: true }).waitFor();
    const repeat = consolePage.getByLabel("Repeat");
    await consolePage.waitForFunction(
      () =>
        document.querySelector<HTMLSelectElement>("#repeat")?.value === "queue",
    );
    const search = consolePage.getByRole("searchbox", { name: "Search queue" });
    await search.fill("set two");
    const upcoming = consolePage.locator("#tracks li");
    assert.deepEqual(await upcoming.locator(".track-name").allTextContents(), [
      "02 Bed.MP3",
    ]);
    await search.fill("missing");
    await consolePage.getByText("No tracks match your search.").waitFor();
    await search.clear();
    const originalOrder = await upcoming
      .locator(".track-name")
      .allTextContents();
    await upcoming
      .first()
      .getByRole("button", { name: /Move .* down/ })
      .click();
    await consolePage.waitForFunction(
      (expected) => {
        const titles = document.querySelectorAll("#tracks li .track-name");
        return (
          [...titles].map((title) => title.textContent).join() ===
          expected.join()
        );
      },
      [originalOrder[1], originalOrder[0], ...originalOrder.slice(2)],
    );
    await upcoming
      .last()
      .locator("[data-drag-handle]")
      .dragTo(upcoming.first(), {
        targetPosition: { x: 20, y: 5 },
      });
    await consolePage.waitForFunction(
      () =>
        document.querySelector("#tracks li .track-name")?.textContent ===
        "02 Bed.MP3",
    );
    const shuffled = consolePage.waitForResponse(
      (response) => new URL(response.url()).pathname === "/queue/shuffle",
    );
    await consolePage.getByRole("button", { name: "Shuffle" }).click();
    assert.ok((await shuffled).ok());
    await repeat.selectOption("track");
    await repeat.selectOption("queue");
    await consolePage.getByRole("button", { name: "Start broadcast" }).click();
    await consolePage.getByText("On air", { exact: false }).waitFor();
    await consolePage.getByRole("button", { name: "Pause music" }).click();
    await consolePage.getByText("Music paused", { exact: true }).waitFor();
    const timeline = consolePage.getByRole("slider", { name: "Song position" });
    await consolePage.waitForFunction(
      () =>
        !document.querySelector<HTMLInputElement>("#song-position")?.disabled,
    );
    const seekResponse = () =>
      consolePage.waitForResponse(
        (response) => new URL(response.url()).pathname === "/music/seek",
      );
    const sliderBounds = await timeline.boundingBox();
    assert.ok(sliderBounds);
    const seek = seekResponse();
    await timeline.click({
      position: { x: sliderBounds.width / 2, y: sliderBounds.height / 2 },
    });
    const seekResult = await seek;
    assert.ok(seekResult.ok());
    const { playback: cuePosition } = await seekResult.json();
    assert.ok(
      Math.abs(
        cuePosition.positionSeconds / cuePosition.durationSeconds - 0.5,
      ) < 0.1,
    );
    const restart = seekResponse();
    await consolePage.getByRole("button", { name: "Restart song" }).click();
    const restartResult = await restart;
    assert.ok(restartResult.ok());
    assert.equal((await restartResult.json()).playback.positionSeconds, 0);
    await consolePage.waitForFunction(
      () => document.querySelector("#song-elapsed")?.textContent === "0:00",
    );
    console.log("Host browser verified seeking and restarting a paused song");
    await consolePage
      .getByRole("button", { name: "Enable microphone" })
      .click();
    const talk = consolePage.getByRole("button", { name: "Hold to talk" });
    await consolePage.waitForFunction(
      () => !document.querySelector<HTMLButtonElement>("#talk")?.disabled,
    );
    await talk.focus();
    await consolePage.keyboard.down("Space");
    await consolePage.getByText("Mic live", { exact: false }).waitFor();
    await consolePage.keyboard.up("Space");
    await consolePage.getByText("Mic muted", { exact: false }).waitFor();
    await consolePage.getByRole("button", { name: "Resume music" }).click();
    await consolePage.getByText("Now playing", { exact: true }).waitFor();
    await consolePage.getByRole("button", { name: "Pause music" }).click();
    await consolePage.getByText("Music paused", { exact: true }).waitFor();
    const interrupted = await consolePage
      .locator("#program-title")
      .textContent();
    const selected =
      interrupted === "Browser fixture.wav"
        ? "01 Groove.mp3"
        : "Browser fixture.wav";
    const play = consolePage.getByRole("button", {
      name: "Play " + selected + " now",
      exact: true,
    });
    await consolePage.route(
      "**/queue/play",
      (route) => route.fulfill({ status: 404 }),
      { times: 1 },
    );
    await play.click();
    await consolePage
      .getByText("Restart the station to use the updated queue controls.", {
        exact: false,
      })
      .waitFor();
    assert.equal(
      await consolePage.locator("#program-title").textContent(),
      interrupted,
    );
    await play.click();
    await consolePage
      .getByRole("heading", { name: selected, exact: true })
      .waitFor();
    await consolePage.getByText("Now playing", { exact: true }).waitFor();
    assert.equal(
      await upcoming.first().locator(".track-name").textContent(),
      interrupted,
    );
    console.log(
      "Host browser verified folder import, repeat, search, shuffle, drag and arrow reorder, push-to-talk and Play now",
    );
    if (process.argv.includes("--host-only")) {
      for (const options of [{}, devices["Pixel 7"]]) {
        const page = await browser.newPage(options);
        await page.goto(host);
        const seconds = await page.evaluate(async (streamUrl) => {
          const audio = new Audio(streamUrl);
          audio.muted = true;
          await audio.play();
          return await new Promise<number>((resolve, reject) => {
            const timeout = setTimeout(
              () => reject(new Error("MP3 did not advance")),
              8000,
            );
            audio.addEventListener("timeupdate", () => {
              if (audio.currentTime <= 0) return;
              clearTimeout(timeout);
              const current = audio.currentTime;
              audio.pause();
              audio.removeAttribute("src");
              audio.load();
              resolve(current);
            });
          });
        }, listener + "/live.mp3");
        assert.ok(seconds > 0);
        await page.close();
      }
      await consolePage.getByRole("button", { name: "Stop broadcast" }).click();
      await consolePage.getByText("Off air", { exact: false }).waitFor();
      console.log(
        "Edge HTML audio advanced on the live MP3 in desktop and mobile-emulated contexts",
      );
    } else {
      const desktop = await browser.newPage();
      const mobile = await browser.newPage(devices["Pixel 7"]);
      for (const page of [desktop, mobile]) {
        const response = await page.goto(listener);
        assert.equal(
          response?.status(),
          200,
          "Export listener web before running browser smoke",
        );
        await page.getByRole("button", { name: "Listen live" }).click();
        await page.getByText("Live", { exact: true }).waitFor();
        await page.getByRole("button", { name: "Mute", exact: true }).click();
        await page.getByRole("button", { name: "Unmute" }).waitFor();
      }
      await desktop.getByRole("button", { name: "Stop listening" }).click();
      await desktop.getByRole("button", { name: "Listen live" }).waitFor();
      await mobile.getByText("Live", { exact: true }).waitFor();
      await desktop.getByRole("button", { name: "Listen live" }).click();
      await desktop.getByText("Live", { exact: true }).waitFor();
      await consolePage.getByRole("button", { name: "Stop broadcast" }).click();
      await mobile.getByText("Station is off air", { exact: true }).waitFor();
      await consolePage
        .getByRole("button", { name: "Start broadcast" })
        .click();
      await mobile.getByText("Live", { exact: true }).waitFor();
      console.log("Desktop and mobile-viewport browser listener verified");
    }
  } finally {
    await browser.close();
  }
} finally {
  child.kill();
  await exit;
  await rm(dir, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: 300,
  });
}
