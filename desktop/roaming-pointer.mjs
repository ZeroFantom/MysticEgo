// X11 does not forward pointer moves through an input-transparent window. Probe only
// the local viewport and let its renderer decide whether the current pixel hits the model.
let sequence = 0;
const probeTimeoutMs = 5000;
export function createRoamingPointer({window, screen, probe, now = Date.now}) {
  let ignoring = true, inside = false, dragOffset = null, pending = null, lastHit = null, lastResolved = null;
  const setIgnoring = value => {
    if (value !== ignoring && !window.isDestroyed()) window.setIgnoreMouseEvents(value);
    ignoring = value;
  };
  function viewportPoint() {
    const cursor = screen.getCursorScreenPoint();
    const bounds = window.getContentBounds();
    const x = cursor.x - bounds.x, y = cursor.y - bounds.y;
    if (x < 0 || y < 0 || x >= bounds.width || y >= bounds.height) return null;
    return {x, y, u:x / bounds.width, v:y / bounds.height};
  }
  const near = (a, b) => a && b && Math.abs(a.x-b.x) <= 3 && Math.abs(a.y-b.y) <= 3;
  function reset() {
    inside = false;
    pending = lastHit = lastResolved = dragOffset = null;
    setIgnoring(true);
  }
  function tick() {
    if (window.isDestroyed()) return;
    if (dragOffset) {
      const cursor = screen.getCursorScreenPoint();
      const work = screen.getDisplayNearestPoint(cursor).workArea;
      const bounds = window.getBounds();
      const clamp = (v, start, room) => Math.max(start, Math.min(v, start + Math.max(0, room)));
      const x = clamp(cursor.x - dragOffset.x, work.x, work.width - bounds.width);
      const y = clamp(cursor.y - dragOffset.y, work.y, work.height - bounds.height);
      if (bounds.x !== x || bounds.y !== y) window.setPosition(x, y, false);
      return;
    }
    const point = viewportPoint();
    inside = Boolean(point);
    if (!inside) {
      lastHit = lastResolved = null;
      setIgnoring(true);
      return;
    }
    if (!near(lastHit, point) || now() - lastHit.time > 1200) {
      lastHit = null;
      setIgnoring(true);
    }
    // GPU picking can be slower than the cursor timer, especially on software GL.
    // Never queue additional GPU reads while the renderer is still classifying one.
    if (pending && now()-pending.time < probeTimeoutMs) return;
    if (near(lastResolved,point) && now()-lastResolved.time < 80) return;
    pending = {...point, id:++sequence, time:now()};
    probe({id:pending.id, u:point.u, v:point.v});
  }
  function hit(id, body) {
    if (!pending || pending.id !== id || dragOffset || window.isDestroyed()) return;
    const sample = pending;
    pending = null;
    if (now()-sample.time >= probeTimeoutMs || !near(sample, viewportPoint())) {
      lastHit = lastResolved = null;
      setIgnoring(true);
      return;
    }
    lastResolved = {...sample, time:now()};
    if (body !== true) {
      lastHit = null;
      setIgnoring(true);
      return;
    }
    lastHit = {...sample, time:now()};
    setIgnoring(false);
  }
  function drag(enabled) {
    if (enabled !== true) { reset(); return false; }
    if (window.isDestroyed() || !lastHit || now()-lastHit.time >= 1200 || !near(lastHit, viewportPoint())) return false;
    const cursor = screen.getCursorScreenPoint(), bounds = window.getBounds();
    dragOffset = {x:cursor.x-bounds.x, y:cursor.y-bounds.y};
    pending = null;
    return true;
  }
  return {tick, hit, drag, reset, paused:() => Boolean(dragOffset || lastHit ||
    (inside && pending && !near(lastResolved, pending) && now()-pending.time < probeTimeoutMs))};
}
