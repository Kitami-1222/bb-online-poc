# BOMB BUSTERS ONLINE

ボードゲーム「ボムバスターズ」(2025 年ドイツ年間ゲーム大賞・林尚志デザイン) を **2〜5 人協力プレイ** できる Web 版にした、非公式ファンメイド実装です。
ブラウザだけでロビーを共有し、Discord ボイチャと併用して身内で遊ぶ用途を想定しています。

> ⚠️ **非公式・非商用・身内限定運用** プロジェクトです。
> 公式の素材 (イラスト・ロゴ・アイコン・ルールブック原文) は一切使用していません。
> 原作の権利はすべて Cocktail Games / Pegasus Spiele / OKAZU brand / Engames に帰属します。

---

## 目次

- [遊び方 (プレイヤー向け)](#遊び方-プレイヤー向け)
- [ホスト向け注意点](#ホスト向け注意点)
- [ローカル開発](#ローカル開発)
- [GitHub Pages デプロイ](#github-pages-デプロイ)
- [ミッション JSON の編集](#ミッション-json-の編集)
- [プロジェクト構成](#プロジェクト構成)
- [既知の制約と推測実装](#既知の制約と推測実装)
- [ライセンスとクレジット](#ライセンスとクレジット)

---

## 遊び方 (プレイヤー向け)

### 必要なもの

- PC ブラウザ (Brave / Edge / Chrome 推奨。Firefox や Safari でも動くはずですが未検証)
- Discord (ボイスチャット用、テキストチャットは実装していません)
- 安定したインターネット接続

### 基本フロー

1. **ホスト** が公開 URL にアクセスして「**Create Room**」 → 4 文字の Room ID (例: `K7P3`) をメモ
2. **他のプレイヤー** が同じ URL にアクセスして「**Join Room**」 → Room ID 入力 → 接続
3. ロビーで 2〜5 人揃ったら、ホストがミッションを選んで「**Start Mission**」
4. 各プレイヤーが**初期ヒント**として手札の青タイル 1 枚を公開
5. 隊長から時計回りに、3 種のアクションのどれか 1 つを実行:
   - **Dual Cut** (デュオカット): 自分のタイル 1 枚 + 他人のタイル 1 枚を選んで、同じ値想定で同時切断
   - **Solo Cut** (ソロカット): ある値の残り全部を自分が持っている場合、金枠 ✂ で光るタイルをクリックで一発切断
   - **Reveal Reds** (赤公開): 自分の手札が赤のみになった時の救済 (爆発しない)
6. **勝利**: 全員のスタンドが空 (赤以外) / **敗北**: 赤コードを誤って切る or 起爆ダイヤルがドクロに到達

### タイルの見方

| 表示 | 意味 |
|------|------|
| 青 1〜12 | 切断対象。同じ値の 4 本ペアを 2 ペアずつ切る |
| 黄 (1.1〜11.1) | 切断対象。順序のみで意味、宣言は「黄」 |
| 赤 (1.5〜11.5) | 切ると即爆発 (Stabilizer 装備で 1 回だけ救済可) |
| `?` ハッチング | 他プレイヤーの未公開タイル (色も値も不明) |
| 取り消し線 + 灰色 | 切断済み |
| 金枠 + ✂ | Solo Cut 候補 (1 クリックで一発切断) |
| 緑枠 / 赤枠 | Dual Cut の選択中 (送り手 / ターゲット) |

### 通信のマナー (公式ルール準拠)

- **手札の値を直接話してはいけません** (例: 「3 持ってる」NG)
- 一般的な戦略の議論や装備使用の提案は OK
- ボイチャで「○○ さんの 3 番目」と指す時は、画面上の **位置番号 (タイル左上の小さい数字)** を使う

---

## ホスト向け注意点

- ブラウザのタブを閉じるとゲームが中断します。**ホスト = ゲームの審判**なので閉じないように
- DevTools を開けば技術的に他人の手札が見えてしまいます (フィルタは UI 描画の前段階で行うため)。原作と同じく「自制で守る」前提
- 通信は PeerJS の公開シグナリングサーバ経由。たまに不安定 (落ちる) ことがあるので、その日は別日に
- 切断したプレイヤーは 60 秒以内に同じ Room ID で再接続すれば席が引き継がれます (`localStorage` の `clientId` が一致した場合)
- 60 秒経過すると全員にゲーム中断 (ABORT) 通知 → ロビー戻り

---

## ローカル開発

ビルドツール不要、`index.html` を静的配信するだけです。

```bash
# プロジェクトルートで:
python dev_server.py 8000
# あるいは標準の HTTP サーバ (キャッシュヘッダなしなのでブラウザ更新が効きにくい):
python -m http.server 8000
```

ブラウザで `http://localhost:8000` を開いてください。

複数タブ (推奨はブラウザの別ウィンドウ) で開けば、片方をホスト、片方をクライアントとしてローカルで動作確認できます。

### `dev_server.py` の役割

- `Cache-Control: no-store` ヘッダを全レスポンスに付与し、ブラウザキャッシュで古い JS/JSON を読まないようにします
- `ThreadingHTTPServer` ベースなので複数同時接続に対応
- 本番 (GitHub Pages) では使われません。開発時のみ

### コードを変更したら

`index.html` の script タグ末尾の `?v=…` 値を変えると、全プレイヤーのブラウザに新しい JS を強制再読込させられます (友人と遊んでいる最中の hotfix 用)。

---

## GitHub Pages デプロイ

### 初回セットアップ

1. GitHub.com で **Public** リポジトリを作成 (リポジトリ名は中身を匂わせない名前を推奨。例: `bb-online-poc`)
2. ローカルの本リポジトリでリモート設定:
   ```bash
   git remote add origin https://github.com/<USER>/<REPO>.git
   git push -u origin main
   git push --tags
   ```
3. GitHub のリポジトリ設定:
   - **Settings → Pages**
   - **Source**: `Deploy from a branch`
   - **Branch**: `main` / `/ (root)`
   - **Save** をクリック

数分後、`https://<USER>.github.io/<REPO>/` で公開されます。

### 更新時

```bash
git add -A
git commit -m "fix: ..."
git push
```

push 後、GitHub Actions が自動でデプロイ (1〜2 分)。

### 注意

- **Public リポジトリ** で公開しますが、URL を知らない人にはたどり着けないので実質的な限定運用になります
- 公開 URL を不特定多数に流布しないこと
- PeerJS は公開シグナリングサーバを使うので、特別な設定は不要

---

## ミッション JSON の編集

`data/missions.json` で 67 ミッション (公式 1-66 + DEV 99) を定義しています。実プレイで「もっと簡単に / 難しくしたい」場合、コードを変えずに JSON を書き換えるだけで挙動を変えられます。

### 主なフィールド

```json
{
  "id": 1,
  "title": "TRAINING DAY",
  "subtitle": "基本ルール",
  "description": "...",
  "category": "tutorial",
  "surpriseBox": 0,
  "hasSoundFile": false,
  "tiles": {
    "blue": [1,1,1,1, 2,2,2,2, ...],
    "yellowCount": 2,
    "redCount": 2
  },
  "standCounts": {
    "2": { "captain": 1, "other": 1 },
    "3": { "captain": 1, "other": 1 },
    "4": { "captain": 1, "other": 1 },
    "5": { "captain": 1, "other": 1 }
  },
  "dialMaxByPlayerCount": { "2": 6, "3": 7, "4": 7, "5": 8 },
  "specialRules": {
    "canSoloCutQuad": true,
    "canSoloCutRemaining2": true,
    "canRevealReds": true,
    "skipCharacterSelect": false,
    "skipEquipment": false,
    "skipMarkers": false,
    "fixedEquipmentIds": ["walkie_talkies"],
    "minimumPlayers": 3
  },
  "implemented": true
}
```

### 簡単な調整例

| やりたいこと | 編集 |
|------|------|
| 難しくしたい | `dialMaxByPlayerCount` の値を小さく |
| 易しくしたい | `dialMaxByPlayerCount` の値を大きく、または `redCount` を減らす |
| 装備を固定 | `fixedEquipmentIds` に装備 ID を列挙 (例: `["stabilizer","general_radar"]`) |
| 黄を増やす | `yellowCount` を増やす (最大 11) |
| 赤を減らす | `redCount` を減らす |
| 2 人プレイ不可に | `minimumPlayers: 3` を追加 |
| Solo Cut を禁止 | `canSoloCutQuad: false` + `canSoloCutRemaining2: false` |
| ロビーで未実装表示 | `implemented: false` |

ハウスルール (本実装独自):

- **配布**: 公式の「隊長 2 スタンド非対称」は採用せず、**全員 1 スタンド + 均等配布 + 端数ランダム** で配ります
- **半端値表示**: 自分の赤・黄タイルに半端値 (1.5、4.1 等) を表示します (公式ルールでは値を持たない扱い)

これらは `js/game-engine.js` の `FORCE_SINGLE_STAND` フラグや `_filterTile` で実装されています。公式準拠に戻したい場合はそれぞれ書き換えてください。

---

## プロジェクト構成

```
bomb_busters/
├── index.html                  # エントリーポイント (script tag に ?v= キャッシュバスター)
├── css/
│   └── style.css              # ダーク系コックピット風 (mockup 参考)
├── js/
│   ├── app.js                 # 状態管理 + 画面遷移 + ハンドラ
│   ├── network.js             # PeerJS ラッパー + ハートビート + 切断/再接続
│   ├── game-engine.js         # ホスト側で動く審判 (SPEC §6 全アクション + 装備 + キャラ能力)
│   ├── mission-loader.js      # data/*.json の fetch + バリデーション
│   ├── ui-lobby.js            # ロビー画面 (タブ + ミッション選択 + 参加者リスト)
│   ├── ui-game.js             # ゲーム画面 (中央コンソール + スタンド + アクション + ログ + アニメ)
│   └── utils.js               # Room ID / clientId / DOM ヘルパ
├── data/
│   ├── missions.json          # 67 ミッション
│   ├── characters.json        # キャラクターカード 5 種
│   └── equipment.json         # 装備カード 12 種
├── dev_server.py              # 開発用 no-cache HTTP サーバ
├── SPEC.md                    # 一次仕様書 (約 1400 行)
├── game_screen_mockup.html    # ゲーム画面の UI モックアップ (デザイン参照用)
└── README.md
```

`index.html` 直アクセスで動作するので、ビルドや npm install は不要です。

---

## 既知の制約と推測実装

公式が意図的に非公開にしているルールを推測実装している箇所には、コードや JSON 内に `[要確認]` タグを付けています。

### Phase 5 時点で残っている主な [要確認] / TODO

- **キャラクター能力 4 種** (operative_alpha / beta / gamma + 1) の本体: 公式詳細不明、現在は消費のみのスタブ
- **装備 4 種** (id 4, 6, 7, 12) の本体: 公式詳細不明、消費のみのスタブ
- **X or Y Ray の Dual Cut 統合**: 現在はフラグだけ立てて消費 (本格的な 2 値宣言 UI は未実装)
- **Mission 9 `explodeOnDeadEnd`**: フラグはあるがエンジン未対応
- **Mission 28 `forbidConsecutiveTurn`**: フラグはあるがエンジン未対応
- **Mission 16, 27 `initialInfoTokens`**: 情報トークン初期値オーバーライド未対応
- **Mission 10-30 オリジナルルール**: 山本さんの好みに合わせて創作したもの。実プレイで違和感があれば JSON 調整
- **Mission 31-66**: ほとんどがテンプレート。SPEC §5.3.4 で公式断片が判明しているフラグ (制約カード / 酸素トークン等) を反映済みだが、本体実装は未着手

### ハウスルールの詳細

- 全員 1 スタンドに統一 (公式 §2.4.2 では 2 人プレイは全員 2 スタンド、3 人プレイで隊長 2 スタンド)
- 配布はプレイヤー均等 + 端数ランダム
- 自分の赤・黄タイルに半端値 (4.1、10.5 等) を表示
- Solo Cut は対象タイル直接クリックで一発切断 (公式の操作感は不明)

これらは `memory/feedback_*.md` (Claude セッション間で共有されるメモリ) にも記録されています。

---

## ライセンスとクレジット

- 本実装は**非公式ファンメイド**です。商用利用・第三者配布は行いません
- 公式素材 (イラスト・アイコン・ロゴ・ルールブック原文) は一切使用していません
- 「Bomb Busters」「ボムバスターズ」の名称は SPEC 内では参照しますが、実装物の表記は `BOMB BUSTERS ONLINE` で統一しています
- 原作の権利:
  - デザイナー: 林 尚志 (OKAZU brand)
  - 出版: Cocktail Games (フランス) / Pegasus Spiele (独・英) / Engames (日本)
  - 受賞: Spiel des Jahres 2025 大賞 ほか

このリポジトリのコードは MIT 相当の自由度で改変・再利用してかまいませんが、上記の原作リスペクトは継承してください。

---

*Generated with Claude Code (Anthropic).*
