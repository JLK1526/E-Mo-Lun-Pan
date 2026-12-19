/* ══════════════════════════════════════════════
   game.js —— 游戏状态机(忠实《恶魔轮盘》核心结构)
   ──────────────────────────────────────────────
   · 转轮 8 个固定点位,每回合重新装载
     (实弹 / 空包 / 道具位 / 空膛位),指针按固定
     顺序逐格停靠 —— 对应原版「弹巢顺序推进」。
   · 回合内流程:道具阶段 → 选择目标 → 扳机(旋转)
     → 结算。
   · 多人轮流坐庄,每人拥有生命值、命数与累计分数。
   ══════════════════════════════════════════════ */
window.DR = window.DR || {};

(function (DR) {
  'use strict';

  const C = DR.CONFIG;

  function shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    return arr;
  }
  function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
  function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

  function Game(opts) {
    this.audio = opts.audio;
    this.wheel = opts.wheel;
    this._listeners = [];
    this.phase = 'idle';    // idle | item | aim | spin | over
    this.players = [];
    this.slots = [];
    this.remaining = { live: 0, blank: 0, item: 0, empty: 0 };
    this.roundIndex = 0;
    this.seat = 0;
    this.current = null;
    this.target = null;
    this.lastSlot = null;
    this.logs = [];
    this.roundData = null;
    this.difficulty = 'normal';
    this.spinAnimation = C.SPIN_ANIMATION;   // 转盘动画开关(可在开始页切换)
    this._aiTimer = null;
    this._stealing = false;
  }

  /* ── 事件 ───────────────────────────────────── */
  Game.prototype.on = function (fn) { this._listeners.push(fn); };
  Game.prototype.emit = function (type, data) {
    this._listeners.forEach((fn) => fn(type, data));
  };
  Game.prototype.log = function (text, level) {
    const entry = { text: text, level: level == null ? 1 : level, n: this.logs.length + 1 };
    this.logs.push(entry);
    this.emit('log', entry);
  };

  /* ── 赛局初始化 ─────────────────────────────── */
  Game.prototype.startMatch = function (cfg) {
    this.difficulty = cfg.difficulty || 'normal';
    // 转盘动画开关:仅在显式传入 false 时关闭,默认开启
    this.spinAnimation = cfg.spinAnimation !== false;
    this.players = cfg.players.map((p, i) => ({
      id: 'p' + i,
      name: p.name || ('玩家' + (i + 1)),
      isAI: !!p.isAI,
      hp: 0, maxHp: 0, lives: C.LIVES,
      score: 0, items: [],
      dead: false, eliminated: false,
      sawArmed: false, cuffed: false, extraTurns: 0
    }));
    this.roundIndex = 0;
    this.logs = [];
    if (this._aiTimer) { clearTimeout(this._aiTimer); this._aiTimer = null; }
    this.log('门在身后关上。转轮已经上膛 —— ' +
      this.players.map((p) => p.name).join('、') + ' 开始。', 0);
    this.startRound();
  };

  /* 回合配置:前三回合为故事模式,之后进入「加倍模式」 */
  Game.prototype.roundCfg = function (i) {
    if (i < C.ROUNDS.length) {
      const r = C.ROUNDS[i];
      return {
        label: r.label, maxHp: r.maxHp,
        live: r.live, blank: r.blank, itemSlots: r.itemSlots, empty: r.empty,
        drawItems: r.drawItems, pool: r.pool,
        sudden: i >= 2
      };
    }
    // 加倍模式:生命上限递减、实弹递增,保证对局必然收敛
    const esc = i - C.ROUNDS.length + 1;
    const maxHp = Math.max(2, 4 - esc);
    const live = Math.min(4 + esc, 6);
    const itemSlots = 2;
    const blank = C.SLOT_COUNT - live - itemSlots;
    return {
      label: '第' + (i + 1) + '回合 · 加倍',
      maxHp: maxHp, live: live, blank: blank, itemSlots: itemSlots, empty: 0,
      drawItems: 2, pool: Object.keys(C.ITEMS), sudden: true
    };
  };

  Game.prototype.startRound = function () {
    const cfg = this.roundCfg(this.roundIndex);
    this.roundData = cfg;
    this.maxHp = cfg.maxHp;

    this.slots = [];
    for (let i = 0; i < C.SLOT_COUNT; i++) {
      this.slots.push({ index: i, kind: 'empty', itemId: null, revealed: false, used: false, cursor: false });
    }
    this.remaining = { live: cfg.live, blank: cfg.blank, item: cfg.itemSlots, empty: cfg.empty };
    this.lastSlot = null;
    this.lastResult = null;
    this.dealToSlots();
    this.wheel.clearResult();   // 新一轮:清除上一轮的抽中标记

    this.players.forEach((p) => {
      if (p.eliminated) return;
      p.hp = cfg.maxHp;
      p.maxHp = cfg.maxHp;
      p.dead = false;
      p.sawArmed = false;
      p.cuffed = false;
      p.extraTurns = 0;
      for (let i = 0; i < cfg.drawItems; i++) p.items.push(pick(cfg.pool));
    });

    this.seat = this.firstAliveSeat();
    this.emit('round', { index: this.roundIndex, label: cfg.label, hp: cfg.maxHp, sudden: cfg.sudden });
    this.log('— ' + cfg.label + ' · 生命上限 ' + cfg.maxHp +
      (cfg.sudden ? ' · 突然死亡' : '') + ' —', 0);
    this.beginTurn();
  };

  /* 把剩余的实弹/空包/道具/空膛随机分配到未使用的点位 */
  Game.prototype.dealToSlots = function () {
    const kinds = [];
    for (let i = 0; i < this.remaining.live; i++) kinds.push({ kind: 'live' });
    for (let i = 0; i < this.remaining.blank; i++) kinds.push({ kind: 'blank' });
    for (let i = 0; i < this.remaining.item; i++) kinds.push({ kind: 'item', itemId: pick(this.roundData.pool) });
    for (let i = 0; i < this.remaining.empty; i++) kinds.push({ kind: 'empty' });
    shuffle(kinds);

    let k = 0;
    this.slots.forEach((s) => {
      if (s.used) return;
      s.kind = kinds[k].kind;
      s.itemId = kinds[k].itemId || null;
      s.revealed = false;
      k++;
    });
    this.markCursor();
    this.wheel.setSlots(this.slots);
  };

  Game.prototype.firstAliveSeat = function () {
    for (let i = 0; i < this.players.length; i++) {
      const p = this.players[(this.seat + i) % this.players.length];
      if (!p.eliminated && !p.dead) return (this.seat + i) % this.players.length;
    }
    return this.seat;
  };
  Game.prototype.nextSeat = function () { this.seat = (this.seat + 1) % this.players.length; };
  Game.prototype.alivePlayers = function () { return this.players.filter((p) => !p.eliminated); };
  Game.prototype.opponents = function (p) {
    return this.players.filter((x) => x !== p && !x.eliminated && !x.dead);
  };
  Game.prototype.playerById = function (id) {
    return this.players.find((x) => x.id === id) || null;
  };

  /* 下一个将要停靠的点位(顺序推进,与原版弹巢一致) */
  Game.prototype.cursorSlot = function () {
    const n = this.slots.length;
    for (let k = 0; k < n; k++) {
      const i = (this.lastSlot == null ? k : (this.lastSlot + 1 + k)) % n;
      if (!this.slots[i].used) return this.slots[i];
    }
    return null;
  };

  Game.prototype.markCursor = function () {
    const c = this.cursorSlot();
    this.slots.forEach((s) => { s.cursor = false; });
    if (c) c.cursor = true;
  };

  /* ── 回合流转 ───────────────────────────────── */
  Game.prototype.beginTurn = function () {
    if (this.phase === 'over') return;
    const p = this.players[this.seat];

    if (!p || p.eliminated || p.dead) { this.nextSeat(); return this.beginTurn(); }

    if (p.cuffed) {
      p.cuffed = false;
      this.log('⛓ ' + p.name + ' 被铁手铐困住,本次行动被跳过。', 1);
      this.nextSeat();
      return this.beginTurn();
    }

    this.current = p;
    this.target = null;
    this.phase = 'item';
    this.markCursor();
    this.emit('state');

    this.scheduleAI();
  };

  /* 真人玩家结束道具阶段,进入目标选择 */
  Game.prototype.readyToAim = function (p) {
    if (this.phase !== 'item' || !this.current || this.current.id !== p.id) return;
    this.phase = 'aim';
    this.emit('state');
  };

  /* 结束当前玩家的行动,交给下一位 */
  Game.prototype.endTurn = function (p, keepTurn) {
    if (this.phase === 'over') return;
    this.phase = 'item';

    if (keepTurn) {
      this.emit('state');
      this.scheduleAI();
      return;
    }
    if (p.extraTurns > 0) {
      p.extraTurns--;
      this.log('✦ ' + p.name + ' 触发「多转一次」,继续行动。', 1);
      this.emit('state');
      this.scheduleAI();
      return;
    }
    this.nextSeat();
    this.beginTurn();
  };

  /* ── AI 调度器 ─────────────────────────────────
     单一定时器驱动当前 AI 的行动,避免递归重入死锁。 */
  Game.prototype.scheduleAI = function () {
    if (this.phase === 'over') return;
    const p = this.current;
    if (!p || !p.isAI) return;
    if (this.phase !== 'item' && this.phase !== 'aim') return;
    if (this._aiTimer) return;
    this._aiTimer = setTimeout(() => {
      this._aiTimer = null;
      this.stepAI();
    }, 650);
  };

  Game.prototype.stepAI = async function () {
    const p = this.current;
    if (!p || !p.isAI) return;

    if (this.phase === 'item') {
      const choice = this.aiChooseItem(p);
      if (choice) {
        const targetId = choice.item === 'cuff' ? this.aiPickCuffTarget(p) : null;
        this.useItem(p, choice.item, targetId);
        this.scheduleAI();
        return;
      }
      // 道具处理完毕 → 进入目标选择
      this.phase = 'aim';
      this.emit('state');
      this.scheduleAI();
      return;
    }

    if (this.phase === 'aim') {
      const targetId = this.aiChooseTarget(p);
      await this.pullTrigger(p, targetId);
      this.scheduleAI();
    }
  };

  /* ── 扳机 ───────────────────────────────────── */
  Game.prototype.pullTrigger = async function (p, targetId) {
    if (this.phase !== 'aim' || !this.current || this.current.id !== p.id) return;
    const target = this.players.find((x) => x.id === targetId);
    if (!target || target.eliminated) return;

    const slot = this.cursorSlot();
    if (!slot) { this.finishRound('转轮已空'); return; }

    // 锁定本次扳机的上下文:动画模式下会 await,期间可能发生其他操作,
    // 因此必须在 await 之前捕获玩家与槽位,避免结算到别的对局对象上。
    const actor = this.current;
    const slotIndex = slot.index;

    this.target = targetId;
    this.phase = 'spin';
    this.emit('state');
    if (this.audio) this.audio.select();

    if (this.spinAnimation) {
      // 动画模式:指针旋转减速后停靠
      const landed = await this.wheel.spinTo(slotIndex);
      if (this.phase !== 'spin') return;   // 期间对局已重置/结束,放弃本次结算
      this.resolve(actor, target, this.slots[landed]);
    } else {
      // 无动画模式:跳过旋转过程,直接对齐并展示抽中结果
      const landed = this.wheel.snapTo(slotIndex);
      this.resolve(actor, target, this.slots[landed]);
    }
  };

  Game.prototype.resolve = function (p, target, slot) {
    if (this.phase === 'over') return;
    if (!slot) { this.endTurn(p, false); return; }

    this.lastSlot = slot.index;
    slot.used = true;
    slot.revealed = true;
    this.markCursor();

    // 标记本轮抽中结果(静态标记,两种模式均展示)
    this.wheel.setResult(slot.index, slot.kind);
    this.lastResult = { index: slot.index, kind: slot.kind };

    // 消耗该点位的配额
    if (slot.kind === 'live') this.remaining.live--;
    else if (slot.kind === 'blank') this.remaining.blank--;
    else if (slot.kind === 'item') this.remaining.item--;
    else this.remaining.empty--;

    if (slot.kind === 'item') {
      p.items.push(slot.itemId);
      p.score += C.SCORE.pickup;
      if (this.audio) this.audio.pickup();
      this.flashSlot(slot.index, 'rgba(217,164,65,.5)');
      this.log('◆ ' + p.name + ' 停靠道具位 —— 获得「' + C.ITEMS[slot.itemId].name + '」。', 1);
      this.endTurn(p, false);
      return;
    }

    if (slot.kind === 'empty') {
      if (this.audio) this.audio.blank();
      this.log('○ ' + p.name + ' 停靠空膛位 —— 咔哒一声,什么都没有。', 1);
      this.endTurn(p, false);
      return;
    }

    if (slot.kind === 'live') {
      const dmg = p.sawArmed ? 2 : 1;
      if (p.sawArmed) { p.sawArmed = false; this.log('⚒ 手锯生效 —— 伤害翻倍。', 1); }
      target.hp -= dmg;
      p.score += C.SCORE.damage * dmg;
      if (this.audio) this.audio.danger();
      this.flashSlot(slot.index, 'rgba(212,54,63,.55)');
      this.log('✸ 实弹! ' + p.name + ' → ' + target.name + ' 受到 ' + dmg + ' 点伤害。', 2);
      if (target.hp <= 0) { this.onDeath(target, p); return; }
      this.endTurn(p, false);
      return;
    }

    // 空包弹
    if (this.audio) this.audio.blank();
    this.flashSlot(slot.index, 'rgba(63,127,196,.45)');
    if (target.id === p.id) {
      this.log('○ ' + p.name + ' 对自己开枪 —— 空包弹。回合保留,继续行动。', 1);
      this.endTurn(p, true);
      return;
    }
    this.log('○ ' + p.name + ' → ' + target.name + ' —— 空包弹,什么都没发生。', 1);
    this.endTurn(p, false);
  };

  /* 落位闪光:仅在动画模式下播放。
     无动画模式下结果由轮盘上的静态高亮描边呈现。 */
  Game.prototype.flashSlot = function (index, color) {
    if (!this.spinAnimation) return;
    this.wheel.flash(index, color);
  };

  Game.prototype.onDeath = function (target, killer) {
    target.hp = 0;
    target.dead = true;
    killer.score += C.SCORE.kill;
    if (this.audio) this.audio.hit();

    if (this.roundData.sudden) {
      target.eliminated = true;
      killer.score += C.SCORE.eliminate;
      this.log('☠ ' + target.name + ' 在突然死亡模式下倒下,永久淘汰!', 2);
    } else {
      target.lives -= 1;
      if (target.lives > 0) {
        this.log('☠ ' + target.name + ' 生命归零 —— 消耗 1 条命,下一回合复活。', 2);
      } else {
        target.eliminated = true;
        killer.score += C.SCORE.eliminate;
        this.log('☠ ' + target.name + ' 命数耗尽,永久淘汰!', 2);
      }
    }
    this.finishRound();
  };

  Game.prototype.finishRound = function (reason) {
    this.players.forEach((p) => {
      if (p.eliminated || p.dead) return;
      p.score += p.hp * C.SCORE.hpLeft;
    });
    if (reason) this.log(reason, 1);

    if (this.alivePlayers().length <= 1) { this.endMatch(); return; }
    this.roundIndex++;
    this.startRound();
  };

  Game.prototype.endMatch = function () {
    this.phase = 'over';
    if (this._aiTimer) { clearTimeout(this._aiTimer); this._aiTimer = null; }
    const alive = this.alivePlayers();
    const winner = alive[0] || null;
    if (winner) {
      this.log('★ 本局结束 —— ' + winner.name + ' 是最后的幸存者。', 0);
      if (this.audio) this.audio.victory();
    } else {
      this.log('★ 本局结束 —— 无人幸存。', 0);
      if (this.audio) this.audio.defeat();
    }
    this.emit('over', this.results());
  };

  Game.prototype.results = function () {
    return this.players.map((p) => ({
      id: p.id, name: p.name, score: p.score, lives: p.lives,
      eliminated: p.eliminated, items: p.items.slice()
    })).sort((a, b) => {
      if (a.eliminated !== b.eliminated) return a.eliminated ? 1 : -1;
      return b.score - a.score;
    });
  };

  /* ── 道具 ───────────────────────────────────── */
  Game.prototype.canUse = function (p, itemId) {
    if (!p || !p.items.includes(itemId)) return false;
    if (!this.current || this.current.id !== p.id) return false;
    return this.phase === 'item';
  };

  Game.prototype.useItem = function (p, itemId, targetId) {
    if (!this.canUse(p, itemId)) {
      this.log('当前阶段无法使用该道具。', 1);
      return false;
    }
    const idx = p.items.indexOf(itemId);
    p.items.splice(idx, 1);
    this.applyItemEffect(p, itemId, targetId);
    this.emit('state');
    return true;
  };

  /* 道具实际效果(不含扣除),供肾上腺素复用 */
  Game.prototype.applyItemEffect = function (p, itemId, targetId) {
    switch (itemId) {
      case 'medkit':
        p.hp = Math.min(this.maxHp, p.hp + 1);
        this.log('✚ ' + p.name + ' 使用急救包,恢复 1 点生命。', 1);
        if (this.audio) this.audio.pickup();
        break;

      case 'saw':
        p.sawArmed = true;
        this.log('⚒ ' + p.name + ' 装上手锯 —— 下一发实弹造成 2 点伤害。', 1);
        if (this.audio) this.audio.select();
        break;

      case 'lucky':
        p.extraTurns++;
        this.log('✦ ' + p.name + ' 转动幸运转盘,获得一次额外旋转。', 1);
        if (this.audio) this.audio.pickup();
        break;

      case 'ammo':
        this.reloadWheel();
        p.extraTurns++;
        this.log('⟳ ' + p.name + ' 换上新弹 —— 转轮已重新装填,并获得一次额外旋转。', 1);
        if (this.audio) this.audio.reload();
        break;

      case 'cuff': {
        const t = targetId ? this.players.find((x) => x.id === targetId) : null;
        if (!t || t === p || t.eliminated) {
          p.items.push('cuff');
          this.log('✖ 铁手铐需要一个有效目标。', 1);
          return false;
        }
        t.cuffed = true;
        this.log('⛓ ' + p.name + ' 给 ' + t.name + ' 戴上手铐 —— 其下一次行动被跳过。', 1);
        if (this.audio) this.audio.select();
        break;
      }

      case 'magnifier': {
        const msg = this.revealCursor();
        this.log('◉ ' + p.name + ' 用透视镜照向下一个点位 —— ' + msg, 1);
        if (this.audio) this.audio.select();
        break;
      }

      case 'adrenaline': {
        if (this._stealing) { p.items.push('adrenaline'); return false; }
        this._stealing = true;
        const owners = this.players.filter((x) => x !== p && !x.eliminated && x.items.length);
        if (!owners.length) {
          p.items.push('adrenaline');
          this._stealing = false;
          this.log('⚡ 对手身上没有可抢的道具。', 1);
          return false;
        }
        const owner = pick(owners);
        const stolen = owner.items.splice(Math.floor(Math.random() * owner.items.length), 1)[0];
        this.log('⚡ ' + p.name + ' 抢走了 ' + owner.name + ' 的「' + C.ITEMS[stolen].name + '」。', 1);
        let tId = null;
        if (stolen === 'cuff') {
          const foes = this.opponents(p);
          if (foes.length) tId = pick(foes).id;
        }
        this.applyItemEffect(p, stolen, tId);
        this._stealing = false;
        break;
      }
    }
    return true;
  };

  /* 重新装填转轮:未使用点位内容重新随机(配额不变) */
  Game.prototype.reloadWheel = function () {
    this.dealToSlots();
  };

  /* 透视镜:揭示下一个将要停靠的点位 */
  Game.prototype.revealCursor = function () {
    const c = this.cursorSlot();
    if (!c) return '转轮上已经没有可以窥视的点位。';
    c.revealed = true;
    this.wheel.setSlots(this.slots);
    if (c.kind === 'live') return '下一个点位是一发【实弹】。';
    if (c.kind === 'blank') return '下一个点位是【空包弹】。';
    if (c.kind === 'item') return '下一个点位藏着道具「' + C.ITEMS[c.itemId].name + '」。';
    return '下一个点位是【空膛】,不会发生任何事。';
  };

  /* ── 状态快照 ───────────────────────────────── */
  Game.prototype.snapshot = function () {
    const bullets = this.remaining.live + this.remaining.blank;
    const pLive = bullets ? this.remaining.live / bullets : 0;
    const cur = this.cursorSlot();

    // 上一手抽中结果的文字描述(无动画模式下作为主要反馈)
    let lastResult = '';
    if (this.lastResult) {
      const r = this.lastResult;
      if (r.kind === 'live') lastResult = '实弹';
      else if (r.kind === 'blank') lastResult = '空包弹';
      else if (r.kind === 'item') lastResult = '道具位';
      else lastResult = '空膛';
      lastResult = '<span style="color:' +
        (r.kind === 'live' ? '#ff7b83' : r.kind === 'blank' ? '#7fb2e8'
          : r.kind === 'item' ? '#ffd166' : '#9aa0ac') + '">' + lastResult + '</span>';
    }

    return {
      phase: this.phase,
      roundIndex: this.roundIndex,
      roundLabel: this.roundData ? this.roundData.label : '',
      sudden: this.roundData ? !!this.roundData.sudden : false,
      maxHp: this.maxHp,
      currentId: this.current ? this.current.id : null,
      targetId: this.target,
      remaining: this.remaining,
      pLive: pLive,
      lastResult: lastResult,
      cursorIndex: cur ? cur.index : -1,
      cursorRevealed: cur ? cur.revealed : false,
      players: this.players.map((p) => ({
        id: p.id, name: p.name, isAI: p.isAI, hp: p.hp, maxHp: p.maxHp,
        lives: p.lives, score: p.score, items: p.items.slice(),
        dead: p.dead, eliminated: p.eliminated,
        sawArmed: p.sawArmed, cuffed: p.cuffed, extraTurns: p.extraTurns,
        isCurrent: this.current === p
      })),
      slots: this.slots.map((s) => ({
        index: s.index, kind: s.kind, itemId: s.itemId,
        revealed: s.revealed, used: s.used, cursor: s.cursor
      }))
    };
  };

  /* ── AI ─────────────────────────────────────── */
  Game.prototype.aiChooseItem = function (p) {
    const d = C.DIFFICULTY[this.difficulty] || C.DIFFICULTY.normal;
    const usable = p.items.filter((id) => this.canUse(p, id));
    if (!usable.length) return null;
    if (Math.random() > d.aiItem) return null;

    const cur = this.cursorSlot();
    const knowNext = !!(cur && cur.revealed);
    const pLive = this.remaining.live + this.remaining.blank
      ? this.remaining.live / (this.remaining.live + this.remaining.blank) : 0;

    const prefer = [];
    if (p.hp <= 1 && p.items.includes('medkit')) prefer.push('medkit');
    else if (p.hp < this.maxHp - 1 && p.items.includes('medkit') && p.hp <= 2) prefer.push('medkit');
    if (p.items.includes('magnifier') && !knowNext && Math.random() < d.aiSmart) prefer.push('magnifier');
    if (p.items.includes('saw') && !p.sawArmed && pLive >= 0.5) prefer.push('saw');
    if (p.items.includes('ammo') && this.remaining.blank > this.remaining.live + 1) prefer.push('ammo');
    if (p.items.includes('cuff')) prefer.push('cuff');
    if (p.items.includes('lucky') && p.extraTurns === 0) prefer.push('lucky');
    if (p.items.includes('adrenaline') && Math.random() < d.aiSmart * 0.6) prefer.push('adrenaline');

    for (const id of prefer) if (p.items.includes(id)) return { item: id };
    return null;
  };

  Game.prototype.aiPickCuffTarget = function (p) {
    const foes = this.opponents(p);
    if (!foes.length) return null;
    foes.sort((a, b) => a.hp - b.hp);
    return foes[0].id;
  };

  Game.prototype.aiChooseTarget = function (p) {
    const d = C.DIFFICULTY[this.difficulty] || C.DIFFICULTY.normal;
    const foes = this.opponents(p);
    if (!foes.length) return p.id;

    const cur = this.cursorSlot();
    const knowNext = !!(cur && cur.revealed);
    const pLive = this.remaining.live + this.remaining.blank
      ? this.remaining.live / (this.remaining.live + this.remaining.blank) : 0;

    if (knowNext) {
      // 转到道具位 / 空膛位不会造成伤害,目标无所谓
      if (cur.kind === 'item' || cur.kind === 'empty') return this.aiWeakest(foes).id;
      if (cur.kind === 'blank') return p.hp > 1 ? p.id : this.aiWeakest(foes).id;
      if (cur.kind === 'live') return this.aiWeakest(foes).id;
    }

    // 手锯加持时优先追求伤害
    if (p.sawArmed) return this.aiWeakest(foes).id;
    // 模糊判断:实弹占比低且血量健康 → 以保留回合为主
    if (Math.random() < d.aiSmart && pLive < 0.4 && p.hp > 1) return p.id;
    return this.aiWeakest(foes).id;
  };

  Game.prototype.aiWeakest = function (list) {
    let best = list[0];
    for (const p of list) if (p.hp < best.hp) best = p;
    return best;
  };

  DR.Game = Game;
})(window.DR);
