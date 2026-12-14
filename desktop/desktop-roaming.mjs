import {execFile} from 'node:child_process';

export function supportsRoaming(platform, env) {
  return platform === 'linux' && env.XDG_SESSION_TYPE === 'x11' && /^(unix\/)?(:\d+)(\.\d+)?$/.test(env.DISPLAY ?? '') &&
    (env.XDG_CURRENT_DESKTOP ?? '').toUpperCase().split(':').includes('KDE') &&
    env.MYSTICEGO_PERSONAL_COMPANION === '1' && env.MYSTICEGO_DESKTOP_SCOPE === 'audit' &&
    env.MYSTICEGO_AVATAR_HANDOFF !== '1' && !env.MYSTICEGO_DESKTOP_DEV_URL;
}

// Only the station launcher supplies the exact origin that authenticated the current owner.
export function companionLoginOrigin(env, bundled) {
  const personal = env.MYSTICEGO_PERSONAL_COMPANION === '1' && env.MYSTICEGO_DESKTOP_SCOPE === 'audit' &&
    env.MYSTICEGO_AVATAR_HANDOFF !== '1' && bundled;
  const raw = personal ? env.MYSTICEGO_PERSONAL_AUTH : env.MYSTICEGO_DESKTOP_AUTH_URL || 'http://127.0.0.1:5400';
  const url = new URL(raw);
  const loopback = ['127.0.0.1','localhost','[::1]'].includes(url.hostname);
  if (url.username || url.password || url.hash || url.search || url.pathname !== '/' ||
      !(url.protocol === 'https:' && (personal || loopback) || url.protocol === 'http:' && loopback))
    throw Error('Для входа требуется HTTPS-адрес центра владельца или локальная служба Auth.');
  return url.origin;
}

const clamp = (value, low, high) => Math.min(Math.max(low, high), Math.max(low, value));
const roles = new Set(['button', 'tab', 'menu', 'toolbar']);

export function chooseDestination(snapshot, work, bounds, toDip, index) {
  const right = work.x + work.width - bounds.width;
  const floor = work.y + work.height - bounds.height;
  const options = [];
  // Remain on the current display. Both native rectangles and Electron points have absolute origins.
  for (const element of (snapshot?.status === 'ok' || snapshot?.status === 'partial' ? snapshot.elements ?? [] : [])) {
    if (!roles.has(element?.role) || ![element.x, element.y, element.width, element.height].every(Number.isSafeInteger) ||
        element.width <= 0 || element.height <= 0) continue;
    const center = toDip({x:element.x + Math.floor(element.width / 2), y:element.y});
    if (center.x < work.x || center.x >= work.x + work.width || center.y < work.y || center.y >= work.y + work.height) continue;
    const bottom = toDip({x:element.x, y:element.y + element.height}).y;
    const beside = center.y - bounds.height >= work.y ? center.y - bounds.height : bottom;
    options.push({x:clamp(center.x - Math.floor(bounds.width / 2), work.x, right),
      y:clamp(beside, work.y, floor), kind:'element'});
  }
  if (options.length) return options[index % options.length];
  const frame = snapshot?.windows?.[0];
  if (frame && ['ok','partial'].includes(snapshot.status) &&
      [frame.x, frame.y, frame.width, frame.height].every(Number.isSafeInteger) && frame.width > 0 && frame.height > 0) {
    const top = toDip({x:frame.x, y:frame.y});
    const bottom = toDip({x:frame.x + frame.width, y:frame.y + frame.height});
    const leftEdge = Math.max(top.x, work.x), rightEdge = Math.min(bottom.x, work.x + work.width);
    if (rightEdge > leftEdge && top.y < work.y + work.height && bottom.y > work.y) {
      const edge = index % 2 ? leftEdge : rightEdge - bounds.width;
      const y = top.y - bounds.height >= work.y ? top.y - bounds.height : bottom.y;
      return {x:clamp(edge, work.x, right), y:clamp(y, work.y, floor), kind:'window'};
    }
  }
  return {
    x:bounds.x - work.x < (right - work.x) / 2 ? Math.max(work.x, right) : work.x,
    y:Math.max(work.y, floor), kind:'desktop'
  };
}

export function stepTowards(bounds, target) {
  const dx = target.x - bounds.x, dy = target.y - bounds.y;
  const length = Math.hypot(dx, dy);
  const step = length > 8 ? 8 / length : 1;
  return {x:Math.round(bounds.x + dx * step), y:Math.round(bounds.y + dy * step)};
}

export function readGeometry(script, signal, figureId) {
  return new Promise(resolve => {
    const args = ['-I', script, '--snapshot'];
    if (figureId !== undefined) args.push(String(figureId));
    execFile('/usr/bin/python3', args, {signal, timeout:2700, maxBuffer:65536}, (error, stdout) => {
      if (error) return resolve(null);
      try { resolve(JSON.parse(stdout)); } catch { resolve(null); }
    });
  });
}

// Only the main process receives the snapshot. The renderer receives animation names.
export function startRoaming({window, screen, snapshot, onMotion, onStatus, move, paused = () => false}) {
  const controller = new AbortController();
  let covered = false;
  let target, lastDisplay, index = 0, lastMotion = '', nextRead = 0, perchUntil = 0, busy = false;
  function animate(motion) {
    if (motion !== lastMotion) { lastMotion = motion; onMotion(motion); }
  }
  async function tick() {
    if (busy || paused() || controller.signal.aborted || window.isDestroyed()) return;
    busy = true;
    try {
      const now = Date.now();
      const bounds = window.getBounds();
      const display = screen.getDisplayMatching(bounds);
      const work = display.workArea;
      const workKey = [display.id, work.x, work.y, work.width, work.height].join(',');
      if (workKey !== lastDisplay) { target = null; lastDisplay = workKey; }
      if ((!target && !covered) || now >= nextRead) {
        const data = await snapshot(controller.signal);
        if (controller.signal.aborted || paused() || window.isDestroyed()) return;
        covered = data?.reason === 'covered';
        if (covered) {
          target = null;
          perchUntil = 0;
          nextRead = Date.now() + 1200;
          onStatus('Фигура за активным окном. Переключите окно или выйдите из полноэкранного режима');
          animate('perch');
          return;
        }
        const selected = chooseDestination(data, work, bounds, point => screen.screenToDipPoint(point), index);
        onStatus({element:'Прогулка у элементов окна', window:'Прогулка у границы активного окна',
          desktop:'Прогулка по рабочей области'}[selected.kind]);
        if (!target || selected.kind !== 'desktop' || target.kind !== 'desktop') target = selected;
        nextRead = Date.now() + 2400;
      }
      if (covered) return;
      if (bounds.x === target.x && bounds.y === target.y) {
        if (target.kind !== 'desktop' && !perchUntil) perchUntil = now + 1800;
        if (now >= perchUntil) { index++; target = null; perchUntil = 0; }
        animate('perch');
      } else {
        perchUntil = 0;
        const p = stepTowards(bounds, target);
        move(p.x,p.y);
        animate('walk');
      }
    } catch {
      onStatus('Геометрия окна недоступна');
      nextRead = Date.now() + 2400;
    } finally { busy = false; }
  }
  const timer = setInterval(tick, 50);
  void tick();
  return () => { clearInterval(timer); controller.abort(); };
}
