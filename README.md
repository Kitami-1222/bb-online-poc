# BOMB BUSTERS ONLINE

ボードゲーム「ボムバスターズ」(2025 年ドイツ年間ゲーム大賞・林尚志デザイン) の非公式ファンメイド Web 版。
2〜5 人協力プレイ用。Discord ボイチャ併用前提。

> **非公式・非商用・身内限定運用**。原作の素材は一切使用していません。

## 開発状況

| Phase | 内容 | 状態 |
|-------|------|------|
| 1 | 骨組み (PeerJS 接続 + 参加者リスト) | 着手中 |
| 2 | ミッション 1 完全実装 (Dual Cut のみ) | 未着手 |
| 3 | 全 3 アクション + 切断再接続 + キャラ/装備 | 未着手 |
| 4 | 全 66 ミッション JSON 整備 | 未着手 |
| 5 | デプロイ + ブラッシュアップ | 未着手 |

## ローカル開発

ビルド不要、`index.html` を静的配信するだけです。

```bash
cd /path/to/bomb_busters
python -m http.server 8000
# ブラウザで http://localhost:8000 を開く
```

複数タブ (ブラウザの別ウィンドウ推奨) で開くと、片方で Create Room、もう片方で Room ID を入力して Join できます。

## 仕様書

[SPEC.md](SPEC.md) が一次仕様書です。実装に関する全判断はここを根拠としています。

## 参考資産

- [game_screen_mockup.html](game_screen_mockup.html): ゲーム画面 UI ビジュアルの参考
- [bomb_busters_online.html](bomb_busters_online.html): 旧プロトタイプ (踏襲しません、Phase 5 で削除予定)

## ライセンスと著作権

非公式ファンメイドプロジェクトです。商用利用・第三者配布は行いません。
原作の権利はすべて Cocktail Games / Pegasus Spiele / OKAZU brand / Engames に帰属します。
