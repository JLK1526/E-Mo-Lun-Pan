/* ══════════════════════════════════════════════
   wheel.js —— Canvas 轮盘:绘制 + 旋转物理
   ──────────────────────────────────────────────
   · 8 个固定凹槽,分为「弹位」「道具位」「空膛位」。
   · 弹位在揭示前不显示实弹/空包(仅显示弹壳),
     道具位显示 ? ,空膛位显示空腔。
   · 指针固定在正上方,旋转时逐格触发棘轮声,
     减速停靠后由 game.js 结算。
   ══════════════════════════════════════════════ */
window.DR = window.DR || {};

(function (DR) {
  'use strict';

  const TAU = Math.PI * 2;
  const SLOT_COUNT = DR.CONFIG.SLOT_COUNT;

  const COLORS = {
    rimOuter: '#16161b',
    rimInner: '#3d3d4a',
    disc: '#0d0d11',
    slotEmpty: '#17171d',
    slotBullet: '#2b2b36',
    slotBulletEdge: '#494958',
    live: '#d4363f',
    liveFill: '#4c1419',
    blank: '#4a8fd0',
    blankFill: '#152a45',
    item: '#d9a441',
    itemFill: '#2b2415',
    used: '#0b0b0e',
    cursor: '#e8e8f0'
  };

  function Wheel(canvas, audio) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.audio = audio;
    this.slots = [];
    this.rotation = 0;
    this.animating = false;
    this.pulse = [];
    this.result = null;   // 本轮抽中的点位(静态标记)
    this._resize();
    window.addEventListener('resize', () => { this._resize(); this.draw(); });
    this._loop = this._loop.bind(this);
    requestAnimationFrame(this._loop);
  }

  Wheel.prototype._resize = function () {
    const dpr = window.devicePixelRatio || 1;
    const size = 560;
    this.size = size;
    this.canvas.width = size * dpr;
    this.canvas.height = size * dpr;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };

  Wheel.prototype.setSlots = function (slots) {
    this.slots = slots || [];
    this.draw();
  };

  /* 指针正下方所指的槽位索引 */
  Wheel.prototype.slotUnderPointer = function () {
    const step = TAU / SLOT_COUNT;
    let v = (-this.rotation / step) % SLOT_COUNT;
    v = ((v % SLOT_COUNT) + SLOT_COUNT) % SLOT_COUNT;
    return Math.round(v) % SLOT_COUNT;
  };

  /* 某个槽位的绘制角度 */
  Wheel.prototype.slotAngle = function (i) {
    const step = TAU / SLOT_COUNT;
    return -Math.PI / 2 + i * step + this.rotation;
  };

  /* ── 直接停靠(关闭动画时使用) ───────────────
     跳过旋转过程,直接把指针对齐到目标点位并立即绘制。
     与 spinTo 使用同一套槽位映射,确保两种模式判定
     出的槽位完全一致。 */
  Wheel.prototype.snapTo = function (targetIndex) {
    const step = TAU / SLOT_COUNT;
    // 精确对齐槽心(无抖动),保证「直接展示抽中结果」清晰无歧义
    this.rotation = (((-targetIndex * step) % TAU) + TAU) % TAU;
    this.animating = false;
    this.draw();
    // 直接返回目标索引,避免浮点取整带来的边界误差
    return ((targetIndex % SLOT_COUNT) + SLOT_COUNT) % SLOT_COUNT;
  };

  /* ── 旋转到指定槽位 ─────────────────────────── */
  Wheel.prototype.spinTo = function (targetIndex, opts) {
    opts = opts || {};
    const duration = opts.duration || DR.CONFIG.SPIN_DURATION;
    const step = TAU / SLOT_COUNT;

    return new Promise((resolve) => {
      if (this.animating) { resolve(this.slotUnderPointer()); return; }
      this.animating = true;

      // 目标旋转角:令 targetIndex 的槽心对准指针,附加随机抖动
      const jitter = (Math.random() - 0.5) * step * 0.42;
      const targetMod = (((-targetIndex * step + jitter) % TAU) + TAU) % TAU;
      let delta = (targetMod - (((this.rotation % TAU) + TAU) % TAU) + TAU) % TAU;
      if (delta < 0.0001) delta = TAU;
      const turns = 4 + Math.floor(Math.random() * 3);
      const from = this.rotation;
      const to = from + turns * TAU + delta;

      const start = performance.now();
      let lastTickSlot = this.slotUnderPointer();
      let lastTickTime = 0;

      const frame = (now) => {
        const t = Math.min(1, (now - start) / duration);
        const eased = 1 - Math.pow(1 - t, 2.4);   // 强减速
        this.rotation = from + (to - from) * eased;

        const cur = this.slotUnderPointer();
        if (cur !== lastTickSlot) {
          lastTickSlot = cur;
          const now2 = performance.now();
          if (now2 - lastTickTime > 26) {
            lastTickTime = now2;
            if (this.audio) this.audio.ratchet(cur);
            if (opts.onTick) opts.onTick(cur);
          }
        }

        if (t < 1) {
          requestAnimationFrame(frame);
        } else {
          const settleStart = performance.now();
          const settle = (n2) => {
            const e = (n2 - settleStart) / 320;
            if (e < 1) {
              this.rotation = to + Math.sin(e * Math.PI * 6) * 0.016 * (1 - e);
              requestAnimationFrame(settle);
            } else {
              this.rotation = to;
              this.animating = false;
              this.draw();
              resolve(this.slotUnderPointer());
            }
          };
          requestAnimationFrame(settle);
        }
      };
      requestAnimationFrame(frame);
    });
  };

  Wheel.prototype.flash = function (index, color) {
    this.pulse.push({ i: index, color: color || 'rgba(212,54,63,.55)', t: performance.now() });
  };

  /* 静态标记本轮抽中的点位(两种模式通用,不依赖动画) */
  Wheel.prototype.setResult = function (index, kind) {
    this.result = { index: index, kind: kind };
    this.draw();
  };

  /* 清除结果标记(新一轮开始时调用) */
  Wheel.prototype.clearResult = function () {
    this.result = null;
    this.draw();
  };

  /* ── 绘制 ───────────────────────────────────── */
  Wheel.prototype.draw = function () {
    const c = this.ctx;
    const S = this.size;
    const cx = S / 2, cy = S / 2;
    const rOuter = S * 0.455;
    const rSlotOut = S * 0.425;
    const rSlotIn = S * 0.185;
    const step = TAU / SLOT_COUNT;

    c.clearRect(0, 0, S, S);

    /* 外圈金属环 */
    const rim = c.createLinearGradient(0, 0, S, S);
    rim.addColorStop(0, COLORS.rimInner);
    rim.addColorStop(0.5, COLORS.rimOuter);
    rim.addColorStop(1, '#454553');
    c.beginPath();
    c.arc(cx, cy, rOuter, 0, TAU);
    c.fillStyle = rim;
    c.fill();
    c.lineWidth = 2;
    c.strokeStyle = '#08080b';
    c.stroke();

    /* 外圈刻度 */
    c.save();
    c.translate(cx, cy);
    c.rotate(this.rotation);
    c.strokeStyle = 'rgba(255,255,255,.10)';
    c.lineWidth = 1;
    for (let i = 0; i < SLOT_COUNT * 5; i++) {
      const a = (i / (SLOT_COUNT * 5)) * TAU;
      const r1 = rOuter - (i % 5 === 0 ? 15 : 8);
      c.beginPath();
      c.moveTo(Math.cos(a) * r1, Math.sin(a) * r1);
      c.lineTo(Math.cos(a) * rOuter, Math.sin(a) * rOuter);
      c.stroke();
    }
    c.restore();

    /* 内盘 */
    c.beginPath();
    c.arc(cx, cy, rSlotOut + 2, 0, TAU);
    c.fillStyle = COLORS.disc;
    c.fill();

    /* 凹槽 */
    for (let i = 0; i < SLOT_COUNT; i++) {
      const slot = this.slots[i];
      const a0 = this.slotAngle(i) - step / 2 + 0.014;
      const a1 = this.slotAngle(i) + step / 2 - 0.014;
      const mid = this.slotAngle(i);

      let fill = COLORS.slotEmpty;
      let edge = COLORS.slotBulletEdge;
      let icon = '';
      let iconColor = '#7b7b8c';

      // 本轮抽中的点位:即使已消耗也保留结果图标与配色,
      // 仅用高亮描边区分,确保无动画模式下仍能看清抽中什么
      const isResult = this.result && this.result.index === i;

      if (slot) {
        if (slot.used && !isResult) {
          fill = COLORS.used;
          edge = '#1b1b21';
          icon = '×';
          iconColor = 'rgba(255,255,255,.16)';
        } else if (slot.kind === 'item') {
          fill = COLORS.itemFill;
          edge = COLORS.item;
          icon = slot.revealed
            ? ((DR.CONFIG.ITEMS[slot.itemId] || {}).icon || '?')
            : '?';
          iconColor = COLORS.item;
        } else if (slot.kind === 'empty') {
          fill = COLORS.slotEmpty;
          edge = '#33333e';
          icon = '○';
          iconColor = '#4a4a58';
        } else {
          // 弹位:揭示前只显示弹壳
          fill = COLORS.slotBullet;
          edge = COLORS.slotBulletEdge;
          if (slot.revealed) {
            if (slot.kind === 'live') {
              fill = COLORS.liveFill; edge = COLORS.live;
              icon = '●'; iconColor = COLORS.live;
            } else {
              fill = COLORS.blankFill; edge = COLORS.blank;
              icon = '○'; iconColor = COLORS.blank;
            }
          } else {
            icon = '▮';
          }
        }
      }

      c.beginPath();
      c.arc(cx, cy, rSlotOut, a0, a1);
      c.arc(cx, cy, rSlotIn, a1, a0, true);
      c.closePath();
      c.fillStyle = fill;
      c.fill();

      // 本轮抽中的点位:静态高亮描边(无动画模式下作为结果指示)
      if (isResult) {
        c.lineWidth = 3;
        c.strokeStyle = this.result.kind === 'live' ? COLORS.live
          : this.result.kind === 'blank' ? COLORS.blank
            : this.result.kind === 'item' ? COLORS.item : COLORS.cursor;
        c.stroke();
      } else {
        c.lineWidth = slot && slot.cursor && !slot.used ? 2.2 : 1.4;
        c.strokeStyle = slot && slot.cursor && !slot.used ? COLORS.cursor : edge;
        c.stroke();
      }

      if (icon) {
        const rm = (rSlotOut + rSlotIn) / 2;
        c.save();
        c.translate(cx + Math.cos(mid) * rm, cy + Math.sin(mid) * rm);
        c.rotate(mid + Math.PI / 2);
        c.fillStyle = iconColor;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.font = '600 19px "Segoe UI Symbol", system-ui, sans-serif';
        if (icon === '▮') {
          // 弹壳:绘制矩形壳体而非依赖字体字形
          c.fillStyle = iconColor;
          c.fillRect(-4.5, -9, 9, 18);
          c.fillStyle = 'rgba(0,0,0,.45)';
          c.fillRect(-4.5, -9, 9, 4);
          c.fillStyle = iconColor;
          c.beginPath();
          c.arc(0, 9, 5, 0, Math.PI * 2);
          c.fill();
        } else if (icon === '●') {
          c.beginPath();
          c.arc(0, 0, 8, 0, Math.PI * 2);
          c.fill();
          c.fillStyle = 'rgba(0,0,0,.35)';
          c.beginPath();
          c.arc(0, 0, 3.5, 0, Math.PI * 2);
          c.fill();
        } else if (icon === '○') {
          c.strokeStyle = iconColor;
          c.lineWidth = 3;
          c.beginPath();
          c.arc(0, 0, 7.5, 0, Math.PI * 2);
          c.stroke();
        } else if (icon === '×') {
          c.strokeStyle = iconColor;
          c.lineWidth = 2.4;
          c.beginPath();
          c.moveTo(-6, -6); c.lineTo(6, 6);
          c.moveTo(6, -6); c.lineTo(-6, 6);
          c.stroke();
        } else {
          // 道具图标:手绘几何符号,避免字体回退
          const k = 8;
          c.strokeStyle = iconColor;
          c.fillStyle = iconColor;
          c.lineWidth = 2.6;
          c.lineCap = 'round';
          switch (icon) {
            case '✚': // 急救包
              c.beginPath();
              c.moveTo(-k, 0); c.lineTo(k, 0);
              c.moveTo(0, -k); c.lineTo(0, k);
              c.stroke();
              break;
            case '⟳': // 弹药盒
              c.beginPath();
              c.arc(0, 0, k - 1, Math.PI * 0.4, Math.PI * 1.75);
              c.stroke();
              c.beginPath();
              c.moveTo(k - 1, -6); c.lineTo(k - 1, -1); c.lineTo(k - 6, -3);
              c.closePath();
              c.fill();
              break;
            case '✦': // 幸运转盘
              c.beginPath();
              for (let a = 0; a < 4; a++) {
                const ang = (a / 4) * Math.PI * 2;
                const ang2 = ang + Math.PI / 4;
                c.lineTo(Math.cos(ang) * k, Math.sin(ang) * k);
                c.lineTo(Math.cos(ang2) * (k * 0.38), Math.sin(ang2) * (k * 0.38));
              }
              c.closePath();
              c.fill();
              break;
            case '⛓': // 铁手铐
              c.beginPath();
              c.arc(0, 0, k - 1, 0, Math.PI * 2);
              c.stroke();
              c.beginPath();
              c.moveTo(-4, -4); c.lineTo(4, 4);
              c.moveTo(4, -4); c.lineTo(-4, 4);
              c.stroke();
              break;
            case '⚒': // 手锯
              c.beginPath();
              c.moveTo(-k, -3); c.lineTo(k, -3);
              c.lineTo(k, 1); c.lineTo(-k, 1);
              c.closePath();
              c.stroke();
              c.beginPath();
              for (let a = -6; a <= 6; a += 3) { c.moveTo(a, 1); c.lineTo(a + 1.5, 5); }
              c.stroke();
              break;
            case '⚡': // 肾上腺素
              c.beginPath();
              c.moveTo(2, -k); c.lineTo(-6, 1); c.lineTo(-1, 1);
              c.lineTo(-3, k); c.lineTo(6, -2); c.lineTo(1, -2);
              c.closePath();
              c.fill();
              break;
            case '◉': // 透视镜
              c.beginPath();
              c.arc(0, 0, k - 1, 0, Math.PI * 2);
              c.stroke();
              c.beginPath();
              c.arc(0, 0, 2.6, 0, Math.PI * 2);
              c.fill();
              break;
            default:
              c.font = '600 18px system-ui, sans-serif';
              c.fillText(icon, 0, 0);
          }
        }
        c.restore();
      }

      // 下一个点位的箭头标记
      if (slot && slot.cursor && !slot.used) {
        const rm = rSlotIn + 13;
        c.save();
        c.translate(cx + Math.cos(mid) * rm, cy + Math.sin(mid) * rm);
        c.rotate(mid + Math.PI / 2);
        c.fillStyle = COLORS.cursor;
        c.beginPath();
        c.moveTo(0, 7);
        c.lineTo(-6, -4);
        c.lineTo(6, -4);
        c.closePath();
        c.fill();
        c.restore();
      }
    }

    /* 中心轴 */
    c.beginPath();
    c.arc(cx, cy, rSlotIn, 0, TAU);
    const hub = c.createRadialGradient(cx, cy - 10, 4, cx, cy, rSlotIn);
    hub.addColorStop(0, '#2b2b34');
    hub.addColorStop(1, '#0a0a0d');
    c.fillStyle = hub;
    c.fill();
    c.strokeStyle = '#4c4c5a';
    c.lineWidth = 2;
    c.stroke();

    // 中心骷髅:手绘(避免字体回退成方块)
    c.save();
    c.translate(cx, cy - 10);
    c.fillStyle = '#b3122a';
    c.beginPath();
    c.ellipse(0, 0, 8, 7, 0, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = '#0a0a0d';
    c.beginPath();
    c.ellipse(-3, -1, 2.6, 3, 0, 0, Math.PI * 2);
    c.ellipse(3, -1, 2.6, 3, 0, 0, Math.PI * 2);
    c.fill();
    c.fillRect(-1, 3, 2, 4);
    c.fillStyle = '#b3122a';
    c.fillRect(-7, 5, 5, 3);
    c.fillRect(2, 5, 5, 3);
    c.restore();

    c.fillStyle = '#6c6c7c';
    c.font = '600 8px system-ui, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('DEVIL', cx, cy + 12);

    /* 脉冲高亮 */
    const now = performance.now();
    this.pulse = this.pulse.filter((p) => now - p.t < 1400);
    this.pulse.forEach((p) => {
      const e = (now - p.t) / 1400;
      const alpha = Math.sin(e * Math.PI) * 0.85;
      const mid = this.slotAngle(p.i);
      c.save();
      c.translate(cx, cy);
      c.rotate(mid + Math.PI / 2);
      const g = c.createRadialGradient(0, -(rSlotOut + rSlotIn) / 2, 4, 0, -(rSlotOut + rSlotIn) / 2, rSlotOut);
      g.addColorStop(0, p.color);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      c.globalAlpha = alpha;
      c.fillStyle = g;
      c.beginPath();
      c.arc(0, 0, rSlotOut, 0, TAU);
      c.fill();
      c.restore();
    });

    /* 指针(固定在正上方,尖端朝下) */
    const pw = 26, ph = 56;
    c.save();
    c.translate(cx, cy - rOuter + 4);
    c.shadowColor = 'rgba(0,0,0,.9)';
    c.shadowBlur = 14;
    c.shadowOffsetY = 5;
    const pg = c.createLinearGradient(-pw / 2, 0, pw / 2, 0);
    pg.addColorStop(0, '#ececf3');
    pg.addColorStop(0.45, '#9a9aa8');
    pg.addColorStop(1, '#4a4a56');
    c.beginPath();
    c.moveTo(0, ph);
    c.lineTo(-pw / 2, 8);
    c.lineTo(-pw / 4, -9);
    c.lineTo(pw / 4, -9);
    c.lineTo(pw / 2, 8);
    c.closePath();
    c.fillStyle = pg;
    c.fill();
    c.restore();

    c.beginPath();
    c.arc(cx, cy - rOuter + 4, 9, 0, TAU);
    c.fillStyle = '#b3122a';
    c.fill();
    c.strokeStyle = 'rgba(255,255,255,.4)';
    c.lineWidth = 1.5;
    c.stroke();
  };

  Wheel.prototype._loop = function () {
    if (this.pulse.length || this.animating) this.draw();
    requestAnimationFrame(this._loop);
  };

  DR.Wheel = Wheel;
})(window.DR);
