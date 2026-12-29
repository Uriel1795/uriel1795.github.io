// Keyboard: the core listens for keyboard events on the canvas by itself. It expects codes
// named "Key1" for the shoulder buttons, but browsers send "Digit1", so translate those.
const DIGITS = {
  Digit1: 'Key1', Digit2: 'Key2', Digit3: 'Key3',
  Digit8: 'Key8', Digit9: 'Key9', Digit0: 'Key0',
};
const HANDLED = new Set([
  'Enter', 'Backspace', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
]);

export function setupKeyboard(canvas) {
  for (const type of ['keydown', 'keyup']) {
    canvas.addEventListener(type, (e) => {
      if (!e.isTrusted) return; // one of ours
      if (DIGITS[e.code]) {
        e.preventDefault();
        if (!e.repeat) canvas.dispatchEvent(new KeyboardEvent(type, { code: DIGITS[e.code] }));
      } else if (HANDLED.has(e.code)) {
        e.preventDefault(); // stop the arrow keys scrolling the page
      }
    });
  }
}
