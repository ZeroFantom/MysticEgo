import {useEffect} from 'react';

type Bridge = {
  roamingDrag: (enabled: boolean, u?: number, v?: number) => Promise<boolean>;
};

export function useRoamingDrag(active: boolean, bridge?: Bridge, onTap?: () => void) {
  useEffect(() => {
    if (!active || !bridge) return;
    let disposed = false;
    let held: {element: HTMLCanvasElement; id: number; x: number; y: number; moved: boolean; accepted: Promise<boolean>} | null = null;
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
      // A native drag already checks this pixel against the visible silhouette.
      // Reuse it instead of raycasting a second time on the drag path.
      const accepted = bridge!.roamingDrag(true, event.clientX/window.innerWidth, event.clientY/window.innerHeight).catch(() => false);
      const press = {element, id, x:event.screenX, y:event.screenY, moved:false, accepted};
      held = press;
      void accepted.then(ok => { if (!ok && held === press) release(); });
    }
    function move(event: PointerEvent) {
      if (held?.id === event.pointerId && Math.hypot(event.screenX - held.x,event.screenY - held.y) > 5) held.moved = true;
    }
    function up(event: PointerEvent) {
      if (held?.id !== event.pointerId) return;
      move(event);
      const press = held;
      release();
      if (event.type === 'pointerup' && event.isTrusted && !press.moved && onTap) {
        void press.accepted.then(ok => { if (ok && !disposed) onTap(); });
      }
    }
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
    window.addEventListener('lostpointercapture', up, true);
    window.addEventListener('blur', release);
    return () => {
      disposed = true;
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
      window.removeEventListener('lostpointercapture', up, true);
      window.removeEventListener('blur', release);
      release();
    };
  }, [active, bridge, onTap]);
}
