import type {Style} from './appearancePreferences';

type ArtworkTransition = {
  layer: HTMLElement;
  artwork: string;
  background: string;
  timeout: number;
  animation?: Animation;
};

let running: ArtworkTransition | undefined;

export function finishAppearanceTransition() {
  if (!running) return;

  const {layer, timeout, animation} = running;
  running = undefined;
  window.clearTimeout(timeout);
  animation?.cancel();
  layer.hidden = true;
  layer.style.removeProperty('background');
}

export function applyAppearanceTransition(style: Style, apply: () => void, animate: boolean) {
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  if (!animate || style.uiMotion === 'off' || motion.matches || document.querySelector('dialog:modal')) {
    finishAppearanceTransition();
    apply();
    return;
  }

  const layer = document.querySelector<HTMLElement>('.landing-hero > .appearance-art-outgoing');
  const hero = layer?.parentElement;
  if (!hero || !layer) {
    finishAppearanceTransition();
    apply();
    return;
  }

  const previous = getComputedStyle(hero);
  const loading = running?.layer === layer && !running.animation ? running : undefined;
  const previousArtwork = loading?.artwork ?? previous.getPropertyValue('--landing-art');
  const previousBackground = loading?.background ?? previous.background;
  finishAppearanceTransition();
  apply();

  const artwork = getComputedStyle(hero).getPropertyValue('--landing-art');
  const source = artwork.match(/^\s*url\(["']?([^"')]+)["']?\)\s*$/)?.[1];
  if (artwork === previousArtwork || !source || !previousBackground) return;

  layer.style.background = previousBackground;
  layer.hidden = false;
  const transition: ArtworkTransition = {
    layer,
    artwork: previousArtwork,
    background: previousBackground,
    timeout: window.setTimeout(finishAppearanceTransition, 480),
  };
  running = transition;

  const image = new Image();
  image.src = source;
  void image.decode().then(() => {
    if (running !== transition) return;
    if (!layer.isConnected || motion.matches || document.hidden) {
      finishAppearanceTransition();
      return;
    }

    window.clearTimeout(transition.timeout);
    transition.animation = layer.animate([{opacity: 1}, {opacity: 0}], {
      duration: style.uiMotion === 'low' ? 120 : 220,
      easing: 'ease-out',
    });
    return transition.animation.finished;
  }).catch(() => {}).finally(() => {
    if (running === transition) finishAppearanceTransition();
  });
}
