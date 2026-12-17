import Peer, { type DataConnection, type PeerOptions } from "peerjs";
import QRCode from "qrcode";
import "./style.css";
import { BombGame } from "./game";
import { JoystickController } from "./controller";
import { QrScanner } from "./scanner";
import { GAMES, gameById } from "./games";
import {
  $,
  COLORS,
  cleanCode,
  cleanName,
  errorLabel,
  isRecord,
  joinUrlFor,
  peerIdForRoom,
  randomCode,
} from "./utils";
import type {
  ClientMessage,
  GameId,
  HostMessage,
  PlayerConnection,
  RoomState,
  RosterPlayer,
} from "./types";

// PeerJS Cloud cuma jadi perantara awal (signaling). Setelah nyambung,
// data pemain jalan langsung HP <-> monitor lewat WebRTC.
const PEER_OPTIONS: PeerOptions = {
  debug: 2,
  config: {
    iceServers: [
      { urls: "stun:stun.l.google.com:19302" },
      { urls: "stun:global.stun.twilio.com:3478" },
      {
        urls: [
          "turn:openrelay.metered.ca:80",
          "turn:openrelay.metered.ca:443",
          "turn:openrelay.metered.ca:443?transport=tcp",
        ],
        username: "openrelayproject",
        credential: "openrelayproject",
      },
    ],
  },
};

type ViewId = "homeView" | "scannerView" | "hostView" | "playerView";

let peer: Peer | null = null;
let hostConnection: DataConnection | null = null;
let roomCode = "";
let isMonitor = false;
let amPartyHost = false;
let hostPeerId: string | null = null;
let hostName = "";
let qrHidden = false;
let selectedGameId: GameId = "lempar-bom";
let nextJoinOrder = 1;
let myName = "";
let amReady = false;
let joinTimer: ReturnType<typeof setTimeout> | null = null;
let hasJoined = false;
let wakeLock: WakeLockSentinel | null = null;
let pingTimer: ReturnType<typeof setInterval> | null = null;

// Monitor menyimpan koneksi pemain: peerId -> data pemain + koneksinya.
const players = new Map<string, PlayerConnection>();

function setStatus(text: string): void {
  $("statusPill").textContent = text;
}

async function keepMonitorAwake(): Promise<void> {
  try {
    if ("wakeLock" in navigator && !wakeLock) {
      wakeLock = await navigator.wakeLock.request("screen");
      wakeLock.addEventListener("release", () => {
        wakeLock = null;
      });
    }
  } catch {
    // Wake lock cuma bonus; room tetap jalan tanpa ini.
  }
}

function setPing(value: number | null): void {
  $("pingPill").textContent = value !== null && Number.isFinite(value)
    ? `Ping ${Math.round(value)} ms`
    : "Ping -- ms";
}

function show(viewId: ViewId): void {
  for (const id of ["homeView", "scannerView", "hostView", "playerView"] as const) {
    $(id).classList.toggle("hidden", id !== viewId);
  }
}

function roster(): RosterPlayer[] {
  return [...players.entries()]
    .sort((a, b) => (a[1].joinedOrder ?? Number.MAX_SAFE_INTEGER) - (b[1].joinedOrder ?? Number.MAX_SAFE_INTEGER))
    .map(([peerId, { name, ready, color, ping }]) => ({
      name,
      ready,
      color,
      ping,
      isHost: peerId === hostPeerId,
    }));
}

function roomState(): RoomState {
  return { hostPeerId, hostName, qrHidden, selectedGameId };
}

function renderPlayers(listEl: HTMLElement, data: RosterPlayer[]): void {
  listEl.replaceChildren();
  for (const player of data) {
    const item = document.createElement("li");
    const avatar = document.createElement("span");
    avatar.className = "avatar";
    avatar.style.background = player.color;
    avatar.textContent = player.name.slice(0, 1).toUpperCase();

    const name = document.createElement("span");
    name.textContent = player.isHost ? `👑 ${player.name}` : player.name;

    const meta = document.createElement("span");
    meta.className = "meta";
    const ping = document.createElement("span");
    ping.textContent = player.ping !== null && Number.isFinite(player.ping)
      ? `${Math.round(player.ping)} ms`
      : "-- ms";
    const ready = document.createElement("span");
    ready.className = `ready${player.ready ? " on" : ""}`;
    ready.textContent = player.isHost ? "Host" : player.ready ? "● Siap" : "○ Belum";
    meta.append(ping, ready);

    item.append(avatar, name, meta);
    listEl.append(item);
  }
}

function renderRoomCode(): void {
  const codeEl = $("roomCode");
  codeEl.replaceChildren();
  for (const char of roomCode || "------") {
    const box = document.createElement("span");
    box.textContent = char;
    codeEl.append(box);
  }
}

function renderCatalog(): void {
  const selected = gameById(selectedGameId);
  const hero = $("catalogHero");
  hero.className = `catalog-hero ${selected.artClass}`;
  $("catalogArt").textContent = selected.icon;
  $("catalogTitle").textContent = selected.title;
  $("catalogMeta").textContent = `${selected.players} · ${selected.genre}`;
  $("catalogTagline").textContent = selected.tagline;
  const badge = $("catalogBadge");
  badge.textContent = selected.badge;
  badge.classList.toggle("muted-badge", !selected.playable);

  const visual = $("visualArt");
  visual.className = `visual-art ${selected.artClass}`;
  visual.textContent = selected.icon;
  $("visualGameTitle").textContent = selected.title;

  const grid = $("gameGrid");
  grid.replaceChildren();
  for (const gameInfo of GAMES) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `game-tile${gameInfo.id === selectedGameId ? " selected" : ""}`;
    button.dataset.gameId = gameInfo.id;
    button.setAttribute("aria-pressed", String(gameInfo.id === selectedGameId));

    const art = document.createElement("span");
    art.className = `game-art ${gameInfo.artClass}`;
    art.textContent = gameInfo.icon;
    const title = document.createElement("strong");
    title.textContent = gameInfo.title;
    const meta = document.createElement("small");
    meta.textContent = `${gameInfo.players} · ${gameInfo.genre}`;
    const badgeEl = document.createElement("span");
    badgeEl.className = `game-badge${gameInfo.playable ? "" : " muted-badge"}`;
    badgeEl.textContent = gameInfo.badge;
    button.append(art, title, meta, badgeEl);
    button.addEventListener("click", () => selectGame(gameInfo.id));
    grid.append(button);
  }
}

function renderHostGameList(): void {
  const selected = gameById(selectedGameId);
  $("hostSelectedIcon").textContent = selected.icon;
  $("hostSelectedGame").textContent = selected.title;
  $("hostSelectedMeta").textContent = selected.playable ? "Siap main" : "Dummy · belum bisa dimainkan";
  const playBtn = $<HTMLButtonElement>("hostStartBtn");
  playBtn.disabled = !selected.playable;
  playBtn.textContent = selected.playable ? `▶ PLAY ${selected.title}` : `${selected.title} masih dummy`;

  const list = $("hostGameList");
  list.replaceChildren();
  for (const gameInfo of GAMES) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `host-game${gameInfo.id === selectedGameId ? " selected" : ""}`;
    const left = document.createElement("span");
    left.textContent = `${gameInfo.icon} ${gameInfo.title}`;
    const right = document.createElement("small");
    right.textContent = gameInfo.badge;
    button.append(left, right);
    button.addEventListener("click", () => {
      if (hostConnection?.open && amPartyHost) {
        hostConnection.send({ type: "host-select-game", gameId: gameInfo.id } satisfies ClientMessage);
      }
    });
    list.append(button);
  }
}

function renderEmptySlots(playerCount: number): void {
  const slots = $("emptySlots");
  slots.replaceChildren();
  const visibleEmpty = Math.max(0, 4 - playerCount);
  for (let i = 0; i < visibleEmpty; i += 1) {
    const slot = document.createElement("div");
    slot.className = "empty-slot";
    slot.innerHTML = "<span>+</span><strong>Kosong</strong><small>Scan QR</small>";
    slots.append(slot);
  }
  slots.classList.toggle("hidden", visibleEmpty === 0);
}

function renderHost(): void {
  const data = roster();
  renderPlayers($("hostPlayers"), data);
  $("playerCount").textContent = String(data.length);
  $("readyCount").textContent = `${data.filter((p) => p.ready).length} siap`;
  $("emptyPlayers").classList.toggle("hidden", data.length > 0);
  renderEmptySlots(data.length);
  renderRoomCode();
  renderCatalog();
  const selected = gameById(selectedGameId);
  const goGamesBtn = $<HTMLButtonElement>("goGamesBtn");
  goGamesBtn.disabled = data.length === 0;
  goGamesBtn.textContent = data.length === 0 ? "Menunggu host…" : "Ke katalog game →";
  goGamesBtn.classList.toggle("hidden", qrHidden);
  const startBtn = $<HTMLButtonElement>("startBtn");
  startBtn.classList.toggle("hidden", !qrHidden);
  startBtn.disabled = data.length === 0 || !selected.playable;
  startBtn.textContent = selected.playable ? `▶ PLAY ${selected.title}` : `${selected.title} masih dummy`;
  $("monitorRoomLabel").textContent = `Room ${roomCode || "------"}`;
  $("hostLabel").textContent = hostName
    ? `👑 ${hostName} jadi host`
    : "Yang pertama scan jadi host 👑";
  $("catalogHostLabel").textContent = hostName ? `Host: ${hostName}` : "Menunggu host";
  $("toggleQrBtn").textContent = qrHidden ? "Tampilkan QR" : "Sembunyikan QR";
  $("qrCard").classList.toggle("hidden", qrHidden);
  $("gameCatalog").classList.toggle("hidden", !qrHidden);

  const pings = data.map((p) => p.ping).filter((ping): ping is number => ping !== null && Number.isFinite(ping));
  setPing(pings.length ? pings.reduce((a, b) => a + b, 0) / pings.length : null);
}

function broadcast(message: HostMessage): void {
  for (const player of players.values()) {
    if (player.conn.open) player.conn.send(message);
  }
}

function broadcastRoster(): void {
  broadcast({ type: "roster", players: roster(), ...roomState() });
}

function broadcastRoomState(): void {
  broadcast({ type: "room-state", ...roomState() });
}

function setQrHidden(hidden: boolean): void {
  qrHidden = hidden;
  renderHost();
  broadcastRoomState();
}

function selectGame(gameId: GameId): void {
  if (!GAMES.some((gameInfo) => gameInfo.id === gameId)) return;
  selectedGameId = gameId;
  renderHost();
  broadcastRoomState();
}

function startSelectedGame(): void {
  const selected = gameById(selectedGameId);
  if (!selected.playable) {
    $("hostMessage").textContent = `${selected.title} masih dummy buat coba-coba menu.`;
    return;
  }
  if (selectedGameId === "lempar-bom") game.start();
}

function applyRoomState(state: RoomState): void {
  hostPeerId = state.hostPeerId;
  hostName = state.hostName;
  qrHidden = state.qrHidden;
  selectedGameId = state.selectedGameId;
  amPartyHost = Boolean(peer?.id && peer.id === hostPeerId);

  $("hostControls").classList.toggle("hidden", !amPartyHost);
  $("readyBtn").classList.toggle("hidden", amPartyHost);
  $("hostToggleQrBtn").textContent = qrHidden ? "Tampilkan QR" : "Masuk katalog game";
  renderHostGameList();

  if (hasJoined && $("playerStarted").classList.contains("hidden")) {
    $("waitingText").textContent = amPartyHost
      ? "Kamu host. Masuk katalog buat pilih game."
      : hostName
        ? `${hostName} jadi host dan lagi milih ${gameById(selectedGameId).title}.`
        : "Tunggu host milih game yaa.";
  }
}

const game = new BombGame({
  getPlayers: () => players,
  broadcast,
  setStatus,
});

const controller = new JoystickController((input) => {
  if (hostConnection?.open && hasJoined) {
    hostConnection.send({ type: "input", ...input } satisfies ClientMessage);
  }
});

const scanner = new QrScanner({
  showScanner: () => show("scannerView"),
  joinRoom: (code, name) => joinRoom(code, name),
  showPlayer: (code) => showPlayer(code),
});

function destroyPeer(): void {
  if (joinTimer) clearTimeout(joinTimer);
  joinTimer = null;
  if (pingTimer) clearInterval(pingTimer);
  pingTimer = null;
  setPing(null);
  hostConnection?.close();
  hostConnection = null;
  for (const player of players.values()) player.conn.close();
  players.clear();
  peer?.destroy();
  peer = null;
}

function startHost(): void {
  game.stop();
  destroyPeer();
  isMonitor = true;
  amPartyHost = false;
  hostPeerId = null;
  hostName = "";
  qrHidden = false;
  selectedGameId = "lempar-bom";
  nextJoinOrder = 1;
  roomCode = randomCode();
  show("hostView");
  $("hostGame").classList.add("hidden");
  document.querySelector(".host-grid")?.classList.remove("hidden");

  const url = joinUrlFor(roomCode);
  $("joinUrl").textContent = url;
  const qrBox = $("qrBox");
  qrBox.replaceChildren();
  const qrCanvas = document.createElement("canvas");
  qrCanvas.setAttribute("aria-label", `QR masuk room ${roomCode}`);
  qrBox.append(qrCanvas);
  void QRCode.toCanvas(qrCanvas, url, {
    width: 320,
    margin: 2,
    errorCorrectionLevel: "M",
  }).catch(() => {
    $("hostMessage").textContent = "QR gagal dibuat, pemain bisa masuk pakai kode room di bawah ini.";
  });

  $("hostMessage").textContent = "";
  setStatus("Membuat room…");
  renderHost();
  void keepMonitorAwake();

  peer = new Peer(peerIdForRoom(roomCode), PEER_OPTIONS);

  peer.on("disconnected", () => {
    setStatus("Nyambung ulang…");
    if (peer && !peer.destroyed) peer.reconnect();
  });

  peer.on("open", () => {
    setStatus(`Room ${roomCode} aktif`);
  });

  peer.on("connection", (conn) => {
    conn.on("open", () => {
      const color = COLORS[players.size % COLORS.length];
      players.set(conn.peer, { conn, name: "Pemain", ready: false, color, ping: null, isHost: false, joinedOrder: null });
      renderHost();
    });

    conn.on("data", (rawMessage: unknown) => {
      const player = players.get(conn.peer);
      if (!player || !isRecord(rawMessage) || typeof rawMessage.type !== "string") return;
      const message = rawMessage as ClientMessage;

      if (message.type === "join") {
        player.name = cleanName(message.name);
        if (player.joinedOrder === null) {
          player.joinedOrder = nextJoinOrder;
          nextJoinOrder += 1;
        }
        if (!hostPeerId) {
          hostPeerId = conn.peer;
          hostName = player.name;
        }
        player.isHost = conn.peer === hostPeerId;
        conn.send({
          type: "welcome",
          roomCode,
          color: player.color,
          players: roster(),
          ...roomState(),
        } satisfies HostMessage);
        game.notifyPlayerJoined(conn);
      }
      if (message.type === "ready") player.ready = Boolean(message.ready);
      if (message.type === "ping") {
        conn.send({ type: "pong", t: message.t } satisfies HostMessage);
        return;
      }
      if (message.type === "ping-report") {
        player.ping = Number.isFinite(message.ping) ? message.ping : null;
      }
      if (message.type === "input") {
        game.handleInput(conn.peer, message);
        return;
      }
      if (message.type === "host-set-qr" && conn.peer === hostPeerId) {
        setQrHidden(Boolean(message.hidden));
        return;
      }
      if (message.type === "host-select-game" && conn.peer === hostPeerId) {
        selectGame(message.gameId);
        return;
      }
      if (message.type === "host-start-game" && conn.peer === hostPeerId) {
        startSelectedGame();
        return;
      }

      renderHost();
      broadcastRoster();
    });

    const remove = (): void => {
      game.handleDisconnect(conn.peer);
      if (!players.delete(conn.peer)) return;
      if (hostPeerId === conn.peer) {
        const nextHost = [...players.entries()]
          .filter(([, candidate]) => candidate.joinedOrder !== null)
          .sort((a, b) => (a[1].joinedOrder ?? 0) - (b[1].joinedOrder ?? 0))[0];
        hostPeerId = nextHost?.[0] ?? null;
        hostName = nextHost?.[1].name ?? "";
        for (const [peerId, candidate] of players.entries()) {
          candidate.isHost = peerId === hostPeerId;
        }
      }
      renderHost();
      broadcastRoster();
    };
    conn.on("close", remove);
    conn.on("error", remove);
  });

  peer.on("error", (error) => {
    if (error.type === "unavailable-id") {
      startHost(); // Kode bentrok, bikin kode lain otomatis.
      return;
    }
    $("hostMessage").textContent = `Koneksi room bermasalah (${errorLabel(error)}). Coba pencet Room baru.`;
    setStatus("Room bermasalah");
  });
}

function showPlayer(code: string, presetName = ""): void {
  roomCode = cleanCode(code);
  isMonitor = false;
  show("playerView");
  $("playerRoomCode").textContent = roomCode;
  $("joinForm").classList.remove("hidden");
  $("waitingRoom").classList.add("hidden");
  $("playerStarted").classList.add("hidden");
  $("playerMessage").textContent = "";
  if (presetName) $<HTMLInputElement>("playerName").value = presetName;
  setStatus(`Room ${roomCode}`);
  setTimeout(() => $<HTMLInputElement>("playerName").focus(), 50);
}

function startPing(): void {
  if (pingTimer) clearInterval(pingTimer);
  const sendPing = (): void => {
    if (hostConnection?.open) {
      hostConnection.send({ type: "ping", t: performance.now() } satisfies ClientMessage);
    }
  };
  sendPing();
  pingTimer = setInterval(sendPing, 2000);
}

function joinRoom(code: string, name: string, attempt = 0): void {
  destroyPeer();
  roomCode = cleanCode(code);
  myName = cleanName(name);
  amReady = false;
  hasJoined = false;
  amPartyHost = false;
  hostPeerId = null;
  hostName = "";
  qrHidden = false;
  selectedGameId = "lempar-bom";
  showPlayer(roomCode, myName);

  const joinBtn = $<HTMLButtonElement>("joinBtn");
  joinBtn.disabled = true;
  joinBtn.textContent = attempt ? `Nyoba lagi (${attempt + 1}/3)…` : "Nyambung ke monitor…";
  setStatus("Nyambung…");

  peer = new Peer(PEER_OPTIONS);
  const currentPeer = peer;

  currentPeer.on("disconnected", () => {
    if (!hasJoined && !currentPeer.destroyed) currentPeer.reconnect();
  });

  currentPeer.on("open", () => {
    hostConnection = currentPeer.connect(peerIdForRoom(roomCode), { reliable: true });
    const connection = hostConnection;

    joinTimer = setTimeout(() => {
      if (hasJoined) return;
      if (attempt < 2) {
        $("playerMessage").textContent = "Monitor belum jawab, nyoba nyambung lagi…";
        joinRoom(roomCode, myName, attempt + 1);
        return;
      }
      $("playerMessage").textContent = "Monitor belum ketemu (timeout). Pastikan layar monitor masih membuka room ini dan nggak terkunci, lalu coba lagi.";
      joinBtn.disabled = false;
      joinBtn.textContent = "Coba masuk lagi";
      setStatus("Belum tersambung");
    }, 9000);

    connection.on("open", () => {
      connection.send({ type: "join", name: myName } satisfies ClientMessage);
    });

    connection.on("data", (rawMessage: unknown) => {
      if (!isRecord(rawMessage) || typeof rawMessage.type !== "string") return;
      const message = rawMessage as HostMessage;

      if (message.type === "welcome") {
        hasJoined = true;
        if (joinTimer) clearTimeout(joinTimer);
        $("joinForm").classList.add("hidden");
        $("waitingRoom").classList.remove("hidden");
        $("myAvatar").textContent = myName.slice(0, 1).toUpperCase();
        $("myAvatar").style.background = message.color || COLORS[0];
        $("waitingTitle").textContent = `Halo, ${myName}!`;
        $("playerMessage").textContent = "";
        setStatus("Udah masuk room");
        startPing();
      }

      if (message.type === "pong" && Number.isFinite(message.t)) {
        const ping = Math.max(0, performance.now() - message.t);
        setPing(ping);
        if (connection.open) {
          connection.send({ type: "ping-report", ping } satisfies ClientMessage);
        }
      }

      if (message.type === "roster" || message.type === "welcome") {
        renderPlayers($("playerPlayers"), message.players || []);
        applyRoomState(message);
      }

      if (message.type === "room-state") {
        applyRoomState(message);
      }

      if (message.type === "room-closed") {
        goHome("Room ditutup monitor");
        return;
      }

      if (message.type === "start") {
        controller.showStarted();
        setStatus("Game dimulai");
      }

      if (message.type === "game-status") {
        controller.handleStatus(message, myName);
      }

      if (message.type === "back-to-lobby") {
        $("playerStarted").classList.add("hidden");
        $("waitingRoom").classList.remove("hidden");
        controller.reset();
        setStatus("Udah masuk room");
      }
    });

    connection.on("error", (error) => {
      if (!hasJoined) {
        $("playerMessage").textContent = `Koneksi ke monitor gagal (${errorLabel(error)}).`;
      }
    });

    connection.on("close", () => {
      if (hasJoined) {
        $("playerMessage").textContent = "Koneksi ke monitor putus. Scan QR lagi buat masuk ulang.";
        setStatus("Terputus");
      }
    });
  });

  currentPeer.on("error", (error) => {
    if (hasJoined) return;
    if (joinTimer) clearTimeout(joinTimer);

    const retryable = ["network", "server-error", "socket-error", "socket-closed", "webrtc"].includes(error.type);
    if (retryable && attempt < 2) {
      $("playerMessage").textContent = `Koneksi bermasalah (${errorLabel(error)}), nyoba lagi…`;
      setTimeout(() => joinRoom(roomCode, myName, attempt + 1), 1500);
      return;
    }

    $("playerMessage").textContent = error.type === "peer-unavailable"
      ? "Room nggak ketemu (peer-unavailable). Cek kode room dan pastikan monitor masih membuka room-nya."
      : `Koneksi bermasalah (${errorLabel(error)}). Coba masuk lagi, atau ganti jaringan/matikan VPN/content blocker sebentar.`;
    joinBtn.disabled = false;
    joinBtn.textContent = "Coba masuk lagi";
    setStatus("Belum tersambung");
  });
}

function goHome(status = "Siap"): void {
  scanner.stop();
  game.stop();
  destroyPeer();
  isMonitor = false;
  amPartyHost = false;
  hasJoined = false;
  const url = new URL(window.location.href);
  url.searchParams.delete("room");
  history.replaceState(null, "", url);
  show("homeView");
  setStatus(status);
}

function closeMonitor(): void {
  broadcast({ type: "room-closed" });
  // Beri koneksi sebentar buat mengirim pesan sebelum peer ditutup.
  setTimeout(() => goHome("Siap"), 120);
}

$("scanBtn").addEventListener("click", () => void scanner.start());
$("closeScannerBtn").addEventListener("click", () => {
  scanner.stop();
  show("homeView");
});

$("hostBtn").addEventListener("click", startHost);
$("newRoomBtn").addEventListener("click", startHost);
$("closeMonitorBtn").addEventListener("click", closeMonitor);
$("toggleQrBtn").addEventListener("click", () => setQrHidden(!qrHidden));
$("goGamesBtn").addEventListener("click", () => setQrHidden(true));
$("fullscreenBtn").addEventListener("click", async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    $("hostMessage").textContent = "Fullscreen nggak bisa dibuka di browser ini.";
  }
});

$("copyLinkBtn").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(joinUrlFor(roomCode));
    $("copyLinkBtn").textContent = "Link tersalin ✓";
    setTimeout(() => {
      $("copyLinkBtn").textContent = "Salin link masuk";
    }, 1800);
  } catch {
    $("hostMessage").textContent = "Link nggak bisa disalin otomatis, salin dari teks di bawah QR yaa.";
  }
});

$("startBtn").addEventListener("click", startSelectedGame);
$("restartGameBtn").addEventListener("click", () => game.start());

$("backToLobbyBtn").addEventListener("click", () => {
  game.stop();
  broadcast({ type: "back-to-lobby" });
  broadcastRoomState();
  setStatus(`Room ${roomCode} aktif`);
  renderHost();
});

$("manualJoinForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const name = $<HTMLInputElement>("manualName").value;
  localStorage.setItem("roomQrName", cleanName(name));
  joinRoom($<HTMLInputElement>("manualCode").value, name);
});

$("joinForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const name = $<HTMLInputElement>("playerName").value;
  localStorage.setItem("roomQrName", cleanName(name));
  joinRoom(roomCode, name);
});

$("hostToggleQrBtn").addEventListener("click", () => {
  if (hostConnection?.open && amPartyHost) {
    hostConnection.send({ type: "host-set-qr", hidden: !qrHidden } satisfies ClientMessage);
  }
});

function moveHostSelection(direction: 1 | -1): void {
  if (!hostConnection?.open || !amPartyHost) return;
  const currentIndex = GAMES.findIndex((gameInfo) => gameInfo.id === selectedGameId);
  const next = GAMES[(currentIndex + direction + GAMES.length) % GAMES.length];
  hostConnection.send({ type: "host-select-game", gameId: next.id } satisfies ClientMessage);
}

$("hostPrevGameBtn").addEventListener("click", () => moveHostSelection(-1));
$("hostNextGameBtn").addEventListener("click", () => moveHostSelection(1));

$("hostStartBtn").addEventListener("click", () => {
  if (hostConnection?.open && amPartyHost) {
    hostConnection.send({ type: "host-start-game" } satisfies ClientMessage);
  }
});

$("readyBtn").addEventListener("click", () => {
  amReady = !amReady;
  $("readyBtn").textContent = amReady ? "Batal siap" : "Aku siap";
  $("waitingText").textContent = amReady
    ? "Mantap, kamu udah siap. Tunggu monitor pencet mulai yaa."
    : "Tunggu monitor pencet mulai yaa.";
  if (hostConnection?.open) {
    hostConnection.send({ type: "ready", ready: amReady } satisfies ClientMessage);
  }
});

$("leaveBtn").addEventListener("click", () => goHome());

renderCatalog();
renderHostGameList();

const savedName = localStorage.getItem("roomQrName") || "";
if (savedName) {
  $<HTMLInputElement>("manualName").value = savedName;
  $<HTMLInputElement>("scannerName").value = savedName;
}

const roomFromQr = cleanCode(new URLSearchParams(window.location.search).get("room"));
if (roomFromQr) showPlayer(roomFromQr, savedName);

// isMonitor membedakan device layar dari HP pemain; host party adalah pemain pertama.
void isMonitor;
