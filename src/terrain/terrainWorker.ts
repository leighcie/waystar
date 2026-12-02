/// <reference lib="webworker" />
import { buildPatch, PatchJob } from './patchMesher';

self.onmessage = (e: MessageEvent<PatchJob>) => {
  const r = buildPatch(e.data);
  const transfer: Transferable[] = [r.positions.buffer, r.normals.buffer, r.dirs.buffer, r.elev.buffer];
  if (r.water) transfer.push(r.water.buffer);
  (self as unknown as Worker).postMessage(r, transfer);
};
