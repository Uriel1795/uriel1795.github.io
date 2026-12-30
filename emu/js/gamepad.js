// Reads controllers, applies the player's button mapping and gives the result to the core.
//
// A mapping goes from a PS2 input to a source on the controller:
//   { button: 3 }                   a button (triggers give their analog value)
//   { axis: 1, rest: 0, end: -1 }   an axis moving from its rest position to one end
// Mappings are saved in this browser, one for each controller model.

// bit: position in the core's CControllerInfo::BUTTON enum
export const BUTTONS = [
  { id: 'cross', label: 'Cross ✕', bit: 13 },
  { id: 'circle', label: 'Circle ○', bit: 12 },
  { id: 'square', label: 'Square □', bit: 10 },
  { id: 'triangle', label: 'Triangle △', bit: 11 },
  { id: 'l1', label: 'L1', bit: 14 },
  { id: 'r1', label: 'R1', bit: 17 },
  { id: 'l2', label: 'L2', bit: 15 },
  { id: 'r2', label: 'R2', bit: 18 },
  { id: 'l3', label: 'L3 (stick click)', bit: 16 },
  { id: 'r3', label: 'R3 (stick click)', bit: 19 },
  { id: 'select', label: 'Select', bit: 8 },
  { id: 'start', label: 'Start', bit: 9 },
  { id: 'up', label: 'D-pad up', bit: 4 },
  { id: 'down', label: 'D-pad down', bit: 5 },
  { id: 'left', label: 'D-pad left', bit: 6 },
  { id: 'right', label: 'D-pad right', bit: 7 },
];
export const STICKS = [
  { id: 'lUp', label: 'Left stick up' }, { id: 'rUp', label: 'Right stick up' },
  { id: 'lDown', label: 'Left stick down' }, { id: 'rDown', label: 'Right stick down' },
  { id: 'lLeft', label: 'Left stick left' }, { id: 'rLeft', label: 'Right stick left' },
  { id: 'lRight', label: 'Left stick right' }, { id: 'rRight', label: 'Right stick right' },
];

const button = (index) => ({ button: index });
const axis = (index, end) => ({ axis: index, rest: 0, end });
const DEFAULT_MAP = {
  cross: button(0), circle: button(1), square: button(2), triangle: button(3),
  l1: button(4), r1: button(5), l2: button(6), r2: button(7),
  select: button(8), start: button(9), l3: button(10), r3: button(11),
  up: button(12), down: button(13), left: button(14), right: button(15),
  lLeft: axis(0, -1), lRight: axis(0, 1), lUp: axis(1, -1), lDown: axis(1, 1),
  rLeft: axis(2, -1), rRight: axis(2, 1), rUp: axis(3, -1), rDown: axis(3, 1),
};
const DEFAULT_DEADZONE = 0.15;
const PRESSED = 0.5;
const NEUTRAL_AXES = 0x7f7f7f7f;

const NAMES = {
  playstation: ['✕', '○', '□', '△', 'L1', 'R1', 'L2', 'R2', 'Create/Share', 'Options', 'L3', 'R3'],
  nintendo: ['B', 'A', 'Y', 'X', 'L', 'R', 'ZL', 'ZR', '−', '+', 'Left stick click', 'Right stick click'],
  xbox: ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'View', 'Menu', 'Left stick click', 'Right stick click'],
};
const DPAD = ['D-pad up', 'D-pad down', 'D-pad left', 'D-pad right'];

export const padName = (pad) => pad.id.replace(/\s*\((?=.*(standard|vendor)).*$/i, '').trim() || 'Controller';

export function sourceName(source, pad) {
  if (!source) return 'Not set';
  const standard = pad.mapping === 'standard';
  if (source.axis === undefined) {
    if (!standard) return `Button ${source.button}`;
    const brand = /054c|dualsense|dualshock|playstation|wireless controller/i.test(pad.id) && !/xbox/i.test(pad.id)
      ? 'playstation' : /057e|nintendo|pro controller|joy-con/i.test(pad.id) ? 'nintendo' : 'xbox';
    return [...NAMES[brand], ...DPAD][source.button] ?? `Button ${source.button}`;
  }
  if (!standard || source.axis > 3) return `Axis ${source.axis} ${source.end < 0 ? '−' : '+'}`;
  const directions = source.axis % 2 ? ['up', 'down'] : ['left', 'right'];
  return `${source.axis < 2 ? 'Left' : 'Right'} stick ${directions[source.end < 0 ? 0 : 1]}`;
}

const sameSource = (a, b) =>
  !!a && !!b && a.button === b.button && a.axis === b.axis && a.end === b.end;

// 0 to 1
function readSource(pad, source) {
  if (!source) return 0;
  if (source.axis === undefined) {
    const state = pad.buttons[source.button];
    return state ? Math.max(state.value, state.pressed ? 1 : 0) : 0;
  }
  const value = ((pad.axes[source.axis] ?? source.rest) - source.rest) / (source.end - source.rest);
  return Math.min(Math.max(value, 0), 1);
}

// Ignores small movements around the center, then uses the full range for the rest.
function applyDeadzone(x, y, deadzone) {
  const length = Math.hypot(x, y);
  if (length <= deadzone) return [0, 0];
  const scale = Math.min((length - deadzone) / (1 - deadzone), 1) / length;
  return [x * scale, y * scale];
}

const toByte = (value) => Math.round(127 + value * (value < 0 ? 127 : 128));

export class Gamepads {
  constructor(onChange) {
    this.onChange = onChange;
    this.core = null;
    this.touch = null; // on-screen controller, for player 1
    this.suspended = false; // while the mapping window is open
    this.players = [null, null]; // index of the controller used by each player
    this.profiles = new Map();
    addEventListener('gamepaddisconnected', (e) => {
      const player = this.players.indexOf(e.gamepad.index);
      if (player === -1) return;
      this.players[player] = null;
      this.send(player, 0, NEUTRAL_AXES);
      this.onChange();
    });
    // Polling stops when the page is hidden, so don't leave buttons held down
    document.addEventListener('visibilitychange', () => document.hidden && this.release());
    const poll = () => {
      this.poll();
      requestAnimationFrame(poll);
    };
    requestAnimationFrame(poll);
  }

  getPad(player) {
    const index = this.players[player];
    return index === null ? null : navigator.getGamepads()[index] ?? null;
  }

  profile(pad) {
    let profile = this.profiles.get(pad.id);
    if (!profile) {
      profile = { map: structuredClone(DEFAULT_MAP), deadzone: DEFAULT_DEADZONE };
      try {
        const saved = JSON.parse(localStorage.getItem(`gamepad:${pad.id}`));
        if (saved?.map) profile = { map: { ...profile.map, ...saved.map }, deadzone: saved.deadzone ?? DEFAULT_DEADZONE };
      } catch { /* storage is blocked or damaged, use defaults */ }
      this.profiles.set(pad.id, profile);
    }
    return profile;
  }

  save(pad) {
    try {
      localStorage.setItem(`gamepad:${pad.id}`, JSON.stringify(this.profile(pad)));
      return true;
    } catch {
      return false;
    }
  }

  assign(pad, id, source) {
    const { map } = this.profile(pad);
    // If something else was using it, exchange them so that nothing ends up with two jobs
    const other = Object.keys(map).find((key) => key !== id && sameSource(map[key], source));
    if (other) map[other] = map[id];
    map[id] = source;
    return this.save(pad);
  }

  reset(pad) {
    this.profiles.set(pad.id, { map: structuredClone(DEFAULT_MAP), deadzone: DEFAULT_DEADZONE });
    return this.save(pad);
  }

  // Values of every PS2 input for this controller
  read(pad) {
    const { map, deadzone } = this.profile(pad);
    const value = (id) => readSource(pad, map[id]);
    let buttons = 0;
    for (const { id, bit } of BUTTONS) if (value(id) >= PRESSED) buttons |= 1 << bit;
    const left = applyDeadzone(value('lRight') - value('lLeft'), value('lDown') - value('lUp'), deadzone);
    const right = applyDeadzone(value('rRight') - value('rLeft'), value('rDown') - value('rUp'), deadzone);
    return { buttons: buttons >>> 0, left, right };
  }

  send(player, buttons, axes) {
    this.core?.setPadState(player, buttons, axes);
  }

  release() {
    this.players.forEach((_, player) => this.send(player, 0, NEUTRAL_AXES));
  }

  poll() {
    // Controllers join in the order they press a button
    for (const pad of navigator.getGamepads()) {
      if (!pad?.connected || this.players.includes(pad.index)) continue;
      const free = this.players.indexOf(null);
      if (free === -1 || !pad.buttons.some((b) => b.pressed)) continue;
      this.players[free] = pad.index;
      this.onChange();
    }
    if (this.suspended || document.hidden) return;
    this.players.forEach((_, player) => {
      const pad = this.getPad(player);
      const touch = player === 0 && this.touch?.active ? this.touch : null;
      if (!pad && !touch) return;
      let { buttons, left, right } = pad ? this.read(pad) : touch;
      if (pad && touch) {
        buttons |= touch.buttons;
        if (touch.left.some(Boolean)) left = touch.left;
        if (touch.right.some(Boolean)) right = touch.right;
      }
      const [lx, ly, rx, ry] = [...left, ...right].map(toByte);
      this.send(player, buttons >>> 0, (lx | (ly << 8) | (rx << 16) | (ry << 24)) >>> 0);
    });
  }
}

// Waits for the next thing the player presses or moves. Things already held don't count.
export class SourceDetector {
  constructor(pad) {
    this.axes = pad.axes.map((value) => Math.round(value)); // triggers can rest at -1
    this.held = pad.buttons.map((b) => b.pressed);
  }

  detect(pad) {
    for (const [i, state] of pad.buttons.entries()) {
      if (!state.pressed) this.held[i] = false;
      else if (!this.held[i]) return { button: i };
    }
    for (const [i, value] of pad.axes.entries()) {
      if (Math.abs(value) > 1.01) continue; // some d-pads use values like this for "not pressed"
      const rest = this.axes[i];
      if (Math.abs(value - rest) > 0.6) return { axis: i, rest, end: value > rest ? 1 : -1 };
    }
    return null;
  }
}
