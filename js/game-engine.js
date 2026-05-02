'use strict';

/* ════════════════════════════════════════════════
   ゲームエンジン (ホスト側で動く審判)
   ──────────────────────────────────────────────
   Phase 2 で本実装。SPEC §6.1 の 9 ステップ + §6.2 アクション。
   ここではモジュール存在確認用のスタブ。
   ════════════════════════════════════════════════ */

const Engine = {
  /** ミッション開始 (SPEC §6.1) */
  start(missionId, players) {
    console.warn('[Engine] not implemented yet (Phase 2)');
  },

  /** ある viewer 視点に絞ったゲーム状態を生成 (SPEC §4.2 / §5.2) */
  filterStateForViewer(state, viewerPeerId) {
    console.warn('[Engine] filterStateForViewer not implemented yet (Phase 2)');
    return state;
  },
};
