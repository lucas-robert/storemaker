import type { Reply, Request } from './messages.ts';
import EngineWorker from './engine.worker.ts?worker&inline';

type Ask = Request extends infer R ? (R extends Request ? Omit<R, 'id'> : never) : never;

/** Parle au moteur, qui garde le plan et fait les calculs hors de l'écran. */
export class Engine {
  private worker = new EngineWorker();
  private next = 1;
  private waiting = new Map<number, { ok: (v: unknown) => void; ko: (e: Error) => void }>();

  constructor(onStep: (text: string) => void) {
    this.worker.onmessage = ({ data }: MessageEvent<Reply>) => {
      if ('step' in data) return onStep(data.step);
      const w = this.waiting.get(data.id);
      this.waiting.delete(data.id);
      if (data.ok) w?.ok(data.value);
      else w?.ko(new Error(data.error));
    };
    this.worker.onerror = (e) => {
      for (const w of this.waiting.values()) w.ko(new Error(e.message || 'Le moteur s’est arrêté. Recharge la page.'));
      this.waiting.clear();
    };
  }

  ask<T>(m: Ask, transfer: Transferable[] = []): Promise<T> {
    const id = this.next++;
    return new Promise<T>((ok, ko) => {
      this.waiting.set(id, { ok: ok as (v: unknown) => void, ko });
      this.worker.postMessage({ ...m, id }, transfer);
    });
  }
}
