// ズーム時の詳細レイヤーを別スレッドで描画する Web Worker（UI を止めない）
import type { World } from '../types/world';
import { renderRegionPixels, type LayerId, type RenderRegion } from './mapRenderer';

export type WorkerRequest =
  | { type: 'world'; worldId: number; world: World }
  | { type: 'render'; req: number; worldId: number; layer: LayerId; region: RenderRegion };

export interface WorkerResponse {
  req: number;
  worldId: number;
  layer: LayerId;
  region: RenderRegion;
  pixels: Uint8ClampedArray;
}

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<WorkerRequest>) => void) | null;
  postMessage(m: WorkerResponse, transfer: Transferable[]): void;
};

let world: World | null = null;
let worldId = -1;

scope.onmessage = (e) => {
  const m = e.data;
  if (m.type === 'world') {
    world = m.world;
    worldId = m.worldId;
    return;
  }
  if (!world || m.worldId !== worldId) return;
  const pixels = renderRegionPixels(world, m.layer, m.region);
  scope.postMessage({ req: m.req, worldId, layer: m.layer, region: m.region, pixels }, [pixels.buffer]);
};
