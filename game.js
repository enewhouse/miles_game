// game.js - The Great Pickle Toss (improved)
// Local 2-player arena brawler: Benji & Miles hurl pickles at each other.

'use strict';

// ============================================================
// 1. Canvas + view (retina-aware logical coordinates)
// ============================================================
const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');

const view = { width: 800, height: 600, dpr: 1 };

function resizeCanvas() {
    readSafeArea();
    const w = document.documentElement.clientWidth || window.innerWidth;
    const h = document.documentElement.clientHeight || window.innerHeight;
    view.width = Math.max(320, w);
    view.height = Math.max(240, h);
    view.dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));

    canvas.width = Math.round(view.width * view.dpr);
    canvas.height = Math.round(view.height * view.dpr);
    canvas.style.width = view.width + 'px';
    canvas.style.height = view.height + 'px';

    state.players.forEach((player) => {
        player.x = Math.max(0, Math.min(view.width - player.width, player.x));
        player.y = Math.max(0, Math.min(view.height - player.height, player.y));
    });
}

function handleResize() {
    resizeCanvas();
    if (!isPortraitTouch()) state.ui.rotateDismissed = false;
    decorations.init();
    generateObstacles();
    state.players.forEach((player) => {
        const safe = findSafePlayerPosition(player.x, player.y, player.width, player.height);
        player.x = safe.x;
        player.y = safe.y;
    });
}

// ============================================================
// 2. Constants
// ============================================================
const RESPAWN_INVULN_MS = 800;
const PLAYER_MAX_HEALTH = 5;
const OBSTACLE_COUNT = 7;
const OBSTACLE_MIN_HP = 2;
const OBSTACLE_MAX_HP = 10; // clamped low so cover actually breaks within a round
const SPAWN_CLEARANCE = 12;
const POWERUP_HEAL = 2;
const POWERUP_DURATION_MS = 10000;
const POWERUP_SPAWN_MIN_MS = 6000;
const POWERUP_SPAWN_MAX_MS = 14000;
const POWERUP_COLLISION_RADIUS = 24;
const SHIELD_DRAIN_PER_SEC = 0.5;
const SHIELD_REGEN_PER_SEC = 0.22;
const SHIELD_MIN_TO_START = 0.25;
const SHIELD_BLOCK_COST = 0.15;
const DEBUG = /[?&]debug=1/.test(window.location.search);
const isTouchDevice = Boolean(
    (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
    'ontouchstart' in window ||
    (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0)
);

let safeArea = { top: 0, bottom: 0, left: 0, right: 0 };

function readSafeArea() {
    safeArea = { top: 0, bottom: 0, left: 0, right: 0 };
    try {
        if (!document.body) return;
        const probe = document.createElement('div');
        probe.style.cssText = 'position:fixed;top:0;left:0;visibility:hidden;pointer-events:none;width:0;height:0;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom);padding-left:env(safe-area-inset-left);padding-right:env(safe-area-inset-right);';
        document.body.appendChild(probe);
        const cs = getComputedStyle(probe);
        safeArea = {
            top: parseFloat(cs.paddingTop) || 0,
            bottom: parseFloat(cs.paddingBottom) || 0,
            left: parseFloat(cs.paddingLeft) || 0,
            right: parseFloat(cs.paddingRight) || 0
        };
        probe.remove();
    } catch (e) { /* ignore */ }
}

// ============================================================
// 3. State
// ============================================================
const state = {
    phase: 'start', // start | playing | roundTransition | gameover
    players: [],
    projectiles: [],
    particles: [],
    obstacles: [],
    floatingTexts: [],
    scores: { benji: 0, miles: 0 },
    roundWins: { benji: 0, miles: 0 },
    healths: { benji: PLAYER_MAX_HEALTH, miles: PLAYER_MAX_HEALTH },
    combos: { benji: 0, miles: 0 },
    comboNames: { benji: '', miles: '' },
    lastComboTime: { benji: 0, miles: 0 },
    assets: { benji: new Image(), miles: new Image(), bg: new Image() },
    roundsToWin: 2,
    gameDuration: 90, // seconds per round
    startTime: 0,
    roundNumber: 1,
    roundTransitionUntil: 0,
    roundTransitionStart: 0,
    roundTransitionText: '',
    _countdownStage: -1,
    _goFlashUntil: 0,
    _nextHeartbeatAt: 0,
    _winnerKey: null,
    gameOverTitle: '',
    gameOverLines: [],
    shake: { mag: 0, start: 0, dur: 1 },
    hitStopUntil: 0,
    damageFlashUntil: 0,
    mode: '2p', // '1p' | '2p'
    onePHuman: 'benji', // 'benji' | 'miles' — which character the human plays in 1p mode
    paused: false,
    slowMoUntil: 0,
    koUntil: 0,
    koText: '',
    koPending: false,
    debris: [],
    farts: [],
    ui: { resetButton: null, menuButton: null, modeButtons: [], rotateButton: null, soundBlocked: false, rotateDismissed: false }
};

function validateAndRepairState() {
    if (!Array.isArray(state.players)) state.players = [];
    if (!Array.isArray(state.projectiles)) state.projectiles = [];
    if (!Array.isArray(state.particles)) state.particles = [];
    if (!Array.isArray(state.obstacles)) state.obstacles = [];
    if (!Array.isArray(state.floatingTexts)) state.floatingTexts = [];

    if (!state.scores || typeof state.scores !== 'object') state.scores = {};
    if (!state.healths || typeof state.healths !== 'object') state.healths = {};
    if (!state.roundWins || typeof state.roundWins !== 'object') state.roundWins = {};
    if (!state.combos || typeof state.combos !== 'object') state.combos = {};
    if (!state.comboNames || typeof state.comboNames !== 'object') state.comboNames = {};
    if (!state.lastComboTime || typeof state.lastComboTime !== 'object') state.lastComboTime = {};
    if (!state.ui || typeof state.ui !== 'object') state.ui = {};
    if (!Array.isArray(state.gameOverLines)) state.gameOverLines = [];
    if (typeof state.gameOverTitle !== 'string') state.gameOverTitle = '';
    const validPhases = ['start', 'playing', 'roundTransition', 'gameover'];
    if (validPhases.indexOf(state.phase) === -1) state.phase = 'start';
    if (typeof state.roundTransitionUntil !== 'number') state.roundTransitionUntil = 0;
    if (typeof state.roundTransitionText !== 'string') state.roundTransitionText = '';
    if (!state.shake || typeof state.shake !== 'object') state.shake = { mag: 0, start: 0, dur: 1 };
    if (typeof state.hitStopUntil !== 'number') state.hitStopUntil = 0;
    if (typeof state.damageFlashUntil !== 'number') state.damageFlashUntil = 0;
    if (!state.ui.resetButton || typeof state.ui.resetButton !== 'object') state.ui.resetButton = null;
    if (!state.ui.menuButton || typeof state.ui.menuButton !== 'object') state.ui.menuButton = null;
    if (!state.ui.rotateButton || typeof state.ui.rotateButton !== 'object') state.ui.rotateButton = null;
    if (typeof state.ui.soundBlocked !== 'boolean') state.ui.soundBlocked = false;
    if (typeof state.ui.rotateDismissed !== 'boolean') state.ui.rotateDismissed = false;
    if (!Array.isArray(state.ui.modeButtons)) state.ui.modeButtons = [];
    if (!Array.isArray(state.ui.characterButtons)) state.ui.characterButtons = [];
    if (state.mode !== '1p' && state.mode !== '2p') state.mode = '2p';
    if (state.onePHuman !== 'benji' && state.onePHuman !== 'miles') state.onePHuman = 'benji';
    if (typeof state.paused !== 'boolean') state.paused = false;
    if (typeof state.roundNumber !== 'number' || !Number.isFinite(state.roundNumber) || state.roundNumber < 1) state.roundNumber = 1;
    if (typeof state.roundTransitionStart !== 'number') state.roundTransitionStart = 0;
    if (typeof state._countdownStage !== 'number') state._countdownStage = -1;
    if (typeof state._goFlashUntil !== 'number') state._goFlashUntil = 0;
    if (typeof state._nextHeartbeatAt !== 'number') state._nextHeartbeatAt = 0;
    if (state._winnerKey !== null && state._winnerKey !== 'benji' && state._winnerKey !== 'miles') state._winnerKey = null;
    if (typeof state.slowMoUntil !== 'number') state.slowMoUntil = 0;
    if (typeof state.koUntil !== 'number') state.koUntil = 0;
    if (typeof state.koText !== 'string') state.koText = '';
    if (typeof state.koPending !== 'boolean') state.koPending = false;
    if (!Array.isArray(state.debris)) state.debris = [];
    state.debris = state.debris.filter((d) => d && Number.isFinite(d.x) && Number.isFinite(d.y));
    if (!Array.isArray(state.farts)) state.farts = [];
    state.farts = state.farts.filter((f) => f && Number.isFinite(f.x) && Number.isFinite(f.y) && Number.isFinite(f.age));

    ['benji', 'miles'].forEach((key) => {
        if (typeof state.scores[key] !== 'number') state.scores[key] = 0;
        if (typeof state.roundWins[key] !== 'number') state.roundWins[key] = 0;
        if (typeof state.healths[key] !== 'number') state.healths[key] = PLAYER_MAX_HEALTH;
        if (typeof state.combos[key] !== 'number') state.combos[key] = 0;
        if (typeof state.comboNames[key] !== 'string') state.comboNames[key] = '';
        if (typeof state.lastComboTime[key] !== 'number') state.lastComboTime[key] = 0;
    });

    state.obstacles = state.obstacles
        .filter((obs) => Number.isFinite(obs.x) && Number.isFinite(obs.y) && Number.isFinite(obs.width) && Number.isFinite(obs.height))
        .map((obs) => {
            const normalizedMaxHp = Number.isFinite(obs.maxHp)
                ? Math.max(OBSTACLE_MIN_HP, Math.min(OBSTACLE_MAX_HP, Math.floor(obs.maxHp)))
                : OBSTACLE_MIN_HP;
            const normalizedHp = Number.isFinite(obs.hp)
                ? Math.max(0, Math.min(normalizedMaxHp, Math.floor(obs.hp)))
                : normalizedMaxHp;
            return Object.assign({}, obs, { maxHp: normalizedMaxHp, hp: normalizedHp });
        });
}

// ============================================================
// 4. Utilities
// ============================================================
function randomInt(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
}

function overlapsRect(a, b, padding) {
    padding = padding || 0;
    return !(
        a.x + a.width + padding < b.x ||
        a.x > b.x + b.width + padding ||
        a.y + a.height + padding < b.y ||
        a.y > b.y + b.height + padding
    );
}

function circleIntersectsRect(cx, cy, radius, rect) {
    const closestX = Math.max(rect.x, Math.min(cx, rect.x + rect.width));
    const closestY = Math.max(rect.y, Math.min(cy, rect.y + rect.height));
    const dx = cx - closestX;
    const dy = cy - closestY;
    return dx * dx + dy * dy <= radius * radius;
}

function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
}

function formatTime(seconds) {
    seconds = Math.max(0, Math.ceil(seconds));
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return m + ':' + (s < 10 ? '0' : '') + s;
}

function drawRoundRect(c, x, y, w, h, r) {
    c.beginPath();
    if (typeof c.roundRect === 'function') {
        c.roundRect(x, y, w, h, r);
    } else {
        c.moveTo(x + r, y);
        c.arcTo(x + w, y, x + w, y + h, r);
        c.arcTo(x + w, y + h, x, y + h, r);
        c.arcTo(x, y + h, x, y, r);
        c.arcTo(x, y, x + w, y, r);
        c.closePath();
    }
}

function clampSafe(v, lo, hi) {
    const n = Number(v);
    if (!Number.isFinite(n)) return lo;
    return Math.max(lo, Math.min(hi, n));
}

// ============================================================
// 5. Audio (Web Audio, synthesized; unlocked on first gesture)
// ============================================================
const audio = {
    ctx: null,
    masterGain: null,
    musicGain: null,
    noiseBuffer: null,
    volume: 0.6,
    muted: false,
    musicPlaying: false,
    _musicTimer: null,
    _musicNextTime: 0,
    _musicStep: 0,
    tension: 0,
    ambientOn: false,
    _ambientTimer: null,
    _ambientNextAt: 0,

    ensure() {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        if (!this.ctx) {
            this.ctx = new AC();
            this.masterGain = this.ctx.createGain();
            this.masterGain.gain.value = this.muted ? 0 : this.volume;
            this.masterGain.connect(this.ctx.destination);

            this.musicGain = this.ctx.createGain();
            this.musicGain.gain.value = 0.16;
            this.musicGain.connect(this.masterGain);

            const len = Math.floor(this.ctx.sampleRate * 1);
            const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
            const data = buf.getChannelData(0);
            for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
            this.noiseBuffer = buf;
        }
        if (this.ctx.state === 'suspended') this.ctx.resume();
    },

    setMuted(m) {
        this.muted = m;
        if (this.masterGain && this.ctx) {
            this.masterGain.gain.setTargetAtTime(m ? 0 : this.volume, this.ctx.currentTime, 0.02);
        }
        try { localStorage.setItem('gpt_muted', m ? '1' : '0'); } catch (e) {}
    },

    toggleMute() {
        this.ensure();
        this.setMuted(!this.muted);
        return this.muted;
    },

    // Probe whether the context is actually running (iOS can silently keep it
    // 'suspended'). Called from a gesture handler; result lands shortly after.
    checkSoundStatus() {
        if (!this.ctx) return;
        setTimeout(() => {
            if (!this.ctx) return;
            state.ui.soundBlocked = this.ctx.state !== 'running';
        }, 350);
    },

    playTone(freq, dur, opts) {
        if (!this.ctx) return;
        opts = opts || {};
        const t0 = this.ctx.currentTime + (opts.when || 0);
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = opts.type || 'sine';
        osc.frequency.setValueAtTime(Math.max(1, freq), t0);
        if (opts.slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(1, opts.slideTo), t0 + dur);
        const peak = opts.gain != null ? opts.gain : 0.2;
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t0 + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        osc.connect(g);
        g.connect(opts.dest || this.masterGain);
        osc.start(t0);
        osc.stop(t0 + dur + 0.03);
    },

    playNoise(dur, opts) {
        if (!this.ctx) return;
        opts = opts || {};
        const t0 = this.ctx.currentTime + (opts.when || 0);
        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        const f = this.ctx.createBiquadFilter();
        f.type = opts.filterType || 'bandpass';
        f.frequency.setValueAtTime(Math.max(1, opts.filterFreq || 1000), t0);
        if (opts.slideTo) f.frequency.exponentialRampToValueAtTime(Math.max(1, opts.slideTo), t0 + dur);
        f.Q.value = opts.q != null ? opts.q : 1;
        const g = this.ctx.createGain();
        const peak = opts.gain != null ? opts.gain : 0.3;
        g.gain.setValueAtTime(Math.max(0.0002, peak), t0);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        src.connect(f);
        f.connect(g);
        g.connect(opts.dest || this.masterGain);
        src.start(t0);
        src.stop(t0 + dur + 0.03);
    },

    sfx: {
        throwFor(key) {
            const heavy = key === 'benji';
            audio.playNoise(0.18, { filterType: 'bandpass', filterFreq: heavy ? 700 : 1400, slideTo: heavy ? 250 : 500, gain: 0.22 });
            audio.playTone(heavy ? 300 : 620, 0.12, { type: 'triangle', gain: 0.12, slideTo: heavy ? 180 : 420 });
        },
        hitFor(key) {
            const heavy = key === 'benji';
            audio.playTone(heavy ? 130 : 220, 0.18, { type: 'sine', gain: 0.35, slideTo: 60 });
            audio.playNoise(0.09, { filterType: 'lowpass', filterFreq: 500, gain: 0.22 });
        },
        crack() {
            audio.playNoise(0.12, { filterType: 'bandpass', filterFreq: 1800, q: 2, gain: 0.24, slideTo: 900 });
            audio.playTone(220, 0.08, { type: 'square', gain: 0.09, slideTo: 140 });
        },
        destroy() {
            audio.playNoise(0.32, { filterType: 'lowpass', filterFreq: 900, gain: 0.34, slideTo: 180 });
            audio.playTone(170, 0.26, { type: 'sawtooth', gain: 0.2, slideTo: 55 });
        },
        chargeTick(ratio) {
            audio.playTone(320 + ratio * 520, 0.05, { type: 'square', gain: 0.07 });
        },
        fullCharge() {
            audio.playTone(880, 0.14, { type: 'triangle', gain: 0.16, slideTo: 1500 });
        },
        roundWin() {
            [523.25, 659.25, 783.99].forEach((f, i) => audio.playTone(f, 0.16, { type: 'triangle', gain: 0.18, when: i * 0.09 }));
        },
        matchWin() {
            [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => audio.playTone(f, 0.22, { type: 'triangle', gain: 0.2, when: i * 0.12 }));
            [523.25, 659.25, 783.99].forEach((f) => audio.playTone(f, 0.5, { type: 'sine', gain: 0.14, when: 0.62 }));
        },
        uiClick() {
            audio.playTone(700, 0.05, { type: 'square', gain: 0.09 });
        },
        portal() {
            audio.playNoise(0.26, { filterType: 'bandpass', filterFreq: 400, q: 1.5, gain: 0.2, slideTo: 1700 });
            audio.playTone(300, 0.26, { type: 'sine', gain: 0.14, slideTo: 950 });
        },
        block() {
            audio.playTone(1250, 0.07, { type: 'square', gain: 0.1, slideTo: 700 });
            audio.playNoise(0.09, { filterType: 'highpass', filterFreq: 2400, gain: 0.2 });
        },
        heal() {
            audio.playTone(523.25, 0.11, { type: 'triangle', gain: 0.17 });
            audio.playTone(659.25, 0.11, { type: 'triangle', gain: 0.17, when: 0.08 });
            audio.playTone(783.99, 0.22, { type: 'triangle', gain: 0.17, when: 0.16 });
        },
        powerup() {
            audio.playTone(392, 0.08, { type: 'square', gain: 0.11 });
            audio.playTone(523.25, 0.08, { type: 'square', gain: 0.11, when: 0.07 });
            audio.playTone(659.25, 0.08, { type: 'square', gain: 0.11, when: 0.14 });
            audio.playTone(1046.5, 0.2, { type: 'sawtooth', gain: 0.09, when: 0.21 });
            audio.playTone(880, 0.06, { type: 'sawtooth', gain: 0.1, when: 0.32, slideTo: 1280 });
            audio.playTone(1280, 0.1, { type: 'sawtooth', gain: 0.09, when: 0.4, slideTo: 760 });
        }
    },

    heartbeat() {
        audio.playTone(46, 0.16, { type: 'sine', gain: 0.5 });
        audio.playTone(38, 0.14, { type: 'sine', gain: 0.4, when: 0.2 });
    },

    ko() {
        audio.playTone(180, 0.5, { type: 'sawtooth', gain: 0.3, slideTo: 40 });
        audio.playNoise(0.5, { filterType: 'lowpass', filterFreq: 800, gain: 0.3, slideTo: 120 });
        audio.playTone(58, 0.55, { type: 'sine', gain: 0.42, when: 0.12 });
    },

    fart() {
        audio.playNoise(0.34, { filterType: 'lowpass', filterFreq: 280, gain: 0.34, slideTo: 70 });
        audio.playTone(92, 0.32, { type: 'triangle', gain: 0.24, slideTo: 46 });
        audio.playTone(235, 0.14, { type: 'sawtooth', gain: 0.09, slideTo: 120, when: 0.08 });
        audio.playNoise(0.18, { filterType: 'bandpass', filterFreq: 560, q: 4, gain: 0.16, slideTo: 210, when: 0.12 });
        audio.playTone(430, 0.07, { type: 'sine', gain: 0.2, when: 0.3, slideTo: 150 });
    },

    meow() {
        audio.playTone(560, 0.14, { type: 'triangle', gain: 0.13, slideTo: 780 });
        audio.playTone(780, 0.18, { type: 'triangle', gain: 0.11, when: 0.13, slideTo: 420 });
    },

    countdownTick(isGo) {
        if (isGo) {
            audio.playTone(880, 0.16, { type: 'triangle', gain: 0.18 });
            audio.playTone(1318.5, 0.28, { type: 'triangle', gain: 0.16, when: 0.06 });
        } else {
            audio.playTone(440, 0.1, { type: 'square', gain: 0.12 });
        }
    },

    startAmbient() {
        if (!this.ctx || this.ambientOn) return;
        this.ambientOn = true;
        this._ambientNextAt = this.ctx.currentTime + 0.8;
        this._ambientTimer = setInterval(() => this._ambientTick(), 250);
    },

    stopAmbient() {
        this.ambientOn = false;
        if (this._ambientTimer) { clearInterval(this._ambientTimer); this._ambientTimer = null; }
    },

    _ambientTick() {
        if (!this.ctx || !this.ambientOn) return;
        const now = this.ctx.currentTime;
        if (now < this._ambientNextAt) return;
        const r = Math.random();
        if (r < 0.5) {
            audio.playNoise(1.5, { filterType: 'lowpass', filterFreq: 300, gain: 0.045 });
        } else if (r < 0.85) {
            const base = 1400 + Math.random() * 1300;
            audio.playTone(base, 0.07, { type: 'sine', gain: 0.04 });
            audio.playTone(base * 1.28, 0.06, { type: 'sine', gain: 0.03, when: 0.11 });
        } else {
            audio.playNoise(0.5, { filterType: 'bandpass', filterFreq: 2100, q: 0.8, gain: 0.02 });
        }
        this._ambientNextAt = now + 1.5 + Math.random() * 3.5;
    },

    startMusic() {
        if (!this.ctx || this.musicPlaying) return;
        this.musicPlaying = true;
        this._musicStep = 0;
        this._musicNextTime = this.ctx.currentTime + 0.1;
        const chords = [
            { bass: 130.81, notes: [523.25, 659.25, 783.99] },
            { bass: 98.0, notes: [587.33, 739.99, 880.0] },
            { bass: 110.0, notes: [440.0, 523.25, 659.25] },
            { bass: 87.31, notes: [523.25, 659.25, 783.99] }
        ];
        const tick = () => {
            if (!this.musicPlaying || !this.ctx) return;
            const tension = clampSafe(this.tension, 0, 1);
            const stepDur = 0.28 - tension * 0.075;
            while (this._musicNextTime < this.ctx.currentTime + 0.4) {
                const step = this._musicStep % 8;
                const chord = chords[Math.floor(this._musicStep / 8) % chords.length];
                const when = this._musicNextTime - this.ctx.currentTime;
                if (step === 0 || step === 4) {
                    audio.playTone(chord.bass, stepDur * 1.8, { type: 'sine', gain: 0.5, when: when, dest: this.musicGain });
                }
                const n = chord.notes[step % chord.notes.length];
                audio.playTone(n, stepDur * 0.9, { type: 'triangle', gain: 0.22, when: when, dest: this.musicGain });
                if (tension > 0.04 && step % 2 === 0) {
                    audio.playTone(50 + tension * 14, stepDur * 1.5, { type: 'sine', gain: 0.45 * tension, when: when, dest: this.musicGain });
                }
                this._musicStep++;
                this._musicNextTime += stepDur;
            }
        };
        tick();
        this._musicTimer = setInterval(tick, 120);
    },

    stopMusic() {
        this.musicPlaying = false;
        if (this._musicTimer) { clearInterval(this._musicTimer); this._musicTimer = null; }
    }
};

// ============================================================
// 6. Input
// ============================================================
const keys = {};

function clearTouchInput() {
    touchState.forEach((t) => { for (const k in t) t[k] = false; });
    touchPointers.clear();
}

function togglePause() {
    if (state.phase !== 'playing' && state.phase !== 'roundTransition') return;
    state.paused = !state.paused;
    if (state.paused) {
        audio.stopMusic();
        audio.stopAmbient();
        for (const k in keys) keys[k] = false;
        clearTouchInput();
    } else {
        audio.ensure();
        audio.startMusic();
        audio.startAmbient();
    }
    audio.sfx.uiClick();
}

// ---- touch controls ----
const touchState = [
    { up: false, down: false, left: false, right: false, shoot: false, block: false },
    { up: false, down: false, left: false, right: false, shoot: false, block: false }
];
const touchPointers = new Map();
const touchInput = { seen: false };

// proportional UI density for narrow screens (phones). 1.0 on desktop.
function uiScale() {
    if (view.width < 400) return 0.6;
    if (view.width < 480) return 0.72;
    if (view.width < 620) return 0.84;
    return 1;
}

function hudPanelSize() {
    const narrow = view.width < 560;
    return {
        w: narrow ? Math.min(156, Math.floor((view.width - 40) / 2 - 4)) : 210,
        h: narrow ? 54 : 64,
        narrow
    };
}

function touchButtonsFor() {
    const narrow = view.width < 560;
    const list = [];
    const bottomPad = 6 + safeArea.bottom;
    const dpadR = narrow ? 26 : 32;
    const shootR = state.mode === '2p' ? 32 : (narrow ? 38 : 44);
    const pauseR = narrow ? 16 : 20;
    const muteR = narrow ? 13 : 16;
    const offset = narrow ? 46 : 54;
    const dpadY = view.height - (narrow ? 108 : 128) - bottomPad;
    const dpadX = narrow ? 86 : 98;
    const leftCx = dpadX + safeArea.left;
    const rightCx = view.width - dpadX - safeArea.right;
    const shootY = view.height - (narrow ? 100 : 116) - bottomPad;
    const blockR = Math.round(shootR * 0.72);

    ['up', 'down', 'left', 'right'].forEach((control) => {
        const dx = control === 'left' ? -offset : control === 'right' ? offset : 0;
        const dy = control === 'up' ? -offset : control === 'down' ? offset : 0;
        list.push({ side: 0, control, x: leftCx + dx, y: dpadY + dy, r: dpadR });
    });

    if (state.mode === '2p') {
        // each THROW sits directly above its own d-pad: no center clutter
        const throwY = dpadY - offset - 70;
        list.push({ side: 0, control: 'shoot', x: leftCx, y: throwY, r: shootR });
        list.push({ side: 0, control: 'block', x: leftCx + shootR + blockR + 10, y: throwY, r: blockR });

        ['up', 'down', 'left', 'right'].forEach((control) => {
            const dx = control === 'left' ? -offset : control === 'right' ? offset : 0;
            const dy = control === 'up' ? -offset : control === 'down' ? offset : 0;
            list.push({ side: 1, control, x: rightCx + dx, y: dpadY + dy, r: dpadR });
        });
        list.push({ side: 1, control: 'shoot', x: rightCx, y: throwY, r: shootR });
        list.push({ side: 1, control: 'block', x: rightCx - shootR - blockR - 10, y: throwY, r: blockR });
    } else {
        const throwX = leftCx + (narrow ? 116 : 132);
        list.push({ side: 0, control: 'shoot', x: throwX, y: shootY, r: shootR });
        list.push({ side: 0, control: 'block', x: throwX, y: shootY - shootR - blockR - 10, r: blockR });
    }

    const btnY = view.height - (narrow ? 30 : 34) - safeArea.bottom;
    list.push({ side: -1, control: 'pause', x: view.width / 2 - (narrow ? 38 : 40), y: btnY, r: pauseR });
    list.push({ side: -1, control: 'mute', x: view.width / 2 + (narrow ? 38 : 40), y: btnY, r: muteR });
    return list;
}

function findTouchButton(p) {
    let best = null, bestDist = Infinity;
    for (const b of touchButtonsFor()) {
        const d = Math.hypot(p.x - b.x, p.y - b.y);
        if (d <= b.r + 6 && d < bestDist) { best = b; bestDist = d; }
    }
    return best;
}

function touchLabel(control) {
    switch (control) {
        case 'up': return '▲';
        case 'down': return '▼';
        case 'left': return '◀';
        case 'right': return '▶';
        case 'shoot': return 'THROW';
        case 'block': return 'BLOCK';
        case 'pause': return 'II';
        case 'mute': return audio.muted ? 'MUTE' : '♪';
        default: return '';
    }
}

// consistent vector arrows for every d-pad direction
function drawArrowIcon(c, control, cx, cy, size, color) {
    const angle = control === 'up' ? 0 : control === 'right' ? Math.PI / 2 : control === 'down' ? Math.PI : -Math.PI / 2;
    c.save();
    c.translate(cx, cy);
    c.rotate(angle);
    c.fillStyle = color;
    c.beginPath();
    c.moveTo(0, -size);
    c.lineTo(size * 0.78, size * 0.72);
    c.lineTo(-size * 0.78, size * 0.72);
    c.closePath();
    c.fill();
    c.restore();
}

function drawTouchControls(c) {
    if (!isTouchDevice && !touchInput.seen) return;
    if (state.phase !== 'playing' && state.phase !== 'roundTransition') return;
    const btns = touchButtonsFor();
    c.save();
    btns.forEach((b) => {
        const pressed = b.control === 'pause'
            ? state.paused
            : b.control === 'mute'
                ? audio.muted
                : Boolean(touchState[b.side] && touchState[b.side][b.control]);
        c.globalAlpha = pressed ? 0.8 : 0.42;
        c.beginPath();
        c.arc(b.x, b.y, b.r, 0, Math.PI * 2);
        c.fillStyle = pressed ? 'rgba(255, 215, 0, 0.45)' : 'rgba(10, 20, 8, 0.55)';
        c.fill();
        c.lineWidth = 2;
        c.strokeStyle = pressed ? '#FFD700' : 'rgba(255,255,255,0.65)';
        c.stroke();
        c.globalAlpha = 1;
        if (b.control === 'up' || b.control === 'down' || b.control === 'left' || b.control === 'right') {
            drawArrowIcon(c, b.control, b.x, b.y, Math.round(b.r * 0.5), '#fff');
        } else if (b.control === 'pause' && state.paused) {
            drawArrowIcon(c, 'right', b.x, b.y, Math.round(b.r * 0.55), '#fff');
        } else {
            c.fillStyle = '#fff';
            c.font = (b.control === 'shoot' || b.control === 'block') ? 'bold ' + Math.round(b.r * 0.42) + 'px monospace' : 'bold ' + Math.round(b.r * 0.55) + 'px sans-serif';
            c.textAlign = 'center';
            c.textBaseline = 'middle';
            c.fillText(touchLabel(b.control), b.x, b.y + 1);
        }
    });
    c.restore();
}

function buildEffKeys(index, touchSide) {
    const t = touchState[touchSide != null && touchSide >= 0 ? touchSide : index];
    if (!t || !Object.keys(t).some((k) => t[k])) return keys;
    const player = state.players[index];
    if (!player) return keys;
    const eff = Object.assign({}, keys);
    for (const action of Object.keys(t)) {
        if (t[action] && player.controls[action]) eff[player.controls[action]] = true;
    }
    return eff;
}

function isTouchPointer(e) {
    return e.pointerType === 'touch' || e.pointerType === 'pen';
}

canvas.addEventListener('pointerdown', (e) => {
    if (!isTouchPointer(e)) return;
    audio.ensure();
    touchInput.seen = true;
    const p = canvasPointFromEvent(e);
    if (shouldShowRotateHint()) {
        e.preventDefault();
        const rb = state.ui.rotateButton;
        if (rb && p.x >= rb.x && p.x <= rb.x + rb.width && p.y >= rb.y && p.y <= rb.y + rb.height) {
            state.ui.rotateDismissed = true;
            audio.sfx.uiClick();
        }
        return;
    }
    if (state.phase !== 'playing' && state.phase !== 'roundTransition') return;
    e.preventDefault();

    // menu button while paused (any touch path)
    if (state.paused && state.ui.menuButton && p.x >= state.ui.menuButton.x && p.x <= state.ui.menuButton.x + state.ui.menuButton.width && p.y >= state.ui.menuButton.y && p.y <= state.ui.menuButton.y + state.ui.menuButton.height) {
        goToMainMenu();
        return;
    }

    const btn = findTouchButton(p);
    if (!btn) {
        if (state.phase === 'roundTransition' && state.ui.menuButton && p.x >= state.ui.menuButton.x && p.x <= state.ui.menuButton.x + state.ui.menuButton.width && p.y >= state.ui.menuButton.y && p.y <= state.ui.menuButton.y + state.ui.menuButton.height) {
            goToMainMenu();
        }
        return;
    }
    if (btn.control === 'pause') {
        togglePause();
        return;
    }
    if (btn.control === 'mute') {
        audio.ensure();
        audio.toggleMute();
        audio.sfx.uiClick();
        return;
    }
    if (state.paused) return;
    touchState[btn.side][btn.control] = true;
    touchPointers.set(e.pointerId, { side: btn.side, control: btn.control });
});

canvas.addEventListener('pointermove', (e) => {
    if (!isTouchPointer(e)) return;
    const rec = touchPointers.get(e.pointerId);
    if (!rec) return;
    const p = canvasPointFromEvent(e);
    const btn = findTouchButton(p);
    if (!btn || btn.side !== rec.side) return;
    if (btn.control !== rec.control) {
        touchState[rec.side][rec.control] = false;
        rec.control = btn.control;
        touchState[btn.side][btn.control] = true;
    }
});

function releaseTouchPointer(e) {
    if (!isTouchPointer(e)) return;
    const rec = touchPointers.get(e.pointerId);
    if (!rec) return;
    touchState[rec.side][rec.control] = false;
    touchPointers.delete(e.pointerId);
}

canvas.addEventListener('pointerup', releaseTouchPointer);
canvas.addEventListener('pointercancel', releaseTouchPointer);
canvas.addEventListener('pointerleave', releaseTouchPointer);

function setMode(mode) {
    state.mode = mode === '1p' ? '1p' : '2p';
    try { localStorage.setItem('gpt_mode', state.mode); } catch (e) {}
    applyMode();
    clearTouchInput();
    audio.sfx.uiClick();
}

function capName(key) {
    return key === 'miles' ? 'Miles' : 'Benji';
}

function applyMode() {
    const isOneP = state.mode === '1p';
    const humanIndex = isOneP ? (state.onePHuman === 'miles' ? 1 : 0) : -1;
    state.players.forEach((player, index) => {
        const isHuman = isOneP ? index === humanIndex : true;
        player.aiControl = !isHuman;
        if (isHuman) {
            player.controls = isOneP
                ? { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', shoot: ' ', block: 'Shift' }
                : (index === 0
                    ? { up: 'w', down: 's', left: 'a', right: 'd', shoot: ' ', block: 'q' }
                    : { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', shoot: 'Enter', block: 'Shift' });
        } else {
            player.controls = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', shoot: 'Enter', block: 'Shift' };
        }
        if (player.aiControl) ai.reset(player);
    });
}

function setOnePHuman(key) {
    if (key !== 'benji' && key !== 'miles') return;
    const changed = state.onePHuman !== key;
    state.onePHuman = key;
    try { localStorage.setItem('gpt_1p_human', key); } catch (e) {}
    if (state.mode !== '1p') {
        state.mode = '1p';
        try { localStorage.setItem('gpt_mode', '1p'); } catch (e) {}
    }
    applyMode();
    if (changed) audio.sfx.uiClick();
}

window.addEventListener('keydown', (e) => {
    audio.ensure();

    if (state.phase === 'start') {
        if (e.key === '1') { setMode('1p'); return; }
        if (e.key === '2') { setMode('2p'); return; }
        if (e.key === '3') { setOnePHuman('benji'); return; }
        if (e.key === '4') { setOnePHuman('miles'); return; }
        if (e.key === 'm' || e.key === 'M') { audio.toggleMute(); return; }
        if (e.key === 'Escape') return;
        startMatch();
        return;
    }
    if (state.phase === 'gameover' && (e.key === 'r' || e.key === 'R')) {
        e.preventDefault();
        audio.sfx.uiClick();
        startMatch();
        return;
    }
    if (state.phase === 'gameover' && e.key === 'Escape') {
        e.preventDefault();
        goToMainMenu();
        return;
    }
    if (e.key === 'm' || e.key === 'M') {
        audio.toggleMute();
        return;
    }
    if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') {
        togglePause();
        e.preventDefault();
        return;
    }
    if ([' ', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter'].indexOf(e.key) !== -1) {
        e.preventDefault();
    }
    if (!state.paused) keys[e.key] = true;
});

window.addEventListener('keyup', (e) => {
    if ([' ', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter'].indexOf(e.key) !== -1) {
        e.preventDefault();
    }
    keys[e.key] = false;
});

function canvasPointFromEvent(e) {
    const rect = canvas.getBoundingClientRect();
    return {
        x: (e.clientX - rect.left) * (view.width / rect.width),
        y: (e.clientY - rect.top) * (view.height / rect.height)
    };
}

let screenTapHandledByPointer = false;

function handleScreenTap(p) {
    audio.ensure();

    // portrait rotate overlay: only PLAY ANYWAY is clickable
    if (shouldShowRotateHint()) {
        const rb = state.ui.rotateButton;
        if (rb && p.x >= rb.x && p.x <= rb.x + rb.width && p.y >= rb.y && p.y <= rb.y + rb.height) {
            state.ui.rotateDismissed = true;
            audio.sfx.uiClick();
        }
        return;
    }

    // paused: menu button is the only clickable thing
    if (state.paused && state.ui.menuButton && p.x >= state.ui.menuButton.x && p.x <= state.ui.menuButton.x + state.ui.menuButton.width && p.y >= state.ui.menuButton.y && p.y <= state.ui.menuButton.y + state.ui.menuButton.height) {
        goToMainMenu();
        return;
    }

    // round transition: menu button escapes to the main menu
    if (state.phase === 'roundTransition' && state.ui.menuButton && p.x >= state.ui.menuButton.x && p.x <= state.ui.menuButton.x + state.ui.menuButton.width && p.y >= state.ui.menuButton.y && p.y <= state.ui.menuButton.y + state.ui.menuButton.height) {
        goToMainMenu();
        return;
    }

    if (state.phase === 'start') {
        const startBtn = state.ui.startButton;
        if (startBtn && p.x >= startBtn.x && p.x <= startBtn.x + startBtn.width && p.y >= startBtn.y && p.y <= startBtn.y + startBtn.height) {
            audio.sfx.uiClick();
            startMatch();
            return;
        }
        const charBtn = state.ui.characterButtons.find((b) => p.x >= b.x && p.x <= b.x + b.width && p.y >= b.y && p.y <= b.y + b.height);
        if (charBtn) { setOnePHuman(charBtn.key); return; }
        const btn = state.ui.modeButtons.find((b) => p.x >= b.x && p.x <= b.x + b.width && p.y >= b.y && p.y <= b.y + b.height);
        if (btn) { setMode(btn.key); return; }
        startMatch();
        return;
    }
    if (state.phase === 'gameover') {
        if (state.ui.menuButton && p.x >= state.ui.menuButton.x && p.x <= state.ui.menuButton.x + state.ui.menuButton.width && p.y >= state.ui.menuButton.y && p.y <= state.ui.menuButton.y + state.ui.menuButton.height) {
            goToMainMenu();
            return;
        }
        if (state.ui.resetButton) {
            const btn = state.ui.resetButton;
            if (p.x >= btn.x && p.x <= btn.x + btn.width && p.y >= btn.y && p.y <= btn.y + btn.height) {
                audio.sfx.uiClick();
                startMatch();
            }
        }
    }
}

canvas.addEventListener('click', (e) => {
    if (screenTapHandledByPointer) { screenTapHandledByPointer = false; return; }
    handleScreenTap(canvasPointFromEvent(e));
});

canvas.addEventListener('pointerup', (e) => {
    if (!isTouchPointer(e)) return;
    if (state.phase === 'start' || state.phase === 'gameover') {
        screenTapHandledByPointer = true;
        handleScreenTap(canvasPointFromEvent(e));
        return;
    }
    // paused: menu tap (button handled on pointerdown as well — avoid double-fire)
    if (state.paused) {
        if (state.ui.menuButton) {
            const p = canvasPointFromEvent(e);
            if (p.x >= state.ui.menuButton.x && p.x <= state.ui.menuButton.x + state.ui.menuButton.width && p.y >= state.ui.menuButton.y && p.y <= state.ui.menuButton.y + state.ui.menuButton.height) {
                // already handled on pointerdown; swallow the click
                screenTapHandledByPointer = true;
            }
        }
        return;
    }
    // roundTransition: allow taps on the MAIN MENU button
    if (state.phase === 'roundTransition' && state.ui.menuButton) {
        const p = canvasPointFromEvent(e);
        if (p.x >= state.ui.menuButton.x && p.x <= state.ui.menuButton.x + state.ui.menuButton.width && p.y >= state.ui.menuButton.y && p.y <= state.ui.menuButton.y + state.ui.menuButton.height) {
            screenTapHandledByPointer = true;
            goToMainMenu();
        }
    }
});

canvas.addEventListener('mousemove', (e) => {
    const p = canvasPointFromEvent(e);
    if (state.phase === 'start') {
        const inside = state.ui.modeButtons.some((b) => p.x >= b.x && p.x <= b.x + b.width && p.y >= b.y && p.y <= b.y + b.height);
        canvas.style.cursor = inside ? 'pointer' : 'default';
        return;
    }
    if (state.phase !== 'gameover' || !state.ui.resetButton) { canvas.style.cursor = 'default'; return; }
    const btn = state.ui.resetButton;
    const inside = p.x >= btn.x && p.x <= btn.x + btn.width && p.y >= btn.y && p.y <= btn.y + btn.height;
    canvas.style.cursor = inside ? 'pointer' : 'default';
});

// ============================================================
// 7. Obstacles
// ============================================================
function generateObstacles() {
    state.obstacles = [];
    const w = view.width, h = view.height;
    const small = w * h < 500000; // phones
    const zoneW = Math.min(280, w * 0.38);
    const zoneH = Math.min(280, h * 0.34);
    const spawnZones = [
        // top-left spawn corner
        { x: 0, y: 0, width: zoneW, height: zoneH },
        // bottom-right spawn corner
        { x: w - zoneW, y: h - zoneH, width: zoneW, height: zoneH },
        // center band (keep combat readable)
        { x: w / 2 - zoneW * 0.55, y: h * 0.42 - zoneH * 0.5, width: zoneW * 1.1, height: zoneH * 0.95 }
    ];
    const target = Math.min(OBSTACLE_COUNT, Math.max(3, Math.round((w * h) / 125000)));
    const minSize = small ? 62 : 96;
    const maxSize = small ? 128 : 180;
    const minH = small ? 46 : 66;
    const maxH = small ? 92 : 130;

    const maxAttempts = 250;
    let attempts = 0;
    while (state.obstacles.length < target && attempts < maxAttempts) {
        attempts++;
        const width = minSize + Math.random() * (maxSize - minSize);
        const height = minH + Math.random() * (maxH - minH);
        const durability = randomInt(OBSTACLE_MIN_HP, OBSTACLE_MAX_HP);
        const candidate = {
            x: 20 + Math.random() * Math.max(1, w - width - 40),
            y: 20 + Math.random() * Math.max(1, h - height - 40),
            width, height, maxHp: durability, hp: durability,
            wobble: 0
        };
        const inSpawnZone = spawnZones.some((zone) => overlapsRect(candidate, zone, 10));
        const overlapsExisting = state.obstacles.some((obs) => overlapsRect(candidate, obs, 18));
        if (!inSpawnZone && !overlapsExisting) state.obstacles.push(candidate);
    }
}

function getObstacleHit(projectile) {
    return state.obstacles.find((obs) => {
        const closestX = Math.max(obs.x, Math.min(projectile.x, obs.x + obs.width));
        const closestY = Math.max(obs.y, Math.min(projectile.y, obs.y + obs.height));
        const dx = projectile.x - closestX;
        const dy = projectile.y - closestY;
        return dx * dx + dy * dy <= projectile.radius * projectile.radius;
    });
}

function drawObstacles(c) {
    state.obstacles.forEach((obs) => {
        const hpRatio = Math.max(0, obs.hp / obs.maxHp);
        c.save();

        // ground shadow
        c.fillStyle = 'rgba(0, 0, 0, 0.16)';
        c.beginPath();
        c.ellipse(obs.x + obs.width / 2, obs.y + obs.height + 3, obs.width * 0.52, 7, 0, 0, Math.PI * 2);
        c.fill();

        // body (crate) with subtle gradient
        const grad = c.createLinearGradient(obs.x, obs.y, obs.x, obs.y + obs.height);
        if (hpRatio > 0.6) { grad.addColorStop(0, '#7a8a52'); grad.addColorStop(1, '#5d6b3e'); }
        else if (hpRatio > 0.3) { grad.addColorStop(0, '#8a6f45'); grad.addColorStop(1, '#6b5230'); }
        else { grad.addColorStop(0, '#9a5a44'); grad.addColorStop(1, '#713c2c'); }
        c.fillStyle = grad;
        drawRoundRect(c, obs.x, obs.y, obs.width, obs.height, 8);
        c.fill();
        c.strokeStyle = 'rgba(220, 240, 190, 0.5)';
        c.lineWidth = 3;
        c.stroke();

        // top-edge highlight for a bit of depth
        c.strokeStyle = 'rgba(255, 255, 255, 0.28)';
        c.lineWidth = 2;
        c.beginPath();
        c.moveTo(obs.x + 8, obs.y + 2.5);
        c.lineTo(obs.x + obs.width - 8, obs.y + 2.5);
        c.stroke();

        // slats
        c.strokeStyle = 'rgba(210, 230, 180, 0.28)';
        c.lineWidth = 1.5;
        for (let i = 1; i < 4; i++) {
            const y = obs.y + (obs.height / 4) * i;
            c.beginPath();
            c.moveTo(obs.x + 6, y);
            c.lineTo(obs.x + obs.width - 6, y);
            c.stroke();
        }

        // corner bolts
        c.fillStyle = 'rgba(0, 0, 0, 0.28)';
        const inset = 7;
        [[obs.x + inset, obs.y + inset], [obs.x + obs.width - inset, obs.y + inset],
         [obs.x + inset, obs.y + obs.height - inset], [obs.x + obs.width - inset, obs.y + obs.height - inset]].forEach(([bx, by]) => {
            c.beginPath();
            c.arc(bx, by, 2.2, 0, Math.PI * 2);
            c.fill();
        });

        // progressive cracks as hp drops
        if (hpRatio < 1) {
            c.strokeStyle = 'rgba(0, 0, 0, 0.4)';
            c.lineWidth = 2;
            const cx = obs.x + obs.width / 2, cy = obs.y + obs.height / 2;
            const cracks = hpRatio < 0.35 ? 4 : hpRatio < 0.7 ? 2 : 1;
            for (let i = 0; i < cracks; i++) {
                const a = (i / cracks) * Math.PI * 2 + 0.6;
                c.beginPath();
                c.moveTo(cx, cy);
                c.lineTo(cx + Math.cos(a) * obs.width * 0.4, cy + Math.sin(a) * obs.height * 0.4);
                c.stroke();
            }
        }

        // hp bar (only when damaged)
        if (hpRatio < 1) {
            const bw = obs.width - 12;
            c.fillStyle = 'rgba(0,0,0,0.5)';
            c.fillRect(obs.x + 6, obs.y - 8, bw, 5);
            c.fillStyle = hpRatio > 0.5 ? '#7ed957' : hpRatio > 0.25 ? '#f0c94d' : '#e05d5d';
            c.fillRect(obs.x + 6, obs.y - 8, bw * hpRatio, 5);
        }
        c.restore();
    });
}

// ============================================================
// 8. Background + decorations (garden theme)
// ============================================================
const decorations = {
    slices: [],
    clouds: [],
    init() {
        this.slices = [];
        for (let i = 0; i < 14; i++) {
            this.slices.push({
                x: Math.random() * view.width,
                y: Math.random() * view.height,
                vx: (Math.random() - 0.5) * 0.35,
                vy: (Math.random() - 0.5) * 0.35,
                rotation: Math.random() * Math.PI * 2,
                spin: (Math.random() - 0.5) * 0.01,
                size: 16 + Math.random() * 18
            });
        }
        this.clouds = [];
        for (let i = 0; i < 4; i++) {
            this.clouds.push({
                x: Math.random() * view.width,
                y: 36 + Math.random() * Math.max(60, view.height * 0.22),
                speed: 0.06 + Math.random() * 0.1,
                scale: 0.7 + Math.random() * 0.9,
                alpha: 0.28 + Math.random() * 0.22
            });
        }
    },
    update(dt) {
        this.slices.forEach((slice) => {
            slice.x += slice.vx * dt;
            slice.y += slice.vy * dt;
            slice.rotation += slice.spin * dt;
            if (slice.x < -30) slice.x = view.width + 30;
            if (slice.x > view.width + 30) slice.x = -30;
            if (slice.y < -30) slice.y = view.height + 30;
            if (slice.y > view.height + 30) slice.y = -30;
        });
        this.clouds.forEach((cloud) => {
            cloud.x += cloud.speed * dt;
            if (cloud.x - 220 * cloud.scale > view.width) cloud.x = -220 * cloud.scale;
        });
    },
    drawBackground(c, px, py) {
        px = px || 0;
        py = py || 0;

        const bg = state.assets.bg;
        const hasBg = bg && bg.complete && bg.naturalWidth > 0;
        if (hasBg) {
            // cover-fit the painted arena, with a touch of parallax drift
            const scale = Math.max(view.width / bg.naturalWidth, view.height / bg.naturalHeight) * 1.06;
            const dw = bg.naturalWidth * scale;
            const dh = bg.naturalHeight * scale;
            const dx = (view.width - dw) / 2 + clamp(px, -10, 10);
            const dy = (view.height - dh) / 2 + clamp(py, -8, 8);
            c.drawImage(bg, dx, dy, dw, dh);
            // gentle tint so gameplay elements stay readable on top
            c.fillStyle = 'rgba(120, 180, 70, 0.10)';
            c.fillRect(0, 0, view.width, view.height);
            return;
        }

        const g = c.createLinearGradient(0, 0, 0, view.height);
        g.addColorStop(0, '#cdeba6');
        g.addColorStop(0.55, '#a9d878');
        g.addColorStop(1, '#7fbb52');
        c.fillStyle = g;
        c.fillRect(0, 0, view.width, view.height);

        // sun glow (deep parallax layer, nearly fixed)
        const sunX = view.width * 0.78 + px * 0.15;
        const sunY = 96 + py * 0.15;
        const sg = c.createRadialGradient(sunX, sunY, 10, sunX, sunY, 190);
        sg.addColorStop(0, 'rgba(255, 244, 170, 0.75)');
        sg.addColorStop(1, 'rgba(255, 244, 170, 0)');
        c.fillStyle = sg;
        c.fillRect(sunX - 190, sunY - 190, 380, 380);

        // far hedge band (full parallax layer)
        const hy = py * 1.25;
        c.fillStyle = '#4a7c33';
        c.fillRect(-24, -26 + hy, view.width + 48, 62);
        c.fillStyle = '#3d662a';
        c.fillRect(-24, view.height - 30 + hy, view.width + 48, 46);
        c.fillStyle = '#5d8f42';
        for (let i = 0; i < Math.ceil(view.width / 64); i++) {
            const bx = i * 64 - 16 + (i % 2 ? -8 : 0) + px * 1.25;
            c.beginPath();
            c.arc(bx, 30 + hy, 30, Math.PI, 0);
            c.fill();
            c.beginPath();
            c.arc(bx, view.height - 26 + hy, 26, 0, Math.PI);
            c.fill();
        }

        // drifting clouds (mid parallax layer)
        this.clouds.forEach((cloud) => {
            c.save();
            c.globalAlpha = cloud.alpha;
            c.fillStyle = '#ffffff';
            const cx = cloud.x + px * 0.45;
            const cy = cloud.y + py * 0.45;
            const s = cloud.scale;
            c.beginPath();
            c.ellipse(cx, cy, 56 * s, 18 * s, 0, 0, Math.PI * 2);
            c.ellipse(cx - 34 * s, cy + 8 * s, 30 * s, 12 * s, 0, 0, Math.PI * 2);
            c.ellipse(cx + 34 * s, cy + 9 * s, 32 * s, 12 * s, 0, 0, Math.PI * 2);
            c.fill();
            c.restore();
        });

        // soft ground band
        c.fillStyle = 'rgba(60, 110, 40, 0.18)';
        c.fillRect(0, view.height * 0.72, view.width, view.height * 0.28);

        // faint grass strokes
        c.strokeStyle = 'rgba(255,255,255,0.06)';
        c.lineWidth = 2;
        for (let i = 0; i < 24; i++) {
            const x = (i * 97) % view.width;
            const y = view.height * 0.74 + ((i * 53) % Math.max(1, view.height * 0.2));
            c.beginPath();
            c.moveTo(x, y);
            c.quadraticCurveTo(x + 6, y - 10, x + 3, y - 18);
            c.stroke();
        }
    },
    draw(c, px, py) {
        px = px || 0;
        py = py || 0;
        // cucumber slices: pale ring + seeds (near layer, small parallax)
        this.slices.forEach((slice) => {
            c.save();
            c.translate(slice.x + px * 0.15, slice.y + py * 0.15);
            c.rotate(slice.rotation);
            c.globalAlpha = 0.5;
            c.fillStyle = '#e8f5c8';
            c.beginPath();
            c.ellipse(0, 0, slice.size, slice.size * 0.82, 0, 0, Math.PI * 2);
            c.fill();
            c.strokeStyle = '#9cc46a';
            c.lineWidth = 3;
            c.stroke();
            // center + seed pattern
            c.fillStyle = '#cfe6a0';
            c.beginPath();
            c.ellipse(0, 0, slice.size * 0.45, slice.size * 0.36, 0, 0, Math.PI * 2);
            c.fill();
            c.fillStyle = '#8fbf5a';
            for (let i = 0; i < 6; i++) {
                const a = (i / 6) * Math.PI * 2;
                c.beginPath();
                c.ellipse(Math.cos(a) * slice.size * 0.28, Math.sin(a) * slice.size * 0.22, 2.4, 1.5, a, 0, Math.PI * 2);
                c.fill();
            }
            c.restore();
        });
    }
};

// ============================================================
// 9. Particles
// ============================================================
const particles = {
    types: { spawn: '#b6e05a', hit: '#8B4513', score: '#FFD700', fart: '#c8e27a', heal: '#7CFC9A', power: '#FFD700' },
    spawn(x, y, type, count) {
        if (!Array.isArray(state.particles)) state.particles = [];
        const n = count != null ? count : (type === 'spawn' ? 8 : 5);
        for (let i = 0; i < n; i++) {
            state.particles.push({
                x, y,
                vx: (Math.random() - 0.5) * 9,
                vy: (Math.random() - 0.5) * 9,
                life: 1.0,
                decay: 0.012 + Math.random() * 0.02,
                color: this.types[type] || '#8B4513',
                size: 4 + Math.random() * 5
            });
        }
    },
    update(dt) {
        if (!Array.isArray(state.particles)) { state.particles = []; return; }
        state.particles = state.particles.filter((p) => {
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            p.vy += 0.12 * dt; // slight gravity
            p.life -= p.decay * dt;
            return p.life > 0;
        });
    },
    draw(c) {
        if (!Array.isArray(state.particles)) state.particles = [];
        state.particles.forEach((p) => {
            c.save();
            c.globalAlpha = Math.max(0, p.life);
            c.fillStyle = p.color;
            c.beginPath();
            c.arc(p.x, p.y, p.size * Math.max(0.2, p.life), 0, Math.PI * 2);
            c.fill();
            c.restore();
        });
    }
};

function spawnParticles(x, y, type, count) { particles.spawn(x, y, type, count); }

// Obstacle debris (crumble animation)
function spawnObstacleDebris(obs) {
    if (!Array.isArray(state.debris)) state.debris = [];
    const tints = ['#7a8a52', '#5d6b3e', '#8a6f45', '#6b5230'];
    const count = 10 + Math.floor(Math.random() * 4);
    for (let i = 0; i < count; i++) {
        const w = 8 + Math.random() * 14;
        const h = 6 + Math.random() * 12;
        state.debris.push({
            x: obs.x + Math.random() * obs.width,
            y: obs.y + Math.random() * obs.height,
            w, h,
            vx: (Math.random() - 0.5) * 9,
            vy: (Math.random() - 0.7) * 9,
            rot: Math.random() * Math.PI * 2,
            vr: (Math.random() - 0.5) * 0.35,
            life: 1.0,
            decay: 0.014 + Math.random() * 0.014,
            color: tints[Math.floor(Math.random() * tints.length)]
        });
    }
}

function updateDebris(dt) {
    if (!Array.isArray(state.debris)) { state.debris = []; return; }
    state.debris = state.debris.filter((d) => {
        d.x += d.vx * dt;
        d.y += d.vy * dt;
        d.vy += 0.3 * dt;
        d.rot += d.vr * dt;
        d.life -= d.decay * dt;
        return d.life > 0 && d.y < view.height + 60;
    });
}

function drawDebris(c) {
    if (!Array.isArray(state.debris)) return;
    state.debris.forEach((d) => {
        c.save();
        c.globalAlpha = clamp(d.life, 0, 1);
        c.translate(d.x, d.y);
        c.rotate(d.rot);
        c.fillStyle = d.color;
        c.fillRect(-d.w / 2, -d.h / 2, d.w, d.h);
        c.strokeStyle = 'rgba(0,0,0,0.3)';
        c.lineWidth = 1;
        c.strokeRect(-d.w / 2, -d.h / 2, d.w, d.h);
        c.restore();
    });
}

// ============================================================
// 10. Floating text (time-based, animated over frames)
// ============================================================
function addFloatingText(x, y, text, color) {
    state.floatingTexts.push({ x, y, text, color: color || '#FFD700', spawnTime: gameNow });
}

function updateFloatingTexts(now) {
    state.floatingTexts = state.floatingTexts.filter((t) => (now - t.spawnTime) < 1200);
}

function drawFloatingTexts(c, now) {
    state.floatingTexts.forEach((t) => {
        const age = now - t.spawnTime;
        const alpha = clamp(1 - age / 1200, 0, 1);
        const rise = age * 0.045;
        c.save();
        c.globalAlpha = alpha;
        c.fillStyle = t.color;
        c.font = 'bold 18px monospace';
        c.textAlign = 'center';
        c.fillText(t.text, t.x, t.y - rise);
        c.restore();
    });
}

// ============================================================
// 10b. Cat (runs across the screen and lets out big fart bubbles)
// ============================================================
const cat = {
    active: false,
    x: 0,
    y: 0,
    dir: 1,
    speed: 2.6,
    runPhase: 0,
    nextFartAt: 0,
    fartsTotal: 0,
    fartsMade: 0,
    nextSpawnAt: 0
};

function resetCat() {
    cat.active = false;
    cat.x = 0;
    cat.y = 0;
    cat.dir = 1;
    cat.speed = 2.6;
    cat.runPhase = 0;
    cat.nextFartAt = 0;
    cat.fartsTotal = 0;
    cat.fartsMade = 0;
    cat.nextSpawnAt = gameNow + 6000 + Math.random() * 8000;
}

function startCatRun(now) {
    cat.dir = Math.random() < 0.5 ? 1 : -1;
    cat.x = cat.dir === 1 ? -70 : view.width + 70;
    const minY = Math.min(150, view.height * 0.22);
    const maxY = Math.max(minY + 40, view.height - 230);
    cat.y = minY + Math.random() * Math.max(20, maxY - minY);
    cat.speed = 2.6 + Math.random() * 1.6;
    cat.runPhase = Math.random() * Math.PI * 2;
    cat.fartsTotal = 1 + Math.floor(Math.random() * 3);
    cat.fartsMade = 0;
    cat.nextFartAt = now + 700 + Math.random() * 700;
    cat.active = true;
    audio.meow();
}

function spawnFartBubble(now) {
    const rearX = cat.x - cat.dir * 44;
    state.farts.push({
        x: rearX,
        y: cat.y + 6,
        r: 12,
        maxR: 46 + Math.random() * 24,
        growthFrames: 24 + Math.floor(Math.random() * 16),
        age: 0,
        maxLife: 150 + Math.floor(Math.random() * 70),
        vx: cat.dir * (0.4 + Math.random() * 0.25),
        vy: -0.06 - Math.random() * 0.12,
        wobble: Math.random() * Math.PI * 2,
        dead: false
    });
    spawnParticles(rearX, cat.y + 6, 'fart', 6);
    audio.fart();
}

function updateCat(now, dt) {
    if (!cat.active && now >= cat.nextSpawnAt) startCatRun(now);
    if (!cat.active) return;
    cat.x += cat.dir * cat.speed * dt;
    cat.runPhase += 0.42 * dt;
    if (cat.fartsMade < cat.fartsTotal && now >= cat.nextFartAt) {
        spawnFartBubble(now);
        cat.fartsMade++;
        cat.nextFartAt = now + 900 + Math.random() * 1100;
    }
    if (cat.x > view.width + 80 || cat.x < -80) {
        cat.active = false;
        cat.nextSpawnAt = now + 12000 + Math.random() * 14000;
    }
}

function updateFarts(dt) {
    state.farts = state.farts.filter((b) => {
        b.age += dt;
        if (b.age < b.growthFrames) {
            b.r = 12 + (b.maxR - 12) * (b.age / b.growthFrames);
        } else {
            b.r = b.maxR;
        }
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        b.wobble += 0.07 * dt;
        return !b.dead && b.age < b.maxLife;
    });
}

function updateFartHits(now) {
    state.farts.forEach((b) => {
        if (b.dead) return;
        state.players.forEach((player) => {
            if (now < player.invulnerableUntil) return;
            const rect = { x: player.x, y: player.y, width: player.width, height: player.height };
            if (circleIntersectsRect(b.x, b.y, b.r * 0.9, rect)) {
                b.dead = true;
                player.takeFartHit(now);
            }
        });
    });
}

function drawCat(c) {
    if (!cat.active) return;
    const legPh = cat.runPhase;
    const bob = Math.sin(legPh * 2) * 2;
    c.save();
    c.translate(cat.x, cat.y + bob);
    c.scale(cat.dir, 1);

    c.fillStyle = 'rgba(0,0,0,0.25)';
    c.beginPath(); c.ellipse(0, 20, 26, 6, 0, 0, Math.PI * 2); c.fill();

    c.strokeStyle = '#2d2836';
    c.lineWidth = 5;
    c.lineCap = 'round';
    const tailW = Math.sin(legPh * 1.1) * 7;
    c.beginPath();
    c.moveTo(-26, -2);
    c.quadraticCurveTo(-40, -8 + tailW, -34, -24 + tailW);
    c.stroke();

    for (let i = 0; i < 4; i++) {
        const lx = [-14, -4, 8, 16][i];
        const swing = Math.sin(legPh * 2 + (i % 2 === 0 ? 0 : Math.PI)) * 6;
        c.beginPath();
        c.moveTo(lx, 6);
        c.lineTo(lx + swing, 18);
        c.stroke();
    }

    c.fillStyle = '#3a3345';
    c.beginPath(); c.ellipse(0, 0, 28, 16, 0, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#443c50';
    c.beginPath(); c.ellipse(2, 6, 18, 8, 0, 0, Math.PI * 2); c.fill();

    const headX = 26, headY = -10;
    c.fillStyle = '#3a3345';
    c.beginPath(); c.arc(headX, headY, 13, 0, Math.PI * 2); c.fill();
    c.beginPath();
    c.moveTo(headX - 9, headY - 8); c.lineTo(headX - 2, headY - 22); c.lineTo(headX + 1, headY - 8);
    c.closePath(); c.fill();
    c.beginPath();
    c.moveTo(headX + 4, headY - 9); c.lineTo(headX + 11, headY - 22); c.lineTo(headX + 12, headY - 6);
    c.closePath(); c.fill();

    c.fillStyle = '#f28ba8';
    c.beginPath();
    c.moveTo(headX - 6, headY - 9); c.lineTo(headX - 3, headY - 17); c.lineTo(headX - 0.5, headY - 9);
    c.closePath(); c.fill();
    c.beginPath();
    c.moveTo(headX + 6, headY - 10); c.lineTo(headX + 10, headY - 17); c.lineTo(headX + 10.5, headY - 7.5);
    c.closePath(); c.fill();

    c.fillStyle = '#ffe066';
    c.beginPath(); c.arc(headX + 4, headY - 1, 2.6, 0, Math.PI * 2); c.fill();
    c.beginPath(); c.arc(headX + 10, headY - 2, 2.6, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#101018';
    c.beginPath(); c.arc(headX + 4.8, headY - 1, 1.2, 0, Math.PI * 2); c.fill();
    c.beginPath(); c.arc(headX + 10.8, headY - 2, 1.2, 0, Math.PI * 2); c.fill();

    c.strokeStyle = 'rgba(255,255,255,0.6)';
    c.lineWidth = 1.2;
    c.beginPath(); c.moveTo(headX + 10, headY + 3); c.lineTo(headX + 22, headY + 2); c.stroke();
    c.beginPath(); c.moveTo(headX + 10, headY + 5); c.lineTo(headX + 22, headY + 7); c.stroke();

    c.restore();
}

function drawFarts(c) {
    if (!Array.isArray(state.farts)) return;
    state.farts.forEach((b) => {
        const r = b.r * (1 + 0.08 * Math.sin(b.wobble));
        if (r <= 0) return;
        const fadeIn = Math.min(1, b.age / 6);
        const fadeOut = Math.min(1, (b.maxLife - b.age) / 30);
        const alpha = Math.max(0, Math.min(fadeIn, fadeOut));
        if (alpha <= 0) return;
        c.save();
        c.globalAlpha = alpha * 0.9;
        const grad = c.createRadialGradient(b.x - r * 0.3, b.y - r * 0.3, r * 0.15, b.x, b.y, r);
        grad.addColorStop(0, 'rgba(232, 255, 170, 0.75)');
        grad.addColorStop(0.55, 'rgba(196, 231, 130, 0.55)');
        grad.addColorStop(1, 'rgba(150, 200, 90, 0.28)');
        c.fillStyle = grad;
        c.beginPath(); c.arc(b.x, b.y, r, 0, Math.PI * 2); c.fill();
        c.strokeStyle = 'rgba(235, 255, 190, 0.65)';
        c.lineWidth = 2.5;
        c.stroke();
        c.fillStyle = 'rgba(255,255,255,0.5)';
        c.beginPath();
        c.ellipse(b.x - r * 0.32, b.y - r * 0.35, r * 0.28, r * 0.16, -0.6, 0, Math.PI * 2);
        c.fill();
        c.restore();
    });
}

// ============================================================
// 10c. Power-ups (flying banana = heal, flying rooster = weapon power)
// ============================================================
const powerup = {
    active: false,
    kind: 'banana', // 'banana' | 'rooster'
    x: 0,
    y: 0,
    dir: 1,
    speed: 3.4,
    flap: 0,
    bob: 0,
    nextSpawnAt: 0
};

function resetPowerup() {
    powerup.active = false;
    powerup.x = 0;
    powerup.y = 0;
    powerup.dir = 1;
    powerup.speed = 3.4;
    powerup.flap = 0;
    powerup.bob = 0;
    powerup.nextSpawnAt = gameNow + POWERUP_SPAWN_MIN_MS + Math.random() * (POWERUP_SPAWN_MAX_MS - POWERUP_SPAWN_MIN_MS);
}

function startPowerupRun(now) {
    powerup.kind = Math.random() < 0.5 ? 'banana' : 'rooster';
    powerup.dir = Math.random() < 0.5 ? 1 : -1;
    powerup.x = powerup.dir === 1 ? -70 : view.width + 70;
    const minY = Math.min(145, view.height * 0.24);
    const maxY = Math.max(minY + 50, view.height - 200);
    powerup.y = minY + Math.random() * Math.max(20, maxY - minY);
    powerup.speed = 3.0 + Math.random() * 1.6;
    powerup.flap = Math.random() * Math.PI * 2;
    powerup.bob = Math.random() * Math.PI * 2;
    powerup.active = true;
}

function collectPowerup(now) {
    if (!powerup.active) return;
    for (let i = 0; i < state.players.length; i++) {
        const player = state.players[i];
        const rect = { x: player.x, y: player.y, width: player.width, height: player.height };
        if (!circleIntersectsRect(powerup.x, powerup.y, POWERUP_COLLISION_RADIUS, rect)) continue;

        const px = player.x + player.width / 2;
        const py = player.y - 8;

        if (powerup.kind === 'banana') {
            const prev = state.healths[player.stateKey] || 0;
            const gained = Math.min(POWERUP_HEAL, PLAYER_MAX_HEALTH - prev);
            state.healths[player.stateKey] = prev + gained;
            addFloatingText(px, py, gained > 0 ? '+' + gained + ' HP' : 'MAX HP!', '#7CFC9A');
            spawnParticles(powerup.x, powerup.y, 'heal', 14);
            audio.sfx.heal();
        } else {
            player.powerUntil = Math.max(player.powerUntil || 0, now) + POWERUP_DURATION_MS;
            addFloatingText(px, py, 'POWER UP!', '#FFD700');
            spawnParticles(powerup.x, powerup.y, 'power', 18);
            player.squishTarget = 1.3;
            player.squishResetAt = now + 140;
            audio.sfx.powerup();
        }

        powerup.active = false;
        powerup.nextSpawnAt = now + POWERUP_SPAWN_MIN_MS + Math.random() * (POWERUP_SPAWN_MAX_MS - POWERUP_SPAWN_MIN_MS);
        return;
    }
}

function updatePowerup(now, dt) {
    if (!powerup.active && now >= powerup.nextSpawnAt) startPowerupRun(now);
    if (!powerup.active) return;
    powerup.flap += 0.38 * dt;
    powerup.bob += 0.06 * dt;
    powerup.x += powerup.dir * powerup.speed * dt;
    if (powerup.x > view.width + 90 || powerup.x < -90) {
        powerup.active = false;
        powerup.nextSpawnAt = now + POWERUP_SPAWN_MIN_MS + Math.random() * (POWERUP_SPAWN_MAX_MS - POWERUP_SPAWN_MIN_MS);
    }
}

function drawBanana(c) {
    const bob = Math.sin(powerup.bob) * 4;
    const flap = Math.sin(powerup.flap) * 0.75;
    c.save();
    c.translate(powerup.x, powerup.y + bob);
    c.scale(powerup.dir, 1);

    // soft golden glow
    const glow = c.createRadialGradient(0, 0, 4, 0, 0, 34);
    glow.addColorStop(0, 'rgba(255, 232, 110, 0.5)');
    glow.addColorStop(1, 'rgba(255, 232, 110, 0)');
    c.fillStyle = glow;
    c.beginPath(); c.arc(0, 0, 34, 0, Math.PI * 2); c.fill();

    // wings (flap above the body)
    c.save();
    c.rotate(-0.55 - flap * 0.55);
    c.fillStyle = '#fdf6e3';
    c.strokeStyle = '#cbb98a';
    c.lineWidth = 1.5;
    c.beginPath(); c.ellipse(-2, -9, 12, 4.6, -0.25, 0, Math.PI * 2); c.fill(); c.stroke();
    c.restore();
    c.save();
    c.rotate(0.35 + flap * 0.45);
    c.fillStyle = '#fdf6e3';
    c.strokeStyle = '#cbb98a';
    c.lineWidth = 1.5;
    c.beginPath(); c.ellipse(4, -5, 10, 3.8, 0.35, 0, Math.PI * 2); c.fill(); c.stroke();
    c.restore();

    // body (crescent)
    c.save();
    c.rotate(0.18);
    c.fillStyle = '#F6D248';
    c.strokeStyle = '#a97e1f';
    c.lineWidth = 2.5;
    c.beginPath();
    c.moveTo(-17, -4);
    c.quadraticCurveTo(-2, 20, 21, 0);
    c.quadraticCurveTo(14, 6, -6, 3);
    c.quadraticCurveTo(-16, 0, -17, -4);
    c.closePath();
    c.fill();
    c.stroke();
    // brown tips
    c.fillStyle = '#6b4a1f';
    c.beginPath(); c.ellipse(-17, -4, 3.2, 2.2, -0.4, 0, Math.PI * 2); c.fill();
    c.beginPath(); c.ellipse(20.5, 0, 3.4, 2.2, 0.5, 0, Math.PI * 2); c.fill();
    // ridge highlight
    c.strokeStyle = 'rgba(255, 246, 190, 0.85)';
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(-12, -2.5);
    c.quadraticCurveTo(0, 7, 15, -1);
    c.stroke();
    c.restore();

    c.restore();
}

function drawRooster(c) {
    const bob = Math.sin(powerup.bob) * 4;
    const flap = Math.sin(powerup.flap) * 0.6;
    c.save();
    c.translate(powerup.x, powerup.y + bob);
    c.scale(powerup.dir, 1);

    // soft ember glow
    const glow = c.createRadialGradient(0, 0, 4, 0, 0, 36);
    glow.addColorStop(0, 'rgba(255, 170, 70, 0.45)');
    glow.addColorStop(1, 'rgba(255, 170, 70, 0)');
    c.fillStyle = glow;
    c.beginPath(); c.arc(0, 0, 36, 0, Math.PI * 2); c.fill();

    // tail feathers (behind body, sweep backward)
    c.save();
    c.rotate(0.15);
    const tailCols = ['#2f7d4f', '#3a9b5f', '#25683f'];
    for (let i = 0; i < 3; i++) {
        c.strokeStyle = tailCols[i];
        c.lineWidth = 4.5 - i * 0.8;
        c.lineCap = 'round';
        c.beginPath();
        c.moveTo(-6, -2);
        c.quadraticCurveTo(-22 - i * 4, -6 - i * 4, -34 - i * 5, -12 - i * 5);
        c.stroke();
    }
    c.restore();

    // legs
    c.strokeStyle = '#e0a020';
    c.lineWidth = 2.4;
    c.lineCap = 'round';
    c.beginPath(); c.moveTo(-2, 10); c.lineTo(-5, 18); c.stroke();
    c.beginPath(); c.moveTo(5, 10); c.lineTo(8, 18); c.stroke();

    // body
    c.fillStyle = '#c96a2e';
    c.strokeStyle = '#7c3a14';
    c.lineWidth = 2.5;
    c.beginPath(); c.ellipse(-2, 1, 15, 10.5, -0.12, 0, Math.PI * 2); c.fill(); c.stroke();
    c.fillStyle = '#e8a35f';
    c.beginPath(); c.ellipse(-2, 5, 9, 5, -0.1, 0, Math.PI * 2); c.fill();

    // wing (flapping)
    c.save();
    c.translate(-3, -1);
    c.rotate(0.5 + flap * 0.6);
    c.fillStyle = '#a8531f';
    c.strokeStyle = '#7c3a14';
    c.lineWidth = 1.8;
    c.beginPath(); c.ellipse(0, 0, 9, 5, 0, 0, Math.PI * 2); c.fill(); c.stroke();
    c.restore();

    // head + neck
    c.fillStyle = '#e8a35f';
    c.strokeStyle = '#7c3a14';
    c.lineWidth = 2;
    c.beginPath(); c.arc(11, -7, 6.5, 0, Math.PI * 2); c.fill(); c.stroke();

    // comb + wattle + beak
    c.fillStyle = '#e23b2e';
    c.beginPath();
    c.arc(8.5, -13.5, 2.6, 0, Math.PI * 2);
    c.arc(11.5, -15.5, 2.6, 0, Math.PI * 2);
    c.arc(14.5, -13, 2.6, 0, Math.PI * 2);
    c.fill();
    c.beginPath();
    c.moveTo(9, -2);
    c.quadraticCurveTo(11, 3, 14, -2);
    c.closePath(); c.fill();
    c.fillStyle = '#f6c93f';
    c.beginPath();
    c.moveTo(16.5, -7);
    c.lineTo(22.5, -5);
    c.lineTo(16.5, -3.2);
    c.closePath(); c.fill();

    // eye
    c.fillStyle = '#fff';
    c.beginPath(); c.arc(11.5, -8, 2.1, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#14101c';
    c.beginPath(); c.arc(12, -8, 1.1, 0, Math.PI * 2); c.fill();

    c.restore();
}

function drawPowerup(c) {
    if (!powerup.active) return;
    if (powerup.kind === 'banana') drawBanana(c);
    else drawRooster(c);
}

// ============================================================
// 11. Combo system
// ============================================================
const comboSystem = {
    addCombo(playerName) {
        const key = String(playerName).toLowerCase();
        const now = gameNow;
        if (now - (state.lastComboTime[key] || 0) < 2000) {
            state.combos[key] = (state.combos[key] || 0) + 1;
            const lvl = state.combos[key];
            if (lvl === 1) state.comboNames[key] = 'Combo!';
            else if (lvl === 2) state.comboNames[key] = 'Nice!';
            else if (lvl === 3) state.comboNames[key] = 'Pickle Party!';
            else if (lvl === 4) state.comboNames[key] = 'Garden Explosion!';
            else if (lvl >= 5) state.comboNames[key] = 'Unpickle-believable!';
        }
        state.lastComboTime[key] = now;
    },
    reset(playerName) {
        const key = String(playerName).toLowerCase();
        state.combos[key] = 0;
        state.comboNames[key] = '';
    },
    draw(c, playerName, playerIndex, now) {
        const key = String(playerName).toLowerCase();
        const combo = state.combos[key] || 0;
        if (combo <= 0) return;
        const age = now - (state.lastComboTime[key] || 0);
        if (age > 1400) return;
        const narrow = view.width < 560;
        const spreadX = narrow ? view.width * 0.3 : 150;
        const x = playerIndex === 0 ? view.width - spreadX : spreadX;
        const y = narrow ? 128 : 92;
        const popIn = age < 160 ? 1 + ((160 - age) / 160) * 0.6 : 1;
        const alpha = age > 900 ? clamp(1 - (age - 900) / 500, 0, 1) : 1;
        c.save();
        c.globalAlpha = alpha;
        c.translate(x, y);
        c.scale(popIn * uiScale(), popIn * uiScale());
        c.textAlign = 'center';
        c.fillStyle = '#FFD700';
        c.font = 'bold 26px monospace';
        c.fillText('x' + combo, 0, 0);
        c.fillStyle = '#fff';
        c.font = '13px monospace';
        c.fillText(state.comboNames[key] || '', 0, 18);
        c.restore();
    }
};

// ============================================================
// 12. Screen effects (shake, hitstop, damage flash)
// ============================================================
function addShake(mag, ms) {
    state.shake.mag = Math.max(state.shake.mag, mag);
    state.shake.start = gameNow;
    state.shake.dur = ms;
}

function addHitStop(ms) {
    state.hitStopUntil = Math.max(state.hitStopUntil, gameNow + ms);
}

function triggerDamageFlash() {
    state.damageFlashUntil = gameNow + 130;
}

// ============================================================
// 13. AI opponent (one-player mode)
// ============================================================
const ai = {
    holdStart: 0,
    holdFor: 0,
    nextShotAt: 0,

    reset(player) {
        this.holdStart = 0;
        this.holdFor = 0;
        this.nextShotAt = gameNow + 600;
        if (player) {
            player.aiKeys = null;
            this.allocate(player);
        }
    },

    allocate(player) {
        if (!player.aiKeys) {
            player.aiKeys = {};
            if (player.controls.up) player.aiKeys[player.controls.up] = false;
            if (player.controls.down) player.aiKeys[player.controls.down] = false;
            if (player.controls.left) player.aiKeys[player.controls.left] = false;
            if (player.controls.right) player.aiKeys[player.controls.right] = false;
            if (player.controls.shoot) player.aiKeys[player.controls.shoot] = false;
            if (player.controls.block) player.aiKeys[player.controls.block] = false;
        }
        return player.aiKeys;
    },

    resetKeys(k) {
        for (const key in k) k[key] = false;
    },

    update(player, opponent, now) {
        const k = this.allocate(player);
        this.resetKeys(k);

        const dx = opponent.x - player.x;
        const dy = opponent.y - player.y;
        const adx = Math.abs(dx);
        const ady = Math.abs(dy);
        const invulnerable = now < opponent.invulnerableUntil;

        // --- movement ---
        let wantX = 0;
        let wantY = 0;
        if (adx > 260) wantX = Math.sign(dx);
        else if (adx < 120) wantX = -Math.sign(dx);
        if (ady > 36) wantY = Math.sign(dy);

        // obstacle avoidance: probe ahead
        const rectProbe = (mx, my) => ({
            x: clamp(player.x + mx * 44, 0, view.width - player.width),
            y: clamp(player.y + my * 44, 0, view.height - player.height),
            width: player.width, height: player.height
        });
        const blocked = state.obstacles.some((o) => overlapsRect(rectProbe(wantX, wantY), o, 8));
        if (blocked && wantX !== 0) {
            const upFree = !state.obstacles.some((o) => overlapsRect(rectProbe(0, -1), o, 8));
            const downFree = !state.obstacles.some((o) => overlapsRect(rectProbe(0, 1), o, 8));
            wantX = 0;
            if (upFree && downFree) wantY = ady > 30 ? Math.sign(dy) : (Math.random() < 0.5 ? -1 : 1);
            else if (upFree) wantY = -1;
            else if (downFree) wantY = 1;
            else wantY = 0;
        }

        if (wantX > 0 && player.controls.right) k[player.controls.right] = true;
        if (wantX < 0 && player.controls.left) k[player.controls.left] = true;
        if (wantY > 0 && player.controls.down) k[player.controls.down] = true;
        if (wantY < 0 && player.controls.up) k[player.controls.up] = true;

        // --- blocking: raise the shield when a pickle is inbound ---
        let threat = false;
        state.projectiles.forEach((pr) => {
            if (!pr.isActive || pr.ownerKey === player.stateKey || pr.ignorePlayer === player.stateKey) return;
            const pcx = player.x + player.width / 2;
            const pcy = player.y + player.height / 2;
            const towardMe = Math.sign(pcx - pr.x) === Math.sign(pr.vx || 1);
            const dist = Math.hypot(pr.x - pcx, pr.y - pcy);
            if (towardMe && dist < 220) threat = true;
        });
        if (threat && player.shield > 0.3) {
            this.blockUntil = Math.max(this.blockUntil || 0, now + 450);
        }
        const blocking = now < (this.blockUntil || 0) && player.shield > 0.05 && Boolean(player.controls.block);
        if (blocking && player.controls.block) k[player.controls.block] = true;

        // --- shooting ---
        const cooldownOver = now >= this.nextShotAt;
        if (player.isCharging) {
            // aim vertically at the opponent while charging
            if (dy > 30) k[player.controls.down] = true;
            else if (dy < -30) k[player.controls.up] = true;
            const held = now - this.holdStart;
            if (held >= this.holdFor) {
                k[player.controls.shoot] = false; // release
                this.nextShotAt = now + 420 + Math.random() * 420;
            } else {
                k[player.controls.shoot] = true; // keep holding
            }
        } else {
            const wantShoot = cooldownOver && !invulnerable && !blocking && adx < 560 && ady < 110;
            if (wantShoot) {
                this.holdStart = now;
                this.holdFor = 380 + Math.random() * 280;
                k[player.controls.shoot] = true;
            }
        }
    }
};

// ============================================================
// 14. Player
// ============================================================
class Player {
    constructor(x, y, name, image) {
        this.x = x;
        this.y = y;
        this.name = name;
        this.stateKey = String(name).toLowerCase();
        this.image = image;
        this.width = 50;
        this.height = 50;
        this.spriteWidth = 46;
        this.speed = 5;
        this.controls = { up: null, down: null, left: null, right: null, shoot: null };
        this.lastShot = 0;
        this.shootDelay = 300;
        this.maxChargeMs = 650;
        this.isCharging = false;
        this.chargeStartTime = 0;
        this.chargeRatio = 0;
        this._lastChargeTick = 0;
        this.squishScale = 1;
        this.squishTarget = 1;
        this.squishResetAt = 0;
        this.flashAlpha = 0;
        this.invulnerableUntil = 0;
        this.facing = 1;
        this.aiControl = false;
        this.aiKeys = null;
        this.powerUntil = 0;
        this.shield = 1;
        this.isBlocking = false;
    }

    update(keys, now, dt) {
        const previousX = this.x;
        const previousY = this.y;

        // blocking: hold to raise the shield; it drains while held and recharges when down
        const blockHeld = Boolean(keys[this.controls.block]);
        const canBlock = this.isBlocking ? this.shield > 0 : this.shield >= SHIELD_MIN_TO_START;
        if (blockHeld && canBlock) {
            if (this.isCharging) {
                this.isCharging = false;
                this.chargeRatio = 0;
            }
            this.isBlocking = true;
            this.shield = Math.max(0, this.shield - (SHIELD_DRAIN_PER_SEC / 60) * dt);
        } else {
            this.isBlocking = false;
            this.shield = Math.min(1, this.shield + (SHIELD_REGEN_PER_SEC / 60) * dt);
        }

        const moveSpeed = this.speed * (this.isBlocking ? 0.35 : 1);
        if (keys[this.controls.up]) this.y -= moveSpeed * dt;
        if (keys[this.controls.down]) this.y += moveSpeed * dt;
        if (keys[this.controls.left]) this.x -= moveSpeed * dt;
        if (keys[this.controls.right]) this.x += moveSpeed * dt;

        this.x = clamp(this.x, 0, view.width - this.width);
        this.y = clamp(this.y, 0, view.height - this.height);

        const playerRect = { x: this.x, y: this.y, width: this.width, height: this.height };
        if (state.obstacles.some((obs) => overlapsRect(playerRect, obs))) {
            this.x = previousX;
            this.y = previousY;
        }

        // facing
        const opponent = state.players.find((p) => p !== this);
        if (opponent) this.facing = opponent.x >= this.x ? 1 : -1;

        // shooting: hold to charge, release to fire (suppressed while blocking)
        const shootHeld = Boolean(keys[this.controls.shoot]) && !this.isBlocking;
        if (shootHeld) {
            if (!this.isCharging) {
                this.isCharging = true;
                this.chargeStartTime = now;
                this._lastChargeTick = 0;
            }
            const elapsed = now - this.chargeStartTime;
            this.chargeRatio = clamp(elapsed / this.maxChargeMs, 0, 1);
            // charge ticks at 25/50/75/100%
            const tickIndex = Math.floor(this.chargeRatio * 4);
            if (tickIndex > this._lastChargeTick) {
                this._lastChargeTick = tickIndex;
                audio.sfx.chargeTick(this.chargeRatio);
                if (this.chargeRatio >= 1) audio.sfx.fullCharge();
            }
        } else if (this.isCharging) {
            // lastShot === 0 is the "never shot" sentinel (clock origin varies)
            if (this.lastShot === 0 || now - this.lastShot >= this.shootDelay) {
                this.shoot(this.chargeRatio, keys);
                this.lastShot = now;
            }
            this.isCharging = false;
            this.chargeRatio = 0;
        }

        // squash recovery
        if (now > this.squishResetAt) this.squishTarget = 1;
        this.squishScale += (this.squishTarget - this.squishScale) * Math.min(1, 0.25 * dt);
        this.flashAlpha = Math.max(0, this.flashAlpha - 0.06 * dt);

        // reset combo if idle
        if (now - (state.lastComboTime[this.stateKey] || 0) > 5000) {
            state.combos[this.stateKey] = 0;
            state.comboNames[this.stateKey] = '';
        }
    }

    takeDamage(now, sourceProjectile) {
        if (now < this.invulnerableUntil) return false;

        state.healths[this.stateKey]--;
        const svx = sourceProjectile ? sourceProjectile.vx : 0;
        const svy = sourceProjectile ? sourceProjectile.vy : 0;
        this.x += Math.sign(svx || 1) * 24;
        this.y += Math.sign(svy) * 10;
        this.x = clamp(this.x, 0, view.width - this.width);
        this.y = clamp(this.y, 0, view.height - this.height);

        const playerRect = { x: this.x, y: this.y, width: this.width, height: this.height };
        if (state.obstacles.some((obs) => overlapsRect(playerRect, obs))) {
            this.x -= Math.sign(svx || 1) * 24;
            this.y -= Math.sign(svy) * 10;
        }

        this.flashAlpha = 1;
        this.squishTarget = 0.55;
        this.squishResetAt = now + 160;
        audio.sfx.hitFor(this.stateKey);
        spawnParticles(this.x + this.width / 2, this.y + this.height / 2, 'hit', 14);
        this.isCharging = false;
        this.chargeRatio = 0;

        addShake(9, 220);
        addHitStop(70);
        triggerDamageFlash();
        return true;
    }

    takeFartHit(now) {
        if (now < this.invulnerableUntil) return false;
        state.healths[this.stateKey]--;
        this.flashAlpha = 1;
        this.squishTarget = 0.6;
        this.squishResetAt = now + 160;
        this.isCharging = false;
        this.chargeRatio = 0;
        this.invulnerableUntil = now + 500;
        addFloatingText(this.x + this.width / 2, this.y - 6, 'FART!', '#b6e36a');
        addShake(6, 200);
        audio.sfx.hitFor(this.stateKey);
        triggerDamageFlash();
        spawnParticles(this.x + this.width / 2, this.y + this.height / 2, 'hit', 10);
        return true;
    }

    shoot(chargeRatio, keys) {
        const opponent = state.players.find((p) => p !== this);
        const direction = opponent && opponent.x >= this.x ? 1 : -1;
        const speed = 7 + chargeRatio * 3;

        // aim: up/down input at release steers vertical velocity
        let aimVy = 0;
        if (keys[this.controls.up]) aimVy -= 2.6;
        if (keys[this.controls.down]) aimVy += 2.6;
        const spread = (4 - chargeRatio * 3.2) * (1 - Math.abs(aimVy) / 4);
        const velocityX = direction * speed;
        const velocityY = aimVy + (Math.random() - 0.5) * spread;

        const spawnX = this.x + this.width / 2 + direction * (this.width / 2 + 12);
        const spawnY = this.y + this.height / 2;
        const projectile = new Projectile(spawnX, spawnY, velocityX, velocityY, this.stateKey, chargeRatio);
        if (gameNow < this.powerUntil) {
            projectile.powered = true;
            projectile.damage = Math.min(4, projectile.damage + 1);
            projectile.radius = projectile.radius + 4;
            projectile.vx *= 1.12;
            projectile.vy *= 1.12;
        }
        state.projectiles.push(projectile);

        audio.sfx.throwFor(this.stateKey);
        spawnParticles(this.x + this.width / 2, this.y + this.height / 2, 'spawn', 8);

        // throw stretch
        this.squishTarget = 1.25;
        this.squishResetAt = gameNow + 120;
    }

    draw(c, now) {
        const invulnerable = now < this.invulnerableUntil;
        let alpha = 1;
        if (invulnerable && Math.floor(now / 80) % 2 === 0) alpha = 0.45;

        const cx = this.x + this.width / 2;
        const feetY = this.y + this.height;

        // shadow
        c.save();
        c.globalAlpha = 0.22 * alpha;
        c.fillStyle = '#000';
        c.beginPath();
        c.ellipse(cx, feetY, this.spriteWidth * 0.55, this.spriteWidth * 0.18, 0, 0, Math.PI * 2);
        c.fill();
        c.restore();

        if (now < this.powerUntil) {
            const pulse = 0.75 + 0.25 * Math.sin(now / 130);
            c.save();
            c.strokeStyle = 'rgba(255, 215, 0, ' + (0.55 * pulse).toFixed(3) + ')';
            c.lineWidth = 3;
            c.beginPath();
            c.ellipse(cx, feetY, this.spriteWidth * 0.78 * pulse, this.spriteWidth * 0.32 * pulse, 0, 0, Math.PI * 2);
            c.stroke();
            c.restore();
        }

        const img = this.image;
        if (img.complete && img.naturalWidth > 0) {
            const aspect = img.naturalHeight / img.naturalWidth;
            const sw = this.spriteWidth;
            const sh = sw * aspect;
            c.save();
            c.globalAlpha = alpha;
            c.translate(cx, feetY);
            const sx = 1 + (1 - this.squishScale) * 0.6;
            c.scale(this.facing * sx, this.squishScale);
            c.drawImage(img, -sw / 2, -sh, sw, sh);
            if (this.flashAlpha > 0) {
                c.globalAlpha = this.flashAlpha * alpha;
                c.fillStyle = '#fff';
                c.fillRect(-sw / 2, -sh, sw, sh);
            }
            c.restore();
        } else {
            c.save();
            c.globalAlpha = alpha;
            c.fillStyle = this.stateKey === 'benji' ? '#5aa0d8' : '#3b6fd4';
            c.fillRect(this.x, this.y, this.width, this.height);
            c.restore();
        }

        // name tag above the sprite
        const aspect = (img.complete && img.naturalWidth > 0) ? img.naturalHeight / img.naturalWidth : 2.1;
        const spriteTop = this.y + this.height - this.spriteWidth * aspect;

        // shield arc in front of the player while blocking
        if (this.isBlocking) {
            const shieldR = this.spriteWidth * 0.95;
            const shieldCY = this.y + this.height / 2;
            const base = this.facing === 1 ? 0 : Math.PI;
            const pulse = 0.6 + 0.2 * Math.sin(now / 90);
            c.save();
            c.globalAlpha = pulse * alpha;
            c.strokeStyle = '#9adcf0';
            c.lineWidth = 5;
            c.beginPath();
            c.arc(cx, shieldCY, shieldR, base - 1.15, base + 1.15);
            c.stroke();
            c.globalAlpha = pulse * 0.25 * alpha;
            c.fillStyle = '#9adcf0';
            c.beginPath();
            c.arc(cx, shieldCY, shieldR, base - 1.15, base + 1.15);
            c.lineTo(cx, shieldCY);
            c.closePath();
            c.fill();
            c.restore();
        }

        // shield meter (same slot as the charge bar; the two never show at once)
        if (this.isBlocking || this.shield < 0.999) {
            const barW = this.spriteWidth;
            const barX = cx - barW / 2;
            const barY = spriteTop - 20;
            c.save();
            c.globalAlpha = alpha;
            c.fillStyle = 'rgba(0,0,0,0.5)';
            c.fillRect(barX, barY, barW, 5);
            c.fillStyle = this.shield >= SHIELD_MIN_TO_START ? '#9adcf0' : '#e05d5d';
            c.fillRect(barX, barY, barW * clamp(this.shield, 0, 1), 5);
            c.restore();
        }

        c.save();
        c.globalAlpha = 0.95;
        c.font = 'bold 12px monospace';
        c.textAlign = 'center';
        c.lineWidth = 3;
        c.strokeStyle = 'rgba(20, 40, 12, 0.75)';
        c.strokeText(this.name, cx, spriteTop - 6);
        c.fillStyle = '#fff';
        c.fillText(this.name, cx, spriteTop - 6);
        c.restore();

        // charge bar above the name tag
        if (this.isCharging) {
            const barW = this.spriteWidth;
            const barX = cx - barW / 2;
            const barY = spriteTop - 20;
            c.fillStyle = 'rgba(0,0,0,0.5)';
            c.fillRect(barX, barY, barW, 6);
            const full = this.chargeRatio >= 1;
            c.fillStyle = full ? '#ff7b3a' : '#FFD700';
            c.fillRect(barX, barY, barW * this.chargeRatio, 6);
        }
    }
}

// ============================================================
// 14. Projectile (pickle)
// ============================================================
class Projectile {
    constructor(x, y, vx, vy, ownerKey, chargeRatio) {
        this.x = x;
        this.y = y;
        this.vx = vx;
        this.vy = vy;
        this.ownerKey = ownerKey;
        this.chargeRatio = chargeRatio || 0;
        this.radius = 13 + this.chargeRatio * 7; // smaller base for dodgeability, bigger when charged
        this.damage = this.chargeRatio >= 0.99 ? 2 : 1;
        this.isActive = true;
        this.angle = Math.random() * Math.PI * 2;
        this.spin = (Math.random() < 0.5 ? -1 : 1) * (0.18 + this.chargeRatio * 0.15);
        this.trail = [];
        this.powered = false;
    }

    update(dt) {
        this.x += this.vx * dt;
        this.y += this.vy * dt;
        this.angle += this.spin * dt;
        this.trail.push({ x: this.x, y: this.y });
        if (this.trail.length > 8) this.trail.shift();
    }

    drawPickle(c) {
        c.save();
        c.translate(this.x, this.y);
        c.rotate(this.angle);
        const r = this.radius;

        // body
        c.fillStyle = '#8FBC0F';
        c.strokeStyle = '#3A7A2F';
        c.lineWidth = 3;
        c.beginPath();
        c.moveTo(0, -r);
        c.bezierCurveTo(r * 0.6, -r * 1.3, r, -r * 1.2, r, -r * 0.6);
        c.bezierCurveTo(r * 1.3, -r * 0.3, r * 1.2, r * 0.3, r, r * 0.7);
        c.bezierCurveTo(r * 0.8, r * 1.2, 0, r * 1.3, 0, r);
        c.bezierCurveTo(-r * 0.8, r * 1.2, -r, r * 0.7, -r, r * 0.3);
        c.bezierCurveTo(-r * 1.2, r * 0.3, -r * 0.6, -r * 0.6, 0, -r);
        c.closePath();
        c.fill();
        c.stroke();

        // highlight
        c.fillStyle = 'rgba(255,255,255,0.2)';
        c.beginPath();
        c.ellipse(-r * 0.3, -r * 0.5, r * 0.3, r * 0.2, -0.3, 0, Math.PI * 2);
        c.fill();

        // bumpy texture (dimples)
        c.fillStyle = 'rgba(45,90,29,0.7)';
        for (let i = 0; i < 8; i++) {
            const a = (i / 8) * Math.PI * 2 + 0.5;
            c.beginPath();
            c.arc(Math.cos(a) * r * 0.45, Math.sin(a) * r * 0.4, 1.8, 0, Math.PI * 2);
            c.fill();
        }

        // eyes + smile (only when not too small / charged face)
        c.fillStyle = '#fff';
        c.beginPath();
        c.arc(-r * 0.35, -r * 0.25, Math.max(1.4, r * 0.12), 0, Math.PI * 2);
        c.arc(r * 0.35, -r * 0.25, Math.max(1.4, r * 0.12), 0, Math.PI * 2);
        c.fill();
        c.fillStyle = '#000';
        c.beginPath();
        c.arc(-r * 0.35, -r * 0.25, Math.max(0.7, r * 0.05), 0, Math.PI * 2);
        c.arc(r * 0.35, -r * 0.25, Math.max(0.7, r * 0.05), 0, Math.PI * 2);
        c.fill();
        c.strokeStyle = '#fff';
        c.lineWidth = 1;
        c.beginPath();
        c.arc(0, r * 0.1, r * 0.3, 0.3, Math.PI - 0.3);
        c.stroke();

        // charged glow ring
        if (this.chargeRatio >= 0.99) {
            c.strokeStyle = 'rgba(255,180,60,0.8)';
            c.lineWidth = 3;
            c.beginPath();
            c.arc(0, 0, r * 1.25, 0, Math.PI * 2);
            c.stroke();
        }

        // powered glow ring
        if (this.powered) {
            c.strokeStyle = 'rgba(255,215,0,0.85)';
            c.lineWidth = 4;
            c.shadowColor = 'rgba(255,215,0,0.9)';
            c.shadowBlur = 14;
            c.beginPath();
            c.arc(0, 0, r * 1.4, 0, Math.PI * 2);
            c.stroke();
            c.shadowBlur = 0;
        }
        c.restore();
    }

    drawHotDog(c) {
        c.save();
        c.translate(this.x, this.y);
        c.rotate(this.angle);
        const r = this.radius;
        const w = r * 1.5;
        const h = r * 0.62;

        // golden glow ring (same as the powered pickle)
        c.strokeStyle = 'rgba(255,215,0,0.8)';
        c.lineWidth = 3;
        c.beginPath();
        c.arc(0, 0, r * 1.35, 0, Math.PI * 2);
        c.stroke();

        // toasted-bun back
        c.fillStyle = '#e9c27a';
        c.strokeStyle = '#9c6b33';
        c.lineWidth = 2.5;
        c.beginPath();
        c.ellipse(0, 0, w, h, 0, 0, Math.PI * 2);
        c.fill();
        c.stroke();

        // bun front (bottom arc)
        c.fillStyle = '#f4d68a';
        c.beginPath();
        c.ellipse(0, h * 0.38, w * 0.86, h * 0.52, 0, 0, Math.PI);
        c.fill();

        // sausage
        c.fillStyle = '#d64541';
        c.strokeStyle = '#7a241c';
        c.lineWidth = 2.5;
        c.beginPath();
        c.ellipse(0, -h * 0.22, w * 0.9, h * 0.44, 0, 0, Math.PI * 2);
        c.fill();
        c.stroke();

        // mustard zigzag
        c.strokeStyle = '#ffd700';
        c.lineWidth = 2.6;
        c.lineJoin = 'round';
        c.beginPath();
        const steps = 9;
        for (let i = 0; i <= steps; i++) {
            const mx = -w * 0.78 + (i / steps) * w * 1.56;
            const my = -h * 0.22 + (i % 2 === 0 ? -1 : 1) * h * 0.33;
            if (i === 0) c.moveTo(mx, my);
            else c.lineTo(mx, my);
        }
        c.stroke();

        // face (same comic style as the pickle)
        const ex = r * 0.32, ey = -r * 0.3, er = Math.max(1.5, r * 0.13);
        c.fillStyle = '#fff';
        c.beginPath(); c.arc(-ex, ey, er, 0, Math.PI * 2); c.arc(ex, ey, er, 0, Math.PI * 2); c.fill();
        c.fillStyle = '#14101c';
        c.beginPath(); c.arc(-ex + 0.6, ey + 0.6, er * 0.45, 0, Math.PI * 2); c.arc(ex + 0.6, ey + 0.6, er * 0.45, 0, Math.PI * 2); c.fill();
        c.strokeStyle = '#fff';
        c.lineWidth = 1.2;
        c.beginPath();
        c.arc(0, h * 0.34, r * 0.3, 0.3, Math.PI - 0.3);
        c.stroke();

        c.restore();
    }

    drawTrail(c) {
        c.save();
        for (let i = 0; i < this.trail.length; i++) {
            const t = this.trail[i];
            const a = (i / this.trail.length) * 0.25;
            c.globalAlpha = a;
            c.fillStyle = this.powered ? '#FFD700' : '#b6e05a';
            c.beginPath();
            c.arc(t.x, t.y, this.radius * (0.4 + 0.5 * (i / this.trail.length)), 0, Math.PI * 2);
            c.fill();
        }
        c.restore();
    }

    draw(c) {
        this.drawTrail(c);
        if (this.powered) { this.drawHotDog(c); return; }
        this.drawPickle(c);
    }
}

// ============================================================
// 15. HUD
// ============================================================
function drawHeart(c, x, y, s, filled) {
    c.save();
    c.translate(x, y);
    c.scale(s / 16, s / 16);
    c.beginPath();
    c.moveTo(0, 4);
    c.bezierCurveTo(-9, -5, -15, 3, 0, 13);
    c.bezierCurveTo(15, 3, 9, -5, 0, 4);
    c.closePath();
    if (filled) { c.fillStyle = '#ff5d6c'; c.fill(); }
    else { c.strokeStyle = 'rgba(255,255,255,0.5)'; c.lineWidth = 1.5; c.stroke(); }
    c.restore();
}

function drawPlayerPanel(c, key, label, side, isHuman, now) {
    const hp = Math.max(0, state.healths[key] || 0);
    const score = state.scores[key] || 0;
    const dims = hudPanelSize();
    const narrow = dims.narrow;
    const panelW = dims.w, panelH = dims.h;
    const scale = uiScale();
    const heartSize = narrow ? 12 : 15;
    const heartGap = narrow ? 17 : 20;
    const yFont = narrow ? 15 : 18;
    const x = side === 'left' ? 12 + safeArea.left : view.width - panelW - 12 - safeArea.right;
    const y = 10 + safeArea.top;

    c.save();
    c.fillStyle = 'rgba(20, 40, 20, 0.55)';
    drawRoundRect(c, x, y, panelW, panelH, 12);
    c.fill();
    c.strokeStyle = isHuman ? '#FFD700' : 'rgba(255,255,255,0.25)';
    c.lineWidth = isHuman ? 3 : 2;
    c.stroke();

    const nameColor = key === 'benji' ? '#8fd3ff' : '#7fb4ff';
    c.fillStyle = nameColor;
    c.font = 'bold ' + Math.round(yFont * scale + 3) + 'px monospace';
    c.textAlign = side === 'left' ? 'left' : 'right';
    const tx = side === 'left' ? x + 12 : x + panelW - 12;
    c.fillText(label, tx, y + (narrow ? 20 : 24));

    // score
    c.fillStyle = '#FFD700';
    c.font = 'bold ' + Math.round((narrow ? 14 : 16) * scale + 2) + 'px monospace';
    const sx = side === 'left' ? x + panelW - 12 : x + 12;
    c.textAlign = side === 'left' ? 'right' : 'left';
    c.fillText(String(score), sx, y + (narrow ? 20 : 24));

    // hearts
    for (let i = 0; i < PLAYER_MAX_HEALTH; i++) {
        const hx = side === 'left' ? x + 12 + i * heartGap : x + panelW - 12 - i * heartGap;
        drawHeart(c, hx, y + (narrow ? 26 : 34), heartSize, i < hp);
    }

    if (isHuman) {
        c.fillStyle = '#FFD700';
        c.font = 'bold ' + Math.round(11 * scale + 1) + 'px monospace';
        c.textAlign = side === 'left' ? 'right' : 'left';
        const ux = side === 'left' ? x + panelW - 12 : x + 12;
        c.fillText('YOU', ux, y + panelH - (narrow ? 6 : 8));
    }

    // power-up timer pill under the panel
    const panelPlayer = state.players.find((p) => p.stateKey === key);
    if (panelPlayer && now != null && now < panelPlayer.powerUntil) {
        const remain = (panelPlayer.powerUntil - now) / 1000;
        const frac = clamp((panelPlayer.powerUntil - now) / POWERUP_DURATION_MS, 0, 1);
        const pillY = y + panelH + 5;
        c.fillStyle = 'rgba(20, 40, 20, 0.7)';
        drawRoundRect(c, x, pillY, panelW, 17, 8);
        c.fill();
        c.fillStyle = 'rgba(255, 215, 0, 0.35)';
        drawRoundRect(c, x, pillY, Math.max(17, panelW * frac), 17, 8);
        c.fill();
        c.fillStyle = '#FFD700';
        c.font = 'bold ' + Math.round(9 * scale + 1) + 'px monospace';
        c.textAlign = 'center';
        c.fillText('POWER! ' + Math.ceil(remain) + 's', x + panelW / 2, pillY + 12);
    }
    c.restore();
}

function drawHUD(c, now) {
    if (state.mode === '1p') {
        const humanKey = state.onePHuman;
        const aiKey = humanKey === 'benji' ? 'miles' : 'benji';
        drawPlayerPanel(c, humanKey, humanKey, 'left', true, now);
        drawPlayerPanel(c, aiKey, aiKey + ' (AI)', 'right', false, now);
    } else {
        drawPlayerPanel(c, 'benji', 'benji', 'left', undefined, now);
        drawPlayerPanel(c, 'miles', 'miles', 'right', undefined, now);
    }

    // center: round pips + timer (responsive position for narrow screens)
    const dims = hudPanelSize();
    const centerY = dims.narrow ? 10 + safeArea.top + dims.h + 26 : 44;
    const cx = view.width / 2;
    const cy = centerY;
    const centerBoxW = dims.narrow ? 148 : 180;
    const pipR = dims.narrow ? 5 : 7;
    const pipGap = dims.narrow ? 13 : 20;
    const timerFont = dims.narrow ? 'bold 17px monospace' : 'bold 24px monospace';
    const boxH = dims.narrow ? 40 : 60;
    const boxY = centerY - (dims.narrow ? 24 : 32);

    c.save();
    c.fillStyle = 'rgba(20,40,20,0.55)';
    drawRoundRect(c, cx - centerBoxW / 2, boxY, centerBoxW, boxH, 12);
    c.fill();

    // round pips (best of 3 -> need roundsToWin wins)
    for (let i = 0; i < state.roundsToWin; i++) {
        // benji pips left of center
        c.beginPath();
        c.arc(cx - (dims.narrow ? 34 : 56) + i * pipGap, cy, pipR, 0, Math.PI * 2);
        c.fillStyle = i < state.roundWins.benji ? '#8fd3ff' : 'rgba(255,255,255,0.2)';
        c.fill();
        // miles pips right of center
        c.beginPath();
        c.arc(cx + (dims.narrow ? 34 : 56) - i * pipGap, cy, pipR, 0, Math.PI * 2);
        c.fillStyle = i < state.roundWins.miles ? '#7fb4ff' : 'rgba(255,255,255,0.2)';
        c.fill();
    }

    // timer
    const elapsed = (now - state.startTime) / 1000;
    const remaining = state.gameDuration - elapsed;
    const urgent = remaining < 15;
    c.fillStyle = urgent ? '#ff7b6b' : '#fff';
    c.font = timerFont;
    c.textAlign = 'center';
    c.fillText(formatTime(remaining), cx, cy + (dims.narrow ? 21 : 30));

    // mute indicator (touch devices get a visible hint too, not just a muted ON/OFF button icon)
    if (audio.muted) {
        c.fillStyle = 'rgba(255,255,255,0.7)';
        c.font = '12px monospace';
        c.textAlign = 'center';
        c.fillText(isTouchDevice ? 'MUTED — tap ♪ to unmute' : 'MUTED (M)', cx, view.height - 14);
    }

    // blocked-audio warning (e.g. silent switch, iOS refusing the context)
    if (state.ui.soundBlocked) {
        c.fillStyle = 'rgba(255,215,100,0.95)';
        c.font = 'bold 12px monospace';
        c.textAlign = 'center';
        c.fillText(isTouchDevice ? '🔇 No sound — check the silent switch, or tap ♪' : '🔇 No sound — check the silent switch or the ♪ button', cx, view.height - (isTouchDevice ? 34 : 46));
    }

    // mode tag
    if (!isTouchDevice) {
        c.fillStyle = 'rgba(255,255,255,0.45)';
        c.font = '11px monospace';
        c.textAlign = 'center';
        c.fillText(state.mode === '1p' ? '1P · YOU: ' + capName(state.onePHuman).toUpperCase() + ' VS AI' : '2P · LOCAL', cx, view.height - 28);
    }
    c.restore();

    // combo popups
    state.players.forEach((player, i) => comboSystem.draw(c, player.name, i, now));
}

// ============================================================
// 16. Screens (start, round transition, game over)
// ============================================================
function getResetButtonRect() {
    const narrow = view.width < 560;
    const width = Math.min(narrow ? 200 : 220, view.width - 40), height = narrow ? 48 : 58;
    const menuHeight = 40;
    return { x: (view.width - width) / 2, y: view.height - 22 - menuHeight - 10 - height, width, height };
}

function getMenuButtonRect() {
    const narrow = view.width < 560;
    const width = Math.min(narrow ? 190 : 220, view.width - 60), height = 40;
    return { x: (view.width - width) / 2, y: view.height - 22 - height, width, height };
}

function getModeButtonRects() {
    const narrow = view.width < 480;
    const bw = narrow ? 118 : 140, bh = narrow ? 40 : 46, gap = narrow ? 12 : 18;
    const total = bw * 2 + gap;
    const x0 = (view.width - total) / 2;
    const y = view.height / 2 + 14;
    return [
        { key: '1p', label: '1P vs AI', x: x0, y, width: bw, height: bh },
        { key: '2p', label: '2P LOCAL', x: x0 + bw + gap, y, width: bw, height: bh }
    ];
}

function getStartButtonRect(yOverride) {
    const narrow = view.width < 480;
    const width = Math.min(narrow ? 220 : 260, view.width - 32), height = narrow ? 50 : 58;
    const y = Number.isFinite(yOverride) ? yOverride : view.height / 2 + 96;
    return { x: (view.width - width) / 2, y, width, height };
}

function getOnePCharRects() {
    const narrow = view.width < 480;
    const bw = Math.min(narrow ? 124 : 150, (view.width - 52) / 2), bh = narrow ? 40 : 44, gap = narrow ? 12 : 16;
    const total = bw * 2 + gap;
    const x0 = (view.width - total) / 2;
    const y = view.height / 2 + 84;
    return [
        { key: 'benji', label: 'PLAY BENJI', x: x0, y, width: bw, height: bh },
        { key: 'miles', label: 'PLAY MILES', x: x0 + bw + gap, y, width: bw, height: bh }
    ];
}

function isPortraitTouch() {
    return isTouchDevice && view.height > view.width * 1.05;
}

function isPhonePortrait() {
    return isTouchDevice && view.width < 560 && view.height > view.width * 1.15;
}

function shouldShowRotateHint() {
    return isPhonePortrait() && !state.ui.rotateDismissed;
}

function getRotateButtonRect() {
    const width = Math.min(240, view.width - 80), height = 52;
    return { x: (view.width - width) / 2, y: view.height / 2 + 96, width, height };
}

function drawRotateOverlay(c) {
    const cx = view.width / 2;
    const cy = view.height / 2;

    c.fillStyle = 'rgba(8, 14, 20, 0.84)';
    c.fillRect(0, 0, view.width, view.height);

    c.save();
    c.textAlign = 'center';

    const scale = uiScale();

    // animated "rotate" phone glyph
    const bob = Math.sin(gameNow / 380) * 6;
    const tilt = Math.sin(gameNow / 420) * 0.45;
    const pw = 58, ph = 96, px = cx - pw / 2, py = cy - 118 + bob;
    c.save();
    c.translate(cx, py + ph / 2);
    c.rotate(tilt);
    c.translate(-cx, -(py + ph / 2));
    c.fillStyle = '#fff';
    c.strokeStyle = '#FFD700';
    c.lineWidth = 4;
    drawRoundRect(c, px, py, pw, ph, 12);
    c.fill(); c.stroke();
    c.fillStyle = '#1a1f2e';
    drawRoundRect(c, px + 8, py + 12, pw - 16, ph - 32, 6);
    c.fill();
    c.fillStyle = '#FFD700';
    c.beginPath(); c.arc(cx, py + ph - 12, 4, 0, Math.PI * 2); c.fill();
    c.restore();

    c.fillStyle = '#fff';
    c.font = 'bold ' + Math.round(22 * scale) + 'px sans-serif';
    c.fillText('Rotate your device', cx, cy - 6);
    c.fillStyle = 'rgba(255,255,255,0.78)';
    c.font = Math.round(14 * scale) + 'px monospace';
    c.fillText('Landscape gives you a much bigger field and better touch controls.', cx, cy + 22);

    const btn = getRotateButtonRect();
    state.ui.rotateButton = btn;
    c.fillStyle = '#FFD700';
    c.strokeStyle = '#fff2c4';
    c.lineWidth = 2;
    drawRoundRect(c, btn.x, btn.y, btn.width, btn.height, 14);
    c.fill(); c.stroke();
    c.fillStyle = '#3a2c05';
    c.font = 'bold ' + Math.round(18 * scale) + 'px sans-serif';
    c.fillText('PLAY ANYWAY', btn.x + btn.width / 2, btn.y + btn.height / 2 + 6);

    c.fillStyle = 'rgba(255,255,255,0.55)';
    c.font = Math.round(12 * scale) + 'px monospace';
    c.fillText('You can rotate anytime — your game keeps running', cx, btn.y + btn.height + 26);

    c.restore();
}

function drawStartScreen(c) {
    c.fillStyle = 'rgba(10, 25, 10, 0.72)';
    c.fillRect(0, 0, view.width, view.height);

    const cx = view.width / 2;
    const isOneP = state.mode === '1p';
    const humanKey = isOneP ? state.onePHuman : null;
    const humanName = isOneP ? capName(humanKey) : null;
    const aiName = isOneP ? capName(humanKey === 'benji' ? 'miles' : 'benji') : null;
    c.save();
    c.textAlign = 'center';

    if (isPortraitTouch()) {
        const hintW = Math.min(view.width - 40, 400);
        c.fillStyle = 'rgba(10, 20, 10, 0.78)';
        drawRoundRect(c, cx - hintW / 2, 18 + safeArea.top, hintW, 30, 15);
        c.fill();
        c.strokeStyle = 'rgba(255, 215, 0, 0.55)';
        c.lineWidth = 2;
        c.stroke();
        c.fillStyle = '#FFD700';
        c.font = 'bold 13px monospace';
        c.fillText('Rotate your device for the best experience', cx, 38 + safeArea.top);
    }

    const scale = uiScale();
    c.fillStyle = 'rgba(20, 40, 10, 0.55)';
    c.font = 'bold ' + Math.round((isTouchDevice ? 42 : 50) * scale) + 'px sans-serif';
    c.fillText('The Great Pickle Toss', cx + 3, view.height / 2 - 97);
    c.fillStyle = '#FFD700';
    c.fillText('The Great Pickle Toss', cx, view.height / 2 - 100);

    c.fillStyle = '#fff';
    c.font = Math.round(20 * scale) + 'px monospace';
    if (isTouchDevice) {
        c.fillText(isOneP ? 'Playing as ' + humanName : 'Benji (left) vs Miles (right)  ·  same screen', cx, view.height / 2 - 42);
    } else {
        c.fillText(isOneP ? humanName + ' (Arrows + Space, Shift blocks)   vs   ' + aiName + ' (AI)' : 'Benji (WASD + Space, Q blocks)   vs   Miles (Arrows + Enter, RShift blocks)', cx, view.height / 2 - 42);
    }

    c.font = Math.round(15 * scale) + 'px monospace';
    c.fillStyle = 'rgba(255,255,255,0.85)';
    c.fillText('Hold shoot to charge a bigger pickle. Hold BLOCK to deflect pickles.', cx, view.height / 2 - 12);
    if (isOneP && isTouchDevice) {
        c.fillText('Tap the D-pad to move  ·  THROW to shoot  ·  BLOCK to defend', cx, view.height / 2 + 12);
    } else {
        c.fillText('First to drain the other\'s HP wins the round. Best of ' + (state.roundsToWin * 2 - 1) + '.', cx, view.height / 2 + 12);
    }

    state.ui.modeButtons = getModeButtonRects();
    state.ui.modeButtons.forEach((b) => {
        const selected = state.mode === b.key;
        c.fillStyle = selected ? '#FFD700' : 'rgba(255,255,255,0.12)';
        c.strokeStyle = selected ? '#fff2c4' : 'rgba(255,255,255,0.45)';
        c.lineWidth = selected ? 3 : 2;
        drawRoundRect(c, b.x, b.y, b.width, b.height, 14);
        c.fill();
        c.stroke();
        c.fillStyle = selected ? '#3a2c05' : '#fff';
        c.font = 'bold ' + Math.round(17 * scale) + 'px monospace';
        c.fillText(b.label, b.x + b.width / 2, b.y + (b.height / 2 + 6));
    });

    if (isOneP) {
        c.fillStyle = '#FFD700';
        c.font = 'bold ' + Math.round(11 * scale + 2) + 'px monospace';
        c.fillText('WHO DO YOU PLAY AS?', cx, view.height / 2 + 74);

        state.ui.characterButtons = getOnePCharRects();
        state.ui.characterButtons.forEach((b) => {
            const selected = state.onePHuman === b.key;
            c.fillStyle = selected ? '#FFD700' : 'rgba(255,255,255,0.12)';
            c.strokeStyle = selected ? '#fff2c4' : 'rgba(255,255,255,0.45)';
            c.lineWidth = selected ? 3 : 2;
            drawRoundRect(c, b.x, b.y, b.width, b.height, 12);
            c.fill();
            c.stroke();
            c.fillStyle = selected ? '#3a2c05' : '#fff';
            c.font = 'bold ' + Math.round(16 * scale) + 'px monospace';
            c.fillText(b.label, b.x + b.width / 2, b.y + (b.height / 2 + 5));
        });
    } else {
        state.ui.characterButtons = [];
    }

    if (isTouchDevice) {
        state.ui.startButton = isOneP ? getStartButtonRect(view.height / 2 + 158) : getStartButtonRect();
        const btn = state.ui.startButton;
        const pulse = 0.5 + 0.28 * Math.sin(gameNow / 320);
        c.fillStyle = '#1f8a3b';
        c.strokeStyle = '#d6f5c3';
        c.lineWidth = 3;
        drawRoundRect(c, btn.x, btn.y, btn.width, btn.height, 16);
        c.globalAlpha = 0.86 + 0.14 * pulse;
        c.fill();
        c.globalAlpha = 1;
        c.stroke();
        c.fillStyle = '#fff';
        c.font = 'bold ' + Math.round(26 * scale) + 'px sans-serif';
        c.fillText('START', btn.x + btn.width / 2, btn.y + (btn.height / 2 + 9));

        c.fillStyle = 'rgba(255,255,255,0.65)';
        c.font = Math.round(13 * scale) + 'px monospace';
        c.fillText(isOneP ? 'Pick a mode, a character, then tap START' : 'Pick a mode, then tap START', cx, isOneP ? view.height / 2 + 146 : view.height / 2 + 76);
    } else {
        state.ui.startButton = null;
        c.fillStyle = 'rgba(255,255,255,0.65)';
        c.font = Math.round(13 * scale) + 'px monospace';
        c.fillText(isOneP ? 'Press 1 or 2 to pick a mode  ·  3/4 to pick who you play' : 'Press 1 or 2 to pick a mode', cx, isOneP ? view.height / 2 + 146 : view.height / 2 + 84);

        const blink = Math.floor(gameNow / 500) % 2 === 0;
        if (blink) {
            c.fillStyle = '#FFD700';
            c.font = 'bold ' + Math.round(22 * scale) + 'px monospace';
            c.fillText('Press Enter to start', cx, isOneP ? view.height / 2 + 180 : view.height / 2 + 116);
        }
    }
    // blocked-audio warning on the start screen too
    if (state.ui.soundBlocked) {
        c.fillStyle = 'rgba(255,215,100,0.95)';
        c.font = 'bold 13px monospace';
        c.textAlign = 'center';
        c.fillText('🔇 Sound is blocked — check the silent switch, or tap ♪', view.width / 2, view.height - 66);
    }

    // all-time high scores (local, per this device)
    c.fillStyle = 'rgba(255,255,255,0.7)';
    c.font = '11px monospace';
    c.textAlign = 'center';
    if (highScores.matches === 0) {
        c.fillStyle = 'rgba(255,255,255,0.5)';
        c.fillText('Your all-time stats appear here once you finish a match', view.width / 2, view.height - 34);
    } else {
        c.fillText(highScoreLine(), view.width / 2, view.height - 46);
        c.fillText(highScoreDetailLine(), view.width / 2, view.height - 30);
    }

    c.restore();
}

function drawRoundTransition(c) {
    c.fillStyle = 'rgba(0, 0, 0, 0.45)';
    c.fillRect(0, 0, view.width, view.height);
    c.save();
    c.textAlign = 'center';

    const cx = view.width / 2;
    const cy = view.height / 2;
    const total = 1800;
    const elapsed = clamp(gameNow - (state.roundTransitionStart || 0), 0, total);
    const remaining = state.roundTransitionUntil - gameNow;
    const stage = remaining > 1320 ? 0 : remaining > 880 ? 1 : remaining > 440 ? 2 : 3;

    const scale = uiScale();
    if (stage === 0) {
        c.fillStyle = '#FFD700';
        c.font = 'bold ' + Math.round(40 * scale) + 'px sans-serif';
        c.fillText(state.roundTransitionText || 'Next Round', cx, cy - 8);
        c.fillStyle = '#fff';
        c.font = Math.round(18 * scale) + 'px sans-serif';
        c.fillText('Round ' + state.roundNumber + ' - Best of ' + (state.roundsToWin * 2 - 1), cx, cy + 34);
    } else {
        const label = stage === 1 ? '3' : stage === 2 ? '2' : '1';
        const t0 = stage === 1 ? 480 : stage === 2 ? 920 : 1340;
        const elapsedStage = elapsed - t0;
        const pop = 1 + 0.5 * Math.max(0, 1 - elapsedStage / 440);
        c.save();
        c.translate(cx, cy - 6);
        c.scale(pop, pop);
        c.fillStyle = '#FFD700';
        c.font = 'bold ' + Math.round(76 * scale) + 'px sans-serif';
        c.fillText(label, 0, 26);
        c.restore();
        c.fillStyle = '#fff';
        c.font = Math.round(16 * scale) + 'px monospace';
        c.fillText('Round ' + state.roundNumber + ' - Best of ' + (state.roundsToWin * 2 - 1), cx, cy + 58);
    }

    // main menu pill (always reachable, even mid transition)
    const menuRect = { x: cx - 78, y: 16 + safeArea.top, width: 156, height: 32 };
    state.ui.menuButton = menuRect;
    c.fillStyle = 'rgba(10, 20, 10, 0.6)';
    c.strokeStyle = 'rgba(255, 255, 255, 0.35)';
    c.lineWidth = 1.5;
    drawRoundRect(c, menuRect.x, menuRect.y, menuRect.width, menuRect.height, 16);
    c.fill(); c.stroke();
    c.fillStyle = 'rgba(255,255,255,0.75)';
    c.font = 'bold 11px monospace';
    c.textBaseline = 'middle';
    c.fillText('← MAIN MENU', cx, menuRect.y + menuRect.height / 2 + 1);
    c.textBaseline = 'alphabetic';
    c.restore();
}

function drawEndOverlay(c) {
    c.fillStyle = 'rgba(0, 0, 0, 0.72)';
    c.fillRect(0, 0, view.width, view.height);

    const cx = view.width / 2;
    const H = view.height;
    const scale = uiScale();
    const short = H < 470;
    c.save();
    c.textAlign = 'center';

    const titleY = short ? H * 0.13 : H * 0.15;
    c.fillStyle = '#FFD700';
    c.font = 'bold ' + Math.round((short ? 34 : 40) * scale + 2) + 'px sans-serif';
    c.fillText(state.gameOverTitle || 'Game Over', cx, titleY);

    const btn = getResetButtonRect();
    const menuRect = getMenuButtonRect();
    state.ui.resetButton = btn;
    state.ui.menuButton = menuRect;

    // winner photo card, stacked between the title and the round lines
    const winnerKey = state.gameOverLines[0] && state._winnerKey ? state._winnerKey : null;
    let rowsTop = titleY + (short ? 36 : 52);
    if (!short && winnerKey && state.assets[winnerKey] && state.assets[winnerKey].complete) {
        const img = state.assets[winnerKey];
        const aspect = img.naturalHeight / img.naturalWidth || 2;
        const maxH = Math.max(70, btn.y - rowsTop - state.gameOverLines.length * 28 - 26);
        let h = Math.min(190, maxH);
        let w = h / aspect;
        if (w > 150) { w = 150; h = w * aspect; }
        const py = rowsTop;
        c.save();
        c.fillStyle = 'rgba(255, 255, 255, 0.10)';
        drawRoundRect(c, cx - w / 2 - 8, py - 8, w + 16, h + 16, 14);
        c.fill();
        c.strokeStyle = 'rgba(255, 215, 0, 0.7)';
        c.lineWidth = 2.5;
        c.stroke();
        c.beginPath();
        drawRoundRect(c, cx - w / 2, py, w, h, 10);
        c.clip();
        c.drawImage(img, cx - w / 2, py, w, h);
        c.restore();
        rowsTop = py + h + 36;
    }

    c.fillStyle = '#fff';
    c.font = Math.round((short ? 16 : 19) * scale + 2) + 'px sans-serif';
    state.gameOverLines.forEach((line, i) => {
        c.fillText(line, cx, rowsTop + i * (short ? 26 : 30));
    });

    c.fillStyle = '#1f8a3b';
    c.strokeStyle = '#d6f5c3';
    c.lineWidth = 3;
    drawRoundRect(c, btn.x, btn.y, btn.width, btn.height, 14);
    c.fill();
    c.stroke();
    c.fillStyle = '#fff';
    c.font = 'bold ' + Math.round(24 * scale + 2) + 'px sans-serif';
    c.fillText('Play Again', btn.x + btn.width / 2, btn.y + (btn.height / 2 + 9));

    drawMenuButton(c, menuRect, 'MAIN MENU');
    c.restore();
}

// ============================================================
// High scores (localStorage)
// ============================================================
const HIGH_KEY = 'gpt_highscores';
const highScores = {
    matches: 0,
    wins: { benji: 0, miles: 0 },
    best: { benji: 0, miles: 0 } // best match total points per character
};

function loadHighScores() {
    try {
        const raw = localStorage.getItem(HIGH_KEY);
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return;
        if (typeof parsed.matches === 'number' && Number.isFinite(parsed.matches) && parsed.matches >= 0) {
            highScores.matches = Math.floor(parsed.matches);
        }
        if (parsed.wins && typeof parsed.wins === 'object') {
            if (typeof parsed.wins.benji === 'number' && parsed.wins.benji >= 0) highScores.wins.benji = Math.floor(parsed.wins.benji);
            if (typeof parsed.wins.miles === 'number' && parsed.wins.miles >= 0) highScores.wins.miles = Math.floor(parsed.wins.miles);
        }
        if (parsed.best && typeof parsed.best === 'object') {
            if (typeof parsed.best.benji === 'number' && parsed.best.benji >= 0) highScores.best.benji = Math.floor(parsed.best.benji);
            if (typeof parsed.best.miles === 'number' && parsed.best.miles >= 0) highScores.best.miles = Math.floor(parsed.best.miles);
        }
    } catch (e) { /* ignore */ }
}

function saveHighScores() {
    try {
        localStorage.setItem(HIGH_KEY, JSON.stringify(highScores));
    } catch (e) { /* ignore */ }
}

// Match totals (sum of round scores across the whole match)
const matchTotals = { benji: 0, miles: 0 };

function resetMatchTotals() {
    matchTotals.benji = 0;
    matchTotals.miles = 0;
}

function recordMatchResult() {
    highScores.matches++;
    if (state._winnerKey === 'benji' || state._winnerKey === 'miles') {
        highScores.wins[state._winnerKey]++;
    }
    if (matchTotals.benji > highScores.best.benji) highScores.best.benji = matchTotals.benji;
    if (matchTotals.miles > highScores.best.miles) highScores.best.miles = matchTotals.miles;
    saveHighScores();
}

function highScoreLine() {
    if (!highScores.matches) return 'No matches played yet';
    return 'ALL-TIME · Benji ' + highScores.wins.benji + 'W · Miles ' + highScores.wins.miles + 'W · ' + highScores.matches + ' matches';
}

function highScoreDetailLine() {
    if (!highScores.matches) return '';
    return 'Best: Benji ' + highScores.best.benji + ' pts · Miles ' + highScores.best.miles + ' pts';
}

// ============================================================
// 17. Round / match flow
// ============================================================
function startRoundTransition(text) {
    state.roundTransitionText = text;
    state.roundTransitionStart = gameNow;
    state.roundTransitionUntil = gameNow + 1800;
    state._countdownStage = -1;
    state.phase = 'roundTransition';
}

function resetRoundState() {
    state.scores.benji = 0;
    state.scores.miles = 0;
    state.healths.benji = PLAYER_MAX_HEALTH;
    state.healths.miles = PLAYER_MAX_HEALTH;
    state.combos.benji = 0;
    state.combos.miles = 0;
    state.comboNames.benji = '';
    state.comboNames.miles = '';
    state.lastComboTime.benji = 0;
    state.lastComboTime.miles = 0;
    state.projectiles = [];
    state.particles = [];
    state.floatingTexts = [];
    state.debris = [];
    state.farts = [];
    resetCat();
    resetPowerup();
    state.slowMoUntil = 0;
    state.koUntil = 0;
    state.koText = '';
    state.koPending = false;
    generateObstacles();

    applyMode();

    state.players.forEach((player, index) => {
        const intendedX = index === 0 ? 100 : view.width - 150;
        const intendedY = index === 0 ? 100 : view.height - 150;
        const safe = findSafePlayerPosition(intendedX, intendedY, player.width, player.height);
        player.x = safe.x;
        player.y = safe.y;
        player.isCharging = false;
        player.chargeStartTime = 0;
        player.chargeRatio = 0;
        player.squishScale = 1;
        player.squishTarget = 1;
        player.flashAlpha = 0;
        player.invulnerableUntil = gameNow + RESPAWN_INVULN_MS;
        player.powerUntil = 0;
        player.shield = 1;
        player.isBlocking = false;
    });
}

function goToMainMenu() {
    clearTouchInput();
    resetMatchTotals();
    audio.stopMusic();
    audio.stopAmbient();
    audio.sfx.uiClick();
    state.paused = false;
    state.phase = 'start';
    state.roundNumber = 1;
    state.scores.benji = 0; state.scores.miles = 0;
    state.roundWins.benji = 0; state.roundWins.miles = 0;
    state.healths.benji = PLAYER_MAX_HEALTH; state.healths.miles = PLAYER_MAX_HEALTH;
    state.combos.benji = 0; state.combos.miles = 0;
    state.comboNames.benji = ''; state.comboNames.miles = '';
    state.lastComboTime.benji = 0; state.lastComboTime.miles = 0;
    state.projectiles = [];
    state.particles = [];
    state.floatingTexts = [];
    state.debris = [];
    state.farts = [];
    resetCat();
    resetPowerup();
    state.slowMoUntil = 0;
    state.koPending = false; state.koText = ''; state.koUntil = 0;
    state.hitStopUntil = 0;
    state.damageFlashUntil = 0;
    state.gameOverTitle = ''; state.gameOverLines = [];
    state._winnerKey = null;
    state._goFlashUntil = 0;
    state._countdownStage = -1;
    state._nextHeartbeatAt = 0;
    state.ui.resetButton = null;
    state.ui.menuButton = null;
    state.players.forEach((player, index) => {
        player.powerUntil = 0;
        player.shield = 1;
        player.isBlocking = false;
        player.isCharging = false;
        player.chargeRatio = 0;
        player.flashAlpha = 0;
        player.squishScale = 1; player.squishTarget = 1;
        player.invulnerableUntil = 0;
        const intendedX = index === 0 ? 100 : view.width - 150;
        const intendedY = index === 0 ? 100 : view.height - 150;
        const safe = findSafePlayerPosition(intendedX, intendedY, player.width, player.height);
        player.x = safe.x; player.y = safe.y;
    });
    generateObstacles();
    applyMode();
}

function setGameOver(title, lines, winnerKey) {
    state.phase = 'gameover';
    state.gameOverTitle = title;
    state.gameOverLines = Array.isArray(lines) ? lines : [];
    state._winnerKey = winnerKey || null;
    state.ui.resetButton = getResetButtonRect();
    recordMatchResult();
    saveHighScores();
}

function completeRound(winnerKey, now) {
    state.roundWins[winnerKey]++;
    matchTotals.benji += state.scores.benji || 0;
    matchTotals.miles += state.scores.miles || 0;
    const winnerName = winnerKey === 'benji' ? 'Benji' : 'Miles';

    if (state.roundWins[winnerKey] >= state.roundsToWin) {
        audio.sfx.matchWin();
        setGameOver(winnerName + ' Wins The Match!', [
            'Rounds: Benji ' + state.roundWins.benji + ' - ' + state.roundWins.miles + ' Miles'
        ], winnerKey);
        return;
    }

    audio.sfx.roundWin();
    state.roundNumber = (state.roundNumber || 1) + 1;
    resetRoundState();
    state.startTime = gameNow;
    startRoundTransition(winnerName + ' takes the round!');
}

function endRoundByTimeout(now) {
    if (state.scores.benji === state.scores.miles) {
        resetRoundState();
        state.startTime = gameNow;
        startRoundTransition('Tie at the bell - replay!');
        return;
    }
    const winner = state.scores.benji > state.scores.miles ? 'benji' : 'miles';
    completeRound(winner, now);
}

function startMatch() {
    validateAndRepairState();
    clearTouchInput();
    resetMatchTotals();
    state.roundNumber = 1;
    state.paused = false;
    state._goFlashUntil = 0;
    state._countdownStage = -1;
    state._nextHeartbeatAt = 0;
    state.scores.benji = 0;
    state.scores.miles = 0;
    state.roundWins.benji = 0;
    state.roundWins.miles = 0;
    state.healths.benji = PLAYER_MAX_HEALTH;
    state.healths.miles = PLAYER_MAX_HEALTH;
    state.combos.benji = 0;
    state.combos.miles = 0;
    state.comboNames.benji = '';
    state.comboNames.miles = '';
    state.lastComboTime.benji = 0;
    state.lastComboTime.miles = 0;
    state.projectiles = [];
    state.particles = [];
    state.floatingTexts = [];
    state.debris = [];
    state.farts = [];
    resetCat();
    resetPowerup();
    state.slowMoUntil = 0;
    state.koUntil = 0;
    state.koText = '';
    state.koPending = false;
    state.gameOverTitle = '';
    state.gameOverLines = [];
    state._winnerKey = null;
    state.ui.resetButton = null;
    state.ui.menuButton = null;
    generateObstacles();
    state.startTime = gameNow;

    state.players.forEach((player, index) => {
        const intendedX = index === 0 ? 100 : view.width - 150;
        const intendedY = index === 0 ? 100 : view.height - 150;
        const safe = findSafePlayerPosition(intendedX, intendedY, player.width, player.height);
        player.x = safe.x;
        player.y = safe.y;
        player.lastShot = 0;
        player.isCharging = false;
        player.chargeStartTime = 0;
        player.chargeRatio = 0;
        player.squishScale = 1;
        player.squishTarget = 1;
        player.flashAlpha = 0;
        player.invulnerableUntil = gameNow + RESPAWN_INVULN_MS;
        player.powerUntil = 0;
        player.shield = 1;
        player.isBlocking = false;
    });

    applyMode();

    audio.ensure();
    audio.checkSoundStatus();
    audio.startMusic();
    audio.startAmbient();
    startRoundTransition('Round 1');
}

// ============================================================
// 18. Safe placement
// ============================================================
function findSafePlayerPosition(preferredX, preferredY, playerWidth, playerHeight) {
    const fitToBounds = (x, y) => ({
        x: clamp(x, 0, view.width - playerWidth),
        y: clamp(y, 0, view.height - playerHeight)
    });

    const preferred = fitToBounds(preferredX, preferredY);
    const preferredRect = { x: preferred.x, y: preferred.y, width: playerWidth, height: playerHeight };
    if (!state.obstacles.some((obs) => overlapsRect(preferredRect, obs, SPAWN_CLEARANCE))) return preferred;

    const fallbackPoints = [
        { x: 80, y: 80 },
        { x: view.width - playerWidth - 80, y: view.height - playerHeight - 80 },
        { x: view.width - playerWidth - 80, y: 80 },
        { x: 80, y: view.height - playerHeight - 80 },
        { x: view.width / 2 - playerWidth / 2, y: 80 },
        { x: view.width / 2 - playerWidth / 2, y: view.height - playerHeight - 80 }
    ];

    for (const point of fallbackPoints) {
        const candidate = fitToBounds(point.x, point.y);
        const candidateRect = { x: candidate.x, y: candidate.y, width: playerWidth, height: playerHeight };
        if (!state.obstacles.some((obs) => overlapsRect(candidateRect, obs, SPAWN_CLEARANCE))) return candidate;
    }

    for (let i = 0; i < 80; i++) {
        const randomCandidate = fitToBounds(Math.random() * (view.width - playerWidth), Math.random() * (view.height - playerHeight));
        const randomRect = { x: randomCandidate.x, y: randomCandidate.y, width: playerWidth, height: playerHeight };
        if (!state.obstacles.some((obs) => overlapsRect(randomRect, obs, SPAWN_CLEARANCE))) return randomCandidate;
    }

    return preferred;
}

// ============================================================
// 19. Game loop (delta-time, single rAF clock)
// ============================================================
let lastRawTime = null;
let gameNow = 0; // authoritative clock: accumulated frame time, shared by all gameplay timing

function gameLoop(currentTime) {
    validateAndRepairState();

    // accumulated game clock: freezes while paused
    const rawDelta = lastRawTime == null ? 16.7 : currentTime - lastRawTime;
    lastRawTime = currentTime;

    const playing = state.phase === 'playing';
    const transitioning = state.phase === 'roundTransition';

    let effDt = 0;
    if (!state.paused) {
        const deltaMs = clamp(rawDelta, 0, 50);
        gameNow += deltaMs;
        let dt = clamp(deltaMs / (1000 / 60), 0, 3);
        if (gameNow < state.slowMoUntil) dt *= 0.28;
        effDt = gameNow < state.hitStopUntil ? 0 : dt;
    }

    const now = gameNow;

    // reset transform for retina, then clear
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    ctx.clearRect(0, 0, view.width, view.height);

    // advance round transition
    if (transitioning && !state.paused && now >= state.roundTransitionUntil) {
        state.phase = 'playing';
        state.roundTransitionText = '';
        state._countdownStage = -1;
        state._goFlashUntil = now + 650;
        audio.countdownTick(true);
    }

    // countdown stage ticks
    if (transitioning && !state.paused) {
        const remaining = state.roundTransitionUntil - now;
        const stage = remaining > 1320 ? 0 : remaining > 880 ? 1 : remaining > 440 ? 2 : 3;
        if (stage !== state._countdownStage) {
            state._countdownStage = stage;
            if (stage === 0) audio.sfx.uiClick();
            else audio.countdownTick(false);
        }
    }

    // adaptive music tension from the weaker player
    const hpRatioB = clamp(state.healths.benji / PLAYER_MAX_HEALTH, 0, 1);
    const hpRatioM = clamp(state.healths.miles / PLAYER_MAX_HEALTH, 0, 1);
    audio.tension = clamp(1 - Math.min(hpRatioB, hpRatioM), 0, 1) * 0.85;

    // update world
    if (playing && !state.paused) {
        const minRatio = Math.min(hpRatioB, hpRatioM);
        if (minRatio <= 0.4 && now >= (state._nextHeartbeatAt || 0)) {
            audio.heartbeat();
            state._nextHeartbeatAt = now + 720;
        }

        decorations.update(effDt);
        state.players.forEach((player, index) => {
            if (player.aiControl) {
                const opponent = state.players.find((p) => p !== player);
                if (opponent) ai.update(player, opponent, now);
            }
            const effTouchSide = state.mode === '1p' ? 0 : index;
            player.update(player.aiControl ? player.aiKeys : buildEffKeys(index, effTouchSide), now, effDt);
        });

        // projectiles
        state.projectiles = state.projectiles.filter((p) =>
            p.isActive !== false &&
            p.x > -60 && p.x < view.width + 60 && p.y > -60 && p.y < view.height + 60
        );
        state.projectiles.forEach((p) => {
            p.update(effDt);
            const hitObstacle = getObstacleHit(p);
            if (hitObstacle) {
                p.isActive = false;
                hitObstacle.hp -= p.damage;
                hitObstacle.wobble = 8;
                spawnParticles(p.x, p.y, 'hit', 10);
                spawnParticles(p.x, p.y, 'spawn', 6);
                if (hitObstacle.hp <= 0) {
                    audio.sfx.destroy();
                    spawnObstacleDebris(hitObstacle);
                    state.obstacles = state.obstacles.filter((obs) => obs !== hitObstacle);
                    const ox = hitObstacle.x + hitObstacle.width / 2;
                    const oy = hitObstacle.y + hitObstacle.height / 2;
                    spawnParticles(ox, oy, 'score', 16);
                    spawnParticles(ox, oy, 'hit', 14);
                    addShake(7, 200);
                } else {
                    audio.sfx.crack();
                }
            }
        });

        // obstacle wobble decay
        state.obstacles.forEach((o) => { if (o.wobble > 0) o.wobble = Math.max(0, o.wobble - 0.5 * effDt); });

        particles.update(effDt);
        updateDebris(effDt);
        updateFloatingTexts(now);
        updateCat(now, effDt);
        updateFarts(effDt);
        updateFartHits(now);
        updatePowerup(now, effDt);
        collectPowerup(now);

        // projectile-player collisions
        state.projectiles.forEach((p) => {
            if (!p.isActive) return;
            state.players.forEach((player, playerIndex) => {
                if (player.stateKey === p.ownerKey || !p.isActive) return;
                if (p.ignorePlayer === player.stateKey) return;
                if (circleIntersectsRect(p.x, p.y, p.radius, { x: player.x, y: player.y, width: player.width, height: player.height })) {
                    // shield up: deflect the pickle back where it came from
                    if (player.isBlocking && player.shield > 0 && (!p.blockedAt || now - p.blockedAt > 300)) {
                        p.blockedAt = now;
                        p.ignorePlayer = player.stateKey;
                        p.vx = -p.vx * 1.15;
                        p.vy = p.vy * 0.35 + (Math.random() - 0.5) * 2.4;
                        p.spin = -p.spin * 1.2;
                        p.x = p.vx < 0 ? player.x - (p.radius + 6) : player.x + player.width + (p.radius + 6);
                        player.shield = Math.max(0, player.shield - SHIELD_BLOCK_COST);
                        addFloatingText(player.x + player.width / 2, player.y - 10, 'BLOCK!', '#9adcf0');
                        spawnParticles(p.x, p.y, 'power', 8);
                        audio.sfx.block();
                        addShake(3, 110);
                        return;
                    }
                    const tookDamage = player.takeDamage(now, p);
                    if (!tookDamage) return;

                    const otherPlayer = state.players.find((pl) => pl !== player);
                    if (otherPlayer) {
                        comboSystem.addCombo(otherPlayer.name);
                        state.scores[otherPlayer.stateKey]++;
                        addFloatingText(player.x + player.width / 2, player.y - 6, '+1 for ' + otherPlayer.name + '!', '#FFD700');
                    }

                    // portal respawn to opposite side
                    const intendedRespawnX = playerIndex === 0 ? view.width - player.width : 0;
                    const safeRespawn = findSafePlayerPosition(intendedRespawnX, player.y, player.width, player.height);
                    spawnParticles(player.x + player.width / 2, player.y + player.height / 2, 'spawn', 12);
                    audio.sfx.portal();
                    player.x = safeRespawn.x;
                    player.y = safeRespawn.y;
                    player.invulnerableUntil = now + RESPAWN_INVULN_MS;

                    p.isActive = false;
                }
            });
        });

        // round end: HP depletion (staged through K.O. slow-motion)
        const benjiOut = state.healths.benji <= 0;
        const milesOut = state.healths.miles <= 0;
        if (benjiOut || milesOut) {
            if (!state.koPending) {
                state.koPending = true;
                state.koText = 'K.O.!';
                state.koUntil = now + 900;
                state.slowMoUntil = now + 900;
                audio.ko();
                addShake(13, 380);
                triggerDamageFlash();
            } else if (now >= state.koUntil) {
                state.koPending = false;
                state.koText = '';
                state.slowMoUntil = 0;
                state.koUntil = 0;
                if (benjiOut && milesOut) {
                    if (state.scores.benji !== state.scores.miles) {
                        completeRound(state.scores.benji > state.scores.miles ? 'benji' : 'miles', now);
                    } else {
                        resetRoundState();
                        state.startTime = gameNow;
                        startRoundTransition('Dead heat - replay!');
                    }
                } else {
                    completeRound(benjiOut ? 'miles' : 'benji', now);
                }
            }
        } else if (!state.koPending && (now - state.startTime) / 1000 > state.gameDuration) {
            endRoundByTimeout(now);
        }
    }

    // ---- draw world (with camera shake) ----
    ctx.save();
    const shakeActive = now < state.shake.start + state.shake.dur;
    if (shakeActive && state.shake.mag > 0) {
        const t = 1 - (now - state.shake.start) / state.shake.dur;
        const m = state.shake.mag * Math.max(0, t);
        ctx.translate((Math.random() - 0.5) * 2 * m, (Math.random() - 0.5) * 2 * m);
    } else {
        state.shake.mag = 0;
    }

    // subtle parallax sway toward the action
    let midX = view.width / 2, midY = view.height / 2;
    if (state.players.length >= 2) {
        midX = (state.players[0].x + state.players[1].x) / 2;
        midY = (state.players[0].y + state.players[1].y) / 2;
    }
    const parallaxX = clamp((view.width / 2 - midX) * 0.035, -16, 16);
    const parallaxY = clamp((view.height / 2 - midY) * 0.025, -12, 12);
    decorations.drawBackground(ctx, parallaxX, parallaxY);
    decorations.draw(ctx, parallaxX, parallaxY);
    drawObstacles(ctx);
    drawDebris(ctx);
    drawCat(ctx);

    // projectiles under players? draw after so pickles are visible on top
    state.players.forEach((player) => player.draw(ctx, now));
    state.projectiles.forEach((p) => { if (p.isActive !== false) p.draw(ctx); });
    drawFarts(ctx);
    drawPowerup(ctx);
    particles.draw(ctx);
    drawFloatingTexts(ctx, now);

    // debug hitboxes
    if (DEBUG) {
        ctx.strokeStyle = 'rgba(255,0,0,0.6)';
        state.players.forEach((player) => ctx.strokeRect(player.x, player.y, player.width, player.height));
        ctx.strokeStyle = 'rgba(0,255,0,0.4)';
        state.obstacles.forEach((o) => ctx.strokeRect(o.x, o.y, o.width, o.height));
    }
    ctx.restore();

    // ---- screen-space overlays (no shake) ----
    if (state.phase !== 'start') drawHUD(ctx, now);

    // damage flash
    if (now < state.damageFlashUntil) {
        const a = ((state.damageFlashUntil - now) / 130) * 0.28;
        ctx.fillStyle = 'rgba(255,60,60,' + a.toFixed(3) + ')';
        ctx.fillRect(0, 0, view.width, view.height);
    }

    // soft vignette
    const vg = ctx.createRadialGradient(view.width / 2, view.height / 2, Math.min(view.width, view.height) * 0.42, view.width / 2, view.height / 2, Math.max(view.width, view.height) * 0.75);
    vg.addColorStop(0, 'rgba(20,35,15,0)');
    vg.addColorStop(1, 'rgba(20,35,15,0.24)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, view.width, view.height);

    // low-HP vignette
    if (playing && (state.healths.benji <= 1 || state.healths.miles <= 1)) {
        const pulse = 0.18 + 0.1 * Math.sin(now / 200);
        const vg = ctx.createRadialGradient(view.width / 2, view.height / 2, Math.min(view.width, view.height) * 0.35, view.width / 2, view.height / 2, Math.max(view.width, view.height) * 0.7);
        vg.addColorStop(0, 'rgba(255,0,0,0)');
        vg.addColorStop(1, 'rgba(255,0,0,' + pulse.toFixed(3) + ')');
        ctx.fillStyle = vg;
        ctx.fillRect(0, 0, view.width, view.height);
    }

    if (state.phase === 'start') drawStartScreen(ctx);
    else if (transitioning) drawRoundTransition(ctx);
    else if (state.phase === 'gameover') drawEndOverlay(ctx);

    // GO! flash after the countdown
    if (!transitioning && !state.paused && now < state._goFlashUntil && state.phase !== 'start' && state.phase !== 'gameover') {
        const a = clamp((state._goFlashUntil - now) / 650, 0, 1);
        ctx.save();
        ctx.globalAlpha = a;
        ctx.fillStyle = '#FFD700';
        ctx.font = 'bold 48px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('GO!', view.width / 2, view.height / 2 - 44);
        ctx.restore();
    }

    // K.O. slow-motion drama
    if (now < state.koUntil && state.koText) {
        const elapsed = 900 - (state.koUntil - now);
        const pop = elapsed < 160 ? 0.4 + elapsed / 160 * 0.6 : 1 + Math.sin(elapsed / 900 * Math.PI) * 0.05;
        const alpha = (state.koUntil - now) < 350 ? clamp((state.koUntil - now) / 350, 0, 1) : 1;
        const vg = ctx.createRadialGradient(view.width / 2, view.height / 2, Math.min(view.width, view.height) * 0.32, view.width / 2, view.height / 2, Math.max(view.width, view.height) * 0.72);
        vg.addColorStop(0, 'rgba(0,0,0,0)');
        vg.addColorStop(1, 'rgba(60, 0, 0, 0.55)');
        ctx.fillStyle = vg;
        ctx.fillRect(0, 0, view.width, view.height);
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(view.width / 2, view.height / 2 - 20);
        ctx.scale(pop, pop);
        ctx.textAlign = 'center';
        ctx.font = 'bold 84px sans-serif';
        ctx.lineWidth = 10;
        ctx.strokeStyle = 'rgba(40, 8, 8, 0.9)';
        ctx.strokeText(state.koText, 0, 0);
        ctx.fillStyle = '#ffdd44';
        ctx.fillText(state.koText, 0, 0);
        ctx.restore();
    }

    // pause overlay
    if (state.paused) drawPauseOverlay(ctx);

    // touch controls (above the pause dim so pause stays reachable)
    drawTouchControls(ctx);

    // portrait phone: offer to rotate (blocks taps until dismissed)
    if (shouldShowRotateHint()) drawRotateOverlay(ctx);

    requestAnimationFrame(gameLoop);
}

function drawMenuButton(c, rect, label) {
    c.save();
    c.fillStyle = 'rgba(255, 255, 255, 0.14)';
    c.strokeStyle = 'rgba(255,255,255,0.55)';
    c.lineWidth = 2;
    drawRoundRect(c, rect.x, rect.y, rect.width, rect.height, 12);
    c.fill();
    c.stroke();
    c.fillStyle = '#fff';
    c.font = 'bold 15px monospace';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(label, rect.x + rect.width / 2, rect.y + rect.height / 2 + 1);
    c.textBaseline = 'alphabetic';
    c.restore();
}

function drawPauseOverlay(c) {
    c.fillStyle = 'rgba(0, 0, 0, 0.55)';
    c.fillRect(0, 0, view.width, view.height);
    const scale = uiScale();
    c.save();
    c.textAlign = 'center';
    c.fillStyle = '#FFD700';
    c.font = 'bold ' + Math.round(52 * scale) + 'px sans-serif';
    c.fillText('PAUSED', view.width / 2, view.height / 2 - 54 * scale);
    c.fillStyle = '#fff';
    c.font = Math.round(16 * scale) + 'px monospace';
    c.fillText(isTouchDevice ? 'Tap the ▶ button to resume' : 'Press P or Esc to resume', view.width / 2, view.height / 2 - 12);
    c.fillStyle = 'rgba(255,255,255,0.65)';
    c.font = Math.round(13 * scale) + 'px monospace';
    c.fillText(isTouchDevice ? 'Tap the ♪ button to toggle sound' : 'M to mute', view.width / 2, view.height / 2 + 12);
    c.restore();

    const menuRect = getMenuButtonRect();
    // pause overlay positions its button a bit higher than the generic slot
    menuRect.y = view.height / 2 + 34;
    state.ui.menuButton = menuRect;
    drawMenuButton(c, menuRect, 'MAIN MENU');
}

// ============================================================
// 20. Init
// ============================================================
function init() {
    validateAndRepairState();
    resizeCanvas();
    decorations.init();
    generateObstacles();

    try { audio.muted = localStorage.getItem('gpt_muted') === '1'; } catch (e) {}
    loadHighScores();

    state.assets.benji.src = 'Benji.png';
    state.assets.miles.src = 'Miles.png';
    state.assets.bg.src = 'assets/arena_bg.jpg';

    const player1 = new Player(100, 100, 'Benji', state.assets.benji);
    player1.controls = { up: 'w', down: 's', left: 'a', right: 'd', shoot: ' ' };
    const player2 = new Player(view.width - 150, view.height - 150, 'Miles', state.assets.miles);
    player2.controls = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', shoot: 'Enter' };

    const safe1 = findSafePlayerPosition(100, 100, player1.width, player1.height);
    player1.x = safe1.x; player1.y = safe1.y;
    const safe2 = findSafePlayerPosition(view.width - 150, view.height - 150, player2.width, player2.height);
    player2.x = safe2.x; player2.y = safe2.y;

    state.players.push(player1, player2);

    try {
        state.mode = localStorage.getItem('gpt_mode') === '1p' ? '1p' : '2p';
    } catch (e) { state.mode = '2p'; }
    try {
        const pref = localStorage.getItem('gpt_1p_human');
        if (pref === 'benji' || pref === 'miles') state.onePHuman = pref;
    } catch (e) { /* keep default */ }
    applyMode();

    window.addEventListener('resize', handleResize);
    // iOS needs the AudioContext created/resumed inside a user gesture. The
    // canvas handlers already do this, but a document-level unlock is a
    // safety net for every gesture path (including taps on overlays).
    const unlockAudio = () => { audio.ensure(); audio.checkSoundStatus(); };
    document.addEventListener('pointerdown', unlockAudio, { capture: true });
    document.addEventListener('keydown', unlockAudio, { capture: true });
    window.addEventListener('pagehide', () => {
        audio.stopMusic();
        audio.stopAmbient();
        if (audio.ctx && audio.ctx.state === 'running') audio.ctx.suspend();
    });
    document.addEventListener('visibilitychange', () => {
        if (document.hidden && (state.phase === 'playing' || state.phase === 'roundTransition') && !state.paused) {
            togglePause();
        }
    });
    document.addEventListener('touchmove', (e) => {
        if (e.target === canvas) e.preventDefault();
    }, { passive: false });
    if (DEBUG) window.GPT = {
        state, audio, startMatch, completeRound, resetRoundState,
        _spawnObstacleDebris: spawnObstacleDebris,
        _touchButtonsFor: touchButtonsFor,
        _touchState: touchState,
        _buildEffKeys: buildEffKeys,
        _gameNow: () => gameNow,
        _isTouchDevice: isTouchDevice,
        _safeArea: () => safeArea,
        _toggleMute: () => audio.toggleMute(),
        _setOnePHuman: setOnePHuman,
        _cat: () => cat,
        _startCatRun: () => startCatRun(gameNow),
        _powerup: () => powerup,
        _startPowerupRun: () => startPowerupRun(gameNow),
        _resetPowerup: () => resetPowerup(),
        _setGameOver: (title, lines, winnerKey) => setGameOver(title, lines, winnerKey)
    };
    requestAnimationFrame(gameLoop);
}

init();
