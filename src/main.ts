import { RetroAudioEngine } from './audioEngine';
import { ArcadeCanvasFx } from './canvasFx';
import { GameShowHostAnimator } from './hostAnimator';
import { initPwaInstall, type PwaInstallController } from './pwa';
import { buildLightningDeck, buildRunDeck } from './questions';
import {
  DEFAULT_LEADERBOARD,
  insertLeaderboardScore,
  loadRecords,
  qualifiesForLeaderboard,
  sanitizeInitials,
  saveRecords,
} from './storage';
import type {
  GamePublicState,
  HostAnimState,
  HostMood,
  LightningPhase,
  LightningQuestion,
  PersistedRecords,
  ScreenState,
  TriviaQuestion,
} from './types';

const FEEDBACK_DELAY_SEC = 2.15;
const MAX_MULTIPLIER = 4;

const LIGHTNING_DURATION_SEC = 10.0;
const LIGHTNING_TARGET_CORRECT = 3;
const LIGHTNING_INTRO_SEC = 1.5;
const LIGHTNING_WIN_DELAY_SEC = 2.3;
const LIGHTNING_LOSS_DELAY_SEC = 1.8;
const LIGHTNING_WRONG_FLASH_SEC = 0.25;

class NinetiesSomethingGame {
  private audio: RetroAudioEngine;
  private fx: ArcadeCanvasFx;
  private hostAnimator: GameShowHostAnimator;
  private pwa: PwaInstallController;

  private screen: ScreenState = 'title';
  private paused = false;
  private deck: TriviaQuestion[] = [];
  private questionIndex = 0;

  private score = 0;
  private streak = 0;
  private bestStreak = 0;
  private multiplier = 1;
  private streakBank = 0;
  private correctCount = 0;
  private wrongCount = 0;

  private timeLeft = 15;
  private timeLimit = 15;
  private lastTickWhole = 15;
  private answeringLocked = false;
  private feedbackTimer = 0;
  private hostMood: HostMood = 'cool';
  private elapsedSec = 0;
  private lastRafTime = 0;
  private newHighScoreAchieved = false;

  // Lightning Round state
  private lightningPhase: LightningPhase = 'none';
  private lightningDeck: LightningQuestion[] = [];
  private lightningIndex = 0;
  private lightningCorrect = 0;
  private lightningTimeLeft = LIGHTNING_DURATION_SEC;
  private lightningLastTickWhole = 10;
  private lightningPhaseTimer = 0;
  private lightningWrongFlashTimer = 0;
  private lightningDoubled = false;
  private lightningScoreBefore = 0;

  private records: PersistedRecords = {
    schemaVersion: 2,
    highScore: DEFAULT_LEADERBOARD[0].score,
    bestStreak: 0,
    gamesPlayed: 0,
    leaderboard: DEFAULT_LEADERBOARD.map((e) => ({ ...e })),
  };
  private highScoresOpen = false;
  private pendingLeaderboardSave = false;
  private lastSavedRankIndex = -1;

  // Gamepad edge detection
  private prevGamepadButtons: boolean[] = [];

  // DOM references
  private tvCabinetEl!: HTMLElement;
  private crtScreenEl!: HTMLElement;
  private titleViewEl!: HTMLElement;
  private playViewEl!: HTMLElement;
  private lightningViewEl!: HTMLElement;
  private highscoresViewEl!: HTMLElement;
  private gameoverViewEl!: HTMLElement;

  private titleHighScoreEl!: HTMLElement;
  private titleControlsHintEl!: HTMLElement;
  private playBtnEl!: HTMLButtonElement;
  private viewScoresBtnEl!: HTMLButtonElement;
  private scoresBackBtnEl!: HTMLButtonElement;
  private menuLeaderboardEl!: HTMLElement;
  private muteBtnEl!: HTMLButtonElement;
  private channelBadgeEl!: HTMLElement;

  private hudScoreEl!: HTMLElement;
  private hudStreakEl!: HTMLElement;
  private hudMultEl!: HTMLElement;
  private hudProgressEl!: HTMLElement;
  private hudTimerTextEl!: HTMLElement;
  private hudTimerFillEl!: HTMLElement;

  private hostPipBoxEl!: HTMLElement;
  private hostPipCaptionEl!: HTMLElement;

  private categoryPillEl!: HTMLElement;
  private questionTextEl!: HTMLElement;
  private audioChallengeBoxEl!: HTMLElement;
  private visualizerCanvasEl!: HTMLCanvasElement;
  private visualizerCtx!: CanvasRenderingContext2D | null;
  private replayBtnEl!: HTMLButtonElement;
  private audioStatusEl!: HTMLElement;

  private optionButtons: HTMLButtonElement[] = [];
  private feedbackBannerEl!: HTMLElement;
  private feedbackTitleEl!: HTMLElement;
  private feedbackDetailEl!: HTMLElement;
  private playControlsHintEl!: HTMLElement;

  // Lightning Round DOM references
  private ltPips: HTMLElement[] = [];
  private ltProgressLabelEl!: HTMLElement;
  private ltScoreChipEl!: HTMLElement;
  private ltTimerFillEl!: HTMLElement;
  private ltTimerTextEl!: HTMLElement;
  private ltIntroPanelEl!: HTMLElement;
  private ltIntroPreviewEl!: HTMLElement;
  private ltGoBtnEl!: HTMLButtonElement;
  private ltActivePanelEl!: HTMLElement;
  private ltQuestionCardEl!: HTMLElement;
  private ltQuestionTextEl!: HTMLElement;
  private ltOptionButtons: HTMLButtonElement[] = [];
  private ltControlsHintEl!: HTMLElement;
  private ltResultPanelEl!: HTMLElement;
  private ltResultKickerEl!: HTMLElement;
  private ltResultTitleEl!: HTMLElement;
  private ltResultSubEl!: HTMLElement;
  private ltResultScoreEl!: HTMLElement;

  private summaryScoreEl!: HTMLElement;
  private summaryHighEl!: HTMLElement;
  private summaryBestStreakEl!: HTMLElement;
  private summaryAccuracyEl!: HTMLElement;
  private summaryRankEl!: HTMLElement;
  private lightningBonusBadgeEl!: HTMLElement;
  private newRecordBadgeEl!: HTMLElement;
  private initialsEntryBoxEl!: HTMLElement;
  private initialsInputEl!: HTMLInputElement;
  private saveInitialsBtnEl!: HTMLButtonElement;
  private gameoverLeaderboardEl!: HTMLElement;
  private playAgainBtnEl!: HTMLButtonElement;

  constructor() {
    this.bindDom();
    this.audio = new RetroAudioEngine();
    const bgCanvas = document.getElementById('bg-canvas') as HTMLCanvasElement;
    const hostCanvas = document.getElementById('host-canvas') as HTMLCanvasElement | null;
    const gameplayHostCanvas = document.getElementById('gameplay-host-canvas') as HTMLCanvasElement | null;
    this.fx = new ArcadeCanvasFx(bgCanvas, hostCanvas);
    this.hostAnimator = new GameShowHostAnimator(gameplayHostCanvas);
    this.pwa = initPwaInstall({
      installBtn: document.getElementById('btn-install') as HTMLButtonElement | null,
      iosModal: document.getElementById('ios-install-modal'),
      iosModalCloseBtn: document.getElementById('btn-ios-modal-close') as HTMLButtonElement | null,
      onInteract: () => {
        this.audio.unlockAndStartBgm();
        this.audio.playClick();
      },
    });

    this.setupListeners();
    this.updateDeviceCopy();
    this.renderLeaderboard(this.menuLeaderboardEl, -1);
    this.exposeWindowHandle();

    void this.initAsync();
    this.lastRafTime = performance.now();
    requestAnimationFrame(this.loop);
  }

  private bindDom(): void {
    this.tvCabinetEl = document.getElementById('crt-cabinet')!;
    this.crtScreenEl = document.getElementById('crt-screen')!;
    this.titleViewEl = document.getElementById('view-title')!;
    this.playViewEl = document.getElementById('view-play')!;
    this.lightningViewEl = document.getElementById('view-lightning')!;
    this.highscoresViewEl = document.getElementById('view-highscores')!;
    this.gameoverViewEl = document.getElementById('view-gameover')!;

    this.titleHighScoreEl = document.getElementById('title-highscore')!;
    this.titleControlsHintEl = document.getElementById('title-controls-hint')!;
    this.playBtnEl = document.getElementById('btn-play') as HTMLButtonElement;
    this.viewScoresBtnEl = document.getElementById('btn-view-scores') as HTMLButtonElement;
    this.scoresBackBtnEl = document.getElementById('btn-scores-back') as HTMLButtonElement;
    this.menuLeaderboardEl = document.getElementById('menu-leaderboard')!;
    this.muteBtnEl = document.getElementById('btn-mute') as HTMLButtonElement;
    this.channelBadgeEl = document.getElementById('crt-channel-badge')!;

    this.hudScoreEl = document.getElementById('hud-score')!;
    this.hudStreakEl = document.getElementById('hud-streak')!;
    this.hudMultEl = document.getElementById('hud-mult')!;
    this.hudProgressEl = document.getElementById('hud-progress')!;
    this.hudTimerTextEl = document.getElementById('hud-timer-text')!;
    this.hudTimerFillEl = document.getElementById('hud-timer-fill')!;

    this.hostPipBoxEl = document.getElementById('host-pip-box')!;
    this.hostPipCaptionEl = document.getElementById('host-pip-caption')!;

    this.categoryPillEl = document.getElementById('question-category')!;
    this.questionTextEl = document.getElementById('question-text')!;
    this.audioChallengeBoxEl = document.getElementById('audio-challenge-box')!;
    this.visualizerCanvasEl = document.getElementById('audio-visualizer') as HTMLCanvasElement;
    this.visualizerCtx = this.visualizerCanvasEl.getContext('2d');
    this.replayBtnEl = document.getElementById('btn-replay-clip') as HTMLButtonElement;
    this.audioStatusEl = document.getElementById('audio-status-label')!;

    this.optionButtons = [0, 1, 2, 3].map(
      (i) => document.getElementById(`opt-${i}`) as HTMLButtonElement,
    );
    this.feedbackBannerEl = document.getElementById('feedback-banner')!;
    this.feedbackTitleEl = document.getElementById('feedback-title')!;
    this.feedbackDetailEl = document.getElementById('feedback-detail')!;
    this.playControlsHintEl = document.getElementById('play-controls-hint')!;

    this.ltPips = [0, 1, 2].map((i) => document.getElementById(`lt-pip-${i}`)!);
    this.ltProgressLabelEl = document.getElementById('lt-progress-label')!;
    this.ltScoreChipEl = document.getElementById('lt-score-chip')!;
    this.ltTimerFillEl = document.getElementById('lt-timer-fill')!;
    this.ltTimerTextEl = document.getElementById('lt-timer-text')!;
    this.ltIntroPanelEl = document.getElementById('lt-intro-panel')!;
    this.ltIntroPreviewEl = document.getElementById('lt-intro-preview')!;
    this.ltGoBtnEl = document.getElementById('btn-lt-go') as HTMLButtonElement;
    this.ltActivePanelEl = document.getElementById('lt-active-panel')!;
    this.ltQuestionCardEl = document.getElementById('lt-question-card')!;
    this.ltQuestionTextEl = document.getElementById('lt-question-text')!;
    this.ltOptionButtons = [0, 1, 2, 3].map(
      (i) => document.getElementById(`lt-opt-${i}`) as HTMLButtonElement,
    );
    this.ltControlsHintEl = document.getElementById('lt-controls-hint')!;
    this.ltResultPanelEl = document.getElementById('lt-result-panel')!;
    this.ltResultKickerEl = document.getElementById('lt-result-kicker')!;
    this.ltResultTitleEl = document.getElementById('lt-result-title')!;
    this.ltResultSubEl = document.getElementById('lt-result-sub')!;
    this.ltResultScoreEl = document.getElementById('lt-result-score')!;

    this.summaryScoreEl = document.getElementById('sum-score')!;
    this.summaryHighEl = document.getElementById('sum-high')!;
    this.summaryBestStreakEl = document.getElementById('sum-streak')!;
    this.summaryAccuracyEl = document.getElementById('sum-accuracy')!;
    this.summaryRankEl = document.getElementById('sum-rank')!;
    this.lightningBonusBadgeEl = document.getElementById('lightning-bonus-badge')!;
    this.newRecordBadgeEl = document.getElementById('new-record-badge')!;
    this.initialsEntryBoxEl = document.getElementById('initials-entry-box')!;
    this.initialsInputEl = document.getElementById('initials-input') as HTMLInputElement;
    this.saveInitialsBtnEl = document.getElementById('btn-save-initials') as HTMLButtonElement;
    this.gameoverLeaderboardEl = document.getElementById('gameover-leaderboard')!;
    this.playAgainBtnEl = document.getElementById('btn-play-again') as HTMLButtonElement;
  }

  private async initAsync(): Promise<void> {
    this.records = await loadRecords();
    this.titleHighScoreEl.textContent = String(this.records.highScore).padStart(5, '0');
    this.renderLeaderboard(this.menuLeaderboardEl, -1);
    this.updateMuteButton();
    await this.audio.preload();
  }

  private updateDeviceCopy(): void {
    const isCoarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
    this.titleControlsHintEl.textContent = isCoarse
      ? 'TAP ANSWERS FAST TO BUILD STREAK MULTIPLIERS • LISTEN FOR AUDIO ROUNDS!'
      : 'CLICK OR PRESS 1-4 TO ANSWER • R REPLAYS AUDIO • M MUTES SOUND';
    this.playControlsHintEl.textContent = isCoarse
      ? 'TAP A CHOICE • STREAKS BOOST MULTIPLIER UP TO 4X'
      : 'KEYS 1-4 ANSWER • R REPLAY AUDIO • M MUTE';
    this.ltControlsHintEl.textContent = isCoarse
      ? 'RAPID FIRE! TAP FAST • GET 3 RIGHT IN 10s TO DOUBLE SCORE!'
      : 'RAPID FIRE! CLICK OR PRESS 1-4 • WRONG ANSWERS KEEP GOING!';
  }

  private setupListeners(): void {
    this.playBtnEl.addEventListener('click', () => {
      this.audio.unlockAndStartBgm();
      this.audio.playClick();
      this.startRun();
    });

    this.viewScoresBtnEl.addEventListener('click', () => {
      this.audio.unlockAndStartBgm();
      this.audio.playClick();
      this.openHighScores();
    });

    this.scoresBackBtnEl.addEventListener('click', () => {
      this.audio.playClick();
      this.closeHighScores();
    });

    this.initialsInputEl.addEventListener('input', () => {
      const cleaned = sanitizeInitials(this.initialsInputEl.value);
      if (this.initialsInputEl.value !== cleaned) {
        this.initialsInputEl.value = cleaned;
      }
    });

    this.initialsInputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this.commitArcadeInitials();
      }
    });

    this.saveInitialsBtnEl.addEventListener('click', () => {
      this.commitArcadeInitials();
    });

    this.playAgainBtnEl.addEventListener('click', () => {
      this.audio.unlockAndStartBgm();
      this.audio.playClick();
      this.startRun();
    });

    this.muteBtnEl.addEventListener('click', () => {
      this.audio.toggleMute();
      this.updateMuteButton();
    });

    this.replayBtnEl.addEventListener('click', () => {
      this.replayCurrentAudio();
    });

    this.optionButtons.forEach((btn, idx) => {
      btn.addEventListener('click', () => {
        btn.blur();
        this.submitAnswer(idx);
      });
      const clearSuppress = () => btn.classList.remove('suppress-hover');
      btn.addEventListener('pointermove', clearSuppress);
      btn.addEventListener('pointerleave', clearSuppress);
    });

    this.ltGoBtnEl.addEventListener('click', () => {
      if (this.screen === 'playing' && this.lightningPhase === 'intro') {
        this.audio.playClick();
        this.beginLightningActive();
      }
    });

    this.ltOptionButtons.forEach((btn, idx) => {
      btn.addEventListener('click', () => {
        btn.blur();
        this.submitLightningAnswer(idx);
      });
      const clearSuppress = () => btn.classList.remove('suppress-hover');
      btn.addEventListener('pointermove', clearSuppress);
      btn.addEventListener('pointerleave', clearSuppress);
    });

    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      if (this.pwa.isModalOpen()) return;
      // Do not intercept typing while player enters 3-character arcade initials
      if (document.activeElement === this.initialsInputEl) return;

      const key = e.key.toLowerCase();

      if (key === 'm') {
        this.audio.toggleMute();
        this.updateMuteButton();
        return;
      }

      if (this.screen === 'title') {
        if (this.highScoresOpen) {
          if (key === 'escape' || key === 'enter' || key === ' ') {
            e.preventDefault();
            this.audio.playClick();
            this.closeHighScores();
          }
          return;
        }
        if (key === 'enter' || key === ' ') {
          e.preventDefault();
          this.audio.unlockAndStartBgm();
          this.audio.playClick();
          this.startRun();
        }
        return;
      }

      if (this.screen === 'gameover') {
        if (key === 'enter' || key === ' ') {
          e.preventDefault();
          this.audio.unlockAndStartBgm();
          this.audio.playClick();
          this.startRun();
        }
        return;
      }

      if (this.screen === 'playing') {
        if (this.lightningPhase !== 'none') {
          if (this.lightningPhase === 'intro' && (key === 'enter' || key === ' ')) {
            e.preventDefault();
            this.audio.playClick();
            this.beginLightningActive();
          } else if (this.lightningPhase === 'active') {
            if (key === '1' || key === '2' || key === '3' || key === '4') {
              this.submitLightningAnswer(Number(key) - 1);
            }
          } else if (
            (this.lightningPhase === 'won' || this.lightningPhase === 'lost') &&
            (key === 'enter' || key === ' ') &&
            this.lightningPhaseTimer > 0.35
          ) {
            e.preventDefault();
            this.lightningPhaseTimer = 0.01;
          }
          return;
        }

        if (key === '1' || key === '2' || key === '3' || key === '4') {
          this.submitAnswer(Number(key) - 1);
        } else if (key === 'r') {
          this.replayCurrentAudio();
        } else if ((key === 'enter' || key === ' ') && this.answeringLocked && this.feedbackTimer > 0.25) {
          // Allow eager players to skip remaining feedback delay
          this.feedbackTimer = 0.01;
        }
      }
    });

    window.addEventListener('resize', () => {
      this.fx.resize();
      this.updateDeviceCopy();
    });
  }

  private openHighScores(): void {
    this.highScoresOpen = true;
    this.renderLeaderboard(this.menuLeaderboardEl, -1);
    this.titleViewEl.classList.add('hidden');
    this.highscoresViewEl.classList.remove('hidden');
    this.channelBadgeEl.textContent = 'CH 90 • HIGH SCORES';
  }

  private closeHighScores(): void {
    this.highScoresOpen = false;
    this.highscoresViewEl.classList.add('hidden');
    this.titleViewEl.classList.remove('hidden');
    this.channelBadgeEl.textContent = 'CH 90 • MENU';
  }

  private renderLeaderboard(container: HTMLElement, highlightIndex: number): void {
    const ranks = ['1ST', '2ND', '3RD', '4TH', '5TH'];
    const header = `<div class="board-header" role="row"><span class="board-rank">RANK</span><span class="board-name">NAME</span><span class="board-score">SCORE</span></div>`;
    const rows = this.records.leaderboard
      .map((entry, idx) => {
        const rankCls = idx === 0 ? 'rank-1' : idx === 1 ? 'rank-2' : idx === 2 ? 'rank-3' : '';
        const newCls = idx === highlightIndex ? 'is-new' : '';
        const tag = entry.doubled ? '<span class="board-2x-tag">2X</span>' : '';
        return `<div class="board-row ${rankCls} ${newCls}" role="row"><span class="board-rank">${ranks[idx] ?? `${idx + 1}TH`}</span><span class="board-name">${entry.initials}${tag}</span><span class="board-score">${String(entry.score).padStart(5, '0')}</span></div>`;
      })
      .join('');
    container.innerHTML = header + rows;
  }

  private commitArcadeInitials(): void {
    if (!this.pendingLeaderboardSave) return;
    const initials = sanitizeInitials(this.initialsInputEl.value) || 'AAA';
    this.initialsInputEl.value = initials;
    this.initialsInputEl.blur();

    const { board, rankIndex } = insertLeaderboardScore(
      this.records.leaderboard,
      initials,
      this.score,
      this.lightningDoubled,
    );

    this.records = {
      ...this.records,
      schemaVersion: 2,
      highScore: Math.max(this.records.highScore, board[0]?.score ?? 0, this.score),
      leaderboard: board,
    };
    this.pendingLeaderboardSave = false;
    this.lastSavedRankIndex = rankIndex;

    void saveRecords(this.records);
    this.titleHighScoreEl.textContent = String(this.records.highScore).padStart(5, '0');
    this.summaryHighEl.textContent = String(this.records.highScore);
    this.initialsEntryBoxEl.classList.add('hidden');
    this.renderLeaderboard(this.gameoverLeaderboardEl, rankIndex);
    this.renderLeaderboard(this.menuLeaderboardEl, -1);

    this.audio.playLightningHit(3);
    this.fx.triggerFlash('#b8ff00', 0.2);
  }

  private updateMuteButton(): void {
    const muted = this.audio.isMuted();
    this.muteBtnEl.textContent = muted ? 'SFX: OFF' : 'SFX: ON';
    this.muteBtnEl.classList.toggle('muted', muted);
    this.muteBtnEl.setAttribute('aria-pressed', String(muted));
  }

  private setScreen(next: ScreenState): void {
    this.screen = next;
    this.highScoresOpen = false;
    const inLightning = next === 'playing' && this.lightningPhase !== 'none';
    this.titleViewEl.classList.toggle('hidden', next !== 'title');
    this.highscoresViewEl.classList.add('hidden');
    this.playViewEl.classList.toggle('hidden', next !== 'playing' || inLightning);
    this.lightningViewEl.classList.toggle('hidden', !inLightning);
    this.gameoverViewEl.classList.toggle('hidden', next !== 'gameover');

    if (next === 'title') {
      this.channelBadgeEl.textContent = 'CH 90 • MENU';
      this.setHostMood('cool');
    } else if (next === 'gameover') {
      this.channelBadgeEl.textContent = 'CH 99 • SIGN-OFF';
    }
  }

  private setHostMood(mood: HostMood, caption?: string): void {
    this.hostMood = mood;
    this.fx.setHostMood(mood);

    const animState: HostAnimState =
      mood === 'happy' ? 'celebrate' : mood === 'shocked' ? 'wince' : 'idle';
    this.hostAnimator.setState(animState);

    if (this.hostPipBoxEl) {
      this.hostPipBoxEl.classList.toggle('is-celebrate', animState === 'celebrate');
      this.hostPipBoxEl.classList.toggle('is-wince', animState === 'wince');
    }
    if (this.hostPipCaptionEl) {
      const defaultCaption =
        animState === 'celebrate'
          ? 'RADICAL!'
          : animState === 'wince'
            ? 'OUCH!'
            : 'LIVE HOST';
      this.hostPipCaptionEl.textContent = caption ?? defaultCaption;
    }
  }

  public startRun(): void {
    this.audio.stopActiveClip();
    this.audio.unlockAndStartBgm();

    this.deck = buildRunDeck();
    this.questionIndex = 0;
    this.score = 0;
    this.streak = 0;
    this.bestStreak = 0;
    this.multiplier = 1;
    this.streakBank = 0;
    this.correctCount = 0;
    this.wrongCount = 0;
    this.answeringLocked = false;
    this.feedbackTimer = 0;
    this.newHighScoreAchieved = false;

    // Reset Lightning Round state
    this.lightningPhase = 'none';
    this.lightningDeck = [];
    this.lightningIndex = 0;
    this.lightningCorrect = 0;
    this.lightningTimeLeft = LIGHTNING_DURATION_SEC;
    this.lightningLastTickWhole = Math.ceil(LIGHTNING_DURATION_SEC);
    this.lightningPhaseTimer = 0;
    this.lightningDoubled = false;
    this.lightningScoreBefore = 0;
    this.clearLightningWrongFlash();
    this.tvCabinetEl.classList.remove('lightning-mode');

    this.setScreen('playing');
    this.loadQuestion(0);
  }

  private loadQuestion(index: number): void {
    const q = this.deck[index];
    if (!q) {
      this.startLightningIntro();
      return;
    }

    this.audio.stopActiveClip();
    this.questionIndex = index;
    this.timeLimit = q.timeLimitSec;
    this.timeLeft = q.timeLimitSec;
    this.lastTickWhole = Math.ceil(this.timeLeft);
    this.answeringLocked = false;
    this.feedbackTimer = 0;
    this.setHostMood('cool', q.audioClip ? 'SPIN THAT!' : 'LIVE HOST');

    this.channelBadgeEl.textContent = q.audioClip
      ? `CH ${90 + index} • AUDIO MIX`
      : `CH ${90 + index} • TRIVIA`;

    this.categoryPillEl.textContent = q.category;
    this.categoryPillEl.classList.toggle('audio-pill', Boolean(q.audioClip));
    this.questionTextEl.textContent = q.prompt;

    const isAudio = Boolean(q.audioClip);
    this.audioChallengeBoxEl.classList.toggle('hidden', !isAudio);
    if (isAudio && q.audioClip) {
      this.audioStatusEl.textContent = 'NOW PLAYING 90s STUDIO MIX...';
      this.audio.playAudioChallenge(q.audioClip);
    }

    this.resetOptionButtons(this.optionButtons, q.options);

    this.feedbackBannerEl.classList.add('hidden');
    this.feedbackBannerEl.classList.remove('is-correct', 'is-wrong');
    this.updateHud();
  }

  private resetOptionButtons(buttons: HTMLButtonElement[], labels: readonly string[]): void {
    const keys = ['1', '2', '3', '4'];
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    buttons.forEach((btn, i) => {
      btn.disabled = false;
      btn.blur();
      btn.classList.remove('correct', 'wrong', 'dimmed', 'selected', 'active');
      btn.classList.add('suppress-hover');
      btn.removeAttribute('style');
      btn.removeAttribute('aria-pressed');
      const keySpan = btn.querySelector('.opt-key');
      const labelSpan = btn.querySelector('.opt-label');
      if (keySpan) keySpan.textContent = keys[i];
      if (labelSpan) labelSpan.textContent = labels[i];
      // Force synchronous style flush while transition is disabled so previous highlight never lingers
      void btn.offsetWidth;
    });
  }

  public replayCurrentAudio(): void {
    if (this.screen !== 'playing' || this.lightningPhase !== 'none') return;
    const q = this.deck[this.questionIndex];
    if (!q?.audioClip) return;
    this.audio.unlockAndStartBgm();
    this.audioStatusEl.textContent = 'REPLAYING 90s STUDIO MIX...';
    this.audio.playAudioChallenge(q.audioClip);
  }

  public submitAnswer(optionIndex: number): void {
    if (this.screen !== 'playing' || this.lightningPhase !== 'none' || this.answeringLocked) return;
    if (optionIndex < 0 || optionIndex > 3) return;

    const q = this.deck[this.questionIndex];
    if (!q) return;

    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    this.audio.unlockAndStartBgm();
    this.audio.stopActiveClip();
    this.answeringLocked = true;
    this.feedbackTimer = FEEDBACK_DELAY_SEC;

    const isCorrect = optionIndex === q.correctIndex;

    this.optionButtons.forEach((btn, idx) => {
      btn.disabled = true;
      btn.blur();
      btn.classList.remove('suppress-hover');
      if (idx === q.correctIndex) {
        btn.classList.add('correct');
      } else if (idx === optionIndex && !isCorrect) {
        btn.classList.add('wrong');
      } else {
        btn.classList.add('dimmed');
      }
    });

    if (isCorrect) {
      this.correctCount += 1;
      this.streak += 1;
      if (this.streak > this.bestStreak) this.bestStreak = this.streak;

      // Increase multiplier every 2 streak hits: 1x -> 2x -> 3x -> 4x
      this.multiplier = Math.min(MAX_MULTIPLIER, 1 + Math.floor(this.streak / 2));

      const speedRatio = Math.max(0, Math.min(1, this.timeLeft / this.timeLimit));
      const basePts = 100 + Math.round(speedRatio * 100);
      const earned = basePts * this.multiplier;
      const bonusPart = earned - basePts;

      this.score += earned;
      this.streakBank += Math.max(50, bonusPart);

      this.setHostMood('happy', this.multiplier >= 3 ? 'ON FIRE!' : 'RADICAL!');
      this.audio.playCorrect(this.multiplier);
      this.fx.triggerConfetti(0.85 + this.multiplier * 0.25);
      navigator.vibrate?.(18);

      this.showFeedback(
        true,
        `TOTALLY RAD! +${earned} PTS (${this.multiplier}X)`,
        q.fact,
      );
    } else {
      this.handleMiss(q, 'STATIC! WRONG CHANNEL', 'OUCH!');
    }

    this.updateHud();
  }

  private handleTimeout(): void {
    if (this.answeringLocked) return;
    const q = this.deck[this.questionIndex];
    if (!q) return;

    this.audio.stopActiveClip();
    this.answeringLocked = true;
    this.feedbackTimer = FEEDBACK_DELAY_SEC;

    this.optionButtons.forEach((btn, idx) => {
      btn.disabled = true;
      btn.classList.remove('suppress-hover');
      if (idx === q.correctIndex) {
        btn.classList.add('correct');
      } else {
        btn.classList.add('dimmed');
      }
    });

    this.handleMiss(q, "TIME'S UP! SIGNAL LOST", 'TIME UP!');
    this.updateHud();
  }

  private handleMiss(q: TriviaQuestion, headline: string, hostCaption = 'OUCH!'): void {
    this.wrongCount += 1;
    // Drain accumulated streak points (up to 45% of streak bank, capped by current score)
    const drain = this.streakBank > 0 ? Math.min(this.score, Math.max(50, Math.round(this.streakBank * 0.45))) : 0;
    this.score = Math.max(0, this.score - drain);
    this.streak = 0;
    this.multiplier = 1;
    this.streakBank = 0;

    this.setHostMood('shocked', hostCaption);
    this.audio.playWrong();
    this.fx.triggerGlitch();
    this.triggerCabinetShake();
    navigator.vibrate?.([30, 25, 30]);

    const drainMsg = drain > 0 ? ` • -${drain} STREAK DRAIN!` : ' • MULTIPLIER RESET TO 1X';
    this.showFeedback(false, `${headline}${drainMsg}`, `Answer: ${q.options[q.correctIndex]} — ${q.fact}`);
  }

  // ==================== LIGHTNING ROUND ====================

  private startLightningIntro(): void {
    this.audio.stopActiveClip();
    this.lightningPhase = 'intro';
    this.lightningDeck = buildLightningDeck();
    this.lightningIndex = 0;
    this.lightningCorrect = 0;
    this.lightningTimeLeft = LIGHTNING_DURATION_SEC;
    this.lightningLastTickWhole = Math.ceil(LIGHTNING_DURATION_SEC);
    this.lightningPhaseTimer = LIGHTNING_INTRO_SEC;
    this.lightningDoubled = false;
    this.lightningScoreBefore = this.score;
    this.clearLightningWrongFlash();

    this.playViewEl.classList.add('hidden');
    this.lightningViewEl.classList.remove('hidden');
    this.tvCabinetEl.classList.add('lightning-mode');
    this.channelBadgeEl.textContent = 'CH 2X • LIGHTNING ROUND!';

    this.ltIntroPanelEl.classList.remove('hidden');
    this.ltActivePanelEl.classList.add('hidden');
    this.ltResultPanelEl.classList.add('hidden');
    this.ltResultPanelEl.classList.remove('is-won', 'is-lost');

    this.ltIntroPreviewEl.textContent = `${this.score} → ${this.score * 2} (2X)`;
    this.updateLightningHud();

    this.setHostMood('happy');
    this.audio.playLightningStart();
    this.fx.triggerFlash('#ffe600', 0.24);
  }

  private beginLightningActive(): void {
    if (this.lightningPhase !== 'intro') return;
    this.lightningPhase = 'active';
    this.lightningTimeLeft = LIGHTNING_DURATION_SEC;
    this.lightningLastTickWhole = Math.ceil(LIGHTNING_DURATION_SEC);

    this.ltIntroPanelEl.classList.add('hidden');
    this.ltActivePanelEl.classList.remove('hidden');
    this.ltResultPanelEl.classList.add('hidden');

    this.loadLightningQuestion();
    this.updateLightningHud();
  }

  private loadLightningQuestion(): void {
    if (this.lightningDeck.length === 0) return;
    const q = this.lightningDeck[this.lightningIndex % this.lightningDeck.length];
    this.ltQuestionTextEl.textContent = q.prompt;
    this.resetOptionButtons(this.ltOptionButtons, q.options);
  }

  public submitLightningAnswer(optionIndex: number): void {
    if (this.screen !== 'playing' || this.lightningPhase !== 'active') return;
    if (optionIndex < 0 || optionIndex > 3) return;
    if (this.lightningDeck.length === 0) return;

    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    this.audio.unlockAndStartBgm();
    const q = this.lightningDeck[this.lightningIndex % this.lightningDeck.length];

    if (optionIndex === q.correctIndex) {
      this.lightningCorrect += 1;
      this.clearLightningWrongFlash();
      this.audio.playLightningHit(this.lightningCorrect);
      this.fx.triggerFlash('#b8ff00', 0.18);
      navigator.vibrate?.(15);

      if (this.lightningCorrect >= LIGHTNING_TARGET_CORRECT) {
        this.triggerLightningWin();
        return;
      }

      this.lightningIndex += 1;
      this.loadLightningQuestion();
      this.updateLightningHud();
    } else {
      // Flash red briefly and advance immediately without ending the round
      this.audio.playLightningMiss();
      this.lightningWrongFlashTimer = LIGHTNING_WRONG_FLASH_SEC;
      this.crtScreenEl.classList.add('lt-wrong-flash');
      this.ltQuestionCardEl.classList.add('is-wrong-flash');
      this.fx.triggerFlash('#ff2a85', 0.22);
      this.triggerCabinetShake();
      navigator.vibrate?.(35);

      this.lightningIndex += 1;
      this.loadLightningQuestion();
    }
  }

  private triggerLightningWin(): void {
    this.lightningPhase = 'won';
    this.lightningDoubled = true;
    this.score = this.score * 2;
    this.lightningPhaseTimer = LIGHTNING_WIN_DELAY_SEC;
    this.clearLightningWrongFlash();
    this.updateLightningHud();

    this.ltActivePanelEl.classList.add('hidden');
    this.ltResultPanelEl.classList.remove('hidden', 'is-lost');
    this.ltResultPanelEl.classList.add('is-won');

    this.ltResultKickerEl.textContent = '★ 3/3 IN TIME • BONUS WON! ★';
    this.ltResultTitleEl.textContent = '2X SCORE DOUBLED!';
    this.ltResultSubEl.textContent = 'Electric 90s reflexes! Your total score just doubled!';
    this.ltResultScoreEl.textContent = `${this.lightningScoreBefore} → ${this.score}`;

    this.setHostMood('happy');
    this.audio.playLightningWin();
    this.fx.triggerConfetti(2.1);
    this.fx.triggerFlash('#ffe600', 0.28);
    navigator.vibrate?.([25, 30, 50]);
  }

  private triggerLightningTimeout(): void {
    this.lightningPhase = 'lost';
    this.lightningPhaseTimer = LIGHTNING_LOSS_DELAY_SEC;
    this.clearLightningWrongFlash();
    this.updateLightningHud();

    this.ltActivePanelEl.classList.add('hidden');
    this.ltResultPanelEl.classList.remove('hidden', 'is-won');
    this.ltResultPanelEl.classList.add('is-lost');

    this.ltResultKickerEl.textContent = '★ 10.0 SECONDS EXPIRED ★';
    this.ltResultTitleEl.textContent = "TIME'S UP!";
    this.ltResultSubEl.textContent = `You hit ${this.lightningCorrect}/${LIGHTNING_TARGET_CORRECT} — keeping your existing score!`;
    this.ltResultScoreEl.textContent = `SCORE KEPT: ${this.score}`;

    this.setHostMood('shocked');
    this.audio.playLightningTimeout();
    this.fx.triggerGlitch();
    this.triggerCabinetShake();
    navigator.vibrate?.([30, 25, 30]);
  }

  private clearLightningWrongFlash(): void {
    this.lightningWrongFlashTimer = 0;
    this.crtScreenEl.classList.remove('lt-wrong-flash');
    this.ltQuestionCardEl.classList.remove('is-wrong-flash');
  }

  private updateLightningHud(): void {
    this.ltPips.forEach((pip, idx) => {
      pip.classList.toggle('lit', idx < this.lightningCorrect);
    });

    if (this.lightningDoubled) {
      this.ltProgressLabelEl.textContent = 'DOUBLED!';
      this.ltProgressLabelEl.classList.add('doubled');
    } else {
      this.ltProgressLabelEl.textContent = `${this.lightningCorrect}/${LIGHTNING_TARGET_CORRECT} TO 2X SCORE`;
      this.ltProgressLabelEl.classList.remove('doubled');
    }

    this.ltScoreChipEl.textContent = `SCORE: ${String(this.score).padStart(5, '0')}`;

    const pct = Math.max(0, Math.min(100, (this.lightningTimeLeft / LIGHTNING_DURATION_SEC) * 100));
    this.ltTimerFillEl.style.width = `${pct}%`;
    this.ltTimerTextEl.textContent = `${this.lightningTimeLeft.toFixed(1)}s`;

    const urgent = this.lightningPhase === 'active' && this.lightningTimeLeft <= 3.0;
    this.ltTimerFillEl.classList.toggle('urgent', urgent);
    this.ltTimerTextEl.classList.toggle('urgent', urgent);
  }

  // ==================== SHARED FX & END SCREEN ====================

  private triggerCabinetShake(): void {
    this.tvCabinetEl.classList.remove('crt-shake');
    void this.tvCabinetEl.offsetWidth;
    this.tvCabinetEl.classList.add('crt-shake');
  }

  private showFeedback(isCorrect: boolean, title: string, detail: string): void {
    this.feedbackTitleEl.textContent = title;
    this.feedbackDetailEl.textContent = detail;
    this.feedbackBannerEl.classList.remove('hidden', 'is-correct', 'is-wrong');
    this.feedbackBannerEl.classList.add(isCorrect ? 'is-correct' : 'is-wrong');
  }

  private finishRun(): void {
    this.audio.stopActiveClip();
    this.lightningPhase = 'none';
    this.clearLightningWrongFlash();
    this.tvCabinetEl.classList.remove('lightning-mode');

    const total = Math.max(1, this.deck.length);
    const accuracy = Math.round((this.correctCount / total) * 100);

    const prevHigh = this.records.highScore;
    this.newHighScoreAchieved = this.score > prevHigh && this.score > 0;

    this.records = {
      schemaVersion: 2,
      highScore: Math.max(prevHigh, this.score),
      bestStreak: Math.max(this.records.bestStreak, this.bestStreak),
      gamesPlayed: this.records.gamesPlayed + 1,
      leaderboard: this.records.leaderboard,
    };
    void saveRecords(this.records);

    this.pendingLeaderboardSave = qualifiesForLeaderboard(this.score, this.records.leaderboard);
    this.lastSavedRankIndex = -1;
    this.initialsEntryBoxEl.classList.toggle('hidden', !this.pendingLeaderboardSave);
    if (this.pendingLeaderboardSave) {
      this.initialsInputEl.value = '';
    }

    this.titleHighScoreEl.textContent = String(this.records.highScore).padStart(5, '0');
    this.summaryScoreEl.textContent = String(this.score);
    this.summaryHighEl.textContent = String(this.records.highScore);
    this.summaryBestStreakEl.textContent = `${this.bestStreak} IN A ROW`;
    this.summaryAccuracyEl.textContent = `${accuracy}% (${this.correctCount}/${total})`;
    this.summaryRankEl.textContent = this.computeRank(accuracy);
    this.lightningBonusBadgeEl.classList.toggle('hidden', !this.lightningDoubled);
    this.newRecordBadgeEl.classList.toggle('hidden', !this.newHighScoreAchieved);
    this.renderLeaderboard(this.gameoverLeaderboardEl, this.lastSavedRankIndex);

    this.setScreen('gameover');
    this.setHostMood(accuracy >= 60 || this.lightningDoubled ? 'happy' : 'cool');
    this.audio.playVictory(this.newHighScoreAchieved || this.lightningDoubled);
    if (accuracy >= 50 || this.lightningDoubled) {
      this.fx.triggerConfetti(1.4);
    }
  }

  private computeRank(accuracy: number): string {
    if (accuracy >= 92) return 'RANK: 90s TIME TRAVELER';
    if (accuracy >= 75) return 'RANK: ARCADE LEGEND';
    if (accuracy >= 55) return 'RANK: VHS CONNOISSEUR';
    if (accuracy >= 35) return 'RANK: DIAL-UP CRUISER';
    return 'RANK: BE KIND, REWIND!';
  }

  private updateHud(): void {
    this.hudScoreEl.textContent = String(this.score).padStart(5, '0');
    this.hudStreakEl.textContent = `${this.streak}`;
    this.hudMultEl.textContent = `${this.multiplier}X`;
    this.hudMultEl.classList.toggle('hot-mult', this.multiplier >= 3);

    const currentNum = Math.min(this.deck.length, this.questionIndex + 1);
    this.hudProgressEl.textContent = `Q ${currentNum}/${this.deck.length}`;

    const pct = Math.max(0, Math.min(100, (this.timeLeft / Math.max(1, this.timeLimit)) * 100));
    this.hudTimerFillEl.style.width = `${pct}%`;
    this.hudTimerTextEl.textContent = `${Math.ceil(this.timeLeft)}s`;

    const urgent = this.timeLeft <= 5 && !this.answeringLocked;
    this.hudTimerFillEl.classList.toggle('urgent', urgent);
    this.hudTimerTextEl.classList.toggle('urgent', urgent);
  }

  private renderAudioVisualizer(): void {
    if (!this.visualizerCtx || this.audioChallengeBoxEl.classList.contains('hidden')) return;
    const ctx = this.visualizerCtx;
    const w = this.visualizerCanvasEl.width;
    const h = this.visualizerCanvasEl.height;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(10, 4, 24, 0.9)';
    ctx.fillRect(0, 0, w, h);

    const barCount = 18;
    const { bars, peaks } = this.audio.getVisualizerData(barCount, this.elapsedSec);
    const gap = 3;
    const barW = Math.floor((w - gap * (barCount + 1)) / barCount);

    for (let i = 0; i < barCount; i++) {
      const val = bars[i];
      const peakVal = peaks[i];
      const usableH = h - 8;
      const bh = Math.max(3, Math.round(val * usableH));
      const bx = gap + i * (barW + gap);
      const by = h - bh - 3;

      const color = i % 3 === 0 ? '#00f0ff' : i % 3 === 1 ? '#ff2a85' : '#b8ff00';

      // Subtle phosphor backdrop glow
      ctx.fillStyle = color;
      ctx.globalAlpha = 0.22;
      ctx.fillRect(bx - 1, Math.max(2, by - 1), barW + 2, bh + 2);

      // Crisp main frequency bar
      ctx.globalAlpha = 0.95;
      ctx.fillRect(bx, by, barW, bh);

      // Falling white pixel peak-hold cap
      const peakH = Math.max(3, Math.round(peakVal * usableH));
      const peakY = Math.max(2, h - peakH - 5);
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(bx, peakY, barW, 2);
    }

    if (this.audio.isClipPlaying()) {
      this.audioStatusEl.textContent = 'PLAYING 90s STUDIO MIX...';
    } else if (!this.answeringLocked) {
      this.audioStatusEl.textContent = 'CLIP FINISHED — TAP REPLAY TO HEAR AGAIN';
    }
  }

  private pollGamepad(): void {
    const pads = navigator.getGamepads?.();
    if (!pads) return;
    const pad = pads[0];
    if (!pad) return;

    const pressed = pad.buttons.map((b) => Boolean(b?.pressed));
    const justPressed = (idx: number) => Boolean(pressed[idx] && !this.prevGamepadButtons[idx]);

    if (this.screen === 'title' || this.screen === 'gameover') {
      if (justPressed(0) || justPressed(9)) {
        this.audio.unlockAndStartBgm();
        this.audio.playClick();
        this.startRun();
      }
    } else if (this.screen === 'playing') {
      if (this.lightningPhase === 'intro') {
        if (justPressed(0) || justPressed(9)) {
          this.audio.playClick();
          this.beginLightningActive();
        }
      } else if (this.lightningPhase === 'active') {
        if (justPressed(0)) this.submitLightningAnswer(0);
        else if (justPressed(1)) this.submitLightningAnswer(1);
        else if (justPressed(2)) this.submitLightningAnswer(2);
        else if (justPressed(3)) this.submitLightningAnswer(3);
      } else if (this.lightningPhase === 'none') {
        // Standard mapping: A=0, B=1, X=2, Y=3 -> options 0..3; LB/RB (4/5) -> replay audio
        if (justPressed(0)) this.submitAnswer(0);
        else if (justPressed(1)) this.submitAnswer(1);
        else if (justPressed(2)) this.submitAnswer(2);
        else if (justPressed(3)) this.submitAnswer(3);
        else if (justPressed(4) || justPressed(5)) this.replayCurrentAudio();
      }
    }

    this.prevGamepadButtons = pressed;
  }

  public step(dt: number): void {
    if (this.paused) return;
    const clamped = Math.min(0.1, Math.max(0, dt));
    this.elapsedSec += clamped;

    this.fx.step(clamped);
    this.hostAnimator.step(clamped);

    if (this.screen === 'playing') {
      if (this.lightningPhase !== 'none') {
        if (this.lightningWrongFlashTimer > 0) {
          this.lightningWrongFlashTimer = Math.max(0, this.lightningWrongFlashTimer - clamped);
          if (this.lightningWrongFlashTimer === 0) {
            this.clearLightningWrongFlash();
          }
        }

        if (this.lightningPhase === 'intro') {
          this.lightningPhaseTimer -= clamped;
          if (this.lightningPhaseTimer <= 0) {
            this.beginLightningActive();
          }
        } else if (this.lightningPhase === 'active') {
          this.lightningTimeLeft = Math.max(0, this.lightningTimeLeft - clamped);
          const whole = Math.ceil(this.lightningTimeLeft);
          if (whole !== this.lightningLastTickWhole && whole > 0 && whole <= 5) {
            this.audio.playTick(whole <= 3);
          }
          this.lightningLastTickWhole = whole;
          this.updateLightningHud();

          if (this.lightningTimeLeft <= 0) {
            this.triggerLightningTimeout();
          }
        } else if (this.lightningPhase === 'won' || this.lightningPhase === 'lost') {
          this.lightningPhaseTimer -= clamped;
          if (this.lightningPhaseTimer <= 0) {
            this.finishRun();
          }
        }
        return;
      }

      if (!this.answeringLocked) {
        this.timeLeft = Math.max(0, this.timeLeft - clamped);
        const whole = Math.ceil(this.timeLeft);
        if (whole !== this.lastTickWhole && whole > 0 && whole <= 5) {
          this.audio.playTick(whole <= 3);
        }
        this.lastTickWhole = whole;
        this.updateHud();

        if (this.timeLeft <= 0) {
          this.handleTimeout();
        }
      } else {
        this.feedbackTimer -= clamped;
        if (this.feedbackTimer <= 0) {
          this.loadQuestion(this.questionIndex + 1);
        }
      }

      this.renderAudioVisualizer();
    }
  }

  private loop = (now: number): void => {
    const dt = Math.min(0.05, Math.max(0, (now - this.lastRafTime) / 1000));
    this.lastRafTime = now;
    this.pollGamepad();
    this.step(dt);
    requestAnimationFrame(this.loop);
  };

  public getPublicState(): GamePublicState {
    const q = this.deck[this.questionIndex];
    const inLightning = this.lightningPhase !== 'none';
    return {
      screen: this.screen,
      score: this.score,
      highScore: Math.max(this.records.highScore, this.score),
      lives: this.multiplier,
      streak: this.streak,
      bestStreak: this.bestStreak,
      multiplier: this.multiplier,
      streakBank: this.streakBank,
      questionIndex: this.questionIndex,
      totalQuestions: this.deck.length,
      timeLeft: Number((inLightning ? this.lightningTimeLeft : this.timeLeft).toFixed(2)),
      isAudioRound: !inLightning && Boolean(q?.audioClip),
      isLightningRound: inLightning,
      lightningPhase: this.lightningPhase,
      lightningCorrect: this.lightningCorrect,
      lightningTarget: LIGHTNING_TARGET_CORRECT,
      lightningTimeLeft: Number(this.lightningTimeLeft.toFixed(2)),
      lightningDoubled: this.lightningDoubled,
      muted: this.audio.isMuted(),
      player: {
        mood: this.hostMood,
        hostAnimState: this.hostAnimator.getState(),
        hostFrame: this.hostAnimator.getCurrentFrame(),
        correctCount: this.correctCount,
        wrongCount: this.wrongCount,
      },
    };
  }

  private exposeWindowHandle(): void {
    const self = this;
    window.game = {
      get state() {
        return self.getPublicState();
      },
      sim(seconds: number) {
        const steps = Math.max(1, Math.ceil(seconds / (1 / 60)));
        const dt = seconds / steps;
        for (let i = 0; i < steps; i++) {
          self.step(dt);
        }
      },
      pause() {
        self.paused = true;
      },
      resume() {
        self.paused = false;
      },
      start() {
        self.startRun();
      },
      answer(index: number) {
        if (self.lightningPhase === 'active') {
          self.submitLightningAnswer(index);
        } else {
          self.submitAnswer(index);
        }
      },
      replayAudio() {
        self.replayCurrentAudio();
      },
    };
  }
}

async function bootstrap(): Promise<void> {
  try {
    await document.fonts.ready;
  } catch {
    // Proceed even if font readiness rejects.
  }
  new NinetiesSomethingGame();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => void bootstrap(), { once: true });
} else {
  void bootstrap();
}
