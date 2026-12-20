import { loadState, saveState } from '@pillowfort/web-kit/platform';
import type { ArcadeScoreEntry, PersistedRecords } from './types';

const STORAGE_KEY = 'nineties_something_records_v1';
export const MAX_LEADERBOARD_ENTRIES = 5;

export const DEFAULT_LEADERBOARD: ArcadeScoreEntry[] = [
  { initials: 'RAD', score: 4200, doubled: true },
  { initials: 'VHS', score: 3000 },
  { initials: '90S', score: 2100 },
  { initials: 'ZAP', score: 1400 },
  { initials: 'CRT', score: 800 },
];

const DEFAULT_RECORDS: PersistedRecords = {
  schemaVersion: 2,
  highScore: DEFAULT_LEADERBOARD[0].score,
  bestStreak: 0,
  gamesPlayed: 0,
  leaderboard: DEFAULT_LEADERBOARD.map((e) => ({ ...e })),
};

export function sanitizeInitials(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 3);
}

function normalizeLeaderboard(raw: unknown): ArcadeScoreEntry[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    return DEFAULT_LEADERBOARD.map((e) => ({ ...e }));
  }
  const cleaned: ArcadeScoreEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Partial<ArcadeScoreEntry>;
    const score = Number.isFinite(rec.score) && (rec.score ?? 0) >= 0 ? Math.floor(rec.score!) : 0;
    const initials = sanitizeInitials(typeof rec.initials === 'string' ? rec.initials : '') || 'AAA';
    cleaned.push({
      initials,
      score,
      doubled: Boolean(rec.doubled),
    });
  }
  if (cleaned.length === 0) {
    return DEFAULT_LEADERBOARD.map((e) => ({ ...e }));
  }
  cleaned.sort((a, b) => b.score - a.score);
  return cleaned.slice(0, MAX_LEADERBOARD_ENTRIES);
}

export function qualifiesForLeaderboard(score: number, board: readonly ArcadeScoreEntry[]): boolean {
  if (score <= 0) return false;
  if (board.length < MAX_LEADERBOARD_ENTRIES) return true;
  return score > board[board.length - 1].score;
}

export function insertLeaderboardScore(
  board: readonly ArcadeScoreEntry[],
  rawInitials: string,
  score: number,
  doubled: boolean,
): { board: ArcadeScoreEntry[]; rankIndex: number } {
  const initials = sanitizeInitials(rawInitials) || 'AAA';
  const entry: ArcadeScoreEntry = {
    initials,
    score: Math.max(0, Math.floor(score)),
    doubled,
  };
  const next = [...board.map((e) => ({ ...e })), entry];
  next.sort((a, b) => b.score - a.score);
  const trimmed = next.slice(0, MAX_LEADERBOARD_ENTRIES);
  const rankIndex = trimmed.indexOf(entry);
  return { board: trimmed, rankIndex };
}

export async function loadRecords(): Promise<PersistedRecords> {
  try {
    const raw = await loadState<Partial<PersistedRecords>>(STORAGE_KEY, DEFAULT_RECORDS);
    if (!raw || typeof raw !== 'object') {
      return {
        ...DEFAULT_RECORDS,
        leaderboard: DEFAULT_LEADERBOARD.map((e) => ({ ...e })),
      };
    }
    const leaderboard = normalizeLeaderboard(raw.leaderboard);
    const savedHigh =
      Number.isFinite(raw.highScore) && (raw.highScore ?? 0) >= 0 ? Math.floor(raw.highScore!) : 0;
    const topBoardScore = leaderboard[0]?.score ?? 0;

    return {
      schemaVersion: 2,
      highScore: Math.max(savedHigh, topBoardScore),
      bestStreak:
        Number.isFinite(raw.bestStreak) && (raw.bestStreak ?? 0) >= 0 ? Math.floor(raw.bestStreak!) : 0,
      gamesPlayed:
        Number.isFinite(raw.gamesPlayed) && (raw.gamesPlayed ?? 0) >= 0 ? Math.floor(raw.gamesPlayed!) : 0,
      leaderboard,
    };
  } catch {
    return {
      ...DEFAULT_RECORDS,
      leaderboard: DEFAULT_LEADERBOARD.map((e) => ({ ...e })),
    };
  }
}

export async function saveRecords(records: PersistedRecords): Promise<void> {
  try {
    const leaderboard = normalizeLeaderboard(records.leaderboard);
    await saveState(STORAGE_KEY, {
      schemaVersion: 2,
      highScore: Math.max(0, Math.floor(records.highScore), leaderboard[0]?.score ?? 0),
      bestStreak: Math.max(0, Math.floor(records.bestStreak)),
      gamesPlayed: Math.max(0, Math.floor(records.gamesPlayed)),
      leaderboard,
    });
  } catch {
    // Non-fatal if storage is unavailable.
  }
}
