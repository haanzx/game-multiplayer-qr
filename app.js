const $ = (id) => document.getElementById(id);

const COLORS = ["#ffd166", "#6ee7b7", "#93c5fd", "#f9a8d4", "#c4b5fd", "#fdba74", "#67e8f9", "#bef264"];
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

// PeerJS Cloud cuma jadi perantara awal (signaling). Setelah nyambung,
// data pemain jalan langsung HP <-> monitor lewat WebRTC.
const PEER_OPTIONS = {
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

let peer = null;
let hostConnection = null;
let roomCode = "";
let isHost = false;
let myName = "";
let amReady = false;
let joinTimer = null;
let hasJoined = false;
let wakeLock = null;
let pingTimer = null;
let scannerStream = null;
let scannerFrame = null;
let scannerDetector = null;
let lastScanAt = 0;

// Monitor menyimpan koneksi pemain: peerId -> { conn, name, ready, color }
const players = new Map();

function setStatus(text) {
  $("statusPill").textContent = text;
}

function errorLabel(error) {
  return error?.type || error?.message || "tidak diketahui";
}

async function keepMonitorAwake() {
  try {
    if ("wakeLock" in navigator && !wakeLock) {
      wakeLock = await navigator.wakeLock.request("screen");
      wakeLock.addEventListener("release", () => { wakeLock = null; });
    }
  } catch {
    // Wake lock cuma bonus; room tetap jalan tanpa ini.
  }
}

function setPing(value) {
  $("pingPill").textContent = Number.isFinite(value) ? `Ping ${Math.round(value)} ms` : "Ping -- ms";
}

function show(viewId) {
  for (const id of ["homeView", "scannerView", "hostView", "playerView"]) {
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
  return [...players.values()].map(({ name, ready, color, ping }) => ({ name, ready, color, ping }));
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

    const meta = document.createElement("span");
    meta.className = "meta";
    const ping = document.createElement("span");
    ping.textContent = Number.isFinite(player.ping) ? `${Math.round(player.ping)} ms` : "-- ms";
    const ready = document.createElement("span");
    ready.className = `ready${player.ready ? " on" : ""}`;
    ready.textContent = player.ready ? "● Siap" : "○ Belum";
    meta.append(ping, ready);

    item.append(avatar, name, meta);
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
  const pings = data.map((p) => p.ping).filter(Number.isFinite);
  setPing(pings.length ? pings.reduce((a, b) => a + b, 0) / pings.length : null);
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
  if (pingTimer) clearInterval(pingTimer);
  pingTimer = null;
  setPing(null);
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

  if (typeof Peer === "undefined") {
    $("hostMessage").textContent = "Library koneksi gagal dimuat. Cek internet/content blocker, lalu refresh.";
    setStatus("Library gagal dimuat");
    return;
  }

  keepMonitorAwake();
  peer = new Peer(peerIdForRoom(roomCode), PEER_OPTIONS);

  peer.on("disconnected", () => {
    setStatus("Nyambung ulang…");
    if (peer && !peer.destroyed) peer.reconnect();
  });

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
      players.set(conn.peer, { conn, name: "Pemain", ready: false, color, ping: null });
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
      if (message.type === "ping") {
        conn.send({ type: "pong", t: message.t });
        return;
      }
      if (message.type === "ping-report") {
        player.ping = Number.isFinite(message.ping) ? message.ping : null;
      }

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
    $("hostMessage").textContent = `Koneksi room bermasalah (${errorLabel(error)}). Coba pencet Room baru.`;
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

function startPing() {
  if (pingTimer) clearInterval(pingTimer);
  const sendPing = () => {
    if (hostConnection?.open) hostConnection.send({ type: "ping", t: performance.now() });
  };
  sendPing();
  pingTimer = setInterval(sendPing, 2000);
}

function joinRoom(code, name, attempt = 0) {
  destroyPeer();
  roomCode = cleanCode(code);
  myName = cleanName(name);
  amReady = false;
  hasJoined = false;
  showPlayer(roomCode, myName);
  $("joinBtn").disabled = true;
  $("joinBtn").textContent = attempt ? `Nyoba lagi (${attempt + 1}/3)…` : "Nyambung ke monitor…";
  setStatus("Nyambung…");

  if (typeof Peer === "undefined") {
    $("playerMessage").textContent = "Library koneksi gagal dimuat. Cek internet/content blocker, lalu refresh.";
    $("joinBtn").disabled = false;
    $("joinBtn").textContent = "Coba masuk lagi";
    setStatus("Library gagal dimuat");
    return;
  }

  peer = new Peer(undefined, PEER_OPTIONS);

  peer.on("disconnected", () => {
    if (!hasJoined && peer && !peer.destroyed) peer.reconnect();
  });

  peer.on("open", () => {
    hostConnection = peer.connect(peerIdForRoom(roomCode), { reliable: true });

    joinTimer = setTimeout(() => {
      if (hasJoined) return;
      if (attempt < 2) {
        $("playerMessage").textContent = "Monitor belum jawab, nyoba nyambung lagi…";
        joinRoom(roomCode, myName, attempt + 1);
        return;
      }
      $("playerMessage").textContent = "Monitor belum ketemu (timeout). Pastikan layar monitor masih membuka room ini dan nggak terkunci, lalu coba lagi.";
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
        if (hostConnection?.open) hostConnection.send({ type: "ping-report", ping });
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

    hostConnection.on("error", (error) => {
      if (!hasJoined) {
        $("playerMessage").textContent = `Koneksi ke monitor gagal (${errorLabel(error)}).`;
      }
    });

    hostConnection.on("close", () => {
      if (hasJoined) {
        $("playerMessage").textContent = "Koneksi ke monitor putus. Scan QR lagi buat masuk ulang.";
        setStatus("Terputus");
      }
    });
  });

  peer.on("error", (error) => {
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
    $("joinBtn").disabled = false;
    $("joinBtn").textContent = "Coba masuk lagi";
    setStatus("Belum tersambung");
  });
}

function roomCodeFromQr(text) {
  try {
    const url = new URL(text);
    const code = cleanCode(url.searchParams.get("room"));
    if (code.length === 6) return code;
  } catch {
    // Bukan URL, coba baca sebagai kode room langsung.
  }
  const code = cleanCode(text);
  return code.length === 6 ? code : "";
}

function stopScanner() {
  if (scannerFrame) cancelAnimationFrame(scannerFrame);
  scannerFrame = null;
  if (scannerStream) scannerStream.getTracks().forEach((track) => track.stop());
  scannerStream = null;
  $("scannerVideo").srcObject = null;
}

async function scanLoop() {
  const video = $("scannerVideo");
  if (!scannerStream) return;

  if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && performance.now() - lastScanAt > 120) {
    lastScanAt = performance.now();
    let text = "";

    try {
      if (scannerDetector) {
        const codes = await scannerDetector.detect(video);
        text = codes[0]?.rawValue || "";
      } else if (typeof jsQR !== "undefined" && video.videoWidth) {
        const canvas = scanLoop.canvas || (scanLoop.canvas = document.createElement("canvas"));
        const scale = Math.min(1, 720 / video.videoWidth);
        canvas.width = Math.round(video.videoWidth * scale);
        canvas.height = Math.round(video.videoHeight * scale);
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
        text = jsQR(image.data, image.width, image.height)?.data || "";
      }
    } catch {
      // Frame ini gagal dibaca, lanjut frame berikutnya.
    }

    const code = text ? roomCodeFromQr(text) : "";
    if (code) {
      const name = cleanName($("scannerName").value || localStorage.getItem("roomQrName") || "");
      stopScanner();
      if ($("scannerName").value.trim()) {
        localStorage.setItem("roomQrName", name);
        joinRoom(code, name);
      } else {
        showPlayer(code);
      }
      return;
    }
  }

  scannerFrame = requestAnimationFrame(scanLoop);
}

async function startScanner() {
  show("scannerView");
  $("scannerName").value = localStorage.getItem("roomQrName") || $("scannerName").value;
  $("scannerMessage").textContent = "Arahkan kamera ke QR di layar monitor.";

  if (!navigator.mediaDevices?.getUserMedia) {
    $("scannerMessage").textContent = "Browser ini nggak ngasih akses kamera ke web. Pakai Chrome, atau masuk pakai kode room.";
    return;
  }

  try {
    scannerDetector = "BarcodeDetector" in window
      ? new BarcodeDetector({ formats: ["qr_code"] })
      : null;
  } catch {
    scannerDetector = null;
  }

  try {
    scannerStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" } },
      audio: false,
    });
    const video = $("scannerVideo");
    video.srcObject = scannerStream;
    await video.play();
    lastScanAt = 0;
    scannerFrame = requestAnimationFrame(scanLoop);
  } catch (error) {
    $("scannerMessage").textContent = `Kamera nggak bisa dibuka (${errorLabel(error)}). Izinkan kamera di Chrome, atau masuk pakai kode room.`;
  }
}

$("scanBtn").addEventListener("click", startScanner);
$("closeScannerBtn").addEventListener("click", () => {
  stopScanner();
  show("homeView");
});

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
  localStorage.setItem("roomQrName", cleanName($("manualName").value));
  joinRoom($("manualCode").value, $("manualName").value);
});

$("joinForm").addEventListener("submit", (event) => {
  event.preventDefault();
  localStorage.setItem("roomQrName", cleanName($("playerName").value));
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
  stopScanner();
  destroyPeer();
  const url = new URL(window.location.href);
  url.searchParams.delete("room");
  history.replaceState(null, "", url);
  show("homeView");
  setStatus("Siap");
});

const savedName = localStorage.getItem("roomQrName") || "";
if (savedName) {
  $("manualName").value = savedName;
  $("scannerName").value = savedName;
}

const roomFromQr = cleanCode(new URLSearchParams(window.location.search).get("room"));
if (roomFromQr) showPlayer(roomFromQr, savedName);
