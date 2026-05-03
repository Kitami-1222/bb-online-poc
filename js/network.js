'use strict';

/* ════════════════════════════════════════════════
   PeerJS ラッパー (NetworkManager)
   ──────────────────────────────────────────────
   - ホスト/クライアント両モードを 1 クラスで扱う
   - シグナリング部は Net.createRoom / Net.joinRoom に
     隠蔽し、将来 Trystero 等に乗り換えやすくしておく
     (SPEC §11.1)
   ════════════════════════════════════════════════ */

const ROOM_ID_PREFIX = 'bb-';

// Room ID 衝突時のリトライ上限
const ROOM_ID_RETRY_MAX = 5;

// ハートビート設定 (SPEC §4.5)
const HEARTBEAT_INTERVAL_MS = 5000;       // 5 秒に 1 回 PING 送信
const HEARTBEAT_MISS_THRESHOLD = 3;        // 連続 3 回未応答で切断扱い

class NetworkManager {
  constructor() {
    /** PeerJS の Peer インスタンス */
    this.peer = null;
    /** 自分の peer.id (PeerJS が払い出す内部 ID) */
    this.myPeerId = null;
    /** 自分がホストか */
    this.isHost = false;

    /** ホスト側: peerId → { conn } */
    this.connections = new Map();

    /** クライアント側: ホストへの DataConnection */
    this.hostConn = null;
    /** クライアント側: 接続先の Room ID (4 文字) */
    this.targetRoomId = null;

    /** メッセージ type → handler(msg, senderPeerId) */
    this.messageHandlers = new Map();
    /** 一般イベント名 → handler(...args) */
    this.eventHandlers = new Map();
  }

  /* ─── ハンドラ登録 ─── */

  /**
   * メッセージ受信ハンドラを登録する。
   * handler(msg, senderPeerId) — クライアント側で呼ばれる場合 senderPeerId は null
   */
  onMessage(type, handler) {
    this.messageHandlers.set(type, handler);
  }

  /**
   * 一般イベントハンドラ。
   * - 'connection-state'  (state, text) — 接続状態の変化 (UI 更新用)
   * - 'peer-connect'      (peerId)      — ホスト側で新規クライアント接続
   * - 'peer-disconnect'   (peerId)      — ホスト側でクライアント切断
   * - 'host-disconnect'   ()            — クライアント側でホスト切断
   */
  on(event, handler) {
    this.eventHandlers.set(event, handler);
  }

  _emit(event, ...args) {
    const handler = this.eventHandlers.get(event);
    if (handler) {
      try {
        handler(...args);
      } catch (e) {
        console.error('[Net] handler error for', event, e);
      }
    }
  }

  _setStatus(state, text) {
    this._emit('connection-state', state, text);
  }

  /* ─── ホストとして起動 ─── */

  /**
   * Room を作成して PeerJS に接続する。
   * @returns {Promise<string>} 4 文字の Room ID
   */
  async createRoom(retryCount = 0) {
    this.isHost = true;
    const roomId = generateRoomId();
    const fullId = ROOM_ID_PREFIX + roomId;

    return new Promise((resolve, reject) => {
      this._setStatus('connecting', 'CONNECTING…');

      const peer = new Peer(fullId, { debug: 1 });

      peer.on('open', (id) => {
        this.peer = peer;
        this.myPeerId = id;
        console.info('[Net] Host opened with id:', id);
        this._setStatus('online', `HOST // ${roomId}`);
        resolve(roomId);
      });

      peer.on('error', (err) => {
        console.error('[Net] Host peer error:', err);
        // Room ID 衝突 → 別の ID で再試行
        if (err.type === 'unavailable-id' && retryCount < ROOM_ID_RETRY_MAX) {
          console.warn('[Net] Room ID collision, retrying…');
          peer.destroy();
          this.createRoom(retryCount + 1).then(resolve).catch(reject);
          return;
        }
        this._setStatus('offline', `エラー: ${err.type}`);
        reject(err);
      });

      // クライアントからの着信
      peer.on('connection', (conn) => {
        console.info('[Net] Incoming connection from:', conn.peer);
        conn.on('open', () => {
          this.connections.set(conn.peer, { conn });
          this._setupConnHandlers(conn, false);
          this._emit('peer-connect', conn.peer);
        });
      });
    });
  }

  /* ─── クライアントとして接続 ─── */

  /**
   * 既存 Room に参加する。
   * @param {string} roomId 4 文字の Room ID
   * @returns {Promise<void>} ホストとの DataConnection 確立で resolve
   */
  async joinRoom(roomId) {
    this.isHost = false;
    this.targetRoomId = roomId;
    const fullId = ROOM_ID_PREFIX + roomId;

    return new Promise((resolve, reject) => {
      this._setStatus('connecting', 'CONNECTING…');

      // ランダム ID で起動
      const peer = new Peer(undefined, { debug: 1 });

      peer.on('open', (id) => {
        this.peer = peer;
        this.myPeerId = id;
        console.info('[Net] Client peer opened:', id);

        // ホストへ接続
        const conn = peer.connect(fullId, { reliable: true });
        this.hostConn = conn;

        conn.on('open', () => {
          console.info('[Net] Connected to host:', fullId);
          this._setStatus('online', `GUEST // ${roomId}`);
          this._setupConnHandlers(conn, true);
          resolve();
        });

        conn.on('error', (err) => {
          console.error('[Net] Connection error:', err);
          reject(err);
        });
      });

      peer.on('error', (err) => {
        console.error('[Net] Client peer error:', err);
        if (err.type === 'peer-unavailable') {
          this._setStatus('offline', 'Room が見つかりません');
        } else {
          this._setStatus('offline', `エラー: ${err.type}`);
        }
        reject(err);
      });
    });
  }

  /* ─── DataConnection の共通ハンドラ ─── */

  _setupConnHandlers(conn, isHostConn) {
    conn.on('data', (msg) => {
      // PING/PONG はアプリ層に渡さずネット層で処理
      if (msg && msg.type === 'PING') {
        try { conn.send({ type: 'PONG' }); } catch (e) { /* ignore */ }
        return;
      }
      if (msg && msg.type === 'PONG') {
        // ホスト側: miss カウントリセット
        if (!isHostConn) {
          const entry = this.connections.get(conn.peer);
          if (entry) entry.missCount = 0;
        }
        return;
      }

      console.debug('[Net] recv:', msg && msg.type);
      if (!msg || !msg.type) {
        console.warn('[Net] message without type:', msg);
        return;
      }
      const handler = this.messageHandlers.get(msg.type);
      if (handler) {
        const senderPeerId = isHostConn ? null : conn.peer;
        try {
          handler(msg, senderPeerId);
        } catch (e) {
          console.error('[Net] handler error for', msg.type, e);
        }
      } else {
        console.warn('[Net] no handler for type:', msg.type);
      }
    });

    conn.on('close', () => {
      console.info('[Net] Connection closed:', conn.peer);
      this._stopHeartbeat(conn.peer);
      if (isHostConn) {
        this.hostConn = null;
        this._setStatus('offline', 'DISCONNECTED');
        this._emit('host-disconnect');
      } else {
        this.connections.delete(conn.peer);
        this._emit('peer-disconnect', conn.peer);
      }
    });

    conn.on('error', (err) => {
      console.warn('[Net] Conn error from', conn.peer, err);
    });

    // ハートビート開始 (ホスト側のみがアクティブに送信)
    if (!isHostConn) {
      this._startHeartbeat(conn);
    }
  }

  /* ─── ハートビート (ホスト側のみ送信) ─── */
  _startHeartbeat(conn) {
    const entry = this.connections.get(conn.peer);
    if (!entry) return;
    entry.missCount = 0;
    entry.heartbeatTimer = setInterval(() => {
      const e = this.connections.get(conn.peer);
      if (!e) return;
      e.missCount = (e.missCount || 0) + 1;
      if (e.missCount > HEARTBEAT_MISS_THRESHOLD) {
        console.warn('[Net] Heartbeat timeout for', conn.peer, '(missCount=', e.missCount, ')');
        this._stopHeartbeat(conn.peer);
        try { conn.close(); } catch (err) { /* ignore */ }
        this.connections.delete(conn.peer);
        this._emit('peer-disconnect', conn.peer);
        return;
      }
      try {
        conn.send({ type: 'PING' });
      } catch (err) {
        console.warn('[Net] heartbeat PING failed:', err);
      }
    }, HEARTBEAT_INTERVAL_MS);
  }

  _stopHeartbeat(peerId) {
    const entry = this.connections.get(peerId);
    if (entry && entry.heartbeatTimer) {
      clearInterval(entry.heartbeatTimer);
      entry.heartbeatTimer = null;
    }
  }

  /* ─── 送信系 ─── */

  /** ホスト → 特定クライアント */
  send(peerId, msg) {
    const entry = this.connections.get(peerId);
    if (!entry) {
      console.warn('[Net] send: no connection for', peerId);
      return;
    }
    try {
      entry.conn.send(msg);
      console.debug('[Net] send to', peerId, ':', msg.type);
    } catch (e) {
      console.error('[Net] send failed:', e);
    }
  }

  /** ホスト → 全クライアント (excludePeerId は除外) */
  broadcast(msg, excludePeerId = null) {
    let count = 0;
    for (const [peerId, entry] of this.connections) {
      if (peerId === excludePeerId) continue;
      try {
        entry.conn.send(msg);
        count++;
      } catch (e) {
        console.error('[Net] broadcast failed for', peerId, e);
      }
    }
    console.debug('[Net] broadcast:', msg.type, '→', count, 'clients');
  }

  /** クライアント → ホスト */
  sendToHost(msg) {
    if (!this.hostConn || !this.hostConn.open) {
      console.warn('[Net] sendToHost: not connected');
      return;
    }
    try {
      this.hostConn.send(msg);
      console.debug('[Net] sendToHost:', msg.type);
    } catch (e) {
      console.error('[Net] sendToHost failed:', e);
    }
  }

  /** 接続中のクライアント peerId 一覧 (ホストのみ) */
  getConnectedPeerIds() {
    return Array.from(this.connections.keys());
  }

  /** クリーンアップ (ロビー戻し時等で使用、Phase 1 では未使用) */
  destroy() {
    if (this.peer) {
      this.peer.destroy();
      this.peer = null;
    }
    this.connections.clear();
    this.hostConn = null;
    this.myPeerId = null;
    this.isHost = false;
  }
}

// グローバル singleton として公開
const Net = new NetworkManager();
