// NativeImage.toBitmap() exposes the already composited BGRA surface of this
// window. Map its alpha channel to Electron's device-independent coordinates.
export function figureShape(image, bounds) {
  const {width, height} = bounds;
  const {width: pixelsWide, height: pixelsHigh} = image.getSize();
  if (!pixelsWide || !pixelsHigh || !width || !height) return [];
  const pixels = image.toBitmap({scaleFactor:1});
  if (pixels.length !== pixelsWide * pixelsHigh * 4) return [];
  const shape = [];
  for (let y = 0; y < height; y++) {
    const row = Math.floor((y + 0.5) * pixelsHigh / height) * pixelsWide;
    let start = -1;
    for (let x = 0; x <= width; x++) {
      const column = Math.floor((x + 0.5) * pixelsWide / width);
      const visible = x < width && pixels[4 * (row + column) + 3] > 0;
      if (visible && start < 0) start = x;
      if (!visible && start >= 0) {
        shape.push({x:start, y, width:x-start, height:1});
        start = -1;
      }
    }
  }
  return shape;
}

export function createRoamingPointer({window, screen, move, now = Date.now}) {
  let shape = [], dragOffset = null, nextFrame = 0, stopped = false;
  function contains(x,y) {
    return shape.some(span => y === span.y && x >= span.x && x < span.x + span.width);
  }
  function update(image) {
    if (stopped || dragOffset || window.isDestroyed()) return;
    const bounds = window.getContentBounds();
    const spans = figureShape(image,bounds);
    // A resize can briefly present the settings page or an empty buffer.
    if (!spans.length || spans.length > 4096 || spans.every(r=>r.width === bounds.width)) {
      if (shape.length) window.setIgnoreMouseEvents(true);
      shape = [];
      return;
    }
    if (!shape.length) window.setIgnoreMouseEvents(false);
    // At fractional X11 scaling adjacent one-DIP rectangles can be rounded
    // apart. Overlap scanlines by one DIP, without closing horizontal holes.
    const scale = screen.getDisplayMatching(bounds).scaleFactor;
    window.setShape(Number.isInteger(scale) ? spans : spans.map(span=>({...span,height:2})));
    shape = spans;
  }
  let reading = false;
  async function refresh() {
    if (reading || now() < nextFrame) return;
    nextFrame = now() + 60;
    reading = true;
    try {
      // Read only our transparent figure surface. No desktop capture.
      update(await window.webContents.capturePage());
    } catch {
      if (!stopped && !dragOffset && !window.isDestroyed()) {
        window.setIgnoreMouseEvents(true);
        shape = [];
      }
    } finally {
      reading = false;
    }
  }

  let lastCursor, hoverUntil = 0;
  function paused() {
    if (dragOffset) return true;
    const cursor = screen.getCursorScreenPoint(), bounds = window.getContentBounds();
    const x = cursor.x - bounds.x, y = cursor.y - bounds.y;
    if (x < 0 || y < 0 || x >= bounds.width || y >= bounds.height) {
      lastCursor = null;
      return false;
    }
    // Keep a moving target still briefly while the pointer crosses the
    // transparent margin. X11 continues to pass clicks through that margin.
    if (!lastCursor || cursor.x !== lastCursor.x || cursor.y !== lastCursor.y) {
      hoverUntil = now() + 350;
      lastCursor = {x:cursor.x,y:cursor.y};
    }
    return now() < hoverUntil || contains(x,y);
  }
  function tick() {
    if (stopped || window.isDestroyed()) return;
    if (!dragOffset) return refresh();
    const cursor = screen.getCursorScreenPoint();
    const work = screen.getDisplayNearestPoint(cursor).workArea;
    const bounds = window.getBounds();
    const clamp = (v, start, room) => Math.max(start, Math.min(v, start + Math.max(0,room)));
    const x = clamp(cursor.x - dragOffset.x, work.x, work.width - bounds.width);
    const y = clamp(cursor.y - dragOffset.y, work.y, work.height - bounds.height);
    if (bounds.x !== x || bounds.y !== y) move(x,y);
  }
  function drag(enabled, u, v) {
    if (stopped || window.isDestroyed()) return false;
    if (enabled !== true) {
      tick();
      dragOffset = null;
      return false;
    }
    if (![u,v].every(value=>Number.isFinite(value) && value >= 0 && value < 1)) return false;
    const content = window.getContentBounds(), bounds = window.getBounds();
    const x = Math.round(u * content.width), y = Math.round(v * content.height);
    if (!contains(x,y) && !contains(x,y-1)) return false;
    dragOffset = {x:x + content.x - bounds.x, y:y + content.y - bounds.y};
    tick();
    return true;
  }
  function reset() {
    stopped = true;
    shape = [];
    dragOffset = null;
    if (window.isDestroyed()) return;
    window.setShape([]);
  }
  return {tick,drag,reset,paused};
}
