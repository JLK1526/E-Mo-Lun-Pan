/* ══════════════════════════════════════════════
   audio.js —— Web Audio API 音效引擎
   全部由振荡器/噪声程序化合成,不含任何外部音频文件。
   提供:旋转棘轮声、选中声、危险提示、拾取道具、
        命中、装填、回合切换、胜负结算,以及循环背景音乐。
   ══════════════════════════════════════════════ */
window.DR = window.DR || {};

(function (DR) {
  'use strict';

  const AudioEngine = {
    ctx: null,
    master: null,
    musicGain: null,
    sfxGain: null,
    muted: false,
    _noiseBuf: null,
    _bgmTimer: null,
    _bgmStep: 0,
    _started: false,

    /* ── 初始化(必须由用户手势触发) ─────────────── */
    init: function () {
      if (this.ctx) {
        if (this.ctx.state === 'suspended') this.ctx.resume();
        return true;
      }
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;

      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.9;
      this.master.connect(this.ctx.destination);

      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = 0.85;
      this.sfxGain.connect(this.master);

      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = 0.34;
      this.musicGain.connect(this.master);

      // 预生成 2 秒白噪声,供枪响/摩擦音复用
      const len = this.ctx.sampleRate * 2;
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this._noiseBuf = buf;

      this.startBgm();
      return true;
    },

    /* ── 静音开关 ───────────────────────────────── */
    setMuted: function (m) {
      this.muted = !!m;
      if (this.master && this.ctx) {
        const t = this.ctx.currentTime;
        this.master.gain.cancelScheduledValues(t);
        this.master.gain.setTargetAtTime(this.muted ? 0 : 0.9, t, 0.05);
      }
      return this.muted;
    },
    toggleMute: function () { return this.setMuted(!this.muted); },

    /* ── 内部工具 ───────────────────────────────── */
    now: function () { return this.ctx.currentTime; },

    _env: function (node, t0, peak, attack, decay) {
      const g = node.gain;
      g.setValueAtTime(0.0001, t0);
      g.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t0 + attack);
      g.exponentialRampToValueAtTime(0.0001, t0 + attack + decay);
    },

    _tone: function (opts) {
      if (!this.ctx || this.muted) return;
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      const t0 = this.now() + (opts.delay || 0);
      o.type = opts.type || 'sine';
      o.frequency.setValueAtTime(opts.freq, t0);
      if (opts.to) o.frequency.exponentialRampToValueAtTime(Math.max(opts.to, 1), t0 + opts.dur);
      if (opts.detune) o.detune.value = opts.detune;

      let last = g;
      if (opts.filter) {
        const f = this.ctx.createBiquadFilter();
        f.type = opts.filter.type || 'lowpass';
        f.frequency.value = opts.filter.freq || 1200;
        if (opts.filter.q) f.Q.value = opts.filter.q;
        g.connect(f);
        last = f;
      }
      this._env(g, t0, opts.gain == null ? 0.2 : opts.gain, opts.attack || 0.006, opts.dur);
      o.connect(g);
      last.connect(opts.bus || this.sfxGain);
      o.start(t0);
      o.stop(t0 + (opts.attack || 0.006) + opts.dur + 0.05);
    },

    _noise: function (opts) {
      if (!this.ctx || this.muted || !this._noiseBuf) return;
      const src = this.ctx.createBufferSource();
      src.buffer = this._noiseBuf;
      src.loop = true;
      const f = this.ctx.createBiquadFilter();
      f.type = opts.filter || 'bandpass';
      f.frequency.value = opts.freq || 900;
      f.Q.value = opts.q || 1;
      const g = this.ctx.createGain();
      const t0 = this.now() + (opts.delay || 0);
      this._env(g, t0, opts.gain == null ? 0.2 : opts.gain, opts.attack || 0.004, opts.dur);
      src.connect(f); f.connect(g); g.connect(opts.bus || this.sfxGain);
      src.start(t0);
      src.stop(t0 + (opts.attack || 0.004) + opts.dur + 0.05);
    },

    /* ── 具体音效 ───────────────────────────────── */

    // 轮盘棘轮:旋转时每格触发一次
    ratchet: function (step) {
      const base = 1500 + (step % 7) * 90;
      this._tone({
        type: 'square', freq: base, to: base * 0.55, dur: 0.035,
        gain: 0.055, attack: 0.001,
        filter: { type: 'highpass', freq: 700 }
      });
      this._noise({ freq: 2600, q: 2.2, dur: 0.028, gain: 0.05, attack: 0.001 });
    },

    // 选中/确认
    select: function () {
      this._tone({ type: 'triangle', freq: 620, to: 880, dur: 0.09, gain: 0.16 });
      this._tone({ type: 'sine', freq: 1240, dur: 0.07, gain: 0.07, delay: 0.03 });
    },

    // 点击
    click: function () {
      this._tone({ type: 'square', freq: 380, to: 260, dur: 0.05, gain: 0.1 });
    },

    // 危险提示:实弹揭示
    danger: function () {
      this._tone({ type: 'sawtooth', freq: 220, to: 55, dur: 0.75, gain: 0.2,
        filter: { type: 'lowpass', freq: 900, q: 6 } });
      this._tone({ type: 'square', freq: 74, to: 40, dur: 1.0, gain: 0.16,
        filter: { type: 'lowpass', freq: 400 } });
      this._noise({ freq: 180, q: 0.7, dur: 0.55, gain: 0.2, attack: 0.01, filter: 'lowpass' });
    },

    // 空包弹:干涩的咔哒
    blank: function () {
      this._tone({ type: 'square', freq: 300, to: 130, dur: 0.12, gain: 0.13,
        filter: { type: 'lowpass', freq: 1400 } });
      this._noise({ freq: 1800, q: 1.4, dur: 0.07, gain: 0.1 });
    },

    // 拾取道具
    pickup: function () {
      [660, 880, 1180].forEach((f, i) =>
        this._tone({ type: 'triangle', freq: f, dur: 0.16, gain: 0.13, delay: i * 0.055 }));
    },

    // 受到伤害
    hit: function () {
      this._tone({ type: 'sawtooth', freq: 140, to: 48, dur: 0.4, gain: 0.22,
        filter: { type: 'lowpass', freq: 700 } });
      this._noise({ freq: 320, dur: 0.28, gain: 0.2, filter: 'bandpass', q: 0.8 });
    },

    // 装填 / 换弹
    reload: function () {
      for (let i = 0; i < 4; i++) {
        this._tone({ type: 'square', freq: 900 - i * 120, dur: 0.05, gain: 0.11,
          delay: i * 0.075, filter: { type: 'bandpass', freq: 1400, q: 3 } });
      }
    },

    // 回合开始
    roundStart: function () {
      [110, 165, 220].forEach((f, i) =>
        this._tone({ type: 'sawtooth', freq: f, dur: 0.7, gain: 0.1, delay: i * 0.08,
          filter: { type: 'lowpass', freq: 700 } }));
    },

    // 胜利
    victory: function () {
      [392, 523, 659, 784].forEach((f, i) =>
        this._tone({ type: 'triangle', freq: f, dur: 0.5, gain: 0.15, delay: i * 0.13 }));
    },

    // 失败
    defeat: function () {
      [330, 262, 196, 147].forEach((f, i) =>
        this._tone({ type: 'sawtooth', freq: f, dur: 0.6, gain: 0.14, delay: i * 0.17,
          filter: { type: 'lowpass', freq: 800 } }));
    },

    /* ── 循环背景音乐 ───────────────────────────── */
    // 低频脉冲 + 缓慢琶音 + 偶发钟声,循环播放
    startBgm: function () {
      if (!this.ctx || this._bgmTimer) return;
      this._bgmStep = 0;
      const bass = [55, 55, 82.4, 55, 49, 49, 73.4, 55];

      const tick = () => {
        if (!this.ctx || this.muted) return;
        const s = this._bgmStep % 16;
        const t = this.now();

        // 每拍心跳低音
        if (s % 4 === 0) {
          const o = this.ctx.createOscillator();
          const g = this.ctx.createGain();
          o.type = 'sine';
          o.frequency.setValueAtTime(bass[(s / 4) % bass.length], t);
          o.frequency.exponentialRampToValueAtTime(30, t + 0.34);
          g.gain.setValueAtTime(0.0001, t);
          g.gain.exponentialRampToValueAtTime(0.5, t + 0.02);
          g.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);
          o.connect(g); g.connect(this.musicGain);
          o.start(t); o.stop(t + 0.5);
        }

        // 稀疏高音琶音(暗色小调)
        if (s % 2 === 1) {
          const scale = [440, 523.25, 659.25, 587.33, 392, 349.23];
          const f = scale[(s * 3 + this._bgmStep) % scale.length];
          const o = this.ctx.createOscillator();
          const g = this.ctx.createGain();
          const f2 = this.ctx.createBiquadFilter();
          f2.type = 'lowpass';
          f2.frequency.value = 2400;
          o.type = 'triangle';
          o.frequency.value = f;
          g.gain.setValueAtTime(0.0001, t);
          g.gain.exponentialRampToValueAtTime(0.055, t + 0.06);
          g.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
          o.connect(f2); f2.connect(g); g.connect(this.musicGain);
          o.start(t); o.stop(t + 1.0);
        }

        // 每 16 步一次的金属钟声
        if (s === 0) {
          [1046.5, 1567.98].forEach((f, i) => {
            const o = this.ctx.createOscillator();
            const g = this.ctx.createGain();
            o.type = 'sine';
            o.frequency.value = f;
            g.gain.setValueAtTime(0.0001, t);
            g.gain.exponentialRampToValueAtTime(0.035 / (i + 1), t + 0.02);
            g.gain.exponentialRampToValueAtTime(0.0001, t + 2.2);
            o.connect(g); g.connect(this.musicGain);
            o.start(t); o.stop(t + 2.3);
          });
        }

        this._bgmStep++;
      };

      tick();
      this._bgmTimer = setInterval(tick, 340);
    },

    stopBgm: function () {
      if (this._bgmTimer) { clearInterval(this._bgmTimer); this._bgmTimer = null; }
    }
  };

  DR.Audio = AudioEngine;
})(window.DR);
