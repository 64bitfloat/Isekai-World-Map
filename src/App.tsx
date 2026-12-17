import { useEffect } from 'react';
import { Header } from './components/Header';
import { MapCanvas } from './components/MapCanvas';
import { SideDrawer } from './components/SideDrawer';
import { useWorldStore } from './store/useWorldStore';

export default function App() {
  const generate = useWorldStore((s) => s.generate);
  useEffect(() => {
    // 前回の画面（惑星パラメータ・フェーズ・表示年）が自動保存されていれば、そこから続ける
    const st = useWorldStore.getState();
    if (!st.world && !st.busy && !st.restoreLast()) generate();
  }, [generate]);

  return (
    <div className="paper flex h-screen flex-col overflow-hidden font-sans text-slate-200">
      <Header />
      {/* 地図が主役。操作は下のバーと右の引き出しに寄せる */}
      <div className="flex min-h-0 flex-1">
        <MapCanvas />
        <SideDrawer />
      </div>
    </div>
  );
}
