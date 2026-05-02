'use strict';

/* ════════════════════════════════════════════════
   App — 状態管理 + 画面遷移の中央
   ──────────────────────────────────────────────
   Phase 1: ロビーまで。ゲームロジックは Phase 2 以降。
   ════════════════════════════════════════════════ */

const MAX_PLAYERS = 5;
const MIN_PLAYERS = 2;

const App = {
  /* ─── 自分の情報 ─── */
  myClientId: null,   // localStorage 永続の UUID (再接続用)
  myName: '',
  myPeerId: null,     // PeerJS の peer.id (毎回変わる)
  isHost: false,

  /* ─── ロビー状態 ─── */
  roomId: null,         // ホスト時は自分の Room ID、クライアント時は接続先
  lobbyPlayers: [],     // [{ peerId, clientId, name, isHost }]

  /* ─── ゲーム状態 (Phase 2 以降) ─── */
  game: null,

  /* ─── 起動 ─── */
  init() {
    this.myClientId = getOrCreateClientId();
    console.info('[App] my clientId:', this.myClientId);

    // ネットワーク → App 方向のハンドラ登録
    Net.on('connection-state', (state, text) => {
      Lobby.updateConnectionStatus(state, text);
    });
    Net.on('peer-connect', (peerId) => this.handlePeerConnected(peerId));
    Net.on('peer-disconnect', (peerId) => this.handlePeerDisconnected(peerId));
    Net.on('host-disconnect', () => this.handleHostDisconnected());

    // メッセージハンドラ
    Net.onMessage('JOIN_REQUEST', (msg, senderPeerId) => this.handleJoinRequest(msg, senderPeerId));
    Net.onMessage('JOIN_REJECTED', (msg) => this.handleJoinRejected(msg));
    Net.onMessage('LOBBY_STATE', (msg) => this.handleLobbyState(msg));

    // 初期画面: エントリ
    Lobby.showEntry();
  },

  /* ════════════════════════════════════════════════
     ホスト側のフロー
     ════════════════════════════════════════════════ */

  /** ホストとして Room を作成 */
  async createRoom(name) {
    if (!name) {
      alert('名前を入力してください');
      return;
    }
    this.myName = name;
    this.isHost = true;

    try {
      const roomId = await Net.createRoom();
      this.roomId = roomId;
      this.myPeerId = Net.myPeerId;

      // ホスト自身もロビーリストに追加 (常に先頭 = HOST バッジ)
      this.lobbyPlayers = [{
        peerId: this.myPeerId,
        clientId: this.myClientId,
        name: this.myName,
        isHost: true,
      }];

      Lobby.showRoom();
    } catch (e) {
      console.error('[App] createRoom failed:', e);
      alert('ルーム作成に失敗しました: ' + (e.type || e.message || 'unknown'));
      this.isHost = false;
    }
  },

  /** ホスト: 新規クライアントが接続した (まだ参加者リストには加えない、JOIN_REQUEST 待ち) */
  handlePeerConnected(peerId) {
    console.info('[App] peer connected (awaiting JOIN_REQUEST):', peerId);
  },

  /** ホスト: クライアントが切断した */
  handlePeerDisconnected(peerId) {
    if (!this.isHost) return;
    console.info('[App] peer disconnected:', peerId);
    // [要確認] Phase 1 ではシンプルにロビーから除外。Phase 3 で再接続待機 (60 秒ホールド) を実装
    const before = this.lobbyPlayers.length;
    this.lobbyPlayers = this.lobbyPlayers.filter((p) => p.peerId !== peerId);
    if (this.lobbyPlayers.length !== before) {
      this.broadcastLobbyState();
      Lobby.renderRoom();
    }
  },

  /** ホスト: JOIN_REQUEST を受信 */
  handleJoinRequest(msg, senderPeerId) {
    if (!this.isHost) return;
    console.info('[App] JOIN_REQUEST from', senderPeerId, msg);

    // 名前バリデーション
    const name = (msg.name || '').trim().slice(0, 12) || 'Operative';

    // 満員チェック
    if (this.lobbyPlayers.length >= MAX_PLAYERS) {
      Net.send(senderPeerId, {
        type: 'JOIN_REJECTED',
        reason: `ルームが満員です (最大 ${MAX_PLAYERS} 名)`,
      });
      return;
    }

    // ゲーム進行中チェック (Phase 2 以降)
    if (this.game) {
      // [要確認] Phase 3 で clientId 一致なら再接続を許可する
      Net.send(senderPeerId, {
        type: 'JOIN_REJECTED',
        reason: 'ゲーム進行中です',
      });
      return;
    }

    // clientId 重複チェック (Phase 1 ではシンプルに拒否)
    const dup = this.lobbyPlayers.find((p) => p.clientId === msg.clientId);
    if (dup) {
      // [要確認] Phase 3 で再接続による席引継ぎを実装
      console.warn('[App] duplicate clientId, rejecting:', msg.clientId);
      Net.send(senderPeerId, {
        type: 'JOIN_REJECTED',
        reason: '同じクライアント ID が既に参加中です',
      });
      return;
    }

    // 参加者追加
    this.lobbyPlayers.push({
      peerId: senderPeerId,
      clientId: msg.clientId,
      name,
      isHost: false,
    });

    this.broadcastLobbyState();
    Lobby.renderRoom();
  },

  /** ホスト: ロビー状態を全クライアントへ配信 */
  broadcastLobbyState() {
    if (!this.isHost) return;
    const payload = {
      type: 'LOBBY_STATE',
      players: this.lobbyPlayers.map((p) => ({
        peerId: p.peerId,
        clientId: p.clientId,
        name: p.name,
        isHost: p.isHost,
      })),
      // Phase 2 以降で追加される情報 (現状はプレースホルダ)
      selectedMission: null,
      isReady: false,
      distributionMode: 'random',
    };
    Net.broadcast(payload);
  },

  /* ════════════════════════════════════════════════
     クライアント側のフロー
     ════════════════════════════════════════════════ */

  /** クライアントとして Room に参加 */
  async joinRoom(name, roomIdInput) {
    if (!name) {
      alert('名前を入力してください');
      return;
    }
    if (!isValidRoomId(roomIdInput)) {
      alert('Room ID が不正です (4 文字の英数字、紛らわしい文字 0/O/1/I/L は使えません)');
      return;
    }
    this.myName = name;
    this.roomId = normalizeRoomId(roomIdInput);
    this.isHost = false;

    try {
      await Net.joinRoom(this.roomId);
      this.myPeerId = Net.myPeerId;

      // JOIN_REQUEST 送信
      Net.sendToHost({
        type: 'JOIN_REQUEST',
        name: this.myName,
        clientId: this.myClientId,
      });
      // ホストからの LOBBY_STATE 受信を待つ (handleLobbyState で画面遷移)
    } catch (e) {
      console.error('[App] joinRoom failed:', e);
      alert('接続に失敗しました: ' + (e.type || e.message || 'unknown'));
    }
  },

  /** クライアント: ホストから LOBBY_STATE を受信 */
  handleLobbyState(msg) {
    if (this.isHost) return; // ホストは自前で管理しているので無視
    console.info('[App] LOBBY_STATE:', msg);
    this.lobbyPlayers = msg.players || [];

    // 初回受信時は画面遷移、2 回目以降は再描画のみ
    if (Lobby.currentScreen !== 'room') {
      Lobby.showRoom();
    } else {
      Lobby.renderRoom();
    }
  },

  /** クライアント: JOIN_REJECTED を受信 */
  handleJoinRejected(msg) {
    alert('参加できません: ' + (msg.reason || '理由不明'));
    location.reload();
  },

  /** クライアント: ホストとの接続が切れた */
  handleHostDisconnected() {
    alert('ホストとの接続が切れました');
    location.reload();
  },
};

/* 起動 */
document.addEventListener('DOMContentLoaded', () => {
  App.init();
});
