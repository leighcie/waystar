/// <reference lib="webworker" />
import { simulateClimate, ClimateInput } from './ClimateSim';

self.onmessage = (e: MessageEvent<{ input: ClimateInput; width: number; height: number }>) => {
  const g = simulateClimate(e.data.input, e.data.width, e.data.height);
  const transfer = [g.elevation, g.seaTemp, g.temp, g.moisture, g.volcanic, g.seasonal, g.windU, g.windV, g.biome].map((a) => a.buffer);
  (self as unknown as Worker).postMessage(g, transfer);
};
