import { $ } from "./utils";
import type { GameStatusMessage, InputVector } from "./types";

export class JoystickController {
  private input: InputVector = { x: 0, y: 0 };
  private lastSentAt = 0;
  private pointerId: number | null = null;
  private pressedKeys = new Set<string>();
  private joystick = $<HTMLDivElement>("joystick");

  constructor(private sendInput: (input: InputVector) => void) {
    this.joystick.addEventListener("pointerdown", (event) => {
      this.pointerId = event.pointerId;
      this.joystick.setPointerCapture(event.pointerId);
      this.move(event);
    });
    this.joystick.addEventListener("pointermove", (event) => {
      if (event.pointerId === this.pointerId) this.move(event);
    });
    for (const type of ["pointerup", "pointercancel"] as const) {
      this.joystick.addEventListener(type, (event) => {
        if (event.pointerId !== this.pointerId) return;
        this.pointerId = null;
        this.setJoystick(0, 0);
        this.send(true);
      });
    }

    window.addEventListener("keydown", (event) => {
      const key = event.key.toLowerCase();
      if (!["w", "a", "s", "d", "arrowup", "arrowleft", "arrowdown", "arrowright"].includes(key)) return;
      if (document.activeElement?.tagName === "INPUT") return;
      this.pressedKeys.add(key);
      this.keyboardInput();
    });
    window.addEventListener("keyup", (event) => {
      this.pressedKeys.delete(event.key.toLowerCase());
      this.keyboardInput();
    });
  }

  reset(): void {
    this.input = { x: 0, y: 0 };
    this.setKnob(0, 0);
  }

  showStarted(): void {
    $("waitingRoom").classList.add("hidden");
    $("playerStarted").classList.remove("hidden");
    const status = $("controllerStatus");
    status.textContent = "Gerakin karaktermu pakai joystick.";
    status.classList.remove("danger");
  }

  handleStatus(message: GameStatusMessage, myName: string): void {
    $("waitingRoom").classList.add("hidden");
    $("playerStarted").classList.remove("hidden");
    const status = $("controllerStatus");
    status.classList.toggle("danger", message.holder);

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

    this.joystick.style.opacity = message.alive && !message.spectator ? "1" : ".35";
  }

  private send(force = false): void {
    const now = performance.now();
    if (!force && now - this.lastSentAt < 45) return;
    this.lastSentAt = now;
    this.sendInput({ ...this.input });
  }

  private setKnob(dx: number, dy: number): void {
    const max = this.joystick.clientWidth * 0.31;
    $<HTMLDivElement>("joystickKnob").style.transform =
      `translate(calc(-50% + ${dx * max}px), calc(-50% + ${dy * max}px))`;
  }

  private setJoystick(dx: number, dy: number): void {
    this.setKnob(dx, dy);
    this.input = { x: dx, y: dy };
    this.send();
  }

  private move(event: PointerEvent): void {
    const rect = this.joystick.getBoundingClientRect();
    let dx = (event.clientX - (rect.left + rect.width / 2)) / (rect.width / 2);
    let dy = (event.clientY - (rect.top + rect.height / 2)) / (rect.height / 2);
    const length = Math.hypot(dx, dy);
    if (length > 1) {
      dx /= length;
      dy /= length;
    }
    if (Math.hypot(dx, dy) < 0.12) {
      dx = 0;
      dy = 0;
    }
    this.setJoystick(dx, dy);
  }

  private keyboardInput(): void {
    if ($("playerStarted").classList.contains("hidden")) return;
    let x = 0;
    let y = 0;
    if (this.pressedKeys.has("a") || this.pressedKeys.has("arrowleft")) x -= 1;
    if (this.pressedKeys.has("d") || this.pressedKeys.has("arrowright")) x += 1;
    if (this.pressedKeys.has("w") || this.pressedKeys.has("arrowup")) y -= 1;
    if (this.pressedKeys.has("s") || this.pressedKeys.has("arrowdown")) y += 1;
    const length = Math.hypot(x, y) || 1;
    this.setJoystick(x / length, y / length);
    this.send(true);
  }
}
