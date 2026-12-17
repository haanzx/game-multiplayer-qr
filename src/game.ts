import { $, COLORS } from "./utils";
import type {
  Character,
  GamePhase,
  HostMessage,
  InputVector,
  Particle,
  PlayerConnection,
} from "./types";

interface BombGameDeps {
  getPlayers: () => Map<string, PlayerConnection>;
  broadcast: (message: HostMessage) => void;
  setStatus: (text: string) => void;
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

export class BombGame {
  private active = false;
  private state: GamePhase = "playing";
  private chars: Character[] = [];
  private bombHolderId: number | null = null;
  private bombEndsAt = 0;
  private bombDuration = 1;
  private passCooldownUntil = 0;
  private explodeUntil = 0;
  private winnerId: number | null = null;
  private particles: Particle[] = [];
  private raf: number | null = null;
  private lastFrame = 0;
  private lastStatusAt = 0;
  private lastTickSecond: number | null = null;
  private audioCtx: AudioContext | null = null;

  constructor(private deps: BombGameDeps) {}

  get isActive(): boolean {
    return this.active;
  }

  handleInput(peerId: string, input: InputVector): void {
    if (!this.active) return;
    const char = this.chars.find((c) => c.peerId === peerId && !c.isBot);
    if (char?.alive) {
      char.input = {
        x: Math.max(-1, Math.min(1, Number(input.x) || 0)),
        y: Math.max(-1, Math.min(1, Number(input.y) || 0)),
      };
    }
  }

  handleDisconnect(peerId: string): void {
    if (!this.active) return;
    const char = this.chars.find((c) => c.peerId === peerId);
    if (!char) return;
    char.isBot = true;
    char.peerId = null;
    char.input = { x: 0, y: 0 };
    this.renderPlayers();
  }

  notifyPlayerJoined(conn: PlayerConnection["conn"]): void {
    if (!this.active) return;
    conn.send({ type: "start" } satisfies HostMessage);
    setTimeout(() => this.sendStatuses(), 50);
  }

  private loop = (now: number): void => {
    if (!this.active) return;
    const dt = Math.min(0.033, Math.max(0, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    this.update(dt, now);
    this.draw();
    this.raf = requestAnimationFrame(this.loop);
  };

  private beep(freq = 660, duration = 0.08, type: OscillatorType = "sine", gain = 0.04): void {
    try {
      this.audioCtx = this.audioCtx || new window.AudioContext();
      const osc = this.audioCtx.createOscillator();
      const amp = this.audioCtx.createGain();
      osc.type = type;
      osc.frequency.value = freq;
      amp.gain.setValueAtTime(gain, this.audioCtx.currentTime);
      amp.gain.exponentialRampToValueAtTime(.0001, this.audioCtx.currentTime + duration);
      osc.connect(amp).connect(this.audioCtx.destination);
      osc.start();
      osc.stop(this.audioCtx.currentTime + duration);
    } catch { /* suara cuma bonus */ }
  }

  private aliveChars(): Character[] {
    return this.chars.filter((c) => c.alive);
  }

  private makeCharacters(): Character[] {
    const spawns: Array<[number, number]> = [
      [110, 100], [500, 82], [890, 100], [890, 300],
      [890, 500], [500, 518], [110, 500], [110, 300],
    ];
    const real = [...this.deps.getPlayers().entries()].slice(0, 8).map(([peerId, p]) => ({
      peerId, name: p.name, color: p.color, isBot: false,
    }));
    const chars: Array<{ peerId: string | null; name: string; color: string; isBot: boolean }> = [...real];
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

  private assignBomb(now = performance.now()): void {
    const alive = this.aliveChars();
    if (!alive.length) return;
    const holder = alive[Math.floor(Math.random() * alive.length)];
    this.bombHolderId = holder.id;
    this.bombDuration = 12000 + Math.random() * 8000;
    this.bombEndsAt = now + this.bombDuration;
    this.passCooldownUntil = now + 900;
    this.lastTickSecond = null;
    $("gameBanner").textContent = `💣 ${holder.name} megang bom! Oper ke pemain lain!`;
    this.sendStatuses();
    this.renderPlayers();
  }

  start(): void {
    if (!this.deps.getPlayers().size) return;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.active = true;
    this.state = "playing";
    this.chars = this.makeCharacters();
    this.bombHolderId = null;
    this.bombEndsAt = 0;
    this.bombDuration = 1;
    this.passCooldownUntil = 0;
    this.explodeUntil = 0;
    this.winnerId = null;
    this.particles = [];
    this.lastFrame = performance.now();
    this.lastStatusAt = 0;
    this.lastTickSecond = null;
    document.querySelector(".host-grid")?.classList.add("hidden");
    $("hostGame").classList.remove("hidden");
    this.deps.broadcast({ type: "start" });
    this.assignBomb();
    this.deps.setStatus("Game jalan");
    this.beep(880, .12, "triangle", .05);
    this.raf = requestAnimationFrame(this.loop);
  }

  stop(): void {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = null;
    this.active = false;
    $("hostGame").classList.add("hidden");
    document.querySelector(".host-grid")?.classList.remove("hidden");
  }

  sendStatuses(): void {
    if (!this.active) return;
    const bombSeconds = Math.max(0, Math.ceil((this.bombEndsAt - performance.now()) / 1000));
    const winner = this.chars.find((c) => c.id === this.winnerId);
    for (const [peerId, player] of this.deps.getPlayers().entries()) {
      if (!player.conn.open) continue;
      const char = this.chars.find((c) => c.peerId === peerId);
      player.conn.send({
        type: "game-status",
        state: this.state,
        spectator: !char,
        alive: Boolean(char?.alive),
        holder: Boolean(char && char.id === this.bombHolderId && char.alive),
        bombSeconds,
        aliveCount: this.aliveChars().length,
        winnerName: winner?.name || "",
      });
    }
  }

  private renderPlayers(): void {
    if (!this.active) return;
    const list = $("gamePlayers");
    list.replaceChildren();
    for (const char of this.chars) {
      const item = document.createElement("li");
      if (!char.alive) item.className = "dead";
      if (char.alive && char.id === this.bombHolderId) item.classList.add("holder");
      const avatar = document.createElement("span");
      avatar.className = "avatar";
      avatar.style.background = char.color;
      avatar.textContent = char.name.slice(0, 1).toUpperCase();
      const name = document.createElement("span");
      name.textContent = char.isBot ? `${char.name} 🤖` : char.name;
      const meta = document.createElement("span");
      meta.className = "meta";
      meta.textContent = !char.alive ? "💀 mati" : char.id === this.bombHolderId ? "💣 bom" : "hidup";
      item.append(avatar, name, meta);
      list.append(item);
    }
  }

  private botInput(char: Character, now: number): InputVector {
    const holder = this.chars.find((c) => c.id === this.bombHolderId);
    const others = this.aliveChars().filter((c) => c.id !== char.id);
    let tx = char.x, ty = char.y;

    if (char.id === this.bombHolderId && others.length) {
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

  private hitsObstacle(x: number, y: number): boolean {
    return OBSTACLES.some((o) => {
      const cx = Math.max(o.x, Math.min(x, o.x + o.w));
      const cy = Math.max(o.y, Math.min(y, o.y + o.h));
      return (x - cx) ** 2 + (y - cy) ** 2 < ARENA.radius ** 2;
    });
  }

  private explodeBomb(now: number): void {
    const holder = this.chars.find((c) => c.id === this.bombHolderId);
    if (!holder) return;
    holder.alive = false;
    holder.input = { x: 0, y: 0 };
    this.state = "exploded";
    this.explodeUntil = now + 1900;
    for (let i = 0; i < 70; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 70 + Math.random() * 330;
      this.particles.push({
        x: holder.x, y: holder.y,
        vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        life: .7 + Math.random() * .7, maxLife: 1.4,
        color: ["#ffd166", "#ff8fa3", "#ffffff", holder.color][i % 4],
      });
    }
    $("gameBanner").textContent = `💥 BOOM! ${holder.name} mati.`;
    this.beep(90, .55, "sawtooth", .09);
    this.sendStatuses();
    this.renderPlayers();
  }

  private finishGame(): void {
    const winner = this.aliveChars()[0];
    this.state = "finished";
    this.winnerId = winner?.id ?? null;
    this.bombHolderId = null;
    $("gameBanner").textContent = winner ? `🏆 ${winner.name} menang!` : "Game selesai.";
    $("bombTimer").textContent = "Selesai";
    this.beep(1046, .25, "triangle", .06);
    this.sendStatuses();
    this.renderPlayers();
  }

  private update(dt: number, now: number): void {
    if (this.state === "exploded" && now >= this.explodeUntil) {
      if (this.aliveChars().length <= 1) this.finishGame();
      else {
        this.state = "playing";
        this.assignBomb(now);
      }
    }
    if (this.state !== "playing" && this.state !== "exploded") return;

    for (const char of this.aliveChars()) {
      const input = char.isBot ? this.botInput(char, now) : char.input;
      const len = Math.hypot(input.x, input.y);
      const nx = len > 1 ? input.x / len : input.x;
      const ny = len > 1 ? input.y / len : input.y;
      const speed = char.id === this.bombHolderId ? 242 : 218;
      char.vx = nx * speed;
      char.vy = ny * speed;

      const nextX = Math.max(ARENA.radius, Math.min(ARENA.width - ARENA.radius, char.x + char.vx * dt));
      if (!this.hitsObstacle(nextX, char.y)) char.x = nextX;
      const nextY = Math.max(ARENA.radius, Math.min(ARENA.height - ARENA.radius, char.y + char.vy * dt));
      if (!this.hitsObstacle(char.x, nextY)) char.y = nextY;
    }

    // Pisahkan karakter yang bertumpuk.
    const alive = this.aliveChars();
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

    if (this.state === "playing") {
      const holder = this.chars.find((c) => c.id === this.bombHolderId);
      const seconds = Math.max(0, Math.ceil((this.bombEndsAt - now) / 1000));
      $("bombTimer").textContent = `💣 ${seconds} dtk`;
      if (seconds <= 5 && seconds !== this.lastTickSecond) {
        this.lastTickSecond = seconds;
        this.beep(seconds <= 2 ? 1200 : 900, .06, "square", .025);
      }

      if (holder?.alive && now >= this.passCooldownUntil) {
        const target = alive.find((c) => c.id !== holder.id &&
          Math.hypot(c.x - holder.x, c.y - holder.y) < ARENA.radius * 2 + 4);
        if (target) {
          this.bombHolderId = target.id;
          this.passCooldownUntil = now + 950;
          $("gameBanner").textContent = `💣 Bom dioper ke ${target.name}!`;
          this.beep(520, .07, "triangle", .04);
          this.sendStatuses();
          this.renderPlayers();
        }
      }

      if (now >= this.bombEndsAt) this.explodeBomb(now);
    } else {
      $("bombTimer").textContent = "💥 BOOM";
    }

    for (const p of this.particles) {
      p.x += p.vx * dt; p.y += p.vy * dt;
      p.vx *= .96; p.vy *= .96; p.life -= dt;
    }
    this.particles = this.particles.filter((p) => p.life > 0);

    if (now - this.lastStatusAt > 500) {
      this.lastStatusAt = now;
      this.sendStatuses();
      this.renderPlayers();
    }
  }

  private draw(): void {
    const canvas = $<HTMLCanvasElement>("gameCanvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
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

    const chars = [...this.chars].sort((a, b) => Number(a.alive) - Number(b.alive));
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
      ctx.lineWidth = char.id === this.bombHolderId && char.alive ? 5 : 3;
      ctx.strokeStyle = char.id === this.bombHolderId && char.alive ? "#ff4757" : "rgba(255,255,255,.75)";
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

      if (char.alive && char.id === this.bombHolderId) {
        const remain = Math.max(0, (this.bombEndsAt - performance.now()) / this.bombDuration);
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

    for (const p of this.particles) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.beginPath();
      ctx.arc(p.x, p.y, 4 + Math.random() * 5, 0, Math.PI * 2);
      ctx.fillStyle = p.color;
      ctx.fill();
      ctx.restore();
    }

    if (this.state === "finished") {
      const winner = this.chars.find((c) => c.id === this.winnerId);
      ctx.fillStyle = "rgba(0,0,0,.45)";
      ctx.fillRect(0, 0, ARENA.width, ARENA.height);
      ctx.fillStyle = "#fff";
      ctx.font = "950 64px system-ui";
      ctx.textAlign = "center";
      ctx.fillText(winner ? `🏆 ${winner.name} menang!` : "Selesai", ARENA.width / 2, ARENA.height / 2);
    }
  }


}
