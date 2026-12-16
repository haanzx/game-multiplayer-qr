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
  stopGame();
  destroyPeer();
  isHost = true;
  roomCode = randomCode();
  show("hostView");
  $("hostGame").classList.add("hidden");
  document.querySelector(".host-grid").classList.remove("hidden");
  $("roomCode").textContent = roomCode;
  const url = joinUrlFor(roomCode);
  $("joinUrl").textContent = url;
  $("qrBox").replaceChildren();
  if (typeof QRCode !== "undefined") {
    new QRCode($("qrBox"), {
      text: url,
      width: 320,
      height: 320,
      correctLevel: QRCode.CorrectLevel.M,
    });
  }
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
        if (game) {
          conn.send({ type: "start" });
          setTimeout(sendGameStatuses, 50);
        }
      }
      if (message.type === "ready") player.ready = Boolean(message.ready);
      if (message.type === "ping") {
        conn.send({ type: "pong", t: message.t });
        return;
      }
      if (message.type === "ping-report") {
        player.ping = Number.isFinite(message.ping) ? message.ping : null;
      }
      if (message.type === "input" && game) {
        const char = game.chars.find((c) => c.peerId === conn.peer && !c.isBot);
        if (char?.alive) {
          char.input = {
            x: Math.max(-1, Math.min(1, Number(message.x) || 0)),
            y: Math.max(-1, Math.min(1, Number(message.y) || 0)),
          };
        }
        return;
      }

      renderHost();
      broadcastRoster();
    });

    const remove = () => {
      if (game) {
        const char = game.chars.find((c) => c.peerId === conn.peer);
        if (char) {
          char.isBot = true;
          char.peerId = null;
          char.input = { x: 0, y: 0 };
          renderGamePlayers();
        }
      }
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
        $("controllerStatus").textContent = "Gerakin karaktermu pakai joystick.";
        $("controllerStatus").classList.remove("danger");
        setStatus("Game dimulai");
      }

      if (message.type === "game-status") {
        $("waitingRoom").classList.add("hidden");
        $("playerStarted").classList.remove("hidden");
        const status = $("controllerStatus");
        status.classList.toggle("danger", Boolean(message.holder));
        if (message.state === "finished") {
          status.textContent = message.winnerName === myName
            ? "🏆 Kamu menang!"
            : `🏆 ${message.winnerName || "Pemain lain"} menang. Tunggu monitor main lagi.`;
        } else if (message.spectator) {
          status.textContent = "Kamu nonton dulu, ikut di ronde berikutnya yaa.";
        } else if (!message.alive) {
          status.textContent = "💀 Kamu mati. Nonton siapa yang menang yaa.";
        } else if (message.holder) {
          status.textContent = `💣 KAMU MEGANG BOM! ${message.bombSeconds} detik, sentuh pemain lain!`;
        } else {
          status.textContent = `Hidup • ${message.aliveCount} pemain tersisa • bom ${message.bombSeconds} detik. Jauhi pemegang bom!`;
        }
        $("joystick").style.opacity = message.alive && !message.spectator ? "1" : ".35";
      }

      if (message.type === "back-to-lobby") {
        $("playerStarted").classList.add("hidden");
        $("waitingRoom").classList.remove("hidden");
        controllerInput.x = 0;
        controllerInput.y = 0;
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

// ---------- Game Lempar Bom (monitor jadi host/authoritative) ----------
const ARENA = { width: 1000, height: 600, radius: 26 };
const OBSTACLES = [
  { x: 150, y: 128, w: 150, h: 34 },
  { x: 700, y: 128, w: 150, h: 34 },
  { x: 150, y: 438, w: 150, h: 34 },
  { x: 700, y: 438, w: 150, h: 34 },
  { x: 440, y: 270, w: 120, h: 60 },
];
const BOT_NAMES = ["Bimo", "Sinta", "Dodi", "Rara", "Joko", "Tania", "Fajar"];
let game = null;
let audioCtx = null;

function beep(freq = 660, duration = .08, type = "sine", gain = .04) {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const osc = audioCtx.createOscillator();
    const amp = audioCtx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    amp.gain.setValueAtTime(gain, audioCtx.currentTime);
    amp.gain.exponentialRampToValueAtTime(.0001, audioCtx.currentTime + duration);
    osc.connect(amp).connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + duration);
  } catch { /* suara cuma bonus */ }
}

function aliveChars() {
  return game ? game.chars.filter((c) => c.alive) : [];
}

function makeCharacters() {
  const spawns = [
    [110, 100], [500, 82], [890, 100], [890, 300],
    [890, 500], [500, 518], [110, 500], [110, 300],
  ];
  const real = [...players.entries()].slice(0, 8).map(([peerId, p]) => ({
    peerId, name: p.name, color: p.color, isBot: false,
  }));
  const chars = [...real];
  let botIndex = 0;
  while (chars.length < 8) {
    chars.push({
      peerId: null,
      name: BOT_NAMES[botIndex % BOT_NAMES.length],
      color: COLORS[chars.length % COLORS.length],
      isBot: true,
    });
    botIndex += 1;
  }
  return chars.map((c, i) => ({
    ...c,
    id: i,
    x: spawns[i][0], y: spawns[i][1],
    vx: 0, vy: 0,
    input: { x: 0, y: 0 },
    alive: true,
    wanderTarget: null,
    wanderUntil: 0,
  }));
}

function assignBomb(now = performance.now()) {
  const alive = aliveChars();
  if (!alive.length) return;
  const holder = alive[Math.floor(Math.random() * alive.length)];
  game.bombHolderId = holder.id;
  game.bombDuration = 12000 + Math.random() * 8000;
  game.bombEndsAt = now + game.bombDuration;
  game.passCooldownUntil = now + 900;
  game.lastTickSecond = null;
  $("gameBanner").textContent = `💣 ${holder.name} megang bom! Oper ke pemain lain!`;
  sendGameStatuses();
  renderGamePlayers();
}

function startGame() {
  if (!players.size) return;
  if (game?.raf) cancelAnimationFrame(game.raf);
  game = {
    state: "playing",
    chars: makeCharacters(),
    bombHolderId: null,
    bombEndsAt: 0,
    bombDuration: 1,
    passCooldownUntil: 0,
    explodeUntil: 0,
    winnerId: null,
    particles: [],
    raf: null,
    lastFrame: performance.now(),
    lastStatusAt: 0,
    lastTickSecond: null,
  };
  document.querySelector(".host-grid").classList.add("hidden");
  $("hostGame").classList.remove("hidden");
  broadcast({ type: "start" });
  assignBomb();
  setStatus("Game jalan");
  beep(880, .12, "triangle", .05);
  game.raf = requestAnimationFrame(gameLoop);
}

function stopGame() {
  if (game?.raf) cancelAnimationFrame(game.raf);
  game = null;
  $("hostGame").classList.add("hidden");
  document.querySelector(".host-grid").classList.remove("hidden");
}

function sendGameStatuses() {
  if (!game) return;
  const bombSeconds = Math.max(0, Math.ceil((game.bombEndsAt - performance.now()) / 1000));
  const winner = game.chars.find((c) => c.id === game.winnerId);
  for (const [peerId, player] of players.entries()) {
    if (!player.conn.open) continue;
    const char = game.chars.find((c) => c.peerId === peerId);
    player.conn.send({
      type: "game-status",
      state: game.state,
      spectator: !char,
      alive: Boolean(char?.alive),
      holder: Boolean(char && char.id === game.bombHolderId && char.alive),
      bombSeconds,
      aliveCount: aliveChars().length,
      winnerName: winner?.name || "",
    });
  }
}

function renderGamePlayers() {
  if (!game) return;
  const list = $("gamePlayers");
  list.replaceChildren();
  for (const char of game.chars) {
    const item = document.createElement("li");
    if (!char.alive) item.className = "dead";
    if (char.alive && char.id === game.bombHolderId) item.classList.add("holder");
    const avatar = document.createElement("span");
    avatar.className = "avatar";
    avatar.style.background = char.color;
    avatar.textContent = char.name.slice(0, 1).toUpperCase();
    const name = document.createElement("span");
    name.textContent = char.isBot ? `${char.name} 🤖` : char.name;
    const meta = document.createElement("span");
    meta.className = "meta";
    meta.textContent = !char.alive ? "💀 mati" : char.id === game.bombHolderId ? "💣 bom" : "hidup";
    item.append(avatar, name, meta);
    list.append(item);
  }
}

function botInput(char, now) {
  const holder = game.chars.find((c) => c.id === game.bombHolderId);
  const others = aliveChars().filter((c) => c.id !== char.id);
  let tx = char.x, ty = char.y;

  if (char.id === game.bombHolderId && others.length) {
    const nearest = others.sort((a, b) =>
      ((a.x - char.x) ** 2 + (a.y - char.y) ** 2) - ((b.x - char.x) ** 2 + (b.y - char.y) ** 2))[0];
    tx = nearest.x; ty = nearest.y;
  } else if (holder?.alive) {
    const dx = char.x - holder.x, dy = char.y - holder.y;
    const dist = Math.hypot(dx, dy) || 1;
    if (dist < 300) {
      tx = char.x + (dx / dist) * 320;
      ty = char.y + (dy / dist) * 320;
    } else {
      if (!char.wanderTarget || now > char.wanderUntil) {
        char.wanderTarget = { x: 80 + Math.random() * 840, y: 70 + Math.random() * 460 };
        char.wanderUntil = now + 1400 + Math.random() * 1600;
      }
      tx = char.wanderTarget.x; ty = char.wanderTarget.y;
    }
  }

  const dx = tx - char.x, dy = ty - char.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 8) return { x: 0, y: 0 };
  return { x: dx / dist, y: dy / dist };
}

function hitsObstacle(x, y) {
  return OBSTACLES.some((o) => {
    const cx = Math.max(o.x, Math.min(x, o.x + o.w));
    const cy = Math.max(o.y, Math.min(y, o.y + o.h));
    return (x - cx) ** 2 + (y - cy) ** 2 < ARENA.radius ** 2;
  });
}

function explodeBomb(now) {
  const holder = game.chars.find((c) => c.id === game.bombHolderId);
  if (!holder) return;
  holder.alive = false;
  holder.input = { x: 0, y: 0 };
  game.state = "exploded";
  game.explodeUntil = now + 1900;
  for (let i = 0; i < 70; i += 1) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 70 + Math.random() * 330;
    game.particles.push({
      x: holder.x, y: holder.y,
      vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
      life: .7 + Math.random() * .7, maxLife: 1.4,
      color: ["#ffd166", "#ff8fa3", "#ffffff", holder.color][i % 4],
    });
  }
  $("gameBanner").textContent = `💥 BOOM! ${holder.name} mati.`;
  beep(90, .55, "sawtooth", .09);
  sendGameStatuses();
  renderGamePlayers();
}

function finishGame() {
  const winner = aliveChars()[0];
  game.state = "finished";
  game.winnerId = winner?.id ?? null;
  game.bombHolderId = null;
  $("gameBanner").textContent = winner ? `🏆 ${winner.name} menang!` : "Game selesai.";
  $("bombTimer").textContent = "Selesai";
  beep(1046, .25, "triangle", .06);
  sendGameStatuses();
  renderGamePlayers();
}

function updateGame(dt, now) {
  if (game.state === "exploded" && now >= game.explodeUntil) {
    if (aliveChars().length <= 1) finishGame();
    else {
      game.state = "playing";
      assignBomb(now);
    }
  }
  if (game.state !== "playing" && game.state !== "exploded") return;

  for (const char of aliveChars()) {
    const input = char.isBot ? botInput(char, now) : char.input;
    const len = Math.hypot(input.x, input.y);
    const nx = len > 1 ? input.x / len : input.x;
    const ny = len > 1 ? input.y / len : input.y;
    const speed = char.id === game.bombHolderId ? 242 : 218;
    char.vx = nx * speed;
    char.vy = ny * speed;

    const nextX = Math.max(ARENA.radius, Math.min(ARENA.width - ARENA.radius, char.x + char.vx * dt));
    if (!hitsObstacle(nextX, char.y)) char.x = nextX;
    const nextY = Math.max(ARENA.radius, Math.min(ARENA.height - ARENA.radius, char.y + char.vy * dt));
    if (!hitsObstacle(char.x, nextY)) char.y = nextY;
  }

  // Pisahkan karakter yang bertumpuk.
  const alive = aliveChars();
  for (let i = 0; i < alive.length; i += 1) {
    for (let j = i + 1; j < alive.length; j += 1) {
      const a = alive[i], b = alive[j];
      const dx = b.x - a.x, dy = b.y - a.y;
      const dist = Math.hypot(dx, dy);
      const min = ARENA.radius * 2;
      if (dist > 0 && dist < min) {
        const push = (min - dist) / 2;
        a.x -= (dx / dist) * push; a.y -= (dy / dist) * push;
        b.x += (dx / dist) * push; b.y += (dy / dist) * push;
      }
    }
  }

  if (game.state === "playing") {
    const holder = game.chars.find((c) => c.id === game.bombHolderId);
    const seconds = Math.max(0, Math.ceil((game.bombEndsAt - now) / 1000));
    $("bombTimer").textContent = `💣 ${seconds} dtk`;
    if (seconds <= 5 && seconds !== game.lastTickSecond) {
      game.lastTickSecond = seconds;
      beep(seconds <= 2 ? 1200 : 900, .06, "square", .025);
    }

    if (holder?.alive && now >= game.passCooldownUntil) {
      const target = alive.find((c) => c.id !== holder.id &&
        Math.hypot(c.x - holder.x, c.y - holder.y) < ARENA.radius * 2 + 4);
      if (target) {
        game.bombHolderId = target.id;
        game.passCooldownUntil = now + 950;
        $("gameBanner").textContent = `💣 Bom dioper ke ${target.name}!`;
        beep(520, .07, "triangle", .04);
        sendGameStatuses();
        renderGamePlayers();
      }
    }

    if (now >= game.bombEndsAt) explodeBomb(now);
  } else {
    $("bombTimer").textContent = "💥 BOOM";
  }

  for (const p of game.particles) {
    p.x += p.vx * dt; p.y += p.vy * dt;
    p.vx *= .96; p.vy *= .96; p.life -= dt;
  }
  game.particles = game.particles.filter((p) => p.life > 0);

  if (now - game.lastStatusAt > 500) {
    game.lastStatusAt = now;
    sendGameStatuses();
    renderGamePlayers();
  }
}

function drawGame() {
  const canvas = $("gameCanvas");
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, ARENA.width, ARENA.height);

  const bg = ctx.createLinearGradient(0, 0, ARENA.width, ARENA.height);
  bg.addColorStop(0, "#172554");
  bg.addColorStop(1, "#134e4a");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, ARENA.width, ARENA.height);

  ctx.strokeStyle = "rgba(255,255,255,.07)";
  ctx.lineWidth = 1;
  for (let x = 50; x < ARENA.width; x += 50) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, ARENA.height); ctx.stroke();
  }
  for (let y = 50; y < ARENA.height; y += 50) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(ARENA.width, y); ctx.stroke();
  }

  ctx.fillStyle = "rgba(255,255,255,.16)";
  for (const o of OBSTACLES) {
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(o.x, o.y, o.w, o.h, 12);
    else ctx.rect(o.x, o.y, o.w, o.h);
    ctx.fill();
  }

  const chars = [...game.chars].sort((a, b) => Number(a.alive) - Number(b.alive));
  for (const char of chars) {
    ctx.save();
    ctx.globalAlpha = char.alive ? 1 : .38;
    ctx.beginPath();
    ctx.ellipse(char.x, char.y + 24, 24, 8, 0, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(0,0,0,.28)";
    ctx.fill();

    ctx.beginPath();
    ctx.arc(char.x, char.y, ARENA.radius, 0, Math.PI * 2);
    ctx.fillStyle = char.color;
    ctx.fill();
    ctx.lineWidth = char.id === game.bombHolderId && char.alive ? 5 : 3;
    ctx.strokeStyle = char.id === game.bombHolderId && char.alive ? "#ff4757" : "rgba(255,255,255,.75)";
    ctx.stroke();

    const lookX = Math.max(-6, Math.min(6, char.vx / 35));
    const lookY = Math.max(-4, Math.min(4, char.vy / 45));
    ctx.fillStyle = "#151515";
    if (char.alive) {
      ctx.beginPath(); ctx.arc(char.x - 8 + lookX, char.y - 4 + lookY, 3.4, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(char.x + 8 + lookX, char.y - 4 + lookY, 3.4, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(char.x + lookX, char.y + 7 + lookY, 6, 0, Math.PI); ctx.strokeStyle = "#151515"; ctx.lineWidth = 2.5; ctx.stroke();
    } else {
      ctx.font = "900 28px system-ui";
      ctx.textAlign = "center";
      ctx.fillText("×", char.x, char.y + 9);
    }

    ctx.font = "800 17px system-ui";
    ctx.textAlign = "center";
    ctx.lineWidth = 4;
    ctx.strokeStyle = "rgba(0,0,0,.55)";
    const label = char.isBot ? `${char.name} 🤖` : char.name;
    ctx.strokeText(label, char.x, char.y - 38);
    ctx.fillStyle = "#fff";
    ctx.fillText(label, char.x, char.y - 38);

    if (char.alive && char.id === game.bombHolderId) {
      const remain = Math.max(0, (game.bombEndsAt - performance.now()) / game.bombDuration);
      ctx.beginPath();
      ctx.arc(char.x, char.y, ARENA.radius + 9, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * remain);
      ctx.strokeStyle = remain < .25 ? "#ff4757" : "#ffd166";
      ctx.lineWidth = 5;
      ctx.stroke();
      ctx.font = "34px system-ui";
      ctx.fillText("💣", char.x + 30, char.y - 24);
    }
    ctx.restore();
  }

  for (const p of game.particles) {
    ctx.save();
    ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
    ctx.beginPath();
    ctx.arc(p.x, p.y, 4 + Math.random() * 5, 0, Math.PI * 2);
    ctx.fillStyle = p.color;
    ctx.fill();
    ctx.restore();
  }

  if (game.state === "finished") {
    const winner = game.chars.find((c) => c.id === game.winnerId);
    ctx.fillStyle = "rgba(0,0,0,.45)";
    ctx.fillRect(0, 0, ARENA.width, ARENA.height);
    ctx.fillStyle = "#fff";
    ctx.font = "950 64px system-ui";
    ctx.textAlign = "center";
    ctx.fillText(winner ? `🏆 ${winner.name} menang!` : "Selesai", ARENA.width / 2, ARENA.height / 2);
  }
}

function gameLoop(now) {
  if (!game) return;
  const dt = Math.min(.033, Math.max(0, (now - game.lastFrame) / 1000));
  game.lastFrame = now;
  updateGame(dt, now);
  drawGame();
  game.raf = requestAnimationFrame(gameLoop);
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

$("startBtn").addEventListener("click", startGame);
$("restartGameBtn").addEventListener("click", startGame);

$("backToLobbyBtn").addEventListener("click", () => {
  stopGame();
  broadcast({ type: "back-to-lobby" });
  setStatus(`Room ${roomCode} aktif`);
  renderHost();
});

// ---------- Controller joystick di HP pemain ----------
const controllerInput = { x: 0, y: 0 };
let lastInputSentAt = 0;
function sendControllerInput(force = false) {
  const now = performance.now();
  if (!force && now - lastInputSentAt < 45) return;
  lastInputSentAt = now;
  if (hostConnection?.open && hasJoined) {
    hostConnection.send({ type: "input", x: controllerInput.x, y: controllerInput.y });
  }
}

function setJoystick(dx, dy) {
  const knob = $("joystickKnob");
  const max = $("joystick").clientWidth * .31;
  knob.style.transform = `translate(calc(-50% + ${dx * max}px), calc(-50% + ${dy * max}px))`;
  controllerInput.x = dx;
  controllerInput.y = dy;
  sendControllerInput();
}

let joystickPointerId = null;
const joystick = $("joystick");
function joystickMove(event) {
  const rect = joystick.getBoundingClientRect();
  let dx = (event.clientX - (rect.left + rect.width / 2)) / (rect.width / 2);
  let dy = (event.clientY - (rect.top + rect.height / 2)) / (rect.height / 2);
  const len = Math.hypot(dx, dy);
  if (len > 1) { dx /= len; dy /= len; }
  if (Math.hypot(dx, dy) < .12) { dx = 0; dy = 0; }
  setJoystick(dx, dy);
}
joystick.addEventListener("pointerdown", (event) => {
  joystickPointerId = event.pointerId;
  joystick.setPointerCapture(event.pointerId);
  joystickMove(event);
});
joystick.addEventListener("pointermove", (event) => {
  if (event.pointerId === joystickPointerId) joystickMove(event);
});
for (const type of ["pointerup", "pointercancel"]) {
  joystick.addEventListener(type, (event) => {
    if (event.pointerId !== joystickPointerId) return;
    joystickPointerId = null;
    setJoystick(0, 0);
    sendControllerInput(true);
  });
}

const pressedKeys = new Set();
function keyboardInput() {
  if ($("playerStarted").classList.contains("hidden")) return;
  let x = 0, y = 0;
  if (pressedKeys.has("a") || pressedKeys.has("arrowleft")) x -= 1;
  if (pressedKeys.has("d") || pressedKeys.has("arrowright")) x += 1;
  if (pressedKeys.has("w") || pressedKeys.has("arrowup")) y -= 1;
  if (pressedKeys.has("s") || pressedKeys.has("arrowdown")) y += 1;
  const len = Math.hypot(x, y) || 1;
  setJoystick(x / len, y / len);
  sendControllerInput(true);
}
window.addEventListener("keydown", (event) => {
  const key = event.key.toLowerCase();
  if (!["w", "a", "s", "d", "arrowup", "arrowleft", "arrowdown", "arrowright"].includes(key)) return;
  if (document.activeElement?.tagName === "INPUT") return;
  pressedKeys.add(key);
  keyboardInput();
});
window.addEventListener("keyup", (event) => {
  pressedKeys.delete(event.key.toLowerCase());
  keyboardInput();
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
