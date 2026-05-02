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

  /** 結果モーダルが既に表示中か */
  resultShown: false,

  /* ════════════════════════════════════════════════
     公開 API
     ════════════════════════════════════════════════ */

  /** GAME_START 受信時の初期表示 */
  show(mission) {
    this.mission = mission;
    this._resetSelection();
    this.resultShown = false;
    this._renderShell();
    this.render();
  },

  /** STATE_UPDATE 受信時の再描画 */
  render() {
    if (!App.localView) return;
    this._renderEquipmentBar();
    this._renderConsole();
    this._renderStands();
    this._renderActionArea();
    this._renderLog();
  },

  /** GAME_RESULT 受信時 */
  showResult(result, message) {
    if (this.resultShown) return;
    this.resultShown = true;
    this.render(); // 最終状態を反映
    this._showResultModal(result, message);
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
    // [要確認] Phase 3 で装備カード実装
    bar.innerHTML = `
      <span class="label">EQUIPMENT</span>
      <span class="empty-hint">[要確認] 装備 UI は Phase 3 で実装予定</span>
    `;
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
    // [要確認] キャラクター能力は Phase 3 で表示
    if (isCurrentTurn) tags.push(`<span class="tag turn-now">YOUR TURN</span>`);
    if (isCurrentHinter && view.phase === 'initial_hints') {
      tags.push(`<span class="tag turn-now">HINT NOW</span>`);
    }
    tags.push(`<span class="tag">${remaining}/${total}</span>`);

    const avatarChar = (player.name || '?').charAt(0);

    // タイル列構築 (1 スタンド or 2 スタンド)
    const tilesContent = this._renderStandTiles(player, isMine);

    return `
      <div class="stand ${isMine ? 'is-me' : ''} ${isCurrentTurn || isCurrentHinter ? 'is-current-turn' : ''}">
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
      // 自分: 左 = min, 右 = max (左→右昇順)
      return `
        <div class="tiles-wrap">
          <div class="range-end"><span class="num">${minVal}</span><span class="arrow">→</span></div>
          <div class="tiles" data-stand-id="${stand.id}">${tilesHtml}</div>
          <div class="range-end"><span class="arrow">←</span><span class="num">${maxVal}</span></div>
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
    const isHidden = t.color === 'unknown' || t.state === 'hidden';
    const isRevealed = t.state === 'revealed';

    // 表示ラベルとクラス
    let label = '';
    let colorClass = '';
    if (isCut) {
      // cut の場合は色情報を持つ (公開後に切断)
      if (t.color === 'blue') { label = String(t.value); colorClass = 'blue'; }
      else if (t.color === 'red') { label = 'R'; colorClass = 'red'; }
      else if (t.color === 'yellow') { label = 'Y'; colorClass = 'yellow'; }
      else { label = '?'; colorClass = 'hidden'; }
    } else if (isHidden) {
      colorClass = 'hidden';
    } else if (t.color === 'blue') {
      label = String(t.value); colorClass = 'blue';
    } else if (t.color === 'red') {
      label = 'R'; colorClass = 'red';
    } else if (t.color === 'yellow') {
      label = 'Y'; colorClass = 'yellow';
    }

    // 選択可能性判定
    const selectable = this._isTileSelectable(t, owner, isMine);

    // 選択中ハイライト
    let stateClass = '';
    if (this.selection.mineTileId === t.id) stateClass = 'selected';
    else if (this.selection.targetTileId === t.id && this.selection.targetPlayerPeerId === owner.peerId) stateClass = 'targeted';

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
      // 初期ヒント中: 自分の手番で、自分の青タイルのみ選択可
      const hinter = view.players[view.currentHintIdx];
      if (!hinter || hinter.peerId !== App.myPeerId) return false;
      if (!isMine) return false;
      if (tile.color !== 'blue') return false;
      if (tile.state !== 'hidden') return false;
      return true;
    }

    if (view.phase === 'playing') {
      const currentPlayer = view.players[view.currentPlayerIdx];
      if (!currentPlayer || currentPlayer.peerId !== App.myPeerId) return false;

      if (isMine) {
        // 自分のタイル: STEP 1 (青または黄)
        // [要確認] Phase 2 では Mission 1 で青のみなので赤は来ない
        if (tile.color === 'red') return false;
        if (tile.state !== 'hidden') return false;
        return true;
      } else {
        // 他人のタイル: STEP 2、ただし STEP 1 が選択済みである必要
        if (!this.selection.mineTileId) return false;
        return true; // hidden / revealed どちらも選択可 (公式は revealed の指定も可能)
      }
    }

    return false;
  },

  /* ════════════════════════════════════════════════
     アクションエリア (初期ヒント案内 or Dual Cut パネル)
     ════════════════════════════════════════════════ */

  _renderActionArea() {
    const myArea = $('my-area');
    if (!myArea || !App.localView) return;
    const view = App.localView;

    // 既存のアクションエリア要素 (.hint-panel / .action-panel) を撤去
    myArea.querySelectorAll('.hint-panel, .action-panel').forEach((el) => el.remove());

    if (view.finished) return;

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
    }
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
      // STEP 1: ガイド表示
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
    const currentPlayer = view.players[view.currentPlayerIdx];
    if (!currentPlayer || currentPlayer.peerId !== App.myPeerId) return;

    if (isMine) {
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
