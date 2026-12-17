import type { GameId } from "./types";

export interface GameInfo {
  id: GameId;
  title: string;
  icon: string;
  tagline: string;
  players: string;
  genre: string;
  badge: string;
  playable: boolean;
  artClass: string;
}

export const GAMES: GameInfo[] = [
  {
    id: "lempar-bom",
    title: "Lempar Bom",
    icon: "💣",
    tagline: "Oper bomnya sebelum meledak. Yang terakhir hidup menang.",
    players: "1–8 pemain",
    genre: "Party arena",
    badge: "Siap main",
    playable: true,
    artClass: "art-bomb",
  },
  {
    id: "balapan-mini",
    title: "Balapan Mini",
    icon: "🏎️",
    tagline: "Balapan santai, saling senggol, jangan keluar jalur.",
    players: "2–8 pemain",
    genre: "Racing",
    badge: "Dummy",
    playable: false,
    artClass: "art-race",
  },
  {
    id: "tebak-kata",
    title: "Tebak Kata",
    icon: "🧠",
    tagline: "Kasih petunjuk, tebak kata, dan jangan ketahuan bluffing.",
    players: "3–12 pemain",
    genre: "Party words",
    badge: "Dummy",
    playable: false,
    artClass: "art-words",
  },
  {
    id: "arena-neon",
    title: "Arena Neon",
    icon: "⚔️",
    tagline: "Dorong lawan keluar arena di lantai neon.",
    players: "2–8 pemain",
    genre: "Arena brawl",
    badge: "Dummy",
    playable: false,
    artClass: "art-arena",
  },
  {
    id: "quiz-cepat",
    title: "Quiz Cepat",
    icon: "⚡",
    tagline: "Jawab paling cepat, kumpulin poin, jangan panik.",
    players: "1–12 pemain",
    genre: "Trivia",
    badge: "Dummy",
    playable: false,
    artClass: "art-quiz",
  },
];

export function gameById(id: GameId): GameInfo {
  return GAMES.find((game) => game.id === id) ?? GAMES[0];
}
