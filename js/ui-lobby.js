'use strict';

/* ════════════════════════════════════════════════
   ロビー画面の描画と入力ハンドラ
   ──────────────────────────────────────────────
   Phase 1: エントリ画面 + ルーム画面 (参加者リスト)
   Phase 2: ミッション選択 (M1) + Start ボタン
   配布エディタ (Host Manual) は Phase 4
   ════════════════════════════════════════════════ */

/** ミッション選択タブの定義 */
const MISSION_TABS = [
  { id: 'training', label: 'TRAINING', match: (m) => m.surpriseBox === 0 && m.category !== 'dev' },
  { id: 'box1',     label: 'BOX 1',    match: (m) => m.surpriseBox === 1 },
  { id: 'box2',     label: 'BOX 2',    match: (m) => m.surpriseBox === 2 },
  { id: 'box3',     label: 'BOX 3',    match: (m) => m.surpriseBox === 3 },
  { id: 'box4',     label: 'BOX 4',    match: (m) => m.surpriseBox === 4 },
  { id: 'box5',     label: 'BOX 5',    match: (m) => m.surpriseBox === 5 },
  { id: 'dev',      label: 'DEV',      match: (m) => m.category === 'dev' },
];

const Lobby = {
  /** 'entry' | 'room' */
  currentScreen: null,

  /** 現在表示中のミッションタブ ID */
  activeMissionTab: 'training',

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

    $('player-name').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        if ($('join-input').style.display === 'block') $('btn-join').click();
        else $('btn-host').click();
      }
    });
    $('join-id').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') $('btn-join').click();
    });

    this.updateConnectionStatus('offline', 'DISCONNECTED');
  },

  /* ════════════════════════════════════════════════
     ルーム画面: 参加者 + ミッション選択 + Start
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
          <div class="topbar-room"><span class="label">PLAYERS</span><span id="topbar-player-count">${App.lobbyPlayers.length}/5</span></div>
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
            <label>Operatives in Room (<span id="player-count">${App.lobbyPlayers.length}</span> / 5)</label>
            <ul class="player-list" id="player-list"></ul>
          </div>

          <div class="mission-select">
            <label class="mission-select-label">Mission Briefing</label>
            <div class="mission-tabs" id="mission-tabs"></div>
            <div class="mission-grid" id="mission-grid"></div>
          </div>

          <button class="btn" id="btn-start" style="width:100%;" disabled>
            Start Mission
          </button>
        </div>
      </div>
    `;

    this.renderRoom();
    this.renderMissionTabs();
    this.renderMissionGrid();
    this.renderStartButton();
    this.updateConnectionStatus(
      'online',
      App.isHost ? `HOST // ${roomId}` : `GUEST // ${roomId}`
    );

    if (App.isHost) {
      $('btn-start').addEventListener('click', () => App.startGame());
    }
  },

  /* 参加者リストの再描画のみ */
  renderRoom() {
    const ul = $('player-list');
    if (!ul) return;
    ul.innerHTML = '';
    App.lobbyPlayers.forEach((p) => {
      const isMe = p.peerId === App.myPeerId;
      const li = document.createElement('li');
      li.innerHTML = `
        <span class="player-name">${escapeHtml(p.name)}${isMe ? '<span class="badge me">YOU</span>' : ''}</span>
        <span class="badge ${p.isHost ? 'host' : ''}">${p.isHost ? 'HOST' : 'OPERATIVE'}</span>
      `;
      ul.appendChild(li);
    });

    const countEl = $('player-count');
    const topbarCountEl = $('topbar-player-count');
    if (countEl) countEl.textContent = App.lobbyPlayers.length;
    if (topbarCountEl) topbarCountEl.textContent = `${App.lobbyPlayers.length}/5`;

    // Start ボタンの有効性も更新
    this.renderStartButton();
  },

  /* ミッションタブを描画 */
  renderMissionTabs() {
    const tabs = $('mission-tabs');
    if (!tabs) return;
    tabs.innerHTML = MISSION_TABS.map((tab) => {
      const active = tab.id === this.activeMissionTab;
      return `<button class="mission-tab ${active ? 'active' : ''}" data-tab="${tab.id}">${tab.label}</button>`;
    }).join('');
    tabs.querySelectorAll('.mission-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activeMissionTab = btn.dataset.tab;
        this.renderMissionTabs();
        this.renderMissionGrid();
      });
    });
  },

  /* ミッション選択グリッドを描画 (アクティブタブで絞り込み) */
  renderMissionGrid() {
    const grid = $('mission-grid');
    if (!grid) return;
    const allMissions = App.missionList || [];
    if (allMissions.length === 0) {
      grid.innerHTML = `<div style="color:var(--muted); font-size:11px;">ミッションを読み込み中…</div>`;
      return;
    }
    const activeTab = MISSION_TABS.find((t) => t.id === this.activeMissionTab) || MISSION_TABS[0];
    const missions = allMissions.filter(activeTab.match);
    const playerCount = App.lobbyPlayers.length;

    grid.innerHTML = missions
      .map((m) => {
        const isSelected = App.selectedMissionId === m.id;
        const isImpl = m.implemented === true;
        const minPlayers = m.specialRules?.minimumPlayers || 2;
        const playerCountOK = playerCount >= minPlayers;
        const disabled = !isImpl || !playerCountOK;

        const classes = ['mission-card'];
        if (isSelected) classes.push('selected');
        if (disabled) classes.push('disabled');

        // バッジ
        const badges = [];
        if (!isImpl) badges.push(`<span class="badge-impl unimpl">未実装</span>`);
        if (!playerCountOK) badges.push(`<span class="badge-impl warn">${minPlayers}+ 人必要</span>`);
        if (m.hasSoundFile) badges.push(`<span class="badge-impl sound" title="サウンドミッション">🔊</span>`);
        if (m.specialRules?.skipEquipment === false) badges.push(`<span class="badge-impl equip" title="装備使用">EQ</span>`);
        if (m.specialRules?.skipCharacterSelect === false) badges.push(`<span class="badge-impl char" title="キャラ能力">CH</span>`);

        return `
          <div class="${classes.join(' ')}" data-mission="${m.id}">
            <div class="badge-row">${badges.join('')}</div>
            <div class="num">M${m.id}</div>
            <div class="title">${escapeHtml(m.title || '')}</div>
            <div class="desc">${escapeHtml(m.subtitle || '')}</div>
          </div>
        `;
      })
      .join('');

    if (missions.length === 0) {
      grid.innerHTML = `<div style="color:var(--muted); font-size:11px; padding:8px;">このタブにミッションはありません</div>`;
    }

    // クリックイベント (ホストのみ)
    if (App.isHost) {
      grid.querySelectorAll('.mission-card').forEach((card) => {
        card.addEventListener('click', () => {
          if (card.classList.contains('disabled')) return;
          const id = parseInt(card.dataset.mission, 10);
          App.selectMission(id);
        });
      });
    }
  },

  /* Start ボタンの活性制御 (host + 2 名以上 + ミッション選択済み) */
  renderStartButton() {
    const btn = $('btn-start');
    if (!btn) return;
    if (!App.isHost) {
      btn.style.display = 'none';
      return;
    }
    btn.style.display = '';
    const playerCount = App.lobbyPlayers.length;
    const ready = playerCount >= 2 && App.selectedMissionId !== null;
    btn.disabled = !ready;
    btn.textContent = ready
      ? `Start Mission [${playerCount} 名]`
      : playerCount < 2
        ? `Start Mission [最低 2 名必要]`
        : `Start Mission [ミッション未選択]`;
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
