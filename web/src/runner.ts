import type { Program, Reply, Request } from './worker.ts';
import type { Pos, Step } from '../../src/error.ts';
import type { Timeline, View } from '../../src/trace.ts';

export type Handlers = {
  out(text: string): void;
  warn(message: string, pos: Pos): void;
  peek(text: string, pos: Pos): void;
  done(ms: number): void;
  error(message: string, ms: number, pos?: Pos, trace?: Step[]): void;
};

export type Stepper = {
  timeline(timeline: Timeline, ms: number): void;
  view(view: View): void;
  error(message: string): void;
};

export const TIME_LIMIT = 5000;

export class Runner {
  private worker: Worker | null = null;
  private timer = 0;
  private busy = false;
  private wanted = -1;
  private asking = false;
  private stepper: Stepper | null = null;

  get running(): boolean {
    return this.busy;
  }

  get stepping(): boolean {
    return this.stepper !== null && !this.busy;
  }

  run(source: string, input: string, modules: [string, string][], handlers: Handlers): void {
    const worker = this.start(handlers.error);
    worker.addEventListener('message', (event: MessageEvent<Reply>) => {
      const message = event.data;
      if (message.kind === 'out') return handlers.out(message.text);
      if (message.kind === 'warn') return handlers.warn(message.message, message.pos);
      if (message.kind === 'peek') return handlers.peek(message.text, message.pos);
      this.stop();
      if (message.kind === 'done') handlers.done(message.ms);
      else if (message.kind === 'error') handlers.error(message.message, message.ms, message.pos, message.trace);
    });
    worker.postMessage({ kind: 'run', source, input, modules } satisfies Request);
  }

  record(program: Program, stepper: Stepper): void {
    const worker = this.start((message) => stepper.error(message));
    this.stepper = stepper;
    worker.addEventListener('message', (event: MessageEvent<Reply>) => {
      const message = event.data;
      if (message.kind === 'timeline') {
        window.clearTimeout(this.timer);
        this.busy = false;
        stepper.timeline(message.timeline, message.ms);
      } else if (message.kind === 'view') {
        this.asking = false;
        if (this.wanted >= 0) this.ask();
        else stepper.view(message.view);
      }
    });
    worker.postMessage({ kind: 'record', ...program } satisfies Request);
  }

  view(step: number): void {
    if (!this.stepping) return;
    this.wanted = step;
    if (!this.asking) this.ask();
  }

  stop(): void {
    window.clearTimeout(this.timer);
    this.worker?.terminate();
    this.worker = null;
    this.busy = false;
    this.stepper = null;
    this.wanted = -1;
    this.asking = false;
  }

  private ask(): void {
    this.asking = true;
    this.worker!.postMessage({ kind: 'view', step: this.wanted } satisfies Request);
    this.wanted = -1;
  }

  private start(fail: (message: string, ms: number) => void): Worker {
    this.stop();
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    this.worker = worker;
    this.busy = true;
    this.timer = window.setTimeout(() => {
      this.stop();
      fail(`${TIME_LIMIT / 1000}초가 지나도 끝나지 않아서 멈췄습니다.`, TIME_LIMIT);
    }, TIME_LIMIT);
    worker.addEventListener('error', (event) => {
      this.stop();
      fail(event.message || '실행기를 띄우지 못했습니다.', 0);
    });
    return worker;
  }
}
