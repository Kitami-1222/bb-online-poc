'use strict';

/* ════════════════════════════════════════════════
   ロビー画面の描画と入力ハンドラ
   ──────────────────────────────────────────────
   Phase 1: エントリ画面 + ルーム画面 (参加者リスト)
   ミッション選択 / 配布エディタは Phase 2/4 で実装
   ════════════════════════════════════════════════ */

const Lobby = {
  /** 'entry' | 'room' */
  currentScreen: null,

  /* ════════════════════════════════════════════════
     エントリ画面: 名前入力 + Create / Join
     ════════════════════════════════════════════════ */

  showEntry() {
    this.currentScreen = 'entry';
    const root = $('app');
    root.innerHTML = `
      <header class="topbar">
        <div class="brand">
          BOMB BUSTERS <span class="sub">// ONLINE</span>
        </div>
        <div class="conn-status">
          <span class="led" id="conn-led"></span>
          <span id="conn-text">DISCONNECTED</span>
        </div>
      </header>

      <div class="lobby-screen">
        <div class="lobby-card">
          <h1>BOMB BUSTERS</h1>
          <div class="tagline">// 2-5 PLAYER COOPERATIVE</div>

          <div class="field">
            <label>Operative Codename</label>
            <input type="text" class="input" id="player-name" placeholder="例: Yamamoto" maxlength="12" autofocus>
          </div>

          <div class="row">
            <button class="btn" id="btn-host">Create Room</button>
            <button class="btn muted" id="btn-show-join">Join Room</button>
          </div>

          <div id="join-input" style="display:none; margin-top:14px;">
            <div class="divider">JOIN BY ID</div>
            <div class="field">
              <label>Room ID (4 文字)</label>
              <input type="text" class="input" id="join-id" placeholder="例: K7P3" maxlength="4" style="text-transform:uppercase; letter-spacing:0.3em; text-align:center;">
            </div>
            <button class="btn" id="btn-join" style="width:100%;">Connect</button>
          </div>
        </div>
      </div>
    `;

    /* ─── イベントバインド ─── */
    $('btn-host').addEventListener('click', () => {
      const name = $('player-name').value.trim();
      App.createRoom(name);
    });

    $('btn-show-join').addEventListener('click', () => {
      $('join-input').style.display = 'block';
      $('join-id').focus();
    });

    $('btn-join').addEventListener('click', () => {
      const name = $('player-name').value.trim();
      const roomId = $('join-id').value.trim().toUpperCase();
      App.joinRoom(name, roomId);
    });

    // Enter キーで進める
    $('player-name').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        if ($('join-input').style.display === 'block') {
          $('btn-join').click();
        } else {
          $('btn-host').click();
        }
      }
    });
    $('join-id').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') $('btn-join').click();
    });

    this.updateConnectionStatus('offline', 'DISCONNECTED');
  },

  /* ════════════════════════════════════════════════
     ルーム画面: 参加者リスト + Room ID 表示
     ════════════════════════════════════════════════ */

  showRoom() {
    this.currentScreen = 'room';
    const root = $('app');
    const roomId = App.roomId || '----';

    root.innerHTML = `
      <header class="topbar">
        <div class="brand">
          BOMB BUSTERS <span class="sub">// ONLINE</span>
        </div>
        <div class="topbar-right">
          <div class="topbar-room"><span class="label">ROOM</span><span id="topbar-room-id">${escapeHtml(roomId)}</span></div>
          <div class="topbar-room"><span class="label">PLAYERS</span><span id="topbar-player-count">${App.lobbyPlayers.length}/${MAX_PLAYERS}</span></div>
          <div class="conn-status">
            <span class="led online" id="conn-led"></span>
            <span id="conn-text">ONLINE</span>
          </div>
        </div>
      </header>

      <div class="lobby-screen">
        <div class="lobby-card">
          <h1>OPERATIONS ROOM</h1>
          <div class="tagline">// MISSION CONTROL</div>

          <div class="room-info">
            <div class="room-id-display">${escapeHtml(roomId)}</div>
            <div class="hint">${
              App.isHost
                ? '他のプレイヤーにこの Room ID を共有してください'
                : 'ホストの開始を待っています…'
            }</div>
          </div>

          <div class="field">
            <label>Operatives in Room (<span id="player-count">${App.lobbyPlayers.length}</span> / ${MAX_PLAYERS})</label>
            <ul class="player-list" id="player-list"></ul>
          </div>

          <div class="phase1-notice">
            <div class="phase1-notice-title">// PHASE 1 // 接続テスト用骨組み</div>
            <div class="phase1-notice-body">
              現在は PeerJS 接続と参加者リスト共有のみが動作します。<br>
              ミッション選択・ゲーム開始は Phase 2 以降で実装予定。
            </div>
          </div>

          <button class="btn" id="btn-start" style="width:100%;" disabled>
            Start Mission // Phase 2 以降で実装
          </button>
        </div>
      </div>
    `;

    this.renderRoom();
    this.updateConnectionStatus(
      'online',
      App.isHost ? `HOST // ${roomId}` : `GUEST // ${roomId}`
    );
  },

  /* 参加者リストの再描画のみ (DOM 全体は再構築しない) */
  renderRoom() {
    const ul = $('player-list');
    if (!ul) return;

    ul.innerHTML = '';
    App.lobbyPlayers.forEach((p) => {
      const isMe = p.peerId === App.myPeerId;
      const li = document.createElement('li');
      li.innerHTML = `
        <span class="player-name">${escapeHtml(p.name)}${
          isMe ? '<span class="badge me">YOU</span>' : ''
        }</span>
        <span class="badge ${p.isHost ? 'host' : ''}">${p.isHost ? 'HOST' : 'OPERATIVE'}</span>
      `;
      ul.appendChild(li);
    });

    // カウンタ更新
    const countEl = $('player-count');
    const topbarCountEl = $('topbar-player-count');
    if (countEl) countEl.textContent = App.lobbyPlayers.length;
    if (topbarCountEl) topbarCountEl.textContent = `${App.lobbyPlayers.length}/${MAX_PLAYERS}`;
  },

  /* ════════════════════════════════════════════════
     接続ステータス LED 更新
     ════════════════════════════════════════════════ */

  updateConnectionStatus(state, text) {
    const led = $('conn-led');
    const textEl = $('conn-text');
    if (!led || !textEl) return;
    led.classList.remove('online', 'connecting', 'offline');
    led.classList.add(state);
    textEl.textContent = text;
  },
};
