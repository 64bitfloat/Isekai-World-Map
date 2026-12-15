# Isekai World Map — 地球物理準拠 架空世界地図＆文明シミュレーター

**公開版: https://64bitfloat.github.io/Isekai-World-Map/**

地球物理に基づいて架空世界の地図を自動生成し、AI と相談しながら都市・文化・生態系・産業・宗教を作っていくブラウザアプリです。

核にあるのは「すべての事柄に因果が説明できる」ことです。

**地理 → 気候 → 資源・生態系 → 風土・産業 → 文化・政治 → 交易・戦争**

架空の要素はマナ（魔法エネルギー）だけで、それ以外は現実の物理と社会の論理で帰結を追います。

- 思想・要件: [docs/思想・要件.md](docs/思想・要件.md)
- 設計方針: [docs/DESIGN.md](docs/DESIGN.md)
- ロードマップ: [docs/roadmap.md](docs/roadmap.md)
- 修正・実装の報告: [docs/fix-report.md](docs/fix-report.md)

## できること
- **地形**: プレートの運動から陸・山脈・海溝を生成し、地質年代を進められる
- **気候と水**: 大気大循環・海流から気温・降水・ケッペン気候区分を求め、河川・湖・塩原を流す
- **マナ・生態・資源**: マナの発生・輸送・結晶化（魔石）、魔物、人口収容力、鉱床
- **歴史**: 3000 年の国家・民族・宗教・交易・戦争をシミュレートし、出来事ごとに原因と計算値を示す
- **地点の説明**: 地図をクリックすると、その地点の物理データと「なぜこうなっているか」の連鎖を表示する
- **AI 対話**: その地点の環境データを根拠に、Claude と都市・文化・生態系・産業・宗教を相談して記録する
  - 提案には必ず根拠（環境データの項目）と「なぜここで」の説明が付き、根拠のない提案は採用できない
  - 記録は地図に表示され、再訪時に読み込まれる

## AI 対話と API キー
- AI 対話には、利用者自身の [Anthropic API キー](https://console.anthropic.com/) が必要です。
- キーはそのブラウザの localStorage にだけ保存され、リクエストはブラウザから Anthropic API へ直接送られます。このサイトの運営側のサーバーは経由しません。
- 共用の端末では、使い終わったらパネルの「削除」でキーを消してください。
- キーがなくても、地図・環境データ・説明・手入力の記録はすべて使えます。

## 開発

```sh
npm install
npm run dev     # http://localhost:5173
npm test        # Vitest
npm run build   # dist/ に出力
```

React + TypeScript + Vite、Tailwind CSS、Zustand、Vitest。main への push で GitHub Actions が GitHub Pages にデプロイします（`.github/workflows/pages.yml`）。
