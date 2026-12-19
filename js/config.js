/* ══════════════════════════════════════════════
   config.js —— 静态配置:轮盘、回合、道具、计分
   ══════════════════════════════════════════════ */
window.DR = window.DR || {};

(function (DR) {
  'use strict';

  /* 道具定义 ---------------------------------------------------- */
  const ITEMS = {
    medkit: {
      id: 'medkit', name: '急救包', icon: '✚', color: '#e0464f',
      desc: '恢复 1 点生命值(不超过本回合上限)'
    },
    ammo: {
      id: 'ammo', name: '弹药盒', icon: '⟳', color: '#d9a441',
      desc: '重新装填转轮(未使用的点位重新随机),并立刻让你多转一次'
    },
    lucky: {
      id: 'lucky', name: '幸运转盘', icon: '✦', color: '#b06bd8',
      desc: '本回合立刻多转一次轮盘'
    },
    cuff: {
      id: 'cuff', name: '铁手铐', icon: '⛓', color: '#9aa0ac',
      desc: '指定一名对手,令其下一次行动被跳过'
    },
    saw: {
      id: 'saw', name: '手锯', icon: '⚒', color: '#c8ccd4',
      desc: '你的下一发实弹造成 2 点伤害(无论打中谁)'
    },
    adrenaline: {
      id: 'adrenaline', name: '肾上腺素', icon: '⚡', color: '#e0742f',
      desc: '随机夺取一名对手的一件道具并立即使用'
    },
    magnifier: {
      id: 'magnifier', name: '透视镜', icon: '◉', color: '#4aa3d8',
      desc: '揭示下一个将要停靠的点位(实弹 / 空包 / 道具 / 空膛)'
    }
  };

  /* 回合配置 ----------------------------------------------------
     · 第一/二回合:生命归零消耗 1 条命,下一回合复活;
     · 第三回合起:突然死亡,生命归零即永久淘汰。
     · 每回合实弹数 ≥ 生命上限,保证对局可被击穿。  */
  const ROUNDS = [
    {
      label: '第一回合', maxHp: 2,
      live: 2, blank: 3, itemSlots: 1, empty: 2, drawItems: 1,
      pool: ['medkit', 'magnifier', 'lucky']
    },
    {
      label: '第二回合', maxHp: 3,
      live: 3, blank: 3, itemSlots: 2, empty: 0, drawItems: 2,
      pool: ['medkit', 'magnifier', 'lucky', 'ammo', 'cuff']
    },
    {
      label: '第三回合 · 突然死亡', maxHp: 3,
      live: 4, blank: 2, itemSlots: 2, empty: 0, drawItems: 2,
      pool: ['medkit', 'magnifier', 'lucky', 'ammo', 'cuff', 'saw', 'adrenaline']
    }
  ];

  DR.CONFIG = {
    TAU: Math.PI * 2,
    SLOT_COUNT: 8,           // 轮盘固定点位数量
    SPIN_DURATION: 2900,     // 单次旋转时长(ms)
    SPIN_ANIMATION: true,    // 转盘动画开关默认值(开始页可切换,UI 初始状态以此为准)
    LIVES: 2,                // 每位参与者可复活的次数(前两回合生效)
    ROUNDS: ROUNDS,
    ITEMS: ITEMS,
    SCORE: {
      damage: 25,            // 造成 1 点伤害
      kill: 200,             // 造成致命一击
      eliminate: 100,        // 淘汰一名对手
      hpLeft: 10,            // 回合结束每点剩余生命
      pickup: 10             // 拾取一件道具
    },
    DIFFICULTY: {
      easy:   { label: '轻松', aiItem: 0.3,  aiSmart: 0.35, desc: 'AI 偶尔使用道具,目标选择偏保守,不太计算概率。' },
      normal: { label: '标准', aiItem: 0.65, aiSmart: 0.7,  desc: 'AI 会使用道具,并按实弹概率择优瞄准。' },
      hard:   { label: '残酷', aiItem: 0.95, aiSmart: 0.95, desc: 'AI 精算实弹概率,善用手锯、手铐与透视镜。' }
    },
    DEFAULT_NAMES: ['玩家一', '玩家二', '玩家三', '玩家四']
  };
})(window.DR);
