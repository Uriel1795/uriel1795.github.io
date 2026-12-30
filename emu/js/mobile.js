// Fullscreen that also works on phones, and what else playing on one needs.

export const isTouchDevice = matchMedia('(pointer: coarse)').matches;
const isInstalled = navigator.standalone || matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches;

// iPhones only allow videos in fullscreen. There, the game covers the page instead, and the
// browser's own bars only go away when the page was added to the home screen.
export class Fullscreen {
  constructor(element, onChange) {
    this.element = element;
    this.onChange = onChange;
    this.active = false;
    this.request = element.requestFullscreen ?? element.webkitRequestFullscreen;
    for (const type of ['fullscreenchange', 'webkitfullscreenchange']) {
      document.addEventListener(type, () => this.set(!!this.current));
    }
  }

  get current() {
    return document.fullscreenElement ?? document.webkitFullscreenElement;
  }

  get needsHomeScreen() {
    return isTouchDevice && !this.request && !isInstalled;
  }

  async enter() {
    if (isTouchDevice || !this.request) this.set(true); // right away, even if the browser refuses the rest
    if (!this.request || isInstalled) return;
    try {
      await this.request.call(this.element, { navigationUI: 'hide' });
      if (isTouchDevice) await screen.orientation.lock('landscape');
    } catch { /* not allowed at this moment, or this device can't turn the screen */ }
  }

  exit() {
    if (this.current) (document.exitFullscreen ?? document.webkitExitFullscreen).call(document);
    this.set(false);
  }

  set(active) {
    if (active === this.active) return;
    this.active = active;
    this.element.classList.toggle('filling', active);
    document.documentElement.classList.toggle('playing', active);
    this.onChange(active);
  }
}

// Phones turn their screen off when nobody touches it, which happens with a controller.
export function keepScreenOn() {
  if (!navigator.wakeLock) return;
  const request = () => !document.hidden && navigator.wakeLock.request('screen').catch(() => {});
  document.addEventListener('visibilitychange', request);
  request();
}

// Has to be called before the core creates its sound output. Phones stop the sound when a call comes in
// or when another app is opened, and only let it start again after a touch.
export function setupSound() {
  // Play even when the iPhone's ring switch is on silent, like videos do
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch {}

  const contexts = [];
  for (const name of ['AudioContext', 'webkitAudioContext']) {
    const Original = window[name];
    if (!Original) continue;
    window[name] = class extends Original {
      constructor(...args) {
        super(...args);
        contexts.push(this);
      }
    };
  }
  const resume = () => {
    for (const context of contexts) {
      if (context.state !== 'running' && context.state !== 'closed') context.resume().catch(() => {});
    }
  };
  for (const type of ['pointerup', 'touchend', 'keydown']) addEventListener(type, resume, true);
  document.addEventListener('visibilitychange', () => document.hidden || resume());
}
