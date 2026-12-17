export const COLORS = [
  "#ffd166", "#6ee7b7", "#93c5fd", "#f9a8d4",
  "#c4b5fd", "#fdba74", "#67e8f9", "#bef264",
] as const;

const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Elemen #${id} tidak ditemukan`);
  return element as T;
}

export function errorLabel(error: unknown): string {
  if (error && typeof error === "object") {
    const record = error as Record<string, unknown>;
    if (typeof record.type === "string") return record.type;
    if (typeof record.message === "string") return record.message;
  }
  return "tidak diketahui";
}

export function randomCode(length = 6): string {
  let code = "";
  const values = new Uint32Array(length);
  crypto.getRandomValues(values);
  for (const value of values) code += CODE_CHARS[value % CODE_CHARS.length];
  return code;
}

export function peerIdForRoom(code: string): string {
  return `roy-qr-room-${code.toLowerCase()}`;
}

export function cleanCode(value: unknown): string {
  return String(value ?? "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
}

export function cleanName(value: unknown): string {
  return String(value ?? "").trim().replace(/\s+/g, " ").slice(0, 20) || "Pemain";
}

export function joinUrlFor(code: string): string {
  const url = new URL(window.location.href);
  url.search = "";
  url.hash = "";
  url.searchParams.set("room", code);
  return url.toString();
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object";
}
