'use strict';

/* ════════════════════════════════════════════════
   ミッション JSON ローダ
   ──────────────────────────────────────────────
   Phase 2 で本実装 (data/missions.json をロードして検証)。
   ここではモジュール存在確認用のスタブ。
   ════════════════════════════════════════════════ */

const MissionLoader = {
  /** ミッションデータ全件をロード */
  async loadAll() {
    try {
      const res = await fetch('data/missions.json');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (e) {
      console.error('[MissionLoader] load failed:', e);
      return { missions: [] };
    }
  },
};
