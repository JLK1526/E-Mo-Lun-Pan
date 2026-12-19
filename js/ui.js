/* ══════════════════════════════════════════════
   ui.js —— 界面渲染与交互
   负责:玩家面板、HUD、提示区、目标选择、日志、
        结算界面、弹窗、键盘绑定。
   ══════════════════════════════════════════════ */
window.DR = window.DR || {};

(function (DR) {
  'use strict';

  const C = DR.CONFIG;
  const $ = (id) => document.getElementById(id);

  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  const UI = {
    game: null,
    audio: null,
    setup: [],
    difficulty: 'normal',
    pendingCuff: null,   // {playerId, itemId} 等待选择手铐目标

    init: function (game, audio) {
      this.game = game;
      this.audio = audio;
      this.buildSetup();
      this.bindStatic();
      this.bindKeys();
      this.game.on((type, data) => this.onGameEvent(type, data));
    },

    /* ── 开始界面:玩家设置 ─────────────────────── */
    buildSetup: function () {
      this.setup = [
        { name: '玩家一', isAI: false },
        { name: '恶魔庄家', isAI: true }
      ];
      this.renderSetup();
      this.initSpinToggle();
    },

    /* 转盘动画开关:初始状态以 CONFIG 为唯一真源,
       保证「界面勾选状态」与「实际游戏行为」始终一致。 */
    initSpinToggle: function () {
      const chk = $('chk-spin-anim');
      chk.checked = C.SPIN_ANIMATION;
      this.updateSpinDesc(chk.checked);
      chk.addEventListener('change', () => {
        this.updateSpinDesc(chk.checked);
        this.audio.select();
      });
    },

    updateSpinDesc: function (on) {
      $('spin-anim-desc').textContent = on
        ? '开启:指针旋转并减速停靠,棘轮声与落位高亮照常播放。'
        : '关闭:跳过旋转过程,直接展示抽中的结果(不播放棘轮声与落位闪光)。';
    },

    renderSetup: function () {
      const box = $('player-setup');
      box.innerHTML = '';
      this.setup.forEach((p, i) => {
        const row = document.createElement('div');
        row.className = 'setup-row';
        row.innerHTML =
          '<input type="text" value="' + esc(p.name) + '" data-i="' + i + '" maxlength="10">' +
          '<label><input type="checkbox" data-ai="' + i + '"' + (p.isAI ? ' checked' : '') + '>AI</label>' +
          '<button class="rm" data-rm="' + i + '" title="移除">' + (i > 1 ? '✕' : '') + '</button>';
        box.appendChild(row);
      });

      box.querySelectorAll('input[type=text]').forEach((inp) => {
        inp.addEventListener('input', (e) => {
          this.setup[+e.target.dataset.i].name = e.target.value;
        });
      });
      box.querySelectorAll('input[data-ai]').forEach((cb) => {
        cb.addEventListener('change', (e) => {
          this.setup[+e.target.dataset.ai].isAI = e.target.checked;
        });
      });
      box.querySelectorAll('[data-rm]').forEach((b) => {
        b.addEventListener('click', () => {
          const i = +b.dataset.rm;
          if (this.setup.length <= 2) return;
          this.setup.splice(i, 1);
          this.renderSetup();
        });
      });
    },

    /* ── 静态事件 ─────────────────────────────── */
    bindStatic: function () {
      $('btn-add-player').addEventListener('click', () => {
        if (this.setup.length >= 4) return;
        this.setup.push({
          name: C.DEFAULT_NAMES[this.setup.length] || ('玩家' + (this.setup.length + 1)),
          isAI: true
        });
        this.renderSetup();
      });

      $('seg-difficulty').addEventListener('click', (e) => {
        const btn = e.target.closest('.seg-btn');
        if (!btn) return;
        this.difficulty = btn.dataset.diff;
        $('seg-difficulty').querySelectorAll('.seg-btn').forEach((b) => {
          b.classList.toggle('active', b === btn);
        });
        $('diff-desc').textContent = C.DIFFICULTY[this.difficulty].desc;
      });

      $('btn-start').addEventListener('click', () => this.startGame());
      $('btn-again').addEventListener('click', () => this.startGame());
      $('btn-home').addEventListener('click', () => this.showScreen('screen-start'));
      $('btn-restart').addEventListener('click', () => {
        this.modal('重新开始?', '当前进度将丢失。', [
          { label: '取消' },
          { label: '重新开始', primary: true, action: () => this.startGame() }
        ]);
      });
      $('btn-help').addEventListener('click', () => this.showHelp());
      $('btn-mute').addEventListener('click', () => this.toggleMute());
    },

    toggleMute: function () {
      const m = this.audio.toggleMute();
      const btn = $('btn-mute');
      btn.textContent = m ? '🔇' : '🔊';
      btn.classList.toggle('muted', m);
      btn.title = m ? '已静音 (M)' : '取消静音 (M)';
    },

    showHelp: function () {
      this.modal('规则速览',
        '转轮共 ' + C.SLOT_COUNT + ' 个固定点位:实弹、空包弹、道具位与空膛位。' +
        '每回合重新装载,指针按固定顺序逐格停靠。<br><br>' +
        '<b>回合流程</b>:道具阶段 → 选择目标(自己或对手)→ 扳机 → 结算。<br>' +
        '<b>要点</b>:空包弹打自己 → 保留回合;实弹 → 目标 -1 生命;<br>' +
        '生命归零 → 前两回合消耗一条命复活,第三回合起直接淘汰。',
        [{ label: '知道了', primary: true }]);
    },

    /* ── 开始对局 ─────────────────────────────── */
    startGame: function () {
      this.audio.init();
      this.showScreen('screen-game');
      $('log').innerHTML = '';

      // 开关状态 → 游戏实际行为,两者始终一致
      const spinAnimation = $('chk-spin-anim').checked;
      this.game.spinAnimation = spinAnimation;

      this.game.startMatch({
        players: this.setup.map((p) => ({ name: p.name, isAI: p.isAI })),
        difficulty: this.difficulty,
        spinAnimation: spinAnimation
      });
    },

    showScreen: function (id) {
      document.querySelectorAll('.screen').forEach((s) => s.classList.remove('active'));
      $(id).classList.add('active');
    },

    /* ── 游戏事件 ─────────────────────────────── */
    onGameEvent: function (type, data) {
      if (type === 'log') { this.appendLog(data); return; }
      if (type === 'over') { this.showResult(data); return; }
      this.render();
    },

    render: function () {
      const s = this.game.snapshot();
      this.renderPlayers(s);
      this.renderHud(s);
      this.renderHint(s);
      this.renderTargets(s);
      this.renderWheelOverlay(s);
    },

    renderPlayers: function (s) {
      const box = $('players-panel');
      box.innerHTML = '';
      s.players.forEach((p) => {
        const card = document.createElement('div');
        card.className = 'pcard' + (p.isCurrent ? ' active' : '') + (p.eliminated ? ' dead' : '');

        const hpSegs = [];
        for (let i = 0; i < p.maxHp; i++) {
          const cls = i < p.hp ? (p.hp <= 1 ? 'hurt' : 'full') : '';
          hpSegs.push('<div class="hp-seg ' + cls + '"></div>');
        }
        const lives = [];
        for (let i = 0; i < C.LIVES; i++) {
          lives.push('<div class="life' + (i < p.lives ? ' on' : '') + '"></div>');
        }

        const items = p.items.map((id, i) => {
          const it = C.ITEMS[id];
          // p 来自 snapshot(含 isCurrent),仅当前真人玩家的道具可点
          const usable = p.isCurrent && s.phase === 'item' && !p.isAI;
          return '<span class="p-item ' + (usable ? 'usable' : 'locked') + '" data-owner="' + p.id +
            '" data-item="' + id + '" data-idx="' + i + '" data-tip="' + esc(it.name + ' —— ' + it.desc) + '"' +
            ' title="' + (usable ? '点击使用 · ' : '') + esc(it.desc) + '">' +
            it.icon + ' ' + esc(it.name) + '</span>';
        }).join('');

        const flags = [];
        if (p.sawArmed) flags.push('<span class="p-item flag" style="border-color:#c8ccd4">⚒ 已装备</span>');
        if (p.cuffed) flags.push('<span class="p-item flag" style="border-color:#9aa0ac">⛓ 被铐</span>');
        if (p.extraTurns > 0) flags.push('<span class="p-item flag" style="border-color:#b06bd8">✦ 多转</span>');

        card.innerHTML =
          '<div class="p-top"><span class="p-name">' + esc(p.name) +
          (p.isAI ? '<span class="p-ai">AI</span>' : '') + '</span>' +
          '<span class="p-score">' + p.score + '</span></div>' +
          '<div class="lives">' + lives.join('') + '</div>' +
          '<div class="hp-bar">' + hpSegs.join('') + '</div>' +
          '<div class="p-hp-text">生命 ' + p.hp + '/' + p.maxHp +
          (p.eliminated ? ' · 已淘汰' : (p.dead ? ' · 本回合阵亡' : '')) + '</div>' +
          '<div class="p-items">' + flags.join('') + items + '</div>';

        box.appendChild(card);
      });

      // 道具点击
      box.querySelectorAll('.p-item[data-item]').forEach((el) => {
        el.addEventListener('click', () => {
          const owner = el.dataset.owner;
          const item = el.dataset.item;
          const p = this.game.players.find((x) => x.id === owner);
          const cur = this.game.current;
          // 注意:isCurrent 只存在于 snapshot 拷贝上,真实 player 对象需按 id 比对
          if (!p || p.isAI || !cur || cur.id !== p.id || this.game.phase !== 'item') return;
          if (item === 'cuff') {
            this.pendingCuff = { playerId: owner, itemId: item };
            this.showCuffTargetPicker();
            return;
          }
          this.audio.select();
          this.game.useItem(p, item, null);
        });
      });
    },

    showCuffTargetPicker: function () {
      const p = this.game.players.find((x) => x.id === this.pendingCuff.playerId);
      const foes = this.game.opponents(p);
      if (!foes.length) { this.pendingCuff = null; return; }
      const btns = foes.map((f) => ({
        label: f.name, primary: true,
        action: () => {
          this.audio.select();
          this.game.useItem(p, 'cuff', f.id);
          this.pendingCuff = null;
        }
      }));
      btns.push({ label: '取消', action: () => { this.pendingCuff = null; } });
      this.modal('铁手铐 —— 选择目标', '指定一名对手,令其下一次行动被跳过。', btns);
    },

    renderHud: function (s) {
      $('hud-round').textContent = s.roundLabel;
      const r = s.remaining;
      $('hud-stats').innerHTML =
        '<span class="s-live">实弹 <b>' + r.live + '</b></span>' +
        '<span class="s-blank">空包 <b>' + r.blank + '</b></span>' +
        '<span>道具 <b>' + r.item + '</b></span>' +
        '<span>空膛 <b>' + r.empty + '</b></span>' +
        '<span>下一发实弹概率 <b>' + Math.round(s.pLive * 100) + '%</b></span>';

      const cur = s.players.find((p) => p.id === s.currentId);
      $('hud-turn').textContent = cur
        ? (cur.name + (cur.isAI ? '(AI)' : '') + ' 的回合')
        : '等待开始';
    },

    renderHint: function (s) {
      const hint = $('turn-hint');
      const cur = s.players.find((p) => p.id === s.currentId);
      if (!cur) { hint.innerHTML = '等待开始'; return; }

      if (s.phase === 'item') {
        if (cur.isAI) {
          hint.innerHTML = '<b>' + esc(cur.name) + '</b>(AI) 正在思考 —— 使用道具后自动选择目标。';
        } else {
          const usable = cur.items.length;
          hint.innerHTML = '<b>' + esc(cur.name) + '</b> 的回合 —— 道具阶段' +
            (usable
              ? ':点击<b>左侧玩家卡片上高亮的道具</b>即可使用(可连续使用多件)'
              : ':本回合没有道具') +
            ',按 <b>空格</b> 进入目标选择。';
        }
      } else if (s.phase === 'aim') {
        const t = s.cursorRevealed ? '<span class="hl-g">已透视</span>' : '未知';
        hint.innerHTML = '选择开火目标 · 下一格:<b>' + t + '</b> · 实弹概率 <b>' +
          Math.round(s.pLive * 100) + '%</b> · 数字键 <b>1~' + (1 + this.game.opponents(cur).length) + '</b> 快速选择';
      } else if (s.phase === 'spin') {
        hint.innerHTML = '<span class="hl">轮盘旋转中…</span>';
      } else if (s.phase === 'item' && s.lastResult) {
        // 上一手的结果说明:无动画模式下没有落位闪光,以此补充文字反馈
        hint.innerHTML = '上一手:<b>' + s.lastResult + '</b> · 下一格:<b>' +
          (s.cursorRevealed ? '<span class="hl-g">已透视</span>' : '未知') + '</b> · 实弹概率 <b>' +
          Math.round(s.pLive * 100) + '%</b>';
      } else {
        hint.innerHTML = '';
      }
    },

    renderTargets: function (s) {
      const row = $('target-row');
      row.innerHTML = '';
      const cur = s.players.find((p) => p.id === s.currentId);
      if (!cur || cur.isAI) return;

      if (s.phase === 'item') {
        // 道具阶段:提供进入目标选择的按钮
        const go = document.createElement('button');
        go.className = 'tgt-btn armed';
        go.textContent = '目标选择 → (空格)';
        go.addEventListener('click', () => {
          this.game.readyToAim(this.game.playerById(cur.id));
        });
        row.appendChild(go);
        return;
      }

      if (s.phase !== 'aim') return;

      const foes = this.game.opponents(this.game.playerById(cur.id));
      const self = document.createElement('button');
      self.className = 'tgt-btn self';
      self.textContent = '1 · 对准自己';
      self.addEventListener('click', () => this.fire(cur.id, cur.id));
      row.appendChild(self);

      foes.forEach((foe, i) => {
        const b = document.createElement('button');
        b.className = 'tgt-btn';
        b.textContent = (i + 2) + ' · 对准 ' + foe.name + ' (HP ' + foe.hp + ')';
        b.addEventListener('click', () => this.fire(cur.id, foe.id));
        row.appendChild(b);
      });
    },

    fire: function (playerId, targetId) {
      const p = this.game.players.find((x) => x.id === playerId);
      if (!p) return;
      this.audio.select();
      this.game.pullTrigger(p, targetId);
    },

    renderWheelOverlay: function (s) {
      const ov = $('wheel-overlay');
      if (s.phase !== 'aim' || !s.slots.length) { ov.innerHTML = ''; return; }
      const c = s.slots[s.cursorIndex];
      if (!c) { ov.innerHTML = ''; return; }
      let label = '';
      if (c.revealed) {
        if (c.kind === 'live') label = '<span style="color:#ff7b83">实弹</span>';
        else if (c.kind === 'blank') label = '<span style="color:#7fb2e8">空包</span>';
        else if (c.kind === 'item') label = '<span style="color:#ffd166">道具位</span>';
        else label = '空膛';
      } else {
        label = '???';
      }
      ov.innerHTML = '<div style="transform:translateY(-150px);background:rgba(10,10,14,.85);' +
        'border:1px solid #33333e;padding:4px 14px;border-radius:3px;font-family:monospace;' +
        'font-size:13px;color:#d8d8e0">下一格:' + label + '</div>';
    },

    appendLog: function (entry) {
      const list = $('log');
      const li = document.createElement('li');
      li.className = 'lv-' + entry.level;
      li.textContent = entry.text;
      list.appendChild(li);
      while (list.children.length > 220) list.removeChild(list.firstChild);
      list.scrollTop = list.scrollHeight;
    },

    /* ── 结算界面 ─────────────────────────────── */
    showResult: function (results) {
      const table = $('result-table');
      const winner = results.find((r) => !r.eliminated);
      $('result-title').textContent = winner ? (winner.name + ' 获胜') : '本局结束';

      let html = '<div class="rrow head"><span>名次</span><span>玩家</span><span>剩余命</span><span>状态</span><span>分数</span></div>';
      results.forEach((r, i) => {
        html += '<div class="rrow' + (i === 0 ? ' win' : '') + '">' +
          '<span class="rank">' + (i + 1) + '</span>' +
          '<span class="who">' + esc(r.name) + (r.eliminated ? '<span class="tag-dead">淘汰</span>' : '<span class="tag-dead">幸存</span>') + '</span>' +
          '<span class="num">' + r.lives + '</span>' +
          '<span class="num">' + (r.eliminated ? '已淘汰' : '存活') + '</span>' +
          '<span class="num score">' + r.score + '</span></div>';
      });
      table.innerHTML = html;

      $('result-detail').innerHTML = '计分:造成伤害 +25 · 致命一击 +200 · 淘汰 +100 · ' +
        '回合结束每点剩余生命 +10 · 拾取道具 +10。共进行 ' + (this.game.roundIndex + 1) + ' 个回合。';

      this.showScreen('screen-result');
    },

    /* ── 弹窗 ─────────────────────────────────── */
    modal: function (title, html, actions) {
      $('modal-title').textContent = title;
      $('modal-text').innerHTML = html;
      const box = $('modal-actions');
      box.innerHTML = '';
      (actions || [{ label: '好', primary: true }]).forEach((a) => {
        const b = document.createElement('button');
        b.className = 'btn' + (a.primary ? ' primary' : ' ghost');
        b.textContent = a.label;
        b.addEventListener('click', () => {
          $('modal').classList.add('hidden');
          if (a.action) a.action();
        });
        box.appendChild(b);
      });
      $('modal').classList.remove('hidden');
    },

    /* ── 键盘 ─────────────────────────────────── */
    bindKeys: function () {
      document.addEventListener('keydown', (e) => {
        const tag = (e.target.tagName || '').toLowerCase();
        if (tag === 'input' || tag === 'textarea') return;

        if (e.key === 'm' || e.key === 'M') { this.toggleMute(); return; }

        if (e.key === 'Escape') { $('modal').classList.add('hidden'); this.pendingCuff = null; return; }

        if (e.key === ' ' || e.code === 'Space') {
          e.preventDefault();
          const s = this.game.snapshot();
          if (s.phase === 'item') {
            const cur = s.players.find((p) => p.id === s.currentId);
            if (cur && !cur.isAI) this.game.readyToAim(this.game.playerById(cur.id));
          } else if (s.phase === 'aim') {
            const cur = s.players.find((p) => p.id === s.currentId);
            if (cur && !cur.isAI) {
              const foes = this.game.opponents(this.game.playerById(cur.id));
              const t = foes.length ? foes[0].id : cur.id;
              this.fire(cur.id, t);
            }
          }
          return;
        }

        // 数字键选择目标
        if (/^[1-9]$/.test(e.key)) {
          const s = this.game.snapshot();
          if (s.phase !== 'aim') return;
          const cur = s.players.find((p) => p.id === s.currentId);
          if (!cur || cur.isAI) return;
          const n = +e.key;
          const foes = this.game.opponents(this.game.playerById(cur.id));
          if (n === 1) { this.fire(cur.id, cur.id); return; }
          if (n - 1 <= foes.length) { this.fire(cur.id, foes[n - 2].id); }
        }
      });
    }
  };

  DR.UI = UI;
})(window.DR);
