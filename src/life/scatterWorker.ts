/// <reference lib="webworker" />
import { generateTile, ScatterConfig } from './scatter';

type Msg =
  | { type: 'init'; config: ScatterConfig }
  | { type: 'tile'; layer: 0 | 1; face: number; i: number; j: number };

let config: ScatterConfig | null = null;

self.onmessage = (e: MessageEvent<Msg>) => {
  const m = e.data;
  if (m.type === 'init') { config = m.config; return; }
  if (!config) return;
  const r = generateTile(config, m.layer, m.face, m.i, m.j);
  (self as unknown as Worker).postMessage(r, r.lists.map((l) => l.data.buffer));
};
