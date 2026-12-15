import { useEffect } from 'react';
import { Header } from './components/Header';
import { LeftSidebar } from './components/LeftSidebar';
import { MapCanvas } from './components/MapCanvas';
import { RightSidebar } from './components/RightSidebar';
import { useWorldStore } from './store/useWorldStore';

export default function App() {
  const generate = useWorldStore((s) => s.generate);
  useEffect(() => {
    if (!useWorldStore.getState().world) generate();
  }, [generate]);

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-slate-950 font-sans">
      <Header />
      <div className="flex min-h-0 flex-1">
        <LeftSidebar />
        <MapCanvas />
        <RightSidebar />
      </div>
    </div>
  );
}
