/* ══════════════════════════════════════════════
   main.js —— 启动装配
   依次创建音频引擎、Canvas 轮盘、游戏逻辑与界面。
   ══════════════════════════════════════════════ */
(function (DR) {
  'use strict';

  function boot() {
    const canvas = document.getElementById('wheel');
    const audio = DR.Audio;
    const wheel = new DR.Wheel(canvas, audio);
    const game = new DR.Game({ audio: audio, wheel: wheel });
    DR.UI.init(game, audio);

    // 首次任意交互解锁音频上下文
    const unlock = () => { audio.init(); };
    document.addEventListener('pointerdown', unlock, { once: true });
    document.addEventListener('keydown', unlock, { once: true });

    // 暴露给控制台调试
    DR.app = { audio: audio, wheel: wheel, game: game, ui: DR.UI };
    console.log('[恶魔轮盘] 引擎就绪 —', DR.CONFIG.SLOT_COUNT, '个点位 /',
      DR.CONFIG.ROUNDS.length, '个剧情回合');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(window.DR);
