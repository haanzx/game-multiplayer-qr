const $ = (id) => document.getElementById(id);

const COLORS = ["#ffd166", "#6ee7b7", "#93c5fd", "#f9a8d4", "#c4b5fd", "#fdba74", "#67e8f9", "#bef264"];
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

let peer = null;
let hostConnection = null;
let roomCode = "";
let isHost = false;
let myName = "";
let amReady = false;
let joinTimer = null;

// Monitor menyimpan koneksi pemain: peerId -> { conn, name, ready, color }
const players = new Map();

function setStatus(text) {
  $("statusPill").textContent = text;
}

function show(viewId) {
  for (const id of ["homeView", "hostView", "playerView"]) {
    $(id).classList.toggle("hidden", id !== viewId);
  }
}

function randomCode(length = 6) {
  let code = "";
  const values = new Uint32Array(length);
  crypto.getRandomValues(values);
  for (const value of values) code += CODE_CHARS[value % CODE_CHARS.length];
  return code;
}

function peerIdForRoom(code) {
  return `roy-qr-room-${code.toLowerCase()}`;
}

function cleanCode(value) {
  return String(value || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
}

function cleanName(value) {
  return String(value || "").trim().replace(/\s+/g, " ").slice(0, 20) || "Pemain";
}

function joinUrlFor(code) {
  const url = new URL(window.location.href);
  url.search = "";
  url.hash = "";
  url.searchParams.set("room", code);
  return url.toString();
}

function roster() {
  return [...players.values()].map(({ name, ready, color }) => ({ name, ready, color }));
}

function renderPlayers(listEl, data) {
  listEl.replaceChildren();
  for (const player of data) {
    const item = document.createElement("li");
    const avatar = document.createElement("span");
    avatar.className = "avatar";
    avatar.style.background = player.color;
    avatar.textContent = player.name.slice(0, 1).toUpperCase();

    const name = document.createElement("span");
    name.textContent = player.name;

    const ready = document.createElement("span");
    ready.className = `ready${player.ready ? " on" : ""}`;
    ready.textContent = player.ready ? "● Siap" : "○ Belum siap";

    item.append(avatar, name, ready);
    listEl.append(item);
  }
}

function renderHost() {
  const data = roster();
  renderPlayers($("hostPlayers"), data);
  $("playerCount").textContent = String(data.length);
  $("readyCount").textContent = `${data.filter((p) => p.ready).length} siap`;
  $("emptyPlayers").classList.toggle("hidden", data.length > 0);
  $("startBtn").disabled = data.length === 0;
}

function broadcast(message) {
  for (const player of players.values()) {
    if (player.conn.open) player.conn.send(message);
  }
}

function broadcastRoster() {
  broadcast({ type: "roster", players: roster() });
}

function destroyPeer() {
  if (joinTimer) clearTimeout(joinTimer);
  joinTimer = null;
  if (hostConnection) hostConnection.close();
  hostConnection = null;
  for (const player of players.values()) player.conn.close();
  players.clear();
  if (peer) peer.destroy();
  peer = null;
}

function startHost() {
  destroyPeer();
  isHost = true;
  roomCode = randomCode();
  show("hostView");
  $("hostStarted").classList.add("hidden");
  $("roomCode").textContent = roomCode;
  $("joinUrl").textContent = "Menyiapkan QR…";
  $("qrBox").replaceChildren();
  $("hostMessage").textContent = "";
  setStatus("Membuat room…");
  renderHost();

  peer = new Peer(peerIdForRoom(roomCode), { debug: 1 });

  peer.on("open", () => {
    const url = joinUrlFor(roomCode);
    $("joinUrl").textContent = url;
    $("qrBox").replaceChildren();
    new QRCode($("qrBox"), {
      text: url,
      width: 320,
      height: 320,
      correctLevel: QRCode.CorrectLevel.M,
    });
    setStatus(`Room ${roomCode} aktif`);
  });

  peer.on("connection", (conn) => {
    conn.on("open", () => {
      const color = COLORS[players.size % COLORS.length];
      players.set(conn.peer, { conn, name: "Pemain", ready: false, color });
      renderHost();
    });

    conn.on("data", (message) => {
      const player = players.get(conn.peer);
      if (!player || !message || typeof message !== "object") return;

      if (message.type === "join") {
        player.name = cleanName(message.name);
        conn.send({ type: "welcome", roomCode, color: player.color, players: roster() });
      }
      if (message.type === "ready") player.ready = Boolean(message.ready);

      renderHost();
      broadcastRoster();
    });

    const remove = () => {
      if (players.delete(conn.peer)) {
        renderHost();
        broadcastRoster();
      }
    };
    conn.on("close", remove);
    conn.on("error", remove);
  });

  peer.on("error", (error) => {
    if (error.type === "unavailable-id") {
      startHost(); // Kode bentrok, bikin kode lain otomatis.
      return;
    }
    $("hostMessage").textContent = "Koneksi room bermasalah. Coba pencet Room baru.";
    setStatus("Room bermasalah");
  });
}

function showPlayer(code, presetName = "") {
  roomCode = cleanCode(code);
  isHost = false;
  show("playerView");
  $("playerRoomCode").textContent = roomCode;
  $("joinForm").classList.remove("hidden");
  $("waitingRoom").classList.add("hidden");
  $("playerStarted").classList.add("hidden");
  $("playerMessage").textContent = "";
  if (presetName) $("playerName").value = presetName;
  setStatus(`Room ${roomCode}`);
  setTimeout(() => $("playerName").focus(), 50);
}

function joinRoom(code, name) {
  destroyPeer();
  roomCode = cleanCode(code);
  myName = cleanName(name);
  amReady = false;
  showPlayer(roomCode, myName);
  $("joinBtn").disabled = true;
  $("joinBtn").textContent = "Nyambung ke monitor…";
  setStatus("Nyambung…");

  peer = new Peer(undefined, { debug: 1 });

  peer.on("open", () => {
    hostConnection = peer.connect(peerIdForRoom(roomCode), { reliable: true });

    joinTimer = setTimeout(() => {
      $("playerMessage").textContent = "Monitor belum ketemu. Pastikan layar monitor masih membuka room ini, lalu coba lagi.";
      $("joinBtn").disabled = false;
      $("joinBtn").textContent = "Coba masuk lagi";
      setStatus("Belum tersambung");
    }, 9000);

    hostConnection.on("open", () => {
      hostConnection.send({ type: "join", name: myName });
    });

    hostConnection.on("data", (message) => {
      if (!message || typeof message !== "object") return;

      if (message.type === "welcome") {
        if (joinTimer) clearTimeout(joinTimer);
        $("joinForm").classList.add("hidden");
        $("waitingRoom").classList.remove("hidden");
        $("myAvatar").textContent = myName.slice(0, 1).toUpperCase();
        $("myAvatar").style.background = message.color || COLORS[0];
        $("waitingTitle").textContent = `Halo, ${myName}!`;
        $("playerMessage").textContent = "";
        setStatus("Udah masuk room");
      }

      if (message.type === "roster" || message.type === "welcome") {
        renderPlayers($("playerPlayers"), message.players || []);
      }

      if (message.type === "start") {
        $("waitingRoom").classList.add("hidden");
        $("playerStarted").classList.remove("hidden");
        setStatus("Game dimulai");
      }

      if (message.type === "back-to-lobby") {
        $("playerStarted").classList.add("hidden");
        $("waitingRoom").classList.remove("hidden");
        setStatus("Udah masuk room");
      }
    });

    hostConnection.on("close", () => {
      $("playerMessage").textContent = "Koneksi ke monitor putus. Scan QR lagi buat masuk ulang.";
      setStatus("Terputus");
    });
  });

  peer.on("error", (error) => {
    if (joinTimer) clearTimeout(joinTimer);
    $("playerMessage").textContent = error.type === "peer-unavailable"
      ? "Room nggak ketemu. Cek kode room dan pastikan monitor masih membuka room-nya."
      : "Koneksi bermasalah. Coba masuk lagi.";
    $("joinBtn").disabled = false;
    $("joinBtn").textContent = "Coba masuk lagi";
    setStatus("Belum tersambung");
  });
}

$("hostBtn").addEventListener("click", startHost);
$("newRoomBtn").addEventListener("click", startHost);

$("copyLinkBtn").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(joinUrlFor(roomCode));
    $("copyLinkBtn").textContent = "Link tersalin ✓";
    setTimeout(() => { $("copyLinkBtn").textContent = "Salin link masuk"; }, 1800);
  } catch {
    $("hostMessage").textContent = "Link nggak bisa disalin otomatis, salin dari teks di bawah QR yaa.";
  }
});

$("startBtn").addEventListener("click", () => {
  broadcast({ type: "start" });
  $("hostStarted").classList.remove("hidden");
  setStatus("Game dimulai");
  $("hostStarted").scrollIntoView({ behavior: "smooth", block: "center" });
});

$("backToLobbyBtn").addEventListener("click", () => {
  broadcast({ type: "back-to-lobby" });
  $("hostStarted").classList.add("hidden");
  setStatus(`Room ${roomCode} aktif`);
});

$("manualJoinForm").addEventListener("submit", (event) => {
  event.preventDefault();
  joinRoom($("manualCode").value, $("manualName").value);
});

$("joinForm").addEventListener("submit", (event) => {
  event.preventDefault();
  joinRoom(roomCode, $("playerName").value);
});

$("readyBtn").addEventListener("click", () => {
  amReady = !amReady;
  $("readyBtn").textContent = amReady ? "Batal siap" : "Aku siap";
  $("waitingText").textContent = amReady
    ? "Mantap, kamu udah siap. Tunggu monitor pencet mulai yaa."
    : "Tunggu monitor pencet mulai yaa.";
  if (hostConnection?.open) hostConnection.send({ type: "ready", ready: amReady });
});

$("leaveBtn").addEventListener("click", () => {
  destroyPeer();
  const url = new URL(window.location.href);
  url.searchParams.delete("room");
  history.replaceState(null, "", url);
  show("homeView");
  setStatus("Siap");
});

const roomFromQr = cleanCode(new URLSearchParams(window.location.search).get("room"));
if (roomFromQr) showPlayer(roomFromQr);
