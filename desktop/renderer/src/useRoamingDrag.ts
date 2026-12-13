import {useCallback, useEffect, useRef} from 'react';

type HitTester = (x: number, y: number) => boolean;
type Bridge = {
  onRoamingProbe: (handler: (point: {id: number; u: number; v: number}) => void) => () => void;
  roamingHit: (id: number, hit: boolean) => void;
  roamingDrag: (enabled: boolean) => Promise<boolean> | void;
};

export function useRoamingDrag(active: boolean, bridge?: Bridge) {
  const testMesh = useRef<HitTester | null>(null);
  const onTester = useCallback((test: HitTester | null) => { testMesh.current = test; }, []);

  useEffect(() => {
    if (!active || !bridge) return;
    let held: {element: HTMLCanvasElement; id: number} | null = null;
    const unsubscribe = bridge.onRoamingProbe(({id, u, v}) => {
      const hit = Number.isFinite(u) && Number.isFinite(v) && u >= 0 && u < 1 && v >= 0 && v < 1 &&
        testMesh.current?.(u * window.innerWidth, v * window.innerHeight) === true;
      bridge.roamingHit(id, hit);
    });
    function release() {
      if (!held) return;
      const {element, id} = held;
      held = null;
      if (element.hasPointerCapture(id)) element.releasePointerCapture(id);
      void bridge!.roamingDrag(false);
    }
    function down(event: PointerEvent) {
      if (held || !event.isTrusted || !event.isPrimary || event.button !== 0 ||
          !(event.target instanceof HTMLCanvasElement) || !testMesh.current?.(event.clientX, event.clientY)) return;
      event.preventDefault();
      const element = event.target, id = event.pointerId;
      element.setPointerCapture(id);
      held = {element, id};
      Promise.resolve(bridge!.roamingDrag(true)).then(accepted => {
        if (accepted === false && held?.id === id) release();
      }).catch(() => { if (held?.id === id) release(); });
    }
    function up(event: PointerEvent) { if (held?.id === event.pointerId) release(); }
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
    window.addEventListener('lostpointercapture', up, true);
    window.addEventListener('blur', release);
    return () => {
      unsubscribe();
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
      window.removeEventListener('lostpointercapture', up, true);
      window.removeEventListener('blur', release);
      release();
    };
  }, [active, bridge]);
  return active ? onTester : undefined;
}
