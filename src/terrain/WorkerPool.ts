import type { PatchJob, PatchResult } from './patchMesher';

interface Pending {
  job: PatchJob;
  priority: () => number;
  done: (r: PatchResult) => void;
  cancelled: boolean;
}

/**
 * A small pool of terrain workers fed from a priority queue. Every pump()
 * re-scores the queue, so the patches closest to the camera always go first.
 */
export class WorkerPool {
  private workers: Worker[] = [];
  private idle: Worker[] = [];
  private queue: Pending[] = [];
  private inflight = new Map<number, Pending>();
  private nextId = 1;

  constructor(count = Math.max(2, Math.min(8, (navigator.hardwareConcurrency || 4) - 2))) {
    for (let i = 0; i < count; i++) {
      const w = new Worker(new URL('./terrainWorker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (e: MessageEvent<PatchResult>) => {
        const p = this.inflight.get(e.data.id);
        this.inflight.delete(e.data.id);
        this.idle.push(w);
        if (p && !p.cancelled) p.done(e.data);
        this.pump();
      };
      w.onerror = (e) => console.error('terrain worker error', e.message);
      this.workers.push(w);
      this.idle.push(w);
    }
  }

  get queued() { return this.queue.length; }
  get busy() { return this.inflight.size; }

  /** Queues a job; returns a cancel function. */
  request(job: Omit<PatchJob, 'id'>, priority: () => number, done: (r: PatchResult) => void): () => void {
    const p: Pending = { job: { ...job, id: this.nextId++ }, priority, done, cancelled: false };
    this.queue.push(p);
    return () => { p.cancelled = true; };
  }

  pump() {
    if (this.idle.length === 0 || this.queue.length === 0) return;
    this.queue = this.queue.filter((p) => !p.cancelled);
    if (this.queue.length > 1) {
      const scored = this.queue.map((p) => ({ p, s: p.priority() }));
      scored.sort((x, y) => x.s - y.s);
      this.queue = scored.map((x) => x.p);
    }
    while (this.idle.length && this.queue.length) {
      const p = this.queue.shift()!;
      const w = this.idle.pop()!;
      this.inflight.set(p.job.id, p);
      w.postMessage(p.job);
    }
  }

  dispose() {
    for (const w of this.workers) w.terminate();
    this.workers = [];
    this.idle = [];
    this.queue = [];
    this.inflight.clear();
  }
}
