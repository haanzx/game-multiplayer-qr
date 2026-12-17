import type { DataConnection } from "peerjs";

export interface RosterPlayer {
  name: string;
  ready: boolean;
  color: string;
  ping: number | null;
}

export interface PlayerConnection extends RosterPlayer {
  conn: DataConnection;
}

export type GamePhase = "playing" | "exploded" | "finished";

export interface GameStatusMessage {
  type: "game-status";
  state: GamePhase;
  spectator: boolean;
  alive: boolean;
  holder: boolean;
  bombSeconds: number;
  aliveCount: number;
  winnerName: string;
}

export type HostMessage =
  | { type: "welcome"; roomCode: string; color: string; players: RosterPlayer[] }
  | { type: "roster"; players: RosterPlayer[] }
  | { type: "pong"; t: number }
  | { type: "start" }
  | GameStatusMessage
  | { type: "back-to-lobby" };

export type ClientMessage =
  | { type: "join"; name: string }
  | { type: "ready"; ready: boolean }
  | { type: "ping"; t: number }
  | { type: "ping-report"; ping: number }
  | { type: "input"; x: number; y: number };

export interface InputVector {
  x: number;
  y: number;
}

export interface Character {
  id: number;
  peerId: string | null;
  name: string;
  color: string;
  isBot: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  input: InputVector;
  alive: boolean;
  wanderTarget: InputVector | null;
  wanderUntil: number;
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  color: string;
}
