export type ScreenState = 'title' | 'playing' | 'gameover';

export type LightningPhase = 'none' | 'intro' | 'active' | 'won' | 'lost';

export interface LightningQuestion {
  id: string;
  prompt: string;
  options: [string, string, string, string];
  correctIndex: 0 | 1 | 2 | 3;
}

export type QuestionCategory =
  | 'TECH & WEB'
  | 'POP CULTURE'
  | 'TOYS & FADS'
  | 'MUSIC & VIBES'
  | 'MOVIES & TV'
  | 'GAMES & ARCADE'
  | 'SCIENCE & WORLD'
  | '90s MOVIES'
  | '90s ACTORS'
  | '90s BANDS'
  | '90s SPORTS'
  | 'AUDIO CHALLENGE';

export type AudioClipId =
  | 'sitcom_slap_bass'
  | 'platformer_16bit'
  | 'paranormal_mystery'
  | 'dialup_handshake'
  | 'saturday_cartoon'
  | 'arcade_eurodance'
  | 'grunge_garage_rock'
  | 'boombap_hiphop'
  | 'pc_startup_chime'
  | 'fighting_arcade_select';

export interface TriviaQuestion {
  id: string;
  category: QuestionCategory;
  prompt: string;
  options: [string, string, string, string];
  correctIndex: 0 | 1 | 2 | 3;
  fact: string;
  audioClip?: AudioClipId;
  timeLimitSec: number;
}

export type HostMood = 'cool' | 'happy' | 'shocked';

export type HostAnimState = 'idle' | 'celebrate' | 'wince';

export interface RunStats {
  score: number;
  highScore: number;
  streak: number;
  bestStreak: number;
  multiplier: number;
  streakBank: number;
  correctCount: number;
  wrongCount: number;
  questionIndex: number;
  totalQuestions: number;
  timeLeft: number;
  timeLimit: number;
  isAudioRound: boolean;
}

export interface ArcadeScoreEntry {
  initials: string;
  score: number;
  doubled?: boolean;
}

export interface PersistedRecords {
  schemaVersion: number;
  highScore: number;
  bestStreak: number;
  gamesPlayed: number;
  leaderboard: ArcadeScoreEntry[];
}

export interface GamePublicState {
  screen: ScreenState;
  score: number;
  highScore: number;
  lives: number;
  streak: number;
  bestStreak: number;
  multiplier: number;
  streakBank: number;
  questionIndex: number;
  totalQuestions: number;
  timeLeft: number;
  isAudioRound: boolean;
  isLightningRound: boolean;
  lightningPhase: LightningPhase;
  lightningCorrect: number;
  lightningTarget: number;
  lightningTimeLeft: number;
  lightningDoubled: boolean;
  muted: boolean;
  player: {
    mood: HostMood;
    hostAnimState: HostAnimState;
    hostFrame: number;
    correctCount: number;
    wrongCount: number;
  };
}

export interface GameHandle {
  state: GamePublicState;
  sim(seconds: number): void;
  pause(): void;
  resume(): void;
  start(): void;
  answer(optionIndex: number): void;
  replayAudio(): void;
}

declare global {
  interface Window {
    game?: GameHandle;
  }
}
