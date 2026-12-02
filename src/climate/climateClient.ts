import type { ClimateGrid, ClimateInput } from './ClimateSim';

/** Full-resolution grid used for rendering (≈1 km cells on a mid-sized world). */
export const CLIMATE_W = 320;
export const CLIMATE_H = 160;

/** Runs the climate simulation in a dedicated worker. */
export function computeClimate(input: ClimateInput, width = CLIMATE_W, height = CLIMATE_H): Promise<ClimateGrid> {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('./climateWorker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<ClimateGrid>) => { w.terminate(); resolve(e.data); };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
    w.postMessage({ input, width, height });
  });
}
