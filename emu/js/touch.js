// On-screen controller for phones and tablets. It plays as player 1 and is only there in fullscreen.
import { BUTTONS } from './gamepad.js';

const NEUTRAL = [0, 0];
const STICK_RANGE = 0.38; // part of the stick's size the thumb has to move for full speed
const DPAD_CENTER = 0.12; // part of the d-pad's size where nothing is pressed
const REACH = 1.35;       // buttons can be hit a bit outside of what is drawn

const bits = Object.fromEntries(BUTTONS.map(({ id, bit }) => [id, 1 << bit]));

export class TouchControls {
  constructor(root) {
    this.root = root;
    this.fingers = new Map(); // what each finger is doing
    this.buttons = 0;
    this.left = NEUTRAL;
    this.right = NEUTRAL;

    root.addEventListener('pointerdown', (e) => {
      const control = this.find(e);
      if (!control) return;
      e.preventDefault();
      root.setPointerCapture(e.pointerId);
      this.fingers.set(e.pointerId, { control, x: e.clientX, y: e.clientY });
      this.update();
    });
    root.addEventListener('pointermove', (e) => {
      const finger = this.fingers.get(e.pointerId);
      if (!finger) return;
      finger.x = e.clientX;
      finger.y = e.clientY;
      // Thumbs can slide from a button to the next one, but don't leave a stick or the d-pad
      if (finger.control.dataset.button) {
        const next = this.find(e);
        if (next?.dataset.button) finger.control = next;
      }
      this.update();
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      root.addEventListener(type, (e) => this.fingers.delete(e.pointerId) && this.update());
    }
    // No text selection, zoom or menu when holding a button
    for (const type of ['contextmenu', 'touchstart', 'dblclick']) {
      root.addEventListener(type, (e) => e.cancelable && e.preventDefault(), { passive: false });
    }
    document.addEventListener('visibilitychange', () => document.hidden && this.release());
  }

  get active() {
    return !this.root.hidden;
  }

  show(visible) {
    if (this.root.hidden === !visible) return;
    this.root.hidden = !visible;
    this.release();
  }

  release() {
    this.fingers.clear();
    this.update();
  }

  // The control under a finger, or the closest one it's almost touching
  find({ clientX, clientY }) {
    let best = null;
    let bestDistance = REACH;
    for (const control of this.root.querySelectorAll('[data-button], [data-pad]')) {
      const box = control.getBoundingClientRect();
      const x = (clientX - (box.left + box.width / 2)) / (box.width / 2);
      const y = (clientY - (box.top + box.height / 2)) / (box.height / 2);
      const distance = Math.max(Math.abs(x), Math.abs(y));
      if (distance < bestDistance) [best, bestDistance] = [control, distance];
    }
    return best;
  }

  update() {
    let buttons = 0;
    const sticks = { left: NEUTRAL, right: NEUTRAL };
    const pressed = new Set();
    for (const { control, x, y } of this.fingers.values()) {
      const { button, pad } = control.dataset;
      pressed.add(control);
      if (button) {
        buttons |= bits[button];
        continue;
      }
      const box = control.getBoundingClientRect();
      const dx = (x - (box.left + box.width / 2)) / box.width;
      const dy = (y - (box.top + box.height / 2)) / box.height;
      const length = Math.hypot(dx, dy);
      if (pad === 'dpad') {
        if (length < DPAD_CENTER) continue;
        // Eight directions, diagonals press two buttons
        const direction = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) & 7;
        if ([7, 0, 1].includes(direction)) buttons |= bits.right;
        if ([1, 2, 3].includes(direction)) buttons |= bits.down;
        if ([3, 4, 5].includes(direction)) buttons |= bits.left;
        if ([5, 6, 7].includes(direction)) buttons |= bits.up;
      } else {
        const scale = 1 / Math.max(length, STICK_RANGE);
        sticks[pad] = [dx * scale, dy * scale];
      }
    }
    this.buttons = buttons >>> 0;
    this.left = sticks.left;
    this.right = sticks.right;

    for (const control of this.root.querySelectorAll('[data-button], [data-pad]')) {
      control.classList.toggle('on', pressed.has(control));
    }
    for (const id of ['up', 'down', 'left', 'right']) {
      this.root.querySelector(`[data-arrow="${id}"]`).classList.toggle('on', !!(buttons & bits[id]));
    }
    for (const pad of ['left', 'right']) {
      const [x, y] = sticks[pad];
      this.root.querySelector(`[data-pad="${pad}"] i`).style.transform =
        `translate(${x * 70}%, ${y * 70}%)`;
    }
  }
}
