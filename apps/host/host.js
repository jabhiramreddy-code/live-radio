const get = (id) => document.getElementById(id);
const talk = get("talk");
let token;
let session;
let pressed = false;
let generation = 0;
let mic;
let context;
let input;
let packet = 0;
let pending = 0;
let onAir = false;
const filesInput = get("files");
const folderInput = get("folder");
const dropZone = get("drop-zone");
const repeatSelect = get("repeat");
const musicButton = get("music");
const search = get("search");
let stationState;
let uploading = false;
let repeatPending = false;
let musicPending = false;
let renderedQueue;

function report(message, error = true) {
  const status = get("message");
  status.textContent = message;
  status.dataset.error = String(error);
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    signal: options.signal ?? AbortSignal.timeout(2500),
    headers: { Authorization: "Bearer " + token, ...options.headers },
  });
  if (!response.ok) {
    const detail = await response.json().catch(() => null);
    const error = new Error(
      detail?.error ?? "Station request failed (" + response.status + ")",
    );
    error.status = response.status;
    throw error;
  }
  return response.json();
}

async function refresh() {
  try {
    if (!token) {
      const response = await fetch("/session", {
        method: "POST",
        signal: AbortSignal.timeout(2500),
      });
      if (!response.ok) throw new Error("Could not authorize console");
      token = (await response.json()).token;
    }
    const state = await api("/state");
    stationState = state;
    onAir = state.live;
    if (!onAir) endTalk();
    talk.disabled = !mic || !onAir;
    const broadcastStatus = get("state");
    broadcastStatus.dataset.live = String(onAir);
    get("station-name").textContent = state.name;
    get("program-title").textContent = state.track ?? "No track playing";
    get("program-label").textContent = state.musicPaused
      ? "Music paused"
      : "Now playing";
    const statusText = [
      state.live ? "On air" : state.running ? "Starting" : "Off air",
      state.mic ? "Mic live" : "Mic muted",
    ].join(" · ");
    if (broadcastStatus.textContent !== statusText) {
      broadcastStatus.textContent = statusText;
    }
    get("monitor").textContent = state.monitor
      ? "Routed output enabled"
      : "Output off";
    updateControls();
    renderQueue();
  } catch {
    endTalk();
    onAir = false;
    talk.disabled = true;
    token = undefined;
    stationState = undefined;
    updateControls();
    get("state").dataset.live = "false";
    get("state").textContent = "Host connection lost";
  } finally {
    setTimeout(refresh, 500);
  }
}

const command = (path, headers, body) =>
  api(path, { method: "POST", headers, body });

function updateControls() {
  const state = stationState;
  get("start").disabled = !state || state.running;
  get("stop").disabled = !state?.running;
  get("monitor-start").disabled = !state?.live || state.monitor;
  get("monitor-stop").disabled = !state?.monitor;
  repeatSelect.disabled = !state || repeatPending;
  if (state && !repeatPending) repeatSelect.value = state.repeat;
  musicButton.disabled = !state || musicPending;
  musicButton.textContent = state?.musicPaused ? "Resume music" : "Pause music";
  get("next").disabled =
    !state?.running || (!state.track && !state.upNext.length);
  get("shuffle").disabled = !state || state.upNext.length < 2;
  get("queue").disabled = !state || uploading;
  filesInput.disabled = uploading;
  get("choose-folder").disabled = !state || uploading;
}

function renderQueue() {
  const tracks = stationState.upNext;
  const query = search.value.trim().toLocaleLowerCase();
  const key = JSON.stringify([query, tracks]);
  if (key === renderedQueue) return;
  renderedQueue = key;
  const list = get("tracks");
  const focused = document.activeElement;
  const focusedTrack = list.contains(focused) ? focused.closest("li") : null;
  let replacement;
  let matchCount = 0;
  const fragment = document.createDocumentFragment();

  for (const [index, track] of tracks.entries()) {
    if (
      ![track.name, track.source].some((value) =>
        value?.toLocaleLowerCase().includes(query),
      )
    )
      continue;
    matchCount++;
    const row = document.createElement("li");
    row.dataset.trackId = track.id;
    row.value = index + 1;
    const title = document.createElement("div");
    const name = document.createElement("span");
    name.className = "track-name";
    name.textContent = track.name;
    title.append(name);
    if (track.source) {
      const folder = document.createElement("span");
      folder.className = "track-source";
      folder.textContent = track.source.slice(0, track.source.lastIndexOf("/"));
      title.append(folder);
    }
    const actions = document.createElement("div");
    actions.className = "row-actions";
    for (const [direction, arrow, disabled] of [
      ["up", "↑", index === 0],
      ["down", "↓", index === tracks.length - 1],
    ]) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = arrow;
      button.dataset.direction = direction;
      button.disabled = disabled;
      const label = "Move " + track.name + " " + direction;
      button.title = label;
      button.setAttribute("aria-label", label);
      actions.append(button);
    }
    if (focusedTrack?.dataset.trackId === track.id) {
      replacement =
        [...actions.children].find(
          (button) =>
            !button.disabled &&
            button.dataset.direction === focused.dataset.direction,
        ) ?? [...actions.children].find((button) => !button.disabled);
    }
    row.append(title, actions);
    fragment.append(row);
  }
  list.replaceChildren(fragment);
  if (focusedTrack) (replacement ?? search).focus({ preventScroll: true });
  get("queue-count").textContent = query
    ? matchCount + " of " + tracks.length + " tracks"
    : tracks.length + (tracks.length === 1 ? " track" : " tracks");
  const empty = get("queue-empty");
  empty.hidden = matchCount > 0;
  empty.textContent = tracks.length
    ? "No tracks match your search."
    : "Your queue is empty.";
}

search.addEventListener("input", () => {
  if (stationState) renderQueue();
});
get("tracks").addEventListener("click", (event) => {
  const button = event.target.closest("button[data-direction]");
  if (!button || !stationState) return;
  report("");
  void command("/queue/move", {
    "X-Track-Id": button.closest("li").dataset.trackId,
    "X-Track-Direction": button.dataset.direction,
  }).catch((error) => report(error.message));
});
repeatSelect.addEventListener("change", async () => {
  if (!stationState) return;
  const mode = repeatSelect.value;
  repeatPending = true;
  updateControls();
  report("");
  try {
    await command("/repeat", { "X-Repeat-Mode": mode });
    if (stationState) stationState.repeat = mode;
  } catch (error) {
    report(error.message);
  } finally {
    repeatPending = false;
    updateControls();
  }
});
musicButton.addEventListener("click", async () => {
  if (!stationState) return;
  const paused = !stationState.musicPaused;
  musicPending = true;
  updateControls();
  report("");
  try {
    await command(paused ? "/music/pause" : "/music/resume");
    if (stationState) stationState.musicPaused = paused;
  } catch (error) {
    report(error.message);
  } finally {
    musicPending = false;
    updateControls();
  }
});
for (const button of document.querySelectorAll("[data-command]")) {
  button.addEventListener("click", () => {
    report("");
    if (button.dataset.command === "/stop") endTalk();
    command(button.dataset.command).catch((error) => report(error.message));
  });
}

dropZone.addEventListener("dragover", (event) => {
  event.preventDefault();
  dropZone.dataset.dragging = "true";
});
dropZone.addEventListener("dragleave", (event) => {
  if (!dropZone.contains(event.relatedTarget)) delete dropZone.dataset.dragging;
});
dropZone.addEventListener("drop", (event) => {
  event.preventDefault();
  delete dropZone.dataset.dragging;
  if (event.dataTransfer.files.length && !filesInput.disabled) {
    filesInput.files = event.dataTransfer.files;
  }
});

async function uploadTracks(files, fromFolder = false) {
  if (uploading || !stationState) return;
  uploading = true;
  updateControls();
  report("");
  const importStatus = get("import-status");
  let added = 0;
  let firstError;
  let repeatError;
  try {
    for (const [index, file] of files.entries()) {
      importStatus.textContent =
        "Adding " + (index + 1) + " of " + files.length + "…";
      const headers = { "X-Track-Name": encodeURIComponent(file.name) };
      if (fromFolder) {
        headers["X-Track-Source"] = encodeURIComponent(
          file.webkitRelativePath.slice(0, 600).toWellFormed(),
        );
      }
      try {
        await api("/queue", {
          method: "POST",
          signal: AbortSignal.timeout(120000),
          headers,
          body: file,
        });
        added++;
      } catch (error) {
        firstError ??= file.name + " · " + error.message;
        if (error.status !== 400) break;
        continue;
      }
      if (fromFolder && added === 1) {
        try {
          await command("/repeat", { "X-Repeat-Mode": "queue" });
        } catch (error) {
          repeatError = error.message;
        }
      }
    }
  } finally {
    uploading = false;
    importStatus.textContent = "";
    updateControls();
  }
  const summary =
    "Added " +
    added +
    " of " +
    files.length +
    (files.length === 1 ? " track." : " tracks.");
  report(
    [summary, firstError, repeatError].filter(Boolean).join(" "),
    Boolean(firstError || repeatError),
  );
}

get("queue").onclick = () => {
  const files = [...filesInput.files];
  if (!files.length) {
    report("Choose at least one audio file first.");
    return;
  }
  filesInput.value = "";
  void uploadTracks(files);
};
get("choose-folder").onclick = () => folderInput.click();
folderInput.onchange = () => {
  const order = new Intl.Collator(undefined, {
    numeric: true,
    sensitivity: "base",
  });
  const files = [...folderInput.files]
    .filter((file) => /\.mp3$/i.test(file.name))
    .sort((a, b) => order.compare(a.webkitRelativePath, b.webkitRelativePath));
  folderInput.value = "";
  if (!files.length) {
    report("That folder contains no MP3 files.");
    return;
  }
  void uploadTracks(files, true);
};

function disableMic() {
  endTalk();
  talk.disabled = true;
  get("enable").disabled = false;
  input?.getTracks().forEach((track) => track.stop());
  input = undefined;
  context?.close().catch(() => {});
  context = undefined;
  mic = undefined;
}
get("enable").onclick = async () => {
  get("enable").disabled = true;
  report("");
  try {
    input = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true },
    });
    context = new AudioContext({ sampleRate: 48000 });
    await context.audioWorklet.addModule("/mic.js");
    await context.resume();
    mic = new AudioWorkletNode(context, "station-mic");
    const silence = context.createGain();
    silence.gain.value = 0;
    context
      .createMediaStreamSource(input)
      .connect(mic)
      .connect(silence)
      .connect(context.destination);
    input.getTracks().forEach((track) => {
      track.addEventListener("ended", disableMic);
      track.addEventListener("mute", endTalk);
    });
    mic.port.onmessage = ({ data }) => {
      if (!session || !pressed || pending >= 3) return;
      const current = session;
      pending++;
      command(
        "/mic/pcm",
        { "X-Mic-Session": current, "X-Mic-Packet": String(++packet) },
        data,
      )
        .catch(() => {
          if (session === current) endTalk();
        })
        .finally(() => {
          pending--;
        });
    };
    talk.disabled = !onAir;
  } catch (error) {
    disableMic();
    report(error.message);
  }
};

async function beginTalk() {
  if (pressed || !mic) return;
  pressed = true;
  const attempt = ++generation;
  try {
    const data = await command("/mic/start");
    if (!pressed || generation !== attempt) {
      void command("/mic/stop", { "X-Mic-Session": data.session }).catch(
        () => {},
      );
      return;
    }
    session = data.session;
    packet = 0;
    talk.setAttribute("aria-pressed", "true");
    mic.port.postMessage(true);
  } catch (error) {
    if (generation === attempt) endTalk();
    report(error.message);
  }
}

function endTalk() {
  if (!pressed && !session) return;
  pressed = false;
  generation++;
  const current = session;
  session = undefined;
  mic?.port.postMessage(false);
  talk.setAttribute("aria-pressed", "false");
  if (current) {
    void fetch("/mic/stop", {
      method: "POST",
      keepalive: true,
      headers: { Authorization: "Bearer " + token, "X-Mic-Session": current },
    }).catch(() => {});
  }
}

talk.onpointerdown = (event) => {
  if (event.button !== 0 || !event.isPrimary) return;
  talk.focus();
  talk.setPointerCapture(event.pointerId);
  void beginTalk();
};
for (const event of [
  "pointerup",
  "pointercancel",
  "lostpointercapture",
  "blur",
])
  talk.addEventListener(event, endTalk);
talk.onkeydown = (event) => {
  if (![" ", "Enter"].includes(event.key)) return;
  event.preventDefault();
  if (!event.repeat) void beginTalk();
};
talk.onkeyup = (event) => {
  if ([" ", "Enter"].includes(event.key)) endTalk();
};
window.addEventListener("blur", endTalk);
window.addEventListener("pagehide", disableMic);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) endTalk();
});
updateControls();
void refresh();
