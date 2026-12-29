/** What a subscription hands back. */
export type Disposable = { dispose: () => void };

export type Event<T> = (listener: (value: T) => void) => Disposable;

/** The one event mechanism Dragon has: a set of listeners, fired in the order added. */
export class Emitter<T> {
  private readonly listeners = new Set<(value: T) => void>();

  readonly event: Event<T> = (listener) => {
    this.listeners.add(listener);
    return {
      dispose: () => {
        this.listeners.delete(listener);
      },
    };
  };

  fire(value: T): void {
    for (const listener of [...this.listeners]) listener(value);
  }

  dispose(): void {
    this.listeners.clear();
  }
}
