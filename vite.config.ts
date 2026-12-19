/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  // 相対パスで出力し、静的ホスティング（アーティファクト等）でもそのまま動くようにする
  base: './',
  plugins: [react(), tailwindcss()],
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    // 次の作業 22 周目: 60 秒 → 300 秒。根拠は全テストの実測（next-p13-fulltest.log、4 コアで 4 ワーカー並列・計 2496 秒）:
    // 60 秒で落ちたテストは実測 61.5〜127.2 秒、明示の延長で通っていた最長は 148.1 秒（terrainP7 の低地の検査）。
    // 時間の大半は各ファイルで最初に世界と歴史を作るテストが負う（同じ並列度の CI でも同程度）。最長 148 秒 × 約 2 倍の余裕で 300 秒。
    // 個別に 600 秒を指定しているテストはそのまま（複数シードを 1 つのテストで回すもの）
    testTimeout: 300_000,
    // beforeAll などで世界・歴史を作る場合も同じ根拠で同じ上限（既定は 10 秒）
    hookTimeout: 300_000,
  },
});
