import {useEffect} from 'react';

type Bridge = {
  roamingDrag: (enabled: boolean, u?: number, v?: number) => Promise<boolean>;
};

export function useRoamingDrag(active: boolean, bridge?: Bridge) {
  useEffect(() => {
    if (!active || !bridge) return;
    let held: {element: HTMLCanvasElement; id: number} | null = null;
    function release() {
      if (!held) return;
      const {element, id} = held;
      held = null;
      if (element.hasPointerCapture(id)) element.releasePointerCapture(id);
      void bridge!.roamingDrag(false);
    }
    function down(event: PointerEvent) {
      if (held || !event.isTrusted || !event.isPrimary || event.button !== 0 ||
          !(event.target instanceof HTMLCanvasElement)) return;
      event.preventDefault();
      const element = event.target, id = event.pointerId;
      element.setPointerCapture(id);
      held = {element, id};
      bridge!.roamingDrag(true, event.clientX/window.innerWidth, event.clientY/window.innerHeight).then(accepted => {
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
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
      window.removeEventListener('lostpointercapture', up, true);
      window.removeEventListener('blur', release);
      release();
    };
  }, [active, bridge]);
}
