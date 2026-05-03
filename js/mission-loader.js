'use strict';

/* ════════════════════════════════════════════════
   ミッション JSON ローダ + バリデーション
   ──────────────────────────────────────────────
   data/missions.json を fetch し、SPEC §2.4.3 の
   セルフチェックリスト相当の検証を行う。
   検証エラーは console.warn で残し、ミッション自体は
   読み込んでロビー側で「未実装」「不正」を表示する。
   ════════════════════════════════════════════════ */

const MissionLoader = {
  /** id → mission のキャッシュ */
  _cache: null,
  /** characters / equipment のキャッシュ */
  _charactersCache: null,
  _equipmentCache: null,

  /** 全件ロード (初回のみ fetch、以降キャッシュ) */
  async loadAll() {
    if (this._cache) return this._cache;
    try {
      const res = await fetch('data/missions.json?_t=' + Date.now(), { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      const missions = Array.isArray(json.missions) ? json.missions : [];

      // 各ミッションを検証 (失敗しても読み込みは継続)
      const validated = missions.map((m) => {
        const errors = this.validate(m);
        if (errors.length > 0) {
          console.warn(`[MissionLoader] mission ${m.id} validation errors:`, errors);
          m._validationErrors = errors;
        }
        return m;
      });

      this._cache = validated;
      console.info('[MissionLoader] loaded', validated.length, 'missions');
      return validated;
    } catch (e) {
      console.error('[MissionLoader] load failed:', e);
      this._cache = [];
      return [];
    }
  },

  /** id 指定で 1 件取得 */
  async getMission(id) {
    const all = await this.loadAll();
    return all.find((m) => m.id === id) || null;
  },

  /** キャラクター 5 種を全件取得 */
  async loadCharacters() {
    if (this._charactersCache) return this._charactersCache;
    try {
      const res = await fetch('data/characters.json?_t=' + Date.now(), { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      const chars = Array.isArray(json.characters) ? json.characters : [];
      this._charactersCache = chars;
      console.info('[MissionLoader] loaded', chars.length, 'characters');
      return chars;
    } catch (e) {
      console.error('[MissionLoader] characters load failed:', e);
      this._charactersCache = [];
      return [];
    }
  },

  /** 装備 12 種を全件取得 */
  async loadEquipment() {
    if (this._equipmentCache) return this._equipmentCache;
    try {
      const res = await fetch('data/equipment.json?_t=' + Date.now(), { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      const eq = Array.isArray(json.equipment) ? json.equipment : [];
      this._equipmentCache = eq;
      console.info('[MissionLoader] loaded', eq.length, 'equipment');
      return eq;
    } catch (e) {
      console.error('[MissionLoader] equipment load failed:', e);
      this._equipmentCache = [];
      return [];
    }
  },

  /**
   * SPEC §2.4.3 のセルフチェックリストに沿った検証。
   * @returns {string[]} エラー文言の配列 (空 = OK)
   */
  validate(m) {
    const errors = [];

    // 必須フィールド
    if (typeof m.id !== 'number') errors.push('id is missing or not a number');
    if (!m.title) errors.push('title is missing');
    if (!m.tiles) errors.push('tiles object is missing');

    // タイル構成
    if (m.tiles) {
      const blue = Array.isArray(m.tiles.blue) ? m.tiles.blue : [];
      // 青の各数字 (1〜12) について 4 枚を超えていないか
      const counts = {};
      for (const v of blue) {
        if (typeof v !== 'number' || v < 1 || v > 12 || !Number.isInteger(v)) {
          errors.push(`blue tile value out of range: ${v}`);
        }
        counts[v] = (counts[v] || 0) + 1;
      }
      for (const [v, n] of Object.entries(counts)) {
        if (n > 4) errors.push(`blue value ${v} exceeds 4 tiles (got ${n})`);
      }
      if (blue.length > 48) errors.push(`total blue ${blue.length} > 48`);

      const yellowCount = m.tiles.yellowCount ?? 0;
      const redCount = m.tiles.redCount ?? 0;
      if (yellowCount < 0 || yellowCount > 11) errors.push(`yellowCount ${yellowCount} out of [0,11]`);
      if (redCount < 0 || redCount > 11) errors.push(`redCount ${redCount} out of [0,11]`);
    }

    // 人数別パラメータ
    if (!m.standCounts) {
      errors.push('standCounts is missing');
    } else {
      for (const pc of [2, 3, 4, 5]) {
        const sc = m.standCounts[pc] || m.standCounts[String(pc)];
        if (!sc) {
          errors.push(`standCounts[${pc}] is missing`);
        } else {
          if (typeof sc.captain !== 'number') errors.push(`standCounts[${pc}].captain not number`);
          if (typeof sc.other !== 'number') errors.push(`standCounts[${pc}].other not number`);
        }
      }
    }

    if (!m.dialMaxByPlayerCount) {
      errors.push('dialMaxByPlayerCount is missing');
    } else {
      for (const pc of [2, 3, 4, 5]) {
        const v = m.dialMaxByPlayerCount[pc] ?? m.dialMaxByPlayerCount[String(pc)];
        if (typeof v !== 'number' || v <= 0) {
          errors.push(`dialMaxByPlayerCount[${pc}] missing or invalid`);
        }
      }
    }

    return errors;
  },

  /** ミッションで使う青の数字種別を昇順で返す ([1,2,3,4,5] 等) */
  blueValuesUsed(m) {
    if (!m || !m.tiles || !m.tiles.blue) return [];
    return [...new Set(m.tiles.blue)].sort((a, b) => a - b);
  },
};
