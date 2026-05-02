'use strict';

/* ════════════════════════════════════════════════
   共通ユーティリティ
   ──────────────────────────────────────────────
   - Room ID 生成 (紛らわしい文字を除外した 4 文字)
   - clientId (UUID v4) の取得・永続化
   - DOM ヘルパ
   ════════════════════════════════════════════════ */

// 紛らわしい文字 (0/O/1/I/L) を除外した英数字プール
const ROOM_ID_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const ROOM_ID_LENGTH = 4;

/** 4 文字の Room ID を生成する。例: "K7P3" */
function generateRoomId() {
  let id = '';
  for (let i = 0; i < ROOM_ID_LENGTH; i++) {
    id += ROOM_ID_CHARS[Math.floor(Math.random() * ROOM_ID_CHARS.length)];
  }
  return id;
}

/** UUID v4 を生成する (再接続時の座席引継ぎ用 clientId) */
function generateUUID() {
  // モダンブラウザは crypto.randomUUID() が使える
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  // フォールバック (古いブラウザ)
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/** localStorage から clientId を取得 (なければ生成して保存) */
function getOrCreateClientId() {
  const KEY = 'bb_client_id';
  let cid = null;
  try {
    cid = localStorage.getItem(KEY);
  } catch (e) {
    // localStorage 不可環境 (プライベートモード等)
    console.warn('[utils] localStorage unavailable:', e);
  }
  if (!cid) {
    cid = generateUUID();
    try {
      localStorage.setItem(KEY, cid);
    } catch (e) {
      console.warn('[utils] failed to persist clientId:', e);
    }
  }
  return cid;
}

/* ─── DOM ヘルパ ─── */

const $ = (id) => document.getElementById(id);

/** XSS 対策の簡易 HTML エスケープ */
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));
}

/** Room ID の入力値を正規化 (大文字化 + 除外文字チェック) */
function normalizeRoomId(input) {
  if (!input) return '';
  return String(input).trim().toUpperCase();
}

/** Room ID として妥当か (4 文字 + 許可文字のみ) */
function isValidRoomId(input) {
  const s = normalizeRoomId(input);
  if (s.length !== ROOM_ID_LENGTH) return false;
  for (const c of s) {
    if (!ROOM_ID_CHARS.includes(c)) return false;
  }
  return true;
}
