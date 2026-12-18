// Some Android System WebViews support fetch cancellation but do not yet
// implement the static AbortSignal helpers. Install these before any panel,
// including the first session restore. Do not replace native implementations.
if (typeof AbortSignal !== 'undefined' && typeof AbortController !== 'undefined') {
  if (typeof AbortSignal.any !== 'function') {
    Object.defineProperty(AbortSignal, 'any', {
      configurable:true, writable:true,
      value(signals: Iterable<AbortSignal>): AbortSignal {
        const inputs = new Set(signals);
        const aborted = Object.getOwnPropertyDescriptor(AbortSignal.prototype, 'aborted')!.get!;
        // Brand-check everything before subscribing, including cross-realm signals.
        for (const input of inputs) aborted.call(input);
        const controller = new AbortController();
        const abort = (source: AbortSignal) => {
          for (const input of inputs) input.removeEventListener('abort', onAbort);
          inputs.clear();
          controller.abort(source.reason);
        };
        function onAbort(event: Event) {
          const source = event.currentTarget as AbortSignal;
          if (source.aborted) abort(source);
        }
        for (const input of inputs) {
          if (input.aborted) { abort(input); return controller.signal; }
        }
        for (const input of inputs) input.addEventListener('abort', onAbort);
        return controller.signal;
      },
    });
  }
  if (typeof AbortSignal.timeout !== 'function') {
    Object.defineProperty(AbortSignal, 'timeout', {
      configurable:true, writable:true,
      value(milliseconds: number): AbortSignal {
        if (!Number.isSafeInteger(milliseconds) || milliseconds < 0) throw new RangeError('Invalid timeout');
        const controller = new AbortController();
        // Browsers truncate timer delays to signed 32-bit integers.
        const schedule = (remaining: number) => {
          const delay = Math.min(remaining, 0x7fffffff);
          setTimeout(() => {
            if (remaining > delay) schedule(remaining - delay);
            else controller.abort(new DOMException('The operation timed out.', 'TimeoutError'));
          }, delay);
        };
        schedule(milliseconds);
        return controller.signal;
      },
    });
  }
}
export {};
