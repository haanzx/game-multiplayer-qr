import jsQR from "jsqr";
import { $, cleanCode, cleanName, errorLabel } from "./utils";

interface DetectedBarcode {
  rawValue?: string;
}

interface BarcodeDetectorLike {
  detect(source: HTMLVideoElement): Promise<DetectedBarcode[]>;
}

type BarcodeDetectorConstructor = new (options: { formats: string[] }) => BarcodeDetectorLike;

interface ScannerCallbacks {
  showScanner: () => void;
  joinRoom: (code: string, name: string) => void;
  showPlayer: (code: string) => void;
}

export class QrScanner {
  private stream: MediaStream | null = null;
  private frame: number | null = null;
  private detector: BarcodeDetectorLike | null = null;
  private lastScanAt = 0;
  private canvas: HTMLCanvasElement | null = null;

  constructor(private callbacks: ScannerCallbacks) {}

  stop(): void {
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = null;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    $<HTMLVideoElement>("scannerVideo").srcObject = null;
  }

  async start(): Promise<void> {
    this.callbacks.showScanner();
    const nameInput = $<HTMLInputElement>("scannerName");
    nameInput.value = localStorage.getItem("roomQrName") || nameInput.value;
    $("scannerMessage").textContent = "Arahkan kamera ke QR di layar monitor.";

    if (!navigator.mediaDevices?.getUserMedia) {
      $("scannerMessage").textContent = "Browser ini nggak ngasih akses kamera ke web. Pakai Chrome, atau masuk pakai kode room.";
      return;
    }

    try {
      const Detector = (window as unknown as { BarcodeDetector?: BarcodeDetectorConstructor }).BarcodeDetector;
      this.detector = Detector ? new Detector({ formats: ["qr_code"] }) : null;
    } catch {
      this.detector = null;
    }

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false,
      });
      const video = $<HTMLVideoElement>("scannerVideo");
      video.srcObject = this.stream;
      await video.play();
      this.lastScanAt = 0;
      this.frame = requestAnimationFrame(this.scanLoop);
    } catch (error) {
      $("scannerMessage").textContent = `Kamera nggak bisa dibuka (${errorLabel(error)}). Izinkan kamera di Chrome, atau masuk pakai kode room.`;
    }
  }

  private roomCodeFromQr(text: string): string {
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

  private scanLoop = async (): Promise<void> => {
    const video = $<HTMLVideoElement>("scannerVideo");
    if (!this.stream) return;

    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && performance.now() - this.lastScanAt > 120) {
      this.lastScanAt = performance.now();
      let text = "";

      try {
        if (this.detector) {
          const codes = await this.detector.detect(video);
          text = codes[0]?.rawValue || "";
        } else if (video.videoWidth) {
          this.canvas ??= document.createElement("canvas");
          const scale = Math.min(1, 720 / video.videoWidth);
          this.canvas.width = Math.round(video.videoWidth * scale);
          this.canvas.height = Math.round(video.videoHeight * scale);
          const ctx = this.canvas.getContext("2d", { willReadFrequently: true });
          if (ctx) {
            ctx.drawImage(video, 0, 0, this.canvas.width, this.canvas.height);
            const image = ctx.getImageData(0, 0, this.canvas.width, this.canvas.height);
            text = jsQR(image.data, image.width, image.height)?.data || "";
          }
        }
      } catch {
        // Frame ini gagal dibaca, lanjut frame berikutnya.
      }

      const code = text ? this.roomCodeFromQr(text) : "";
      if (code) {
        const nameValue = $<HTMLInputElement>("scannerName").value;
        const name = cleanName(nameValue || localStorage.getItem("roomQrName") || "");
        this.stop();
        if (nameValue.trim()) {
          localStorage.setItem("roomQrName", name);
          this.callbacks.joinRoom(code, name);
        } else {
          this.callbacks.showPlayer(code);
        }
        return;
      }
    }

    this.frame = requestAnimationFrame(this.scanLoop);
  };
}
