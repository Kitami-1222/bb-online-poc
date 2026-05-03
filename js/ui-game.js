'use strict';

/* ════════════════════════════════════════════════════════
   ゲーム画面 UI
   ──────────────────────────────────────────────────────
   - 中央コンソール (起爆ダイヤル / ミッション情報 / 確定トークン)
   - スタンド表示 (SPEC §7.3.2 相手目線反転)
   - Dual Cut の 3 ステップフロー (SPEC §7.4.1)
   - 初期ヒント案内
   - システムログ
   - 結果モーダル
   ════════════════════════════════════════════════════════ */

const Game = {
  /** 現在のミッションデータ (GAME_START 時に保存) */
  mission: null,

  /** Dual Cut の選択中状態 */
  selection: {
    mineTileId: null,
    targetPlayerPeerId: null,
    targetTileId: null,
    declaredValue: null, // null なら mineTile の値で自動算出
  },

  /** 装備 / キャラ能力の使用モード状態 */
  usage: {
    active: false,
    kind: null,             // 'detector' | 'walkie' | 'radar' | 'simple' | 'character_dd'
    equipmentId: null,      // 装備使用時
    characterId: null,      // キャラ能力使用時
    label: '',              // UI 表示用
    expectedTiles: 0,       // 0 = 不要、Walkie=2、Detector=2/3/4、DD=2
    sameOwner: true,        // タイル選択が同 1 プレイヤーに限定されるか
    selectedTiles: [],      // [{ ownerPeerId, tileId, position }]
    targetPlayerPeerId: null, // Radar 用 (タイル選択ではなくプレイヤー選択)
    declaredValue: null,    // 数値宣言が必要な場合
    needsValue: true,
    needsTargetPlayer: false, // Radar
  },

  /** 結果モーダルが既に表示中か */
  resultShown: false,

  /** 直近 render 時点で cut だったタイル ID の Set (差分から「今回新たに cut」を検出) */
  previousCutTileIds: new Set(),
  /** 直近 render 時点で unlocked だった装備 ID の Set */
  previousUnlockedEquipmentIds: new Set(),
  /** 直近 render 時点で確定済みだった青の値 */
  previousCertifiedValues: new Set(),

  /* ════════════════════════════════════════════════
     公開 API
     ════════════════════════════════════════════════ */

  /** GAME_START 受信時の初期表示 */
  show(mission) {
    this.mission = mission;
    this._resetSelection();
    this._resetUsage();
    this.resultShown = false;
    this.previousCutTileIds = new Set();
    this.previousUnlockedEquipmentIds = new Set();
    this.previousCertifiedValues = new Set();
    this._renderShell();
    this.render();
  },

  /** STATE_UPDATE 受信時の再描画 */
  render() {
    if (!App.localView) return;
    // render 前に「前回からの差分」を計算 (cut / 装備解禁 / 確定トークン化)
    const newlyCut = this._detectNewlyCutTiles();
    const newlyUnlockedEq = this._detectNewlyUnlockedEquipment();
    const newlyCertified = this._detectNewlyCertified();

    this._renderEquipmentBar();
    this._renderConsole();
    this._renderStands();
    this._renderActionArea();
    this._renderLog();

    // DOM 描画後にアニメーションクラス付与
    requestAnimationFrame(() => {
      // 切断成功フラッシュ
      for (const id of newlyCut) {
        const el = document.querySelector(`.tile[data-tile-id="${id}"]`);
        if (!el) continue;
        el.classList.add('flash-cut-success');
        setTimeout(() => el.classList.remove('flash-cut-success'), 900);
      }
      // 装備解禁フラッシュ
      for (const id of newlyUnlockedEq) {
        const el = document.querySelector(`.equipment-card[data-equipment-id="${id}"]`);
        if (!el) continue;
        el.classList.add('flash-unlock');
        setTimeout(() => el.classList.remove('flash-unlock'), 1400);
      }
      // 確定トークン化パルス
      const cells = document.querySelectorAll('.validation-grid .v-cell');
      const blueValues = App.localView.blueValuesUsed || [];
      newlyCertified.forEach((v) => {
        const idx = blueValues.indexOf(v);
        if (idx < 0) return;
        const cell = cells[idx];
        if (!cell) return;
        cell.classList.add('flash-certify');
        setTimeout(() => cell.classList.remove('flash-certify'), 1200);
      });
    });
  },

  /** 直近 render の cut 集合と現在の cut 集合の差分 */
  _detectNewlyCutTiles() {
    const view = App.localView;
    if (!view) return new Set();
    const currentCut = new Set();
    for (const p of view.players) {
      for (const s of p.stands) {
        for (const t of s.hand) {
          if (t.state === 'cut') currentCut.add(t.id);
        }
      }
    }
    const newly = new Set();
    for (const id of currentCut) {
      if (!this.previousCutTileIds.has(id)) newly.add(id);
    }
    this.previousCutTileIds = currentCut;
    return newly;
  },

  /** 装備解禁の差分検出 */
  _detectNewlyUnlockedEquipment() {
    const view = App.localView;
    if (!view) return new Set();
    const currentUnlocked = new Set();
    for (const slot of view.equipmentSlots || []) {
      if (slot.unlocked) currentUnlocked.add(slot.equipmentId);
    }
    const newly = new Set();
    for (const id of currentUnlocked) {
      if (!this.previousUnlockedEquipmentIds.has(id)) newly.add(id);
    }
    this.previousUnlockedEquipmentIds = currentUnlocked;
    return newly;
  },

  /** 確定トークン化の差分検出 */
  _detectNewlyCertified() {
    const view = App.localView;
    if (!view) return new Set();
    const currentCertified = new Set();
    for (const [v, certified] of Object.entries(view.certifiedNumbers || {})) {
      if (certified) currentCertified.add(Number(v));
    }
    const newly = new Set();
    for (const v of currentCertified) {
      if (!this.previousCertifiedValues.has(v)) newly.add(v);
    }
    this.previousCertifiedValues = currentCertified;
    return newly;
  },

  /** GAME_RESULT 受信時 */
  showResult(result, message) {
    if (this.resultShown) return;
    this.resultShown = true;
    this.render(); // 最終状態を反映
    if (result === 'lose') {
      // 全画面赤フラッシュ + シェイク → モーダル
      this._playExplosion(() => this._showResultModal(result, message));
    } else {
      this._showResultModal(result, message);
    }
  },

  _playExplosion(onComplete) {
    const overlay = document.createElement('div');
    overlay.className = 'explosion-overlay';
    document.body.appendChild(overlay);
    const root = $('app');
    if (root) root.classList.add('app-shake');
    setTimeout(() => {
      overlay.remove();
      if (root) root.classList.remove('app-shake');
      onComplete();
    }, 900);
  },

  /* ════════════════════════════════════════════════
     全体シェル (1 回だけ作る、render() で各部分を更新)
     ════════════════════════════════════════════════ */

  _renderShell() {
    const view = App.localView;
    const root = $('app');
    root.innerHTML = `
      <header class="topbar">
        <div class="brand">
          BOMB BUSTERS <span class="sub">// ONLINE</span>
        </div>
        <div class="topbar-right">
          <div class="topbar-room"><span class="label">ROOM</span><span>${escapeHtml(App.roomId || '----')}</span></div>
          <div class="topbar-room"><span class="label">PLAYERS</span><span>${view.playerCount}/5</span></div>
          <div class="conn-status">
            <span class="led online"></span>
            <span>ONLINE</span>
          </div>
        </div>
      </header>

      <div class="game-layout">
        <div class="board">
          <div class="equipment-bar" id="equipment-bar"></div>
          <div class="console-row" id="console-row"></div>
          <div class="opponents" id="opponents"></div>
          <div class="my-area" id="my-area"></div>
          <div class="hint-bar">
            <span><span class="key">CLICK</span> タイル選択</span>
            <span class="sep">|</span>
            <span><span class="key">ENTER</span> 確定</span>
            <span class="sep">|</span>
            <span><span class="key">ESC</span> キャンセル</span>
            <span class="voice-warning">※ Discord でボイチャ中。具体的な数字を口に出すのは禁止 (自制で運用)</span>
          </div>
        </div>

        <aside class="sidebar">
          <div class="sidebar-header">
            <span class="sidebar-title">SYSTEM LOG</span>
            <span class="sidebar-meta" id="log-meta">0 events</span>
          </div>
          <div class="log-list" id="log-list"></div>
        </aside>
      </div>

      <div class="modal-back" id="result-modal">
        <div class="modal" id="result-modal-card">
          <h2 id="result-modal-title">--</h2>
          <p id="result-modal-text">--</p>
          <div class="modal-buttons">
            <button class="btn" id="btn-back-lobby">ロビーに戻る</button>
          </div>
        </div>
      </div>
    `;

    // キーボードショートカット
    document.addEventListener('keydown', this._onKeydown);
  },

  /* ════════════════════════════════════════════════
     装備バー (Phase 2: 空または非表示)
     ════════════════════════════════════════════════ */

  _renderEquipmentBar() {
    const bar = $('equipment-bar');
    if (!bar) return;
    const view = App.localView;
    const equipmentSlots = view.equipmentSlots || [];
    if (equipmentSlots.length === 0) {
      bar.innerHTML = `
        <span class="label">EQUIPMENT</span>
        <span class="empty-hint">このミッションでは装備は使用しません</span>
      `;
      return;
    }
    const equipmentList = view.equipmentList || [];
    const cards = equipmentSlots.map((slot) => {
      const eq = equipmentList.find((e) => e.id === slot.equipmentId) || {};
      const klass = ['equipment-card'];
      if (slot.unlocked) klass.push('unlocked');
      if (slot.used) klass.push('used');
      const usable = slot.unlocked && !slot.used && view.phase === 'playing';
      if (usable) klass.push('usable');
      const desc = slot.unlocked
        ? eq.description || ''
        : `[${slot.unlockNumber}] を 2 本切断で解禁`;
      return `
        <div class="${klass.join(' ')}" data-equipment-id="${slot.equipmentId}" title="${escapeHtml(eq.description || '')}">
          <span class="num">${slot.unlockNumber}</span>
          <span class="name">${escapeHtml(eq.nameJa || eq.name || slot.equipmentId)}</span>
          <span class="desc">${escapeHtml(desc.slice(0, 28))}</span>
        </div>
      `;
    }).join('');
    bar.innerHTML = `<span class="label">EQUIPMENT</span>${cards}`;
    // クリックで装備使用モード起動
    bar.querySelectorAll('.equipment-card.usable').forEach((card) => {
      card.addEventListener('click', () => {
        this._startEquipmentUse(card.dataset.equipmentId);
      });
    });
  },

  /* ════════════════════════════════════════════════
     中央コンソール (ダイヤル + ミッション + 確定トークン)
     ════════════════════════════════════════════════ */

  _renderConsole() {
    const row = $('console-row');
    if (!row) return;
    const view = App.localView;
    const m = this.mission;

    // ─── 起爆ダイヤル SVG ───
    const dialMax = view.dialMax;
    const dial = view.dial;
    const needleAngle = (dial / dialMax) * 180; // 0..180°
    const ticksHtml = this._buildDialTicks(dialMax);

    const dialPanel = `
      <div class="dial-panel">
        <div class="panel-label">DETONATOR DIAL</div>
        <svg class="dial-svg" viewBox="0 0 200 110">
          <path d="M 20 90 A 80 80 0 0 1 180 90" fill="none" stroke="#2a3038" stroke-width="2"/>
          <g>${ticksHtml}</g>
          <text x="180" y="106" text-anchor="middle" font-size="11" fill="#ff3838" font-family="JetBrains Mono">☠</text>
          <line x1="100" y1="90" x2="30" y2="90"
                stroke="#ff3838" stroke-width="3" stroke-linecap="round"
                transform="rotate(${needleAngle} 100 90)"/>
          <circle cx="100" cy="90" r="5" fill="#d4a338"/>
          <circle cx="100" cy="90" r="2" fill="#0a0d0a"/>
        </svg>
        <div class="dial-status">
          POSITION <span class="pos">${dial} / ${dialMax}</span>
        </div>
      </div>
    `;

    // ─── ミッション情報 ───
    const currentPlayer = view.players[view.currentPlayerIdx];
    const isMyTurn = currentPlayer && currentPlayer.peerId === App.myPeerId;
    const phaseTag =
      view.phase === 'initial_hints'
        ? 'INITIAL HINTS'
        : view.phase === 'playing'
          ? 'IN PROGRESS'
          : view.phase.toUpperCase();

    let turnContent;
    if (view.phase === 'initial_hints') {
      const hinter = view.players[view.currentHintIdx];
      const isMyHint = hinter && hinter.peerId === App.myPeerId;
      turnContent = `
        <div class="turn ${isMyHint ? 'my-turn' : ''}">
          HINT // <span class="name">${escapeHtml(hinter ? hinter.name : '?')}</span>${isMyHint ? ' (YOU)' : ''}
        </div>
      `;
    } else {
      turnContent = `
        <div class="turn ${isMyTurn ? 'my-turn' : ''}">
          ACTION // <span class="name">${escapeHtml(currentPlayer ? currentPlayer.name : '?')}</span>${isMyTurn ? ' (YOU)' : ''}
        </div>
      `;
    }

    const missionPanel = `
      <div class="mission-panel">
        <div class="num">MISSION ${m.id}  //  ${(m.category || '').toUpperCase()}</div>
        <div class="title">${escapeHtml(m.title || '')}</div>
        <div class="subtitle">${escapeHtml(m.subtitle || '')}</div>
        ${turnContent}
        <div class="phase-tag">PHASE: ${phaseTag}</div>
      </div>
    `;

    // ─── 確定トークン (Validation Chart) ───
    const blueValues = view.blueValuesUsed || [];
    // 5 個までは横一列、それ以上は 6 列のグリッド (mockup と同じ)
    const cols = blueValues.length <= 6 ? blueValues.length : 6;
    const cellsHtml = blueValues
      .map((v) => {
        const certified = view.certifiedNumbers && view.certifiedNumbers[v];
        return `<div class="v-cell ${certified ? 'certified' : ''}">${v}</div>`;
      })
      .join('');

    const markers = view.boardMarkers || { red: [], yellow: [] };
    const markerHtml = [
      ...(markers.red || []).map((v) => `<span class="marker red">R ${v}</span>`),
      ...(markers.yellow || []).map((v) => `<span class="marker yellow">Y ${v}</span>`),
    ].join('');

    const validationPanel = `
      <div class="validation-panel">
        <div class="panel-label">VALIDATION CHART</div>
        <div class="validation-grid" style="grid-template-columns: repeat(${cols}, 1fr);">
          ${cellsHtml}
        </div>
        <div class="info-tokens-panel">
          INFO <span class="count">${view.infoTokensAvailable}</span>
          ${markers.yellow && markers.yellow.length > 0 ? ` · YELLOW <span class="count">${view.yellowInfoTokensAvailable}</span>` : ''}
        </div>
        ${markerHtml ? `
        <div class="marker-row">
          <span>MARKERS</span>
          <div class="markers">${markerHtml}</div>
        </div>` : ''}
      </div>
    `;

    row.innerHTML = dialPanel + missionPanel + validationPanel;
  },

  _buildDialTicks(max) {
    const ticks = [];
    for (let i = 0; i <= max; i++) {
      // 角度: 180° (左) → 0° (右) で max+1 個分割
      const thetaDeg = 180 - (i / max) * 180;
      const rad = (thetaDeg * Math.PI) / 180;
      const x1 = 100 + 75 * Math.cos(rad);
      const y1 = 90 - 75 * Math.sin(rad);
      const x2 = 100 + 85 * Math.cos(rad);
      const y2 = 90 - 85 * Math.sin(rad);
      const isDanger = i === max;
      const isWarn = i / max > 0.6;
      const color = isDanger ? '#ff3838' : isWarn ? '#d4a338' : '#4a4a44';
      const w = isDanger ? 3 : 2;
      ticks.push(
        `<line x1="${x1.toFixed(2)}" y1="${y1.toFixed(2)}" x2="${x2.toFixed(2)}" y2="${y2.toFixed(2)}" stroke="${color}" stroke-width="${w}" stroke-linecap="round"/>`
      );
    }
    return ticks.join('');
  },

  /* ════════════════════════════════════════════════
     スタンド (他人 + 自分)
     ════════════════════════════════════════════════ */

  _renderStands() {
    const view = App.localView;
    const opponentsEl = $('opponents');
    const myAreaEl = $('my-area');
    if (!opponentsEl || !myAreaEl) return;

    // 他人を上に、自分を下に
    const others = view.players.filter((p) => p.peerId !== App.myPeerId);
    const me = view.players.find((p) => p.peerId === App.myPeerId);

    opponentsEl.innerHTML = others.map((p) => this._renderStand(p, false)).join('');
    if (me) {
      myAreaEl.innerHTML = this._renderStand(me, true);
    } else {
      myAreaEl.innerHTML = '';
    }

    // タイルクリックハンドラ
    document.querySelectorAll('.tile.selectable').forEach((el) => {
      el.addEventListener('click', (e) => this._onTileClick(e));
    });
    // キャラクター能力タグのクリック (自分の未使用)
    document.querySelectorAll('.tag.character-usable').forEach((el) => {
      el.addEventListener('click', () => {
        this._startCharacterUse(el.dataset.charUsable);
      });
    });
    // 装備使用モード中、ターゲット候補プレイヤー (Radar 用) のクリック
    document.querySelectorAll('.stand[data-radar-target]').forEach((el) => {
      el.addEventListener('click', () => {
        this.usage.targetPlayerPeerId = el.dataset.radarTarget;
        this.render();
      });
    });
  },

  _renderStand(player, isMine) {
    const view = App.localView;
    const isCurrentTurn =
      view.phase === 'playing' &&
      view.players[view.currentPlayerIdx].peerId === player.peerId;
    const isCurrentHinter =
      view.phase === 'initial_hints' &&
      view.players[view.currentHintIdx] &&
      view.players[view.currentHintIdx].peerId === player.peerId;

    const remaining = player.stands.flatMap((s) => s.hand).filter((t) => t.state !== 'cut').length;
    const total = player.stands.flatMap((s) => s.hand).length;

    const tags = [];
    if (isMine) tags.push(`<span class="tag you">YOU</span>`);
    if (player.isCaptain) tags.push(`<span class="tag captain">CAPTAIN</span>`);
    if (player.connectionState === 'disconnected') {
      tags.push(`<span class="tag disconnected">🔌 OFFLINE</span>`);
    }
    // キャラクター能力タグ (自分の未使用能力はクリッカブル)
    if (player.characterId && view.characters) {
      const c = view.characters.find((x) => x.id === player.characterId);
      if (c && !c.isCaptainCard) {
        const usedMark = player.characterUsed ? ' (USED)' : '';
        const klass = ['tag', 'character'];
        const isMyTurn = view.phase === 'playing' && view.players[view.currentPlayerIdx].peerId === App.myPeerId;
        const usable = isMine && !player.characterUsed && isMyTurn;
        if (usable) klass.push('character-usable');
        const dataAttr = usable ? `data-char-usable="${player.characterId}"` : '';
        tags.push(`<span class="${klass.join(' ')}" ${dataAttr}>${escapeHtml(c.name)}${usedMark}</span>`);
      }
    }
    if (isCurrentTurn) tags.push(`<span class="tag turn-now">YOUR TURN</span>`);
    if (isCurrentHinter && view.phase === 'initial_hints') {
      tags.push(`<span class="tag turn-now">HINT NOW</span>`);
    }
    tags.push(`<span class="tag">${remaining}/${total}</span>`);

    const avatarChar = (player.name || '?').charAt(0);

    // タイル列構築 (1 スタンド or 2 スタンド)
    const tilesContent = this._renderStandTiles(player, isMine);

    // Radar モード中、自分以外のスタンドにマーキング
    const isRadarTarget = this.usage.active && this.usage.kind === 'radar' && !isMine;
    const radarSelected = this.usage.targetPlayerPeerId === player.peerId;
    const radarAttr = isRadarTarget ? `data-radar-target="${player.peerId}"` : '';
    const radarClass = isRadarTarget ? (radarSelected ? 'radar-selected' : 'radar-target') : '';

    return `
      <div class="stand ${isMine ? 'is-me' : ''} ${isCurrentTurn || isCurrentHinter ? 'is-current-turn' : ''} ${radarClass}" ${radarAttr}>
        <div class="stand-info">
          <div class="stand-name">
            <div class="avatar ${isMine ? 'me' : ''}">${escapeHtml(avatarChar)}</div>
            ${escapeHtml(player.name)}
          </div>
          <div class="stand-meta">${tags.join('')}</div>
        </div>
        ${tilesContent}
      </div>
    `;
  },

  _renderStandTiles(player, isMine) {
    if (player.stands.length === 1) {
      return this._renderTilesWrap(player.stands[0], player, isMine);
    }
    // 2 スタンド: 横並び
    const segments = player.stands
      .map((s) => `<div class="stand-segment">${this._renderTilesWrap(s, player, isMine)}</div>`)
      .join('');
    return `<div class="stands-pair">${segments}</div>`;
  },

  _renderTilesWrap(stand, player, isMine) {
    const minVal = this._missionMinValue();
    const maxVal = this._missionMaxValue();

    const tilesHtml = stand.hand
      .map((t) => this._renderTile(t, player, isMine))
      .join('');

    if (isMine) {
      // 自分: 左 = min, 右 = max (左→右昇順)。矢印は外向きで他人側と統一
      return `
        <div class="tiles-wrap">
          <div class="range-end"><span class="arrow">←</span><span class="num">${minVal}</span></div>
          <div class="tiles" data-stand-id="${stand.id}">${tilesHtml}</div>
          <div class="range-end"><span class="num">${maxVal}</span><span class="arrow">→</span></div>
        </div>
      `;
    } else {
      // 他人: 左 = max, 右 = min (右→左昇順、row-reverse)
      return `
        <div class="tiles-wrap">
          <div class="range-end"><span class="arrow">←</span><span class="num">${maxVal}</span></div>
          <div class="tiles reverse" data-stand-id="${stand.id}">${tilesHtml}</div>
          <div class="range-end"><span class="num">${minVal}</span><span class="arrow">→</span></div>
        </div>
      `;
    }
  },

  _renderTile(t, owner, isMine) {
    const view = App.localView;
    const isCut = t.state === 'cut';
    const isRevealed = t.state === 'revealed';
    // 視覚的に「?」で隠すのは「色が unknown」= 他人の未公開タイルだけ。
    // 自分のタイルは state='hidden' でも値を表示する (SPEC §7.3 表)
    const isMasked = t.color === 'unknown';

    // 表示ラベルとクラス。半端値が分かる場合 (= 自分のタイル or 公開済み)
    // は数値をそのまま表示。値が null なら色文字 (R / Y) にフォールバック
    let label = '';
    let colorClass = '';
    let labelClass = '';
    if (isMasked) {
      colorClass = 'hidden';
    } else if (t.color === 'blue') {
      label = String(t.value);
      colorClass = 'blue';
    } else if (t.color === 'red') {
      colorClass = 'red';
      label = (t.value != null) ? String(t.value) : 'R';
      if (label.includes('.')) labelClass = 'tile-label-small';
    } else if (t.color === 'yellow') {
      colorClass = 'yellow';
      label = (t.value != null) ? String(t.value) : 'Y';
      if (label.includes('.')) labelClass = 'tile-label-small';
    } else {
      label = '?';
      colorClass = 'hidden';
    }

    // 選択可能性判定
    const selectable = this._isTileSelectable(t, owner, isMine);

    // 選択中ハイライト
    let stateClass = '';
    if (this.usage.active) {
      const inUsage = this.usage.selectedTiles.find(
        (s) => s.tileId === t.id && s.ownerPeerId === owner.peerId
      );
      if (inUsage) stateClass = 'targeted';
    } else {
      if (this.selection.mineTileId === t.id) stateClass = 'selected';
      else if (this.selection.targetTileId === t.id && this.selection.targetPlayerPeerId === owner.peerId) stateClass = 'targeted';
    }

    // Solo Cut 候補ハイライト (自分のタイルで、その値の残り全部を持っている場合)
    let soloEligibleClass = '';
    if (isMine && !isCut && !this.usage.active) {
      const elig = this._getMySoloCutEligibility();
      if (elig) {
        if (t.color === 'blue' && elig.blueValues.has(t.value)) soloEligibleClass = 'solo-cut-eligible';
        else if (t.color === 'yellow' && elig.yellow) soloEligibleClass = 'solo-cut-eligible';
      }
    }

    // 情報トークン表示
    let tokenHtml = '';
    if (t.infoToken && (isRevealed || isCut)) {
      const tokColor = t.infoToken.color === 'yellow' ? 'yellow' : '';
      const tokVal = t.infoToken.color === 'yellow' ? '黄' : t.infoToken.value;
      tokenHtml = `<span class="info-marker ${tokColor}">ⓘ ${tokVal}</span>`;
    }

    const classes = [
      'tile',
      colorClass,
      isCut ? 'cut' : '',
      isRevealed ? 'revealed' : '',
      selectable ? 'selectable' : '',
      stateClass,
      labelClass,
      soloEligibleClass,
    ].filter(Boolean).join(' ');

    return `
      <div class="${classes}"
           data-tile-id="${t.id}"
           data-owner-id="${owner.peerId}"
           data-color="${t.color}"
           data-value="${t.value ?? ''}">
        <span class="pos">${t.position + 1}</span>
        ${label}
        ${tokenHtml}
      </div>
    `;
  },

  /** タイルが今クリックして選択可能か */
  _isTileSelectable(tile, owner, isMine) {
    const view = App.localView;
    if (view.finished) return false;
    if (tile.state === 'cut') return false;

    if (view.phase === 'initial_hints') {
      const hinter = view.players[view.currentHintIdx];
      if (!hinter || hinter.peerId !== App.myPeerId) return false;
      if (!isMine) return false;
      if (tile.color !== 'blue') return false;
      if (tile.state !== 'hidden') return false;
      return true;
    }

    if (view.phase !== 'playing') return false;

    // ─── 装備 / キャラ能力使用モード ───
    if (this.usage.active) {
      const u = this.usage;
      if (u.kind === 'detector' || u.kind === 'character_dd') {
        // 同 1 プレイヤーから N 枚 (sameOwner). 自分以外のプレイヤー
        if (isMine) return false;
        // 既選択がいて owner が違うなら不可
        if (u.selectedTiles.length > 0 && u.selectedTiles[0].ownerPeerId !== owner.peerId) return false;
        // 既選択数が上限ならそれ以上不可 (再クリックで解除は別ロジック)
        const already = u.selectedTiles.find((s) => s.tileId === tile.id);
        if (!already && u.selectedTiles.length >= u.expectedTiles) return false;
        return true;
      }
      if (u.kind === 'walkie') {
        // 任意 2 タイル (誰でも、ただし未切断)
        const already = u.selectedTiles.find((s) => s.tileId === tile.id);
        if (!already && u.selectedTiles.length >= 2) return false;
        return true;
      }
      // simple / radar はタイル選択不要
      return false;
    }

    // ─── 通常 (Dual Cut) ───
    const currentPlayer = view.players[view.currentPlayerIdx];
    if (!currentPlayer || currentPlayer.peerId !== App.myPeerId) return false;

    if (isMine) {
      if (tile.color === 'red') return false;
      if (tile.state === 'cut') return false;
      return true;
    }
    // 他人タイル
    if (!this.selection.mineTileId) return false;
    return true;
  },

  /* ════════════════════════════════════════════════
     アクションエリア (初期ヒント案内 or Dual Cut パネル)
     ════════════════════════════════════════════════ */

  _renderActionArea() {
    const myArea = $('my-area');
    if (!myArea || !App.localView) return;
    const view = App.localView;

    // 既存のアクションエリア要素 (.hint-panel / .action-panel / .usage-panel) を撤去
    myArea.querySelectorAll('.hint-panel, .action-panel, .usage-panel').forEach((el) => el.remove());

    if (view.finished) return;

    // ─── 装備 / キャラ能力使用モード ───
    if (this.usage.active) {
      this._appendUsagePanel(myArea);
      return;
    }

    if (view.phase === 'initial_hints') {
      const hinter = view.players[view.currentHintIdx];
      const isMyHint = hinter && hinter.peerId === App.myPeerId;
      const panel = document.createElement('div');
      panel.className = 'hint-panel' + (isMyHint ? ' my-turn' : '');
      panel.innerHTML = isMyHint
        ? `
          <div class="label">// INITIAL HINT // YOUR TURN</div>
          手札の青タイル 1 枚をクリックして公開してください (黄は不可)
        `
        : `
          <div class="label">// INITIAL HINT</div>
          ${escapeHtml(hinter ? hinter.name : '?')} さんがヒントを選んでいます…
        `;
      myArea.appendChild(panel);
      return;
    }

    if (view.phase === 'playing') {
      const currentPlayer = view.players[view.currentPlayerIdx];
      const isMyTurn = currentPlayer && currentPlayer.peerId === App.myPeerId;

      if (!isMyTurn) {
        const panel = document.createElement('div');
        panel.className = 'hint-panel';
        panel.innerHTML = `
          <div class="label">// WAITING</div>
          ${escapeHtml(currentPlayer ? currentPlayer.name : '?')} さんの手番です
        `;
        myArea.appendChild(panel);
        return;
      }

      // 自分の手番: 選択状態に応じてパネル切替
      const stepLabel = this._getStepLabel();
      const panel = document.createElement('div');
      panel.className = 'action-panel';
      panel.dataset.stepLabel = stepLabel;
      panel.innerHTML = this._buildActionPanelContent();
      myArea.appendChild(panel);

      // ボタンイベント
      const btnConfirm = panel.querySelector('#btn-action-confirm');
      const btnCancel = panel.querySelector('#btn-action-cancel');
      const btnAdvanced = panel.querySelector('#btn-action-advanced');
      const declareSelect = panel.querySelector('#declare-select');
      if (btnConfirm) btnConfirm.addEventListener('click', () => this._submitDualCut());
      if (btnCancel) btnCancel.addEventListener('click', () => this._cancelSelection());
      if (btnAdvanced) btnAdvanced.addEventListener('click', () => this._toggleDeclareEditor(panel));
      if (declareSelect) declareSelect.addEventListener('change', (e) => {
        const v = e.target.value;
        this.selection.declaredValue = v === 'yellow' ? 'yellow' : Number(v);
        this._renderActionArea(); // declare 表示更新
      });

      // 代替アクションボタン (Solo Cut / Reveal Reds)
      panel.querySelectorAll('.btn-solo-cut').forEach((b) => {
        b.addEventListener('click', () => {
          const kind = b.dataset.kind;
          const value = b.dataset.value ? Number(b.dataset.value) : null;
          App.sendAction({ type: 'ACTION_SOLO_CUT', kind, value });
        });
      });
      const btnRevealReds = panel.querySelector('#btn-reveal-reds');
      if (btnRevealReds) {
        btnRevealReds.addEventListener('click', () => {
          App.sendAction({ type: 'ACTION_REVEAL_REDS' });
        });
      }
    }
  },

  /** Reveal Reds の代替アクションボタンを HTML 文字列で組み立て
   * (Solo Cut は対象タイル直接クリックで起動するためボタン不要) */
  _buildAlternativeActionButtons(me) {
    if (!me) return '';
    const buttons = [];

    // Reveal Reds (赤のみ残っているとき。赤は値で指定できないのでボタン操作)
    if (this._canRevealRedsClient(me)) {
      const myUncutCount = me.stands.flatMap((s) => s.hand).filter((t) => t.state !== 'cut').length;
      buttons.push(
        `<button class="btn" id="btn-reveal-reds" style="margin-top:6px; width:100%; border-color:var(--warn); color:var(--warn);">🟥 Reveal Reds (${myUncutCount} 本)</button>`
      );
    }

    // Solo Cut のヒント (条件あれば文章で促す。クリック対象は手札タイル本体)
    const soloOpts = this._computeSoloCutOptionsClient(me);
    if (soloOpts.length > 0) {
      const labels = soloOpts.map((o) =>
        o.kind === 'blue'
          ? `青 ${o.value} (${o.type === 'quad' ? '4 本フル' : '残り 2 本'})`
          : `黄 × ${o.count}`
      );
      buttons.push(
        `<div style="margin-top:8px; padding:6px 10px; border:1px dashed var(--amber); color:var(--amber); font-size:11px;">
          ✂ Solo Cut 可能: ${labels.join(' / ')} — 該当タイル (金枠) をクリックで一発切断
        </div>`
      );
    }

    return buttons.length > 0
      ? `<div style="margin-top:6px;">${buttons.join('')}</div>`
      : '';
  },

  /** 自分が Solo Cut 可能な値 (青) と黄フラグを返す。タイル描画毎に呼ばれるので軽い */
  _getMySoloCutEligibility() {
    const view = App.localView;
    if (!view || view.phase !== 'playing') return null;
    const isMyTurn = view.players[view.currentPlayerIdx]?.peerId === App.myPeerId;
    if (!isMyTurn) return null;
    const me = view.players.find((p) => p.peerId === App.myPeerId);
    if (!me) return null;
    const opts = this._computeSoloCutOptionsClient(me);
    return {
      blueValues: new Set(opts.filter((o) => o.kind === 'blue').map((o) => o.value)),
      yellow: opts.some((o) => o.kind === 'yellow'),
    };
  },

  /** クライアント視点の filtered state から Solo Cut 候補を計算 (Engine と同じロジック) */
  _computeSoloCutOptionsClient(me) {
    const view = App.localView;
    const m = this.mission;
    const opts = [];
    if (!m || !m.specialRules) return opts;
    if (!m.specialRules.canSoloCutQuad && !m.specialRules.canSoloCutRemaining2) return opts;

    // 青の各値: 自分の uncut(blue,v) === 残り全部(= 4 - cut)
    const blueValues = view.blueValuesUsed || [];
    for (const v of blueValues) {
      const myTilesV = me.stands.flatMap((s) => s.hand).filter((t) => t.color === 'blue' && t.value === v);
      const myUncutV = myTilesV.filter((t) => t.state !== 'cut').length;
      const totalCutV = view.players.flatMap((p) => p.stands.flatMap((s) => s.hand))
        .filter((t) => t.color === 'blue' && t.value === v && t.state === 'cut').length;
      const remainingV = 4 - totalCutV;
      if (myUncutV > 0 && myUncutV === remainingV) {
        if (totalCutV === 0 && m.specialRules.canSoloCutQuad) {
          opts.push({ kind: 'blue', value: v, count: myUncutV, type: 'quad' });
        } else if (totalCutV === 2 && m.specialRules.canSoloCutRemaining2) {
          opts.push({ kind: 'blue', value: v, count: myUncutV, type: 'remaining2' });
        }
      }
    }

    // 黄: 残り黄全部が自分
    const myUncutY = me.stands.flatMap((s) => s.hand).filter((t) => t.color === 'yellow' && t.state !== 'cut').length;
    // 他人の黄は color=unknown でマスクされている可能性。filtered state では黄のうち revealed/cut のみ可視
    // しかし自分の黄は全部見えるので、(全黄数 - 自分の黄数) = 他人の黄数
    // 全黄数はミッションから取得
    const totalYellow = m.tiles?.yellowCount || 0;
    const cutYellowVisible = view.players.flatMap((p) => p.stands.flatMap((s) => s.hand))
      .filter((t) => t.color === 'yellow' && t.state === 'cut').length;
    const totalUncutY = totalYellow - cutYellowVisible;
    if (myUncutY > 0 && myUncutY === totalUncutY) {
      opts.push({ kind: 'yellow', count: myUncutY });
    }
    return opts;
  },

  /** クライアント視点で Reveal Reds 可否 */
  _canRevealRedsClient(me) {
    const m = this.mission;
    if (!m?.specialRules?.canRevealReds) return false;
    const myUncut = me.stands.flatMap((s) => s.hand).filter((t) => t.state !== 'cut');
    return myUncut.length > 0 && myUncut.every((t) => t.color === 'red');
  },

  _getStepLabel() {
    if (!this.selection.mineTileId) return 'STEP 1 / SELECT YOUR TILE';
    if (!this.selection.targetTileId) return 'STEP 2 / SELECT TARGET';
    return 'STEP 3 / PREVIEW';
  },

  _buildActionPanelContent() {
    const view = App.localView;
    const me = view.players.find((p) => p.peerId === App.myPeerId);

    if (!this.selection.mineTileId) {
      // STEP 1: ガイド + 代替アクション (Solo Cut / Reveal Reds) も提示
      const altButtons = this._buildAlternativeActionButtons(me);
      return `
        <div class="action-step">
          <div class="step-label">SENDER (YOU)</div>
          <div class="step-content">手札から自分のタイル 1 枚を選択してください</div>
          <div class="step-note">青または黄を選べます (赤は不可)</div>
        </div>
        <div class="arrow-mid">⟶</div>
        <div class="action-step">
          <div class="step-label">TARGET</div>
          <div class="step-content" style="color:var(--muted);">他人のタイルは STEP 1 完了後に選択可</div>
          ${altButtons ? `<div class="step-note" style="margin-top:8px;">─── または以下の代替アクション ───</div>${altButtons}` : ''}
        </div>
        <div class="panel-buttons">
          <button class="btn confirm" id="btn-action-confirm" disabled>OK / 確定</button>
          <button class="btn cancel" id="btn-action-cancel">キャンセル</button>
        </div>
      `;
    }

    const myTile = this._findTileInView(me, this.selection.mineTileId);
    const myDesc = myTile ? this._tileLabel(myTile) : '?';
    const myPos = myTile ? myTile.position + 1 : '?';

    if (!this.selection.targetTileId) {
      return `
        <div class="action-step">
          <div class="step-label">SENDER (YOU)</div>
          <div class="step-content">
            <span class="num-badge">[${myPos}]</span> ${myDesc}
          </div>
          <div class="step-note">他のプレイヤーには非公開</div>
        </div>
        <div class="arrow-mid">⟶</div>
        <div class="action-step">
          <div class="step-label">TARGET</div>
          <div class="step-content" style="color:var(--muted);">他人のタイルを選択してください</div>
        </div>
        <div class="panel-buttons">
          <button class="btn confirm" id="btn-action-confirm" disabled>OK / 確定</button>
          <button class="btn cancel" id="btn-action-cancel">キャンセル</button>
        </div>
      `;
    }

    // STEP 3: プレビュー
    const targetPlayer = view.players.find((p) => p.peerId === this.selection.targetPlayerPeerId);
    const targetTile = targetPlayer ? this._findTileInView(targetPlayer, this.selection.targetTileId) : null;
    const targetPos = targetTile ? targetTile.position + 1 : '?';

    // 宣言値: ユーザー上書き > mineTile.value
    let declareValue;
    if (this.selection.declaredValue !== null && this.selection.declaredValue !== undefined) {
      declareValue = this.selection.declaredValue;
    } else if (myTile && myTile.color === 'yellow') {
      declareValue = 'yellow';
    } else if (myTile && myTile.color === 'blue') {
      declareValue = myTile.value;
    } else {
      declareValue = '?';
    }
    const declareLabel = declareValue === 'yellow' ? '黄' : String(declareValue);

    // 宣言値オーバーライド (ドロップダウン)
    const blueValues = view.blueValuesUsed || [];
    const optionsHtml = blueValues.map((v) => `<option value="${v}" ${declareValue === v ? 'selected' : ''}>${v}</option>`).join('');

    return `
      <div class="action-step">
        <div class="step-label">SENDER (YOU)</div>
        <div class="step-content">
          <span class="num-badge">[${myPos}]</span> ${myDesc}
        </div>
        <div class="step-note">他のプレイヤーには非公開 🔒</div>
      </div>
      <div class="arrow-mid">⟶</div>
      <div class="action-step">
        <div class="step-label">TARGET</div>
        <div class="step-content">
          <span style="color:var(--text);">${escapeHtml(targetPlayer ? targetPlayer.name : '?')}</span> /
          <span class="num-badge" style="color:var(--warn); border-color:var(--warn);">[${targetPos}]</span>
        </div>
        <div class="declare-row" id="declare-row">
          <span class="label">DECLARE</span>
          <span class="value" id="declare-display">${declareLabel}</span>
          <button class="btn advanced" id="btn-action-advanced">▼ 値変更</button>
          <select id="declare-select" style="display:none;">
            ${optionsHtml}
          </select>
        </div>
      </div>
      <div class="panel-buttons">
        <button class="btn confirm" id="btn-action-confirm">OK / 確定</button>
        <button class="btn cancel" id="btn-action-cancel">キャンセル</button>
      </div>
    `;
  },

  _toggleDeclareEditor(panel) {
    const select = panel.querySelector('#declare-select');
    const display = panel.querySelector('#declare-display');
    const advBtn = panel.querySelector('#btn-action-advanced');
    if (!select) return;
    if (select.style.display === 'none') {
      select.style.display = '';
      display.style.display = 'none';
      advBtn.style.display = 'none';
    } else {
      select.style.display = 'none';
      display.style.display = '';
      advBtn.style.display = '';
    }
  },

  /* ════════════════════════════════════════════════
     ログ
     ════════════════════════════════════════════════ */

  _renderLog() {
    const list = $('log-list');
    const meta = $('log-meta');
    if (!list || !App.localView) return;
    const logs = App.localView.logs || [];
    list.innerHTML = logs
      .map((entry) => `
        <div class="log-entry ${entry.kind || 'system'}">
          <span class="ts">${escapeHtml(entry.ts || '')}</span>${entry.text || ''}
        </div>
      `)
      .join('');
    if (meta) meta.textContent = `${logs.length} events`;
    // 最下部にスクロール
    list.scrollTop = list.scrollHeight;
  },

  /* ════════════════════════════════════════════════
     タイル選択ハンドラ
     ════════════════════════════════════════════════ */

  _onTileClick(e) {
    const el = e.currentTarget;
    const tileId = el.dataset.tileId;
    const ownerId = el.dataset.ownerId;
    const view = App.localView;

    if (view.finished) return;

    const isMine = ownerId === App.myPeerId;

    // 初期ヒント中: 自分の青を選んだら即送信
    if (view.phase === 'initial_hints') {
      const hinter = view.players[view.currentHintIdx];
      if (!hinter || hinter.peerId !== App.myPeerId) return;
      if (!isMine) return;
      App.sendAction({ type: 'INITIAL_HINT', tileId });
      return;
    }

    if (view.phase !== 'playing') return;

    // ─── 装備 / キャラ能力使用モード中のタイル選択 ───
    if (this.usage.active) {
      const u = this.usage;
      if (u.kind === 'detector' || u.kind === 'character_dd' || u.kind === 'walkie') {
        const idx = u.selectedTiles.findIndex((s) => s.tileId === tileId);
        if (idx >= 0) {
          u.selectedTiles.splice(idx, 1);
        } else {
          const tilePos = parseInt(el.dataset.position || '0', 10);
          u.selectedTiles.push({ ownerPeerId: ownerId, tileId, position: tilePos });
        }
        // render() で _renderStands → _renderActionArea の順で再描画するので
        // 使用パネルが my-area の innerHTML 上書きで消える事故を防げる
        this.render();
      }
      return;
    }

    const currentPlayer = view.players[view.currentPlayerIdx];
    if (!currentPlayer || currentPlayer.peerId !== App.myPeerId) return;

    if (isMine) {
      // Solo Cut 適用判定: タイルの値が「自分が残り全部持ってる値」なら直接 Solo Cut
      const me = view.players.find((p) => p.peerId === App.myPeerId);
      const tileObj = me?.stands.flatMap((s) => s.hand).find((t) => t.id === tileId);
      const elig = this._getMySoloCutEligibility();
      if (tileObj && elig) {
        if (tileObj.color === 'blue' && elig.blueValues.has(tileObj.value)) {
          App.sendAction({ type: 'ACTION_SOLO_CUT', kind: 'blue', value: tileObj.value });
          this._resetSelection();
          return;
        }
        if (tileObj.color === 'yellow' && elig.yellow) {
          App.sendAction({ type: 'ACTION_SOLO_CUT', kind: 'yellow' });
          this._resetSelection();
          return;
        }
      }

      // STEP 1 (or 選び直し): 自分のタイルを設定
      if (this.selection.mineTileId === tileId) {
        // 同じタイルを再クリック → 解除
        this.selection.mineTileId = null;
      } else {
        this.selection.mineTileId = tileId;
      }
      // 他人選択もリセット (整合性)
      this.selection.targetPlayerPeerId = null;
      this.selection.targetTileId = null;
      this.selection.declaredValue = null;
    } else {
      // STEP 2: 他人のタイル
      if (!this.selection.mineTileId) return;
      if (this.selection.targetTileId === tileId && this.selection.targetPlayerPeerId === ownerId) {
        // 同じタイル再クリックで解除
        this.selection.targetPlayerPeerId = null;
        this.selection.targetTileId = null;
        this.selection.declaredValue = null;
      } else {
        this.selection.targetPlayerPeerId = ownerId;
        this.selection.targetTileId = tileId;
        // declareValue は STEP 3 描画時に mineTile から自動算出されるので null のままでも可
        this.selection.declaredValue = null;
      }
    }

    this.render();
  },

  /* ════════════════════════════════════════════════
     アクション送信
     ════════════════════════════════════════════════ */

  _submitDualCut() {
    const sel = this.selection;
    if (!sel.mineTileId || !sel.targetTileId) return;

    const view = App.localView;
    const me = view.players.find((p) => p.peerId === App.myPeerId);
    const myTile = me ? this._findTileInView(me, sel.mineTileId) : null;
    if (!myTile) return;

    let declaredValue = sel.declaredValue;
    if (declaredValue === null || declaredValue === undefined) {
      declaredValue = myTile.color === 'yellow' ? 'yellow' : myTile.value;
    }

    App.sendAction({
      type: 'ACTION_DUAL_CUT',
      myTileId: sel.mineTileId,
      targetPlayerPeerId: sel.targetPlayerPeerId,
      targetTileId: sel.targetTileId,
      declaredValue,
    });

    this._resetSelection();
  },

  _cancelSelection() {
    this._resetSelection();
    this.render();
  },

  _resetSelection() {
    this.selection = {
      mineTileId: null,
      targetPlayerPeerId: null,
      targetTileId: null,
      declaredValue: null,
    };
  },

  /* ════════════════════════════════════════════════
     装備 / キャラ能力使用モード
     ════════════════════════════════════════════════ */

  _startEquipmentUse(equipmentId) {
    const view = App.localView;
    const eq = (view.equipmentList || []).find((e) => e.id === equipmentId);
    if (!eq) return;
    this._resetUsage();

    // 装備種別ごとにモード設定
    let kind = 'simple';
    let expectedTiles = 0;
    let needsValue = false;
    let needsTarget = false;
    let label = eq.nameJa || eq.name;
    switch (equipmentId) {
      case 'standard_detector':
        kind = 'detector'; expectedTiles = 2; needsValue = true; break;
      case 'triple_detector':
        kind = 'detector'; expectedTiles = 3; needsValue = true; break;
      case 'super_detector':
        kind = 'detector'; expectedTiles = 4; needsValue = true; break;
      case 'walkie_talkies':
        kind = 'walkie'; expectedTiles = 2; break;
      case 'general_radar':
        kind = 'radar'; needsValue = true; needsTarget = true; break;
      case 'x_or_y_ray':
      case 'grapple':
      default:
        kind = 'simple'; break;
    }

    this.usage = {
      active: true,
      kind,
      equipmentId,
      characterId: null,
      label,
      expectedTiles,
      sameOwner: kind === 'detector',
      selectedTiles: [],
      targetPlayerPeerId: null,
      declaredValue: null,
      needsValue,
      needsTargetPlayer: needsTarget,
    };
    this._renderStands();
    this._renderActionArea();
  },

  _startCharacterUse(characterId) {
    if (characterId !== 'double_detector') {
      // スタブキャラ: 確認なしですぐ消費
      if (confirm(`このキャラ能力 (${characterId}) は [要確認] スタブ実装で効果不明です。消費しますか?`)) {
        App.sendAction({ type: 'USE_CHARACTER_ABILITY', characterId });
      }
      return;
    }
    // Double Detector: detector と同じく 2 枚 + 値
    this._resetUsage();
    this.usage = {
      active: true,
      kind: 'character_dd',
      equipmentId: null,
      characterId,
      label: 'DOUBLE DETECTOR',
      expectedTiles: 2,
      sameOwner: true,
      selectedTiles: [],
      targetPlayerPeerId: null,
      declaredValue: null,
      needsValue: true,
      needsTargetPlayer: false,
    };
    this._renderStands();
    this._renderActionArea();
  },

  _resetUsage() {
    this.usage = {
      active: false,
      kind: null,
      equipmentId: null,
      characterId: null,
      label: '',
      expectedTiles: 0,
      sameOwner: true,
      selectedTiles: [],
      targetPlayerPeerId: null,
      declaredValue: null,
      needsValue: true,
      needsTargetPlayer: false,
    };
  },

  _cancelUsage() {
    this._resetUsage();
    this._renderStands();
    this._renderActionArea();
  },

  _appendUsagePanel(myArea) {
    const u = this.usage;
    const view = App.localView;
    const blueValues = view.blueValuesUsed || [];
    const declarePanel = u.needsValue
      ? `
        <div class="declare-row">
          <span class="label">DECLARE</span>
          <select id="usage-declare-select">
            <option value="">--</option>
            ${blueValues.map((v) => `<option value="${v}" ${u.declaredValue === v ? 'selected' : ''}>${v}</option>`).join('')}
          </select>
        </div>
      `
      : '';

    let stepDesc = '';
    if (u.kind === 'detector') {
      stepDesc = `<strong>${u.label}</strong>: 1 人のプレイヤーから ${u.expectedTiles} 枚を選び、1 値を宣言 (黄不可)`;
    } else if (u.kind === 'walkie') {
      stepDesc = `<strong>WALKIE-TALKIES</strong>: 任意の 2 タイルを選んで交換 (誰のどれでも、未切断のみ)`;
    } else if (u.kind === 'radar') {
      stepDesc = `<strong>GENERAL RADAR</strong>: 対象プレイヤーをクリック + 値を宣言 → 所持確認 (Y/N)`;
    } else if (u.kind === 'character_dd') {
      stepDesc = `<strong>DOUBLE DETECTOR</strong>: 1 人のプレイヤーから 2 枚を選び、1 値を宣言 (黄不可)。1 ミッション 1 回。`;
    } else {
      stepDesc = `<strong>${u.label}</strong>: クリックで使用 (効果なし or 簡略実装)`;
    }

    const selectionInfo = u.kind !== 'simple' && u.kind !== 'radar'
      ? `<div style="font-size:11px; color:var(--text-dim);">選択中: ${u.selectedTiles.length} / ${u.expectedTiles} 枚</div>`
      : (u.kind === 'radar'
          ? `<div style="font-size:11px; color:var(--text-dim);">対象: ${u.targetPlayerPeerId ? escapeHtml(view.players.find((p) => p.peerId === u.targetPlayerPeerId)?.name || '?') : '未選択 (相手スタンドをクリック)'}</div>`
          : '');

    // 確定可否
    let canSubmit = true;
    if (u.kind === 'detector' || u.kind === 'character_dd') {
      canSubmit = u.selectedTiles.length === u.expectedTiles && u.declaredValue !== null;
    } else if (u.kind === 'walkie') {
      canSubmit = u.selectedTiles.length === 2;
    } else if (u.kind === 'radar') {
      canSubmit = !!u.targetPlayerPeerId && u.declaredValue !== null;
    }

    const panel = document.createElement('div');
    panel.className = 'action-panel usage-panel';
    panel.dataset.stepLabel = `EQUIPMENT // ${u.label}`;
    panel.innerHTML = `
      <div class="action-step">
        <div class="step-label">USAGE</div>
        <div class="step-content">${stepDesc}</div>
        ${selectionInfo}
        ${declarePanel}
      </div>
      <div class="panel-buttons">
        <button class="btn confirm" id="btn-usage-confirm" ${canSubmit ? '' : 'disabled'}>USE / 確定</button>
        <button class="btn cancel" id="btn-usage-cancel">キャンセル</button>
      </div>
    `;
    myArea.appendChild(panel);

    // 値選択
    const sel = panel.querySelector('#usage-declare-select');
    if (sel) {
      sel.addEventListener('change', (e) => {
        this.usage.declaredValue = e.target.value === '' ? null : Number(e.target.value);
        this._renderActionArea();
      });
    }
    panel.querySelector('#btn-usage-cancel').addEventListener('click', () => this._cancelUsage());
    panel.querySelector('#btn-usage-confirm').addEventListener('click', () => this._submitUsage());
  },

  _submitUsage() {
    const u = this.usage;
    if (u.kind === 'detector') {
      App.sendAction({
        type: 'USE_EQUIPMENT',
        equipmentId: u.equipmentId,
        targetPlayerPeerId: u.selectedTiles[0].ownerPeerId,
        tileIds: u.selectedTiles.map((s) => s.tileId),
        declaredValue: u.declaredValue,
      });
    } else if (u.kind === 'character_dd') {
      App.sendAction({
        type: 'USE_CHARACTER_ABILITY',
        characterId: u.characterId,
        targetPlayerPeerId: u.selectedTiles[0].ownerPeerId,
        tileIds: u.selectedTiles.map((s) => s.tileId),
        declaredValue: u.declaredValue,
      });
    } else if (u.kind === 'walkie') {
      App.sendAction({
        type: 'USE_EQUIPMENT',
        equipmentId: u.equipmentId,
        swapPair: u.selectedTiles.map((s) => ({ ownerPeerId: s.ownerPeerId, tileId: s.tileId })),
      });
    } else if (u.kind === 'radar') {
      App.sendAction({
        type: 'USE_EQUIPMENT',
        equipmentId: u.equipmentId,
        targetPlayerPeerId: u.targetPlayerPeerId,
        askedValue: u.declaredValue,
      });
    } else {
      // simple (Grapple, X/Y Ray, スタブ): 確認だけして送信
      App.sendAction({
        type: 'USE_EQUIPMENT',
        equipmentId: u.equipmentId,
      });
    }
    this._resetUsage();
    // 使用パネルを消すための再描画 (sendAction 内で render は走るが、その時点では
    // usage.active がまだ true なのでパネルが残る。reset 後に明示的に再描画)
    if (App.localView) this.render();
  },

  /* ════════════════════════════════════════════════
     キーボードショートカット
     ════════════════════════════════════════════════ */

  _onKeydown(e) {
    if (!App.localView) return;
    if (e.key === 'Escape') {
      Game._resetSelection();
      Game.render();
    } else if (e.key === 'Enter') {
      // Dual Cut の STEP 3 で OK と同じ
      if (Game.selection.mineTileId && Game.selection.targetTileId) {
        Game._submitDualCut();
      }
    }
  },

  /* ════════════════════════════════════════════════
     結果モーダル
     ════════════════════════════════════════════════ */

  _showResultModal(result, message) {
    const modal = $('result-modal');
    const card = $('result-modal-card');
    const title = $('result-modal-title');
    const text = $('result-modal-text');
    const btn = $('btn-back-lobby');
    if (!modal) return;

    card.classList.remove('win', 'lose');
    card.classList.add(result === 'win' ? 'win' : 'lose');
    title.textContent = result === 'win' ? 'MISSION ACCOMPLISHED' : 'BOOM.';
    text.textContent =
      message + (result === 'win' ? ' / チームの推理が冴えわたりました。' : ' / 次回は慎重に。');
    modal.classList.add('active');

    btn.onclick = () => {
      modal.classList.remove('active');
      App.returnToLobby();
    };
  },

  /* ════════════════════════════════════════════════
     ヘルパ
     ════════════════════════════════════════════════ */

  _findTileInView(player, tileId) {
    for (const stand of player.stands) {
      const t = stand.hand.find((tt) => tt.id === tileId);
      if (t) return t;
    }
    return null;
  },

  _tileLabel(t) {
    if (t.color === 'blue') return `<span style="color:var(--blue);">青 ${t.value}</span>`;
    if (t.color === 'red') return `<span style="color:var(--warn);">赤</span>`;
    if (t.color === 'yellow') return `<span style="color:var(--yellow);">黄</span>`;
    return '?';
  },

  _missionMinValue() {
    const m = this.mission;
    if (!m) return 1;
    const blueValues = m.tiles?.blue || [];
    return blueValues.length > 0 ? Math.min(...blueValues) : 1;
  },

  _missionMaxValue() {
    const m = this.mission;
    if (!m) return 12;
    const blueValues = m.tiles?.blue || [];
    return blueValues.length > 0 ? Math.max(...blueValues) : 12;
  },
};
