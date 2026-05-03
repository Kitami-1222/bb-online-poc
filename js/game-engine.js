'use strict';

/* ════════════════════════════════════════════════════════
   ゲームエンジン (ホスト側で動く審判)
   ──────────────────────────────────────────────────────
   - SPEC §6.1 開始 9 ステップ
   - SPEC §6.2.1 Dual Cut の判定
   - SPEC §5.2  filterStateForViewer (情報非対称の実現)
   Phase 2 のスコープ: Dual Cut のみ。
     Solo Cut / Reveal Reds / 装備 / キャラ能力は Phase 3 で実装。
   ════════════════════════════════════════════════════════ */

const Engine = {
  /** ホスト側の完全ゲーム状態 (クライアントには filter 後を送る) */
  state: null,
  /** 現在ロード中のミッションデータ */
  mission: null,

  /* ════════════════════════════════════════════════
     開始処理 (SPEC §6.1 9 ステップ)
     ════════════════════════════════════════════════ */

  async start(missionId, lobbyPlayers, captainPeerId = null) {
    // ─── Step 1: ミッションロード ───
    const mission = await MissionLoader.getMission(missionId);
    if (!mission) {
      console.error('[Engine] mission not found:', missionId);
      return false;
    }
    if (mission._validationErrors && mission._validationErrors.length > 0) {
      console.warn('[Engine] mission has validation errors but proceeding:', mission._validationErrors);
    }
    this.mission = mission;

    // キャラクター・装備データもロード (キャッシュ済みなら即返る)
    const allCharacters = await MissionLoader.loadCharacters();
    const allEquipment = await MissionLoader.loadEquipment();

    const playerCount = lobbyPlayers.length;
    if (playerCount < 2 || playerCount > 5) {
      console.error('[Engine] invalid player count:', playerCount);
      return false;
    }

    // 2 人不可ミッション (Mission 34, 65) のチェック
    const minPlayers = mission.specialRules?.minimumPlayers || 2;
    if (playerCount < minPlayers) {
      console.error('[Engine] player count below minimum:', playerCount, '<', minPlayers);
      return false;
    }

    // ─── Step 2: 隊長決定 + キャラクター割り当て (ランダム配分) ───
    const captainIdx = captainPeerId
      ? lobbyPlayers.findIndex((p) => p.peerId === captainPeerId)
      : 0;
    const safeCaptainIdx = captainIdx >= 0 ? captainIdx : 0;

    // ─── Step 4: スタンド配分 ───
    // [ハウスルール] 公式は 2 人/3 人で隊長等が 2 スタンド持ちだが、
    // 全員 1 スタンドに統一 (見やすさ重視。Phase 3 で装備カードが
    // スタンド単位で効くものが出たら再考)
    const FORCE_SINGLE_STAND = true;
    const standCountsRaw = mission.standCounts[playerCount] || mission.standCounts[String(playerCount)];
    if (!standCountsRaw) {
      console.error('[Engine] standCounts missing for playerCount:', playerCount);
      return false;
    }
    const standCounts = FORCE_SINGLE_STAND ? { captain: 1, other: 1 } : standCountsRaw;

    // プレイヤー構築 (隊長を seat 0 に並べ替え)
    const orderedPlayers = this._reorderForCaptain(lobbyPlayers, safeCaptainIdx);

    // キャラクターをランダム配分: 隊長 = Captain 固定、他は残り 4 種から N-1 名分シャッフル
    const skipCharacters = mission.specialRules?.skipCharacterSelect === true;
    let characterAssignments = orderedPlayers.map(() => null);
    if (!skipCharacters && allCharacters.length > 0) {
      const captainChar = allCharacters.find((c) => c.isCaptainCard);
      const otherChars = allCharacters.filter((c) => !c.isCaptainCard);
      const shuffled = this._sampleN(otherChars, otherChars.length); // シャッフル
      characterAssignments[0] = captainChar ? captainChar.id : null;
      for (let i = 1; i < orderedPlayers.length && i - 1 < shuffled.length; i++) {
        characterAssignments[i] = shuffled[i - 1].id;
      }
    }

    const players = orderedPlayers.map((p, seat) => {
      const isCaptain = seat === 0;
      const standCount = isCaptain ? standCounts.captain : standCounts.other;
      return {
        peerId: p.peerId,
        clientId: p.clientId,
        name: p.name,
        seat,
        isCaptain,
        characterId: characterAssignments[seat],
        standCount,
        stands: this._buildEmptyStands(p.peerId, standCount),
        connectionState: 'online',
        hasGivenInitialHint: false,
        characterUsed: false, // 1 ミッション 1 回のキャラ能力消費フラグ
      };
    });

    // ─── Step 5: タイル準備 ───
    const tilePool = this._buildTilePool(mission);

    // ─── Step 6: 配布 (Random モード) ───
    this._distributeRandom(players, tilePool);

    // ─── Step 7: ソート (各スタンドごと、半端値考慮の昇順) ───
    for (const p of players) {
      for (const stand of p.stands) {
        this._sortStand(stand);
      }
    }

    // ─── Step 8: ボード状態セットアップ ───
    const dialMax =
      mission.dialMaxByPlayerCount[playerCount] || mission.dialMaxByPlayerCount[String(playerCount)];

    // 切断対象タイル数 (赤以外 = 青 + 黄)
    const totalCuttable = (mission.tiles.blue?.length || 0) + (mission.tiles.yellowCount || 0);

    // 確定トークン: ミッションで使う青の数字種別を抽出
    const blueValuesUsed = MissionLoader.blueValuesUsed(mission);
    const certifiedNumbers = {};
    for (const v of blueValuesUsed) certifiedNumbers[v] = false;

    // マーカー (skipMarkers なら空)
    const boardMarkers = mission.specialRules?.skipMarkers
      ? { red: [], yellow: [], questionMarkers: [] }
      : this._collectMarkers(players);

    // 装備スロット: skipEquipment でなければ playerCount 種をランダム抽選
    const skipEquipment = mission.specialRules?.skipEquipment === true;
    const fixedEquipmentIds = mission.specialRules?.fixedEquipmentIds;
    let equipmentSlots = [];
    let equipmentList = []; // クライアント送信用にデータ同梱
    if (!skipEquipment && allEquipment.length > 0) {
      let selected;
      if (Array.isArray(fixedEquipmentIds) && fixedEquipmentIds.length > 0) {
        selected = fixedEquipmentIds.map((id) => allEquipment.find((e) => e.id === id)).filter(Boolean);
      } else {
        selected = this._sampleN(allEquipment, Math.min(playerCount, allEquipment.length));
      }
      // unlockNumber 昇順でソート (UI で並びを安定化)
      selected.sort((a, b) => a.unlockNumber - b.unlockNumber);
      equipmentSlots = selected.map((eq) => ({
        equipmentId: eq.id,
        unlockNumber: eq.unlockNumber,
        unlocked: false,
        used: false,
      }));
      equipmentList = selected;
    }

    // ─── Step 9: 初期ヒントフェーズへ移行 ───
    this.state = {
      phase: 'initial_hints',
      missionId,
      startedAt: Date.now(),

      playerCount,
      players,
      currentPlayerIdx: 0,
      captainPeerId: players[0].peerId,
      lastActedPlayerIdx: null,

      dial: 0,
      dialMax,

      // 情報トークン (公式: 26 個 = 青 24 + 黄 2)
      infoTokensAvailable: 24,
      yellowInfoTokensAvailable: 2,

      certifiedNumbers,

      cutTilesCount: 0,
      totalCuttableCount: totalCuttable,

      equipmentSlots,
      equipmentList,        // クライアントが装備の name/desc を引くため
      characters: skipCharacters ? [] : allCharacters, // 同上、キャラ表示用

      boardMarkers,

      missionState: {},

      finished: false,
      result: null,
      resultMessage: null,

      // フェーズ 2 の追加情報
      blueValuesUsed,
      initialHintOrder: players.map((p) => p.peerId),
      currentHintIdx: 0,

      logs: [],
    };

    this._addLog('system', `ミッション ${missionId}「${mission.title}」開始`);
    this._addLog('system', `隊長: ${players[0].name}`);
    if (!skipCharacters) {
      for (const p of players) {
        if (p.characterId) {
          const c = allCharacters.find((x) => x.id === p.characterId);
          this._addLog('info', `${p.name}: キャラ「${c ? c.name : p.characterId}」`);
        }
      }
    }
    if (equipmentList.length > 0) {
      this._addLog('info', `装備: ${equipmentList.map((e) => `[${e.unlockNumber}] ${e.name}`).join(' / ')}`);
    }
    this._addLog('system', `初期ヒント: 隊長から順に手札の青 1 枚を指定してください`);

    // GAME_START を全員に配信
    this._broadcastGameStart();
    return true;
  },

  /* ════════════════════════════════════════════════
     ホスト側のメッセージディスパッチ
     ════════════════════════════════════════════════ */

  handleClientMessage(msg, senderPeerId) {
    if (!this.state) {
      console.warn('[Engine] no game state, ignoring:', msg.type);
      return;
    }
    if (this.state.finished) {
      console.warn('[Engine] game finished, ignoring:', msg.type);
      return;
    }

    switch (msg.type) {
      case 'INITIAL_HINT':
        this._handleInitialHint(senderPeerId, msg.tileId);
        break;
      case 'ACTION_DUAL_CUT':
        this._handleDualCut(senderPeerId, msg);
        break;
      case 'ACTION_SOLO_CUT':
        this._handleSoloCut(senderPeerId, msg);
        break;
      case 'ACTION_REVEAL_REDS':
        this._handleRevealReds(senderPeerId);
        break;
      default:
        console.warn('[Engine] unknown message:', msg.type);
    }
  },

  /* ─── 初期ヒント処理 (SPEC §6.1 Step 9) ─── */

  _handleInitialHint(senderPeerId, tileId) {
    if (this.state.phase !== 'initial_hints') {
      console.warn('[Engine] not in initial_hints phase');
      return;
    }

    const expectedPeerId = this.state.initialHintOrder[this.state.currentHintIdx];
    if (senderPeerId !== expectedPeerId) {
      console.warn('[Engine] not your turn for hint:', senderPeerId, 'expected:', expectedPeerId);
      return;
    }

    const player = this._findPlayer(senderPeerId);
    if (!player) return;

    const tile = this._findTileInPlayer(player, tileId);
    if (!tile) {
      console.warn('[Engine] tile not found in player hand:', tileId);
      return;
    }

    // 公式ルール: 黄色は初期ヒント不可
    if (tile.color !== 'blue') {
      console.warn('[Engine] initial hint must be blue tile, got:', tile.color);
      return;
    }

    if (player.hasGivenInitialHint) {
      console.warn('[Engine] player already gave initial hint');
      return;
    }

    if (this.state.infoTokensAvailable <= 0) {
      console.warn('[Engine] no info tokens left for initial hint');
      return;
    }

    // タイル公開 + 情報トークン配置
    tile.state = 'revealed';
    tile.infoToken = { color: 'blue', value: tile.value };
    this.state.infoTokensAvailable -= 1;
    player.hasGivenInitialHint = true;

    this._addLog('info', `${player.name} が初期ヒントで [青${tile.value}] を公開`);

    // 次のヒント順 or playing フェーズへ
    this.state.currentHintIdx += 1;
    if (this.state.currentHintIdx >= this.state.initialHintOrder.length) {
      this.state.phase = 'playing';
      this.state.currentPlayerIdx = 0; // 隊長から手番開始
      this._addLog('system', `初期ヒント完了。${this.state.players[0].name} の手番です`);
    }

    this._broadcastState();
  },

  /* ─── Dual Cut 処理 (SPEC §6.2.1) ─── */

  _handleDualCut(senderPeerId, msg) {
    if (this.state.phase !== 'playing') {
      console.warn('[Engine] not in playing phase');
      return;
    }

    const currentPlayer = this.state.players[this.state.currentPlayerIdx];
    if (currentPlayer.peerId !== senderPeerId) {
      console.warn('[Engine] not your turn:', senderPeerId);
      return;
    }

    const { myTileId, targetPlayerPeerId, targetTileId, declaredValue } = msg;

    // SPEC §6.2.1 ホスト側のバリデーション
    const myTile = this._findTileInPlayer(currentPlayer, myTileId);
    if (!myTile || myTile.state === 'cut') {
      console.warn('[Engine] my tile invalid:', myTileId);
      return;
    }
    if (targetPlayerPeerId === senderPeerId) {
      console.warn('[Engine] cannot target self');
      return;
    }
    const targetPlayer = this._findPlayer(targetPlayerPeerId);
    if (!targetPlayer) {
      console.warn('[Engine] target player not found');
      return;
    }
    const targetTile = this._findTileInPlayer(targetPlayer, targetTileId);
    if (!targetTile || targetTile.state === 'cut') {
      console.warn('[Engine] target tile invalid:', targetTileId);
      return;
    }

    // declaredValue: 1〜12 または 'yellow'
    const isYellowDeclare = declaredValue === 'yellow';
    if (
      !isYellowDeclare &&
      (typeof declaredValue !== 'number' || declaredValue < 1 || declaredValue > 12)
    ) {
      console.warn('[Engine] invalid declared value:', declaredValue);
      return;
    }

    // 判定: declaredValue と targetTile の値の一致
    // ホスト側ロジックは「declaredValue と targetTile.value の一致のみ」で判定
    // (myTile.value は判定に使わない = 故意の誤コール許容、SPEC §6.2.1)
    const isHit = isYellowDeclare
      ? targetTile.color === 'yellow'
      : targetTile.color === 'blue' && targetTile.value === declaredValue;

    if (isHit) {
      // ─── 成功: 両方公開 → cut ───
      myTile.state = 'cut';
      targetTile.state = 'cut';
      this.state.cutTilesCount += 2;

      const myDesc = this._describeTile(myTile);
      const targetDesc = this._describeTile(targetTile);
      this._addLog(
        'ok',
        `📣 ${currentPlayer.name} → ${targetPlayer.name}[${targetTile.position + 1}番目] 「${this._formatDeclaredValue(declaredValue)}」と宣言 → ✓ 正解 (${myDesc} × ${targetDesc} 切断)`
      );

      // 確定トークン判定 + 装備解禁判定
      this._checkCertifiedAndUnlockForBluePair(myTile, targetTile);
    } else {
      // ─── 失敗 ───
      // 指定タイルが赤: Stabilizer (装備 9) が解禁済み + 未使用なら救済
      if (targetTile.color === 'red') {
        const stabilizer = this.state.equipmentSlots.find(
          (s) => s.equipmentId === 'stabilizer' && s.unlocked && !s.used
        );
        if (stabilizer) {
          // Stabilizer 発動: 情報トークンを置かず、装備消費、ダイヤルだけ進める
          stabilizer.used = true;
          this.state.dial += 1;
          this._addLog(
            'system',
            `🛡 ${currentPlayer.name} が ${targetPlayer.name}[${targetTile.position + 1}番目] を「${this._formatDeclaredValue(declaredValue)}」と宣言 → 赤だったが STABILIZER で救済 (情報トークン未配置 / DIAL +1)`
          );
          if (this.state.dial >= this.state.dialMax) {
            this._endGame('lose', 'ダイヤルがドクロに到達、爆発');
            this._broadcastState();
            return;
          }
          this.state.lastActedPlayerIdx = this.state.currentPlayerIdx;
          this._advanceTurn();
          this._broadcastState();
          return;
        }
        // Stabilizer なし: 通常通り即爆発
        targetTile.state = 'cut';
        this._addLog(
          'fail',
          `💥 ${currentPlayer.name} が ${targetPlayer.name}[${targetTile.position + 1}番目] を「${this._formatDeclaredValue(declaredValue)}」と宣言 → 赤コードを切断、爆発`
        );
        this._endGame('lose', '赤コード切断によりミッション失敗');
        this._broadcastState();
        return;
      }

      // 青 or 黄: ダイヤル+1 + 情報トークン配置
      this.state.dial += 1;

      const tokenColor = targetTile.color; // 'blue' or 'yellow'
      const tokenValue = targetTile.value;
      if (tokenColor === 'yellow') {
        if (this.state.yellowInfoTokensAvailable > 0) {
          this.state.yellowInfoTokensAvailable -= 1;
        } else {
          // SPEC §6.2.4 枯渇時: 切断済みタイルから再利用…は Phase 3 で。ここは警告のみ
          this._addLog('system', '⚠ 黄色情報トークン枯渇 (記憶で補ってください)');
        }
      } else {
        if (this.state.infoTokensAvailable > 0) {
          this.state.infoTokensAvailable -= 1;
        } else {
          this._addLog('system', '⚠ 情報トークン枯渇 (記憶で補ってください)');
        }
      }
      targetTile.state = 'revealed';
      targetTile.infoToken = { color: tokenColor, value: tokenValue };

      const targetActualDesc = this._describeTile(targetTile);
      this._addLog(
        'fail',
        `📣 ${currentPlayer.name} → ${targetPlayer.name}[${targetTile.position + 1}番目] 「${this._formatDeclaredValue(declaredValue)}」と宣言 → ✗ 不正解 (実は ${targetActualDesc}) / DIAL +1`
      );

      // ダイヤル MAX 到達?
      if (this.state.dial >= this.state.dialMax) {
        this._endGame('lose', 'ダイヤルがドクロに到達、爆発');
        this._broadcastState();
        return;
      }
    }

    // 勝利判定 (cuttable 全部切断)
    if (this.state.cutTilesCount >= this.state.totalCuttableCount) {
      this._endGame('win', '全コード切断完了、爆弾解除成功');
      this._broadcastState();
      return;
    }

    // ターン進行
    this.state.lastActedPlayerIdx = this.state.currentPlayerIdx;
    this._advanceTurn();
    this._broadcastState();
  },

  /* ─── Solo Cut 処理 (SPEC §6.2.2) ─── */
  /**
   * Solo Cut: ある値の「ゲームに残っている全タイル」を自分が持っている場合に
   * 単独で全切断するアクション。
   * 適用条件:
   *   - 青 N: my側の uncut(N) === 4 - cut(N)  (= 残り全部が私の手札)
   *   - 黄: my側の uncut(yellow) === 残り黄全部
   * UI から { type:'ACTION_SOLO_CUT', kind:'blue'|'yellow', value?:number } を送る。
   * value は青の場合のみ必須。
   */
  _handleSoloCut(senderPeerId, msg) {
    if (this.state.phase !== 'playing') {
      console.warn('[Engine] not in playing phase');
      return;
    }
    const currentPlayer = this.state.players[this.state.currentPlayerIdx];
    if (currentPlayer.peerId !== senderPeerId) {
      console.warn('[Engine] not your turn:', senderPeerId);
      return;
    }

    const kind = msg.kind === 'yellow' ? 'yellow' : 'blue';
    const value = msg.value;

    // 適用条件チェック
    if (kind === 'blue') {
      if (typeof value !== 'number' || value < 1 || value > 12) {
        console.warn('[Engine] solo cut blue requires valid value');
        return;
      }
      if (!this.mission.specialRules?.canSoloCutQuad && !this.mission.specialRules?.canSoloCutRemaining2) {
        console.warn('[Engine] solo cut not allowed in this mission');
        return;
      }
      const myUncut = this._myTilesOfBlueValue(currentPlayer, value).filter((t) => t.state !== 'cut');
      const totalCut = this._countCutBlueOfValue(value);
      const remaining = 4 - totalCut;
      if (myUncut.length === 0 || myUncut.length !== remaining) {
        console.warn('[Engine] solo cut blue condition not met:', { myUncut: myUncut.length, remaining });
        return;
      }
      // 4 本フル / 残り 2 本どちらかをチェック
      if (totalCut === 0 && !this.mission.specialRules?.canSoloCutQuad) {
        console.warn('[Engine] solo cut quad disabled');
        return;
      }
      if (totalCut === 2 && !this.mission.specialRules?.canSoloCutRemaining2) {
        console.warn('[Engine] solo cut remaining2 disabled');
        return;
      }
      // 切断
      for (const t of myUncut) t.state = 'cut';
      this.state.cutTilesCount += myUncut.length;
      this._addLog(
        'ok',
        `🔒 ${currentPlayer.name} Solo Cut: 青 ${value} × ${myUncut.length} 完了`
      );
      // 確定トークン判定
      if (this._countCutBlueOfValue(value) >= 4 && !this.state.certifiedNumbers[value]) {
        this.state.certifiedNumbers[value] = true;
        this._addLog('cert', `✅ 数字「${value}」が確定トークン化`);
      }
      // 装備解禁
      this._checkEquipmentUnlock(value);
    } else {
      // 黄
      if (!this.mission.specialRules?.canSoloCutQuad && !this.mission.specialRules?.canSoloCutRemaining2) {
        console.warn('[Engine] yellow solo cut not allowed');
        return;
      }
      const myUncutYellow = this._myYellowTiles(currentPlayer).filter((t) => t.state !== 'cut');
      const totalUncutYellow = this._allYellowTiles().filter((t) => t.state !== 'cut').length;
      if (myUncutYellow.length === 0 || myUncutYellow.length !== totalUncutYellow) {
        console.warn('[Engine] yellow solo cut condition not met');
        return;
      }
      for (const t of myUncutYellow) t.state = 'cut';
      this.state.cutTilesCount += myUncutYellow.length;
      this._addLog(
        'ok',
        `🔒 ${currentPlayer.name} Solo Cut: 黄 × ${myUncutYellow.length} 完了`
      );
    }

    // 勝利判定
    if (this.state.cutTilesCount >= this.state.totalCuttableCount) {
      this._endGame('win', '全コード切断完了、爆弾解除成功');
      this._broadcastState();
      return;
    }

    this.state.lastActedPlayerIdx = this.state.currentPlayerIdx;
    this._advanceTurn();
    this._broadcastState();
  },

  /* ─── Reveal Your Red Wires 処理 (SPEC §6.2.3) ─── */
  _handleRevealReds(senderPeerId) {
    if (this.state.phase !== 'playing') {
      console.warn('[Engine] not in playing phase');
      return;
    }
    if (!this.mission.specialRules?.canRevealReds) {
      console.warn('[Engine] reveal reds not allowed in this mission');
      return;
    }
    const currentPlayer = this.state.players[this.state.currentPlayerIdx];
    if (currentPlayer.peerId !== senderPeerId) {
      console.warn('[Engine] not your turn:', senderPeerId);
      return;
    }
    // 条件: 自分の uncut タイルが全て赤
    const myUncut = currentPlayer.stands.flatMap((s) => s.hand).filter((t) => t.state !== 'cut');
    if (myUncut.length === 0 || myUncut.some((t) => t.color !== 'red')) {
      console.warn('[Engine] reveal reds condition not met');
      return;
    }
    // 全赤を revealed に (cut ではない、爆発もしない)
    for (const t of myUncut) t.state = 'revealed';
    this._addLog(
      'ok',
      `🟥 ${currentPlayer.name} が残り赤 ${myUncut.length} 本を公開 (No More Wires)`
    );

    // 勝利判定 (赤は cuttable に含まれないので変化なしの想定だが念のため)
    if (this.state.cutTilesCount >= this.state.totalCuttableCount) {
      this._endGame('win', '全コード切断完了、爆弾解除成功');
      this._broadcastState();
      return;
    }

    this.state.lastActedPlayerIdx = this.state.currentPlayerIdx;
    this._advanceTurn();
    this._broadcastState();
  },

  /* ─── ターン進行 (No More Wires はスキップ) ─── */

  _advanceTurn() {
    const game = this.state;
    const n = game.players.length;
    let nextIdx = game.currentPlayerIdx;

    for (let i = 0; i < n; i++) {
      nextIdx = (nextIdx + 1) % n;
      const p = game.players[nextIdx];
      const remaining = p.stands.flatMap((s) => s.hand).filter((t) => t.state !== 'cut').length;
      if (remaining > 0) {
        game.currentPlayerIdx = nextIdx;
        return;
      }
    }
    // 全員手札なし → 通常は cutTilesCount で勝利済みのはず
    console.warn('[Engine] no one has tiles left but win condition not met');
  },

  /* ─── 勝敗終了 ─── */

  _endGame(result, message) {
    this.state.finished = true;
    this.state.phase = 'finished';
    this.state.result = result;
    this.state.resultMessage = message;
    this._addLog(
      'system',
      result === 'win' ? `🎉 勝利: ${message}` : `💀 敗北: ${message}`
    );
  },

  /* ════════════════════════════════════════════════
     状態フィルタ (SPEC §5.2)
     ════════════════════════════════════════════════ */

  filterStateForViewer(state, viewerPeerId) {
    const cloned = JSON.parse(JSON.stringify(state));
    cloned.players = cloned.players.map((p) => {
      const isMe = p.peerId === viewerPeerId;
      return {
        ...p,
        stands: p.stands.map((stand) => ({
          ...stand,
          hand: stand.hand.map((t) => this._filterTile(t, isMe)),
        })),
      };
    });
    cloned.viewerPeerId = viewerPeerId;
    return cloned;
  },

  _filterTile(t, isMine) {
    if (t.state === 'revealed' || t.state === 'cut') {
      // 公開済み・切断済みは全員に色も値も見える
      return { ...t };
    }
    if (isMine) {
      // 自分の hidden タイル: 色は見える、青の値も見える
      // 赤・黄の半端値は落とす (SPEC: ゲーム中は値を持たない)
      if (t.color === 'red' || t.color === 'yellow') {
        return { ...t, value: null };
      }
      return { ...t };
    }
    // 他人の hidden タイル: 完全マスク
    return {
      id: t.id,
      color: 'unknown',
      value: null,
      position: t.position,
      state: 'hidden',
      infoToken: null,
    };
  },

  /* ════════════════════════════════════════════════
     配信 (ホスト本人にもローカルで届ける)
     ════════════════════════════════════════════════ */

  _broadcastGameStart() {
    for (const p of this.state.players) {
      const filtered = this.filterStateForViewer(this.state, p.peerId);
      const payload = { type: 'GAME_START', state: filtered, mission: this.mission };
      if (p.peerId === App.myPeerId) {
        App._handleGameStartLocal(payload);
      } else {
        Net.send(p.peerId, payload);
      }
    }
  },

  _broadcastState() {
    for (const p of this.state.players) {
      const filtered = this.filterStateForViewer(this.state, p.peerId);
      const payload = this.state.finished
        ? {
            type: 'GAME_RESULT',
            state: filtered,
            result: this.state.result,
            message: this.state.resultMessage,
          }
        : { type: 'STATE_UPDATE', state: filtered };
      if (p.peerId === App.myPeerId) {
        // ホスト本人: 種別に応じたハンドラへ
        if (payload.type === 'GAME_RESULT') {
          App._handleGameResultLocal(payload);
        } else {
          App._handleStateUpdateLocal(payload);
        }
      } else {
        Net.send(p.peerId, payload);
      }
    }
  },

  /** ロビー戻し (Phase 2: シンプルに state クリアのみ) */
  reset() {
    this.state = null;
    this.mission = null;
  },

  /* ════════════════════════════════════════════════
     内部ヘルパ
     ════════════════════════════════════════════════ */

  _addLog(kind, text) {
    this.state.logs.push({
      kind,
      text,
      ts: new Date().toTimeString().slice(0, 8),
    });
  },

  _findPlayer(peerId) {
    return this.state.players.find((p) => p.peerId === peerId) || null;
  },

  _findTileInPlayer(player, tileId) {
    for (const stand of player.stands) {
      const t = stand.hand.find((t) => t.id === tileId);
      if (t) return t;
    }
    return null;
  },

  _describeTile(t) {
    if (t.color === 'blue') return `[青${t.value}]`;
    if (t.color === 'red') return '[赤]';
    if (t.color === 'yellow') return '[黄]';
    return '[?]';
  },

  _formatDeclaredValue(v) {
    return v === 'yellow' ? '黄' : String(v);
  },

  _countCutBlueOfValue(value) {
    let n = 0;
    for (const p of this.state.players) {
      for (const s of p.stands) {
        for (const t of s.hand) {
          if (t.color === 'blue' && t.value === value && t.state === 'cut') n++;
        }
      }
    }
    return n;
  },

  /** 確定トークン + 装備解禁の共通処理 (青ペア成功時に呼ぶ) */
  _checkCertifiedAndUnlockForBluePair(t1, t2) {
    if (
      t1.color === 'blue' &&
      t2.color === 'blue' &&
      t1.value === t2.value
    ) {
      const v = t1.value;
      if (this._countCutBlueOfValue(v) >= 4 && !this.state.certifiedNumbers[v]) {
        this.state.certifiedNumbers[v] = true;
        this._addLog('cert', `✅ 数字「${v}」が確定トークン化`);
      }
    }
    // 装備解禁: ペアが同じ青なら、その値で 2 本以上切断 (ペアで +2 だが過去の累計を見る)
    if (t1.color === 'blue' && t2.color === 'blue') {
      // 両方の値で解禁チェック (異なる値の Dual Cut 成功は今のところ無いが念のため)
      this._checkEquipmentUnlock(t1.value);
      if (t2.value !== t1.value) this._checkEquipmentUnlock(t2.value);
    } else if (t1.color === 'blue') {
      this._checkEquipmentUnlock(t1.value);
    } else if (t2.color === 'blue') {
      this._checkEquipmentUnlock(t2.value);
    }
  },

  /** 装備解禁判定 (該当値の青が累計 2 本以上 cut なら unlocked=true) */
  _checkEquipmentUnlock(value) {
    if (!this.state.equipmentSlots || this.state.equipmentSlots.length === 0) return;
    const cutCount = this._countCutBlueOfValue(value);
    if (cutCount < 2) return;
    for (const slot of this.state.equipmentSlots) {
      if (slot.unlockNumber === value && !slot.unlocked) {
        slot.unlocked = true;
        const eq = (this.state.equipmentList || []).find((e) => e.id === slot.equipmentId);
        this._addLog(
          'info',
          `🛠 装備「${eq ? eq.name : slot.equipmentId}」(${slot.unlockNumber}) を解禁`
        );
      }
    }
  },

  _myTilesOfBlueValue(player, value) {
    return player.stands.flatMap((s) => s.hand).filter((t) => t.color === 'blue' && t.value === value);
  },

  _myYellowTiles(player) {
    return player.stands.flatMap((s) => s.hand).filter((t) => t.color === 'yellow');
  },

  _allYellowTiles() {
    return this.state.players.flatMap((p) => p.stands.flatMap((s) => s.hand)).filter((t) => t.color === 'yellow');
  },

  /** Solo Cut 可否: 各 blue 値について判定。配列で返す (UI 側でボタン表示用) */
  computeSoloCutOptions(player) {
    const opts = [];
    if (!this.state || !this.mission) return opts;
    if (!this.mission.specialRules?.canSoloCutQuad && !this.mission.specialRules?.canSoloCutRemaining2) return opts;
    // 青の各値
    for (const v of this.state.blueValuesUsed || []) {
      const myUncut = this._myTilesOfBlueValue(player, v).filter((t) => t.state !== 'cut').length;
      const totalCut = this._countCutBlueOfValue(v);
      const remaining = 4 - totalCut;
      if (myUncut > 0 && myUncut === remaining) {
        // 4 本 or 残り 2 本
        if (totalCut === 0 && this.mission.specialRules?.canSoloCutQuad) {
          opts.push({ kind: 'blue', value: v, count: myUncut, type: 'quad' });
        } else if (totalCut === 2 && this.mission.specialRules?.canSoloCutRemaining2) {
          opts.push({ kind: 'blue', value: v, count: myUncut, type: 'remaining2' });
        }
      }
    }
    // 黄
    const myUncutYellow = this._myYellowTiles(player).filter((t) => t.state !== 'cut').length;
    const totalUncutYellow = this._allYellowTiles().filter((t) => t.state !== 'cut').length;
    if (myUncutYellow > 0 && myUncutYellow === totalUncutYellow) {
      opts.push({ kind: 'yellow', count: myUncutYellow });
    }
    return opts;
  },

  /** Reveal Reds 可否: 自分の uncut が全て赤 */
  canRevealReds(player) {
    if (!this.mission?.specialRules?.canRevealReds) return false;
    const myUncut = player.stands.flatMap((s) => s.hand).filter((t) => t.state !== 'cut');
    return myUncut.length > 0 && myUncut.every((t) => t.color === 'red');
  },

  _reorderForCaptain(players, captainIdx) {
    return [...players.slice(captainIdx), ...players.slice(0, captainIdx)];
  },

  _buildEmptyStands(peerId, count) {
    const stands = [];
    for (let i = 0; i < count; i++) {
      stands.push({ id: `${peerId}-s${i}`, index: i, hand: [] });
    }
    return stands;
  },

  _buildTilePool(mission) {
    const tiles = [];
    let seq = 0;

    // 青タイル (ミッション JSON 通り)
    for (const v of mission.tiles.blue || []) {
      tiles.push({ id: `b${v}-${seq++}`, color: 'blue', value: v });
    }

    // 赤タイル: 1.5〜11.5 から無作為抽出
    const redCount = mission.tiles.redCount || 0;
    if (redCount > 0) {
      const redValues = [];
      for (let i = 1; i <= 11; i++) redValues.push(i + 0.5);
      for (const v of this._sampleN(redValues, redCount)) {
        tiles.push({ id: `r${v}-${seq++}`, color: 'red', value: v });
      }
    }

    // 黄タイル: 1.1〜11.1 から無作為抽出
    const yellowCount = mission.tiles.yellowCount || 0;
    if (yellowCount > 0) {
      const yellowValues = [];
      for (let i = 1; i <= 11; i++) yellowValues.push(i + 0.1);
      for (const v of this._sampleN(yellowValues, yellowCount)) {
        tiles.push({ id: `y${v}-${seq++}`, color: 'yellow', value: v });
      }
    }

    return tiles;
  },

  _sampleN(arr, n) {
    const shuffled = arr.slice();
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    return shuffled.slice(0, n);
  },

  _distributeRandom(players, tilePool) {
    // ハウスルール: プレイヤー単位で均等配布、端数はランダムなプレイヤーへ +1。
    // 同じく各プレイヤー内のスタンド間でも均等 + 端数ランダム。
    // (公式の隊長 2 スタンドの非対称配分は採用しない)

    const playerCount = players.length;
    const totalTiles = tilePool.length;
    const perPlayer = Math.floor(totalTiles / playerCount);
    const playerRemainder = totalTiles - perPlayer * playerCount;

    // 各プレイヤーの取得枚数 (端数を受け取る対象をシャッフル選出)
    const playerCounts = new Array(playerCount).fill(perPlayer);
    const pIdx = this._shuffledIndices(playerCount);
    for (let i = 0; i < playerRemainder; i++) playerCounts[pIdx[i]]++;

    // タイルプールをシャッフル (Fisher-Yates)
    const shuffled = tilePool.slice();
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }

    // 各プレイヤーへ配布、その後スタンド間で再分配
    let cursor = 0;
    for (let p = 0; p < playerCount; p++) {
      const player = players[p];
      const myCount = playerCounts[p];
      const myTiles = shuffled.slice(cursor, cursor + myCount);
      cursor += myCount;

      const standCount = player.stands.length;
      const perStand = Math.floor(myCount / standCount);
      const standRemainder = myCount - perStand * standCount;
      const standCounts = new Array(standCount).fill(perStand);
      const sIdx = this._shuffledIndices(standCount);
      for (let i = 0; i < standRemainder; i++) standCounts[sIdx[i]]++;

      let tileIdx = 0;
      for (let s = 0; s < standCount; s++) {
        for (let k = 0; k < standCounts[s]; k++) {
          player.stands[s].hand.push(myTiles[tileIdx++]);
        }
      }
    }
  },

  /** 0..N-1 をシャッフルした配列を返す */
  _shuffledIndices(n) {
    const arr = Array.from({ length: n }, (_, i) => i);
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  },

  _sortStand(stand) {
    // 半端値考慮の昇順ソート (青 N は N、赤 N.5 は N+0.5、黄 N.1 は N+0.1)
    stand.hand.sort((a, b) => a.value - b.value);
    // ソート後に position を 0 から振り直し、初期状態を hidden に
    stand.hand.forEach((t, i) => {
      t.position = i;
      t.state = 'hidden';
      t.infoToken = null;
    });
  },

  _collectMarkers(players) {
    // 配布された赤・黄の値をボードマーカー (公開情報) に反映
    const red = [];
    const yellow = [];
    for (const p of players) {
      for (const s of p.stands) {
        for (const t of s.hand) {
          if (t.color === 'red') red.push(t.value);
          if (t.color === 'yellow') yellow.push(t.value);
        }
      }
    }
    return { red, yellow, questionMarkers: [] }; // [要確認] 1-out-of-N は Phase 4
  },
};
