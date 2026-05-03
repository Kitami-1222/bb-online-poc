'use strict';

/* ════════════════════════════════════════════════
   App — 状態管理 + 画面遷移の中央
   ──────────────────────────────────────────────
   Phase 1: ロビー (PeerJS 接続 + 参加者リスト)
   Phase 2: ミッション選択 + ゲーム開始 + STATE_UPDATE
   ════════════════════════════════════════════════ */

const MAX_PLAYERS = 5;
const MIN_PLAYERS = 2;

// 切断後の席ホールド時間 (SPEC §4.5)
const DISCONNECT_HOLD_MS = 60 * 1000;

const App = {
  /* ─── 自分の情報 ─── */
  myClientId: null,
  myName: '',
  myPeerId: null,
  isHost: false,

  /* ─── ロビー状態 ─── */
  roomId: null,
  lobbyPlayers: [],          // [{ peerId, clientId, name, isHost }]
  selectedMissionId: null,   // ホスト・クライアント共通 (LOBBY_STATE で同期)

  /* ─── ミッションデータ (起動時にロード) ─── */
  missionList: [],

  /* ─── ゲーム状態 ─── */
  /** 自分視点でフィルタ済みのゲーム状態 (UI 描画用) */
  localView: null,
  /** 現在のミッションデータ (GAME_START から保持) */
  currentMission: null,

  /** 切断ホールド中の clientId → タイムアウトハンドル (ホストのみ) */
  disconnectTimers: new Map(),

  /* ════════════════════════════════════════════════
     起動
     ════════════════════════════════════════════════ */

  async init() {
    this.myClientId = getOrCreateClientId();
    console.info('[App] my clientId:', this.myClientId);

    // ネットワークイベント
    Net.on('connection-state', (state, text) => Lobby.updateConnectionStatus(state, text));
    Net.on('peer-connect', (peerId) => this.handlePeerConnected(peerId));
    Net.on('peer-disconnect', (peerId) => this.handlePeerDisconnected(peerId));
    Net.on('host-disconnect', () => this.handleHostDisconnected());

    // メッセージハンドラ
    Net.onMessage('JOIN_REQUEST', (msg, senderPeerId) => this.handleJoinRequest(msg, senderPeerId));
    Net.onMessage('JOIN_REJECTED', (msg) => this.handleJoinRejected(msg));
    Net.onMessage('LOBBY_STATE', (msg) => this.handleLobbyState(msg));

    // ゲーム関連メッセージ
    Net.onMessage('GAME_START', (msg) => this._handleGameStartLocal(msg));
    Net.onMessage('STATE_UPDATE', (msg) => this._handleStateUpdateLocal(msg));
    Net.onMessage('GAME_RESULT', (msg) => this._handleGameResultLocal(msg));
    Net.onMessage('ABORT', (msg) => this.handleAbort(msg));

    // クライアント → ホスト方向のアクション (ホストが受信)
    // Engine.handleClientMessage に集約。Phase 3 で追加した ACTION_SOLO_CUT 等の
    // 登録漏れがあると、クライアントから送ったメッセージがホスト側で握り潰されるので
    // 全種ここで明示登録する
    Net.onMessage('INITIAL_HINT',           (msg, senderPeerId) => Engine.handleClientMessage(msg, senderPeerId));
    Net.onMessage('ACTION_DUAL_CUT',        (msg, senderPeerId) => Engine.handleClientMessage(msg, senderPeerId));
    Net.onMessage('ACTION_SOLO_CUT',        (msg, senderPeerId) => Engine.handleClientMessage(msg, senderPeerId));
    Net.onMessage('ACTION_REVEAL_REDS',     (msg, senderPeerId) => Engine.handleClientMessage(msg, senderPeerId));
    Net.onMessage('USE_EQUIPMENT',          (msg, senderPeerId) => Engine.handleClientMessage(msg, senderPeerId));
    Net.onMessage('USE_CHARACTER_ABILITY',  (msg, senderPeerId) => Engine.handleClientMessage(msg, senderPeerId));

    // ミッションデータをロード (バックグラウンドで)
    MissionLoader.loadAll().then((missions) => {
      this.missionList = missions;
      // ロビー画面が表示済みならグリッド再描画
      if (Lobby.currentScreen === 'room') Lobby.renderMissionGrid();
      // 実装済みミッションがあれば最初の 1 つをデフォルト選択
      if (this.isHost && this.selectedMissionId === null) {
        const firstImpl = missions.find((m) => m.implemented);
        if (firstImpl) {
          this.selectMission(firstImpl.id, false); // broadcast せず初期化のみ
        }
      }
    });

    Lobby.showEntry();
  },

  /* ════════════════════════════════════════════════
     ホスト: ルーム作成
     ════════════════════════════════════════════════ */

  async createRoom(name) {
    if (!name) { alert('名前を入力してください'); return; }
    this.myName = name;
    this.isHost = true;

    try {
      const roomId = await Net.createRoom();
      this.roomId = roomId;
      this.myPeerId = Net.myPeerId;

      this.lobbyPlayers = [{
        peerId: this.myPeerId,
        clientId: this.myClientId,
        name: this.myName,
        isHost: true,
      }];

      // ミッションが既にロード済みならデフォルト選択
      if (this.missionList.length > 0 && this.selectedMissionId === null) {
        const firstImpl = this.missionList.find((m) => m.implemented);
        if (firstImpl) this.selectedMissionId = firstImpl.id;
      }

      Lobby.showRoom();
    } catch (e) {
      console.error('[App] createRoom failed:', e);
      alert('ルーム作成に失敗しました: ' + (e.type || e.message || 'unknown'));
      this.isHost = false;
    }
  },

  handlePeerConnected(peerId) {
    console.info('[App] peer connected (awaiting JOIN_REQUEST):', peerId);
  },

  handlePeerDisconnected(peerId) {
    if (!this.isHost) return;
    console.info('[App] peer disconnected:', peerId);

    if (Engine.state) {
      // ── ゲーム中 ── 60 秒ホールド (SPEC §4.5)
      const player = Engine.state.players.find((p) => p.peerId === peerId);
      if (player) {
        player.connectionState = 'disconnected';
        player.disconnectedAt = Date.now();
        Engine._addLog('system', `🔌 ${player.name} が切断 (60 秒以内に再接続を待機)`);
        Engine._broadcastState();

        const timer = setTimeout(() => {
          // 60 秒経過時、まだ disconnected ならゲーム中断
          const stillDisconnected = Engine.state?.players.find(
            (p) => p.clientId === player.clientId && p.connectionState === 'disconnected'
          );
          if (stillDisconnected) {
            Net.broadcast({ type: 'ABORT', reason: `${player.name} が再接続しませんでした (60 秒経過)` });
            Engine.reset();
            this.localView = null;
            this.currentMission = null;
            Lobby.showRoom();
          }
          this.disconnectTimers.delete(player.clientId);
        }, DISCONNECT_HOLD_MS);
        this.disconnectTimers.set(player.clientId, timer);
      }
      return;
    }

    // ── ロビー中 ── そのまま除外
    const before = this.lobbyPlayers.length;
    this.lobbyPlayers = this.lobbyPlayers.filter((p) => p.peerId !== peerId);
    if (this.lobbyPlayers.length !== before) {
      this.broadcastLobbyState();
      Lobby.renderRoom();
    }
  },

  handleJoinRequest(msg, senderPeerId) {
    if (!this.isHost) return;
    console.info('[App] JOIN_REQUEST from', senderPeerId, msg);

    const name = (msg.name || '').trim().slice(0, 12) || 'Operative';

    // ── ゲーム中の再接続要求 ──
    if (Engine.state) {
      const dcPlayer = Engine.state.players.find(
        (p) => p.clientId === msg.clientId && p.connectionState === 'disconnected'
      );
      if (dcPlayer) {
        // 席引継ぎ: peerId を新しいものに差し替え + ステータス復帰
        console.info('[App] reconnect accepted for', msg.clientId, '→', senderPeerId);
        const oldPeerId = dcPlayer.peerId;
        dcPlayer.peerId = senderPeerId;
        dcPlayer.connectionState = 'online';
        dcPlayer.disconnectedAt = null;
        // 切断タイマー解除
        const timer = this.disconnectTimers.get(msg.clientId);
        if (timer) {
          clearTimeout(timer);
          this.disconnectTimers.delete(msg.clientId);
        }
        // initialHintOrder の peerId も差し替え (現在のヒント順)
        if (Engine.state.initialHintOrder) {
          Engine.state.initialHintOrder = Engine.state.initialHintOrder.map(
            (pid) => pid === oldPeerId ? senderPeerId : pid
          );
        }
        if (Engine.state.captainPeerId === oldPeerId) {
          Engine.state.captainPeerId = senderPeerId;
        }
        Engine._addLog('system', `🔌 ${dcPlayer.name} が再接続`);
        // GAME_START を再接続者に送って画面復元
        const filtered = Engine.filterStateForViewer(Engine.state, senderPeerId);
        Net.send(senderPeerId, { type: 'GAME_START', state: filtered, mission: Engine.mission });
        // 他全員には STATE_UPDATE
        Engine._broadcastState();
        return;
      }
      // ゲーム中で再接続対象でもない → 拒否
      Net.send(senderPeerId, { type: 'JOIN_REJECTED', reason: 'ゲーム進行中です (再接続対象でもありません)' });
      return;
    }

    // ── ロビー中の新規参加 ──
    if (this.lobbyPlayers.length >= MAX_PLAYERS) {
      Net.send(senderPeerId, { type: 'JOIN_REJECTED', reason: `ルームが満員です (最大 ${MAX_PLAYERS} 名)` });
      return;
    }
    const dup = this.lobbyPlayers.find((p) => p.clientId === msg.clientId);
    if (dup) {
      Net.send(senderPeerId, { type: 'JOIN_REJECTED', reason: '同じクライアント ID が既に参加中です' });
      return;
    }

    this.lobbyPlayers.push({
      peerId: senderPeerId,
      clientId: msg.clientId,
      name,
      isHost: false,
    });

    this.broadcastLobbyState();
    Lobby.renderRoom();
  },

  /* ════════════════════════════════════════════════
     ホスト: ロビー状態を全クライアントへ配信
     ════════════════════════════════════════════════ */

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
      selectedMission: this.selectedMissionId,
      isReady: this.lobbyPlayers.length >= MIN_PLAYERS,
      distributionMode: 'random', // [要確認] Phase 4 で host_manual 追加
    };
    Net.broadcast(payload);
  },

  /* ════════════════════════════════════════════════
     ミッション選択 (ホストのみ操作可)
     ════════════════════════════════════════════════ */

  selectMission(id, broadcast = true) {
    if (!this.isHost) return;
    this.selectedMissionId = id;
    Lobby.renderMissionGrid();
    Lobby.renderStartButton();
    if (broadcast) this.broadcastLobbyState();
  },

  /* ════════════════════════════════════════════════
     クライアント: 参加処理
     ════════════════════════════════════════════════ */

  async joinRoom(name, roomIdInput) {
    if (!name) { alert('名前を入力してください'); return; }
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

      Net.sendToHost({
        type: 'JOIN_REQUEST',
        name: this.myName,
        clientId: this.myClientId,
      });
    } catch (e) {
      console.error('[App] joinRoom failed:', e);
      alert('接続に失敗しました: ' + (e.type || e.message || 'unknown'));
    }
  },

  handleLobbyState(msg) {
    if (this.isHost) return;
    console.info('[App] LOBBY_STATE:', msg);
    this.lobbyPlayers = msg.players || [];
    this.selectedMissionId = msg.selectedMission ?? null;

    if (Lobby.currentScreen !== 'room') {
      Lobby.showRoom();
    } else {
      Lobby.renderRoom();
      Lobby.renderMissionGrid();
    }
  },

  handleJoinRejected(msg) {
    alert('参加できません: ' + (msg.reason || '理由不明'));
    location.reload();
  },

  handleHostDisconnected() {
    alert('ホストとの接続が切れました');
    location.reload();
  },

  handleAbort(msg) {
    alert('ゲームが中断されました: ' + (msg.reason || ''));
    Engine.reset();
    this.localView = null;
    this.currentMission = null;
    // クライアント側はロビーが既に消えてるので showRoom で再表示
    Lobby.showRoom();
  },

  /* ════════════════════════════════════════════════
     ホスト: ゲーム開始
     ════════════════════════════════════════════════ */

  async startGame() {
    if (!this.isHost) return;
    if (this.lobbyPlayers.length < MIN_PLAYERS) {
      alert('最低 2 名必要です');
      return;
    }
    if (this.selectedMissionId === null) {
      alert('ミッションを選択してください');
      return;
    }
    // [要確認] Phase 2: 隊長はホスト固定。Phase 3 でロビー UI から指定可能にする
    const ok = await Engine.start(this.selectedMissionId, this.lobbyPlayers, this.myPeerId);
    if (!ok) {
      alert('ゲーム開始に失敗しました (コンソールログを確認してください)');
    }
  },

  /* ════════════════════════════════════════════════
     ゲーム開始メッセージ受信 (ホストもローカルで呼ぶ)
     ════════════════════════════════════════════════ */

  _handleGameStartLocal(msg) {
    console.info('[App] GAME_START', msg);
    this.localView = msg.state;
    this.currentMission = msg.mission;
    Game.show(msg.mission);
  },

  _handleStateUpdateLocal(msg) {
    if (!msg || !msg.state) return;
    this.localView = msg.state;
    Game.render();
  },

  _handleGameResultLocal(msg) {
    console.info('[App] GAME_RESULT', msg);
    if (msg.state) this.localView = msg.state;
    Game.showResult(msg.result, msg.message);
  },

  /* ════════════════════════════════════════════════
     アクション送信 (ホスト時はローカル処理にショートカット)
     ════════════════════════════════════════════════ */

  sendAction(msg) {
    if (this.isHost) {
      // ホスト本人: Engine に直接ディスパッチ
      Engine.handleClientMessage(msg, this.myPeerId);
    } else {
      Net.sendToHost(msg);
    }
  },

  /* ════════════════════════════════════════════════
     ロビー戻し
     ════════════════════════════════════════════════ */

  returnToLobby() {
    if (this.isHost) {
      // ホストはエンジンをリセットしてロビー再表示
      Engine.reset();
      // 全クライアントにも通知 (LOBBY_STATE で十分、明示的な MOVE_TO_LOBBY は不要)
      this.broadcastLobbyState();
    }
    this.localView = null;
    this.currentMission = null;
    Lobby.showRoom();
  },
};

/* 起動 */
document.addEventListener('DOMContentLoaded', () => {
  App.init();
});
