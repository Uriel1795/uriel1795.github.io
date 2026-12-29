// The Controller window: shows what each PS2 button is mapped to, and changes it.
import { BUTTONS, STICKS, SourceDetector, padName, sourceName } from './gamepad.js';

const $ = (id) => document.getElementById(id);

export function setupGamepadDialog(gamepads, onClose) {
  const dialog = $('padDialog');
  const rows = new Map();
  let player = 0;
  let shownPad = null; // id of the controller being shown
  let listening = null; // { id, detector, rest: [ids to do next] }

  const pad = () => gamepads.getPad(player);

  function stopListening() {
    if (listening) rows.get(listening.id).classList.remove('listening');
    listening = null;
    refresh();
  }

  function listen(id, rest = []) {
    if (!pad()) return;
    if (listening) rows.get(listening.id).classList.remove('listening');
    listening = { id, rest, detector: new SourceDetector(pad()) };
    const row = rows.get(id);
    row.classList.add('listening');
    row.querySelector('kbd').textContent = 'Press it now…';
    row.focus();
    row.scrollIntoView({ block: 'nearest' });
    $('padHelp').textContent = 'Press the button, or move the stick, on your controller. Esc cancels.';
  }

  function buildList(container, inputs) {
    for (const { id, label } of inputs) {
      const row = document.createElement('button');
      row.className = 'map';
      row.dataset.id = id;
      const name = document.createElement('span');
      name.textContent = label;
      row.append(name, document.createElement('kbd'));
      row.onclick = () => (listening?.id === id ? stopListening() : listen(id));
      rows.set(id, row);
      container.append(row);
    }
  }
  buildList($('padButtons'), BUTTONS);
  buildList($('padSticks'), STICKS);

  function refresh() {
    const current = pad();
    shownPad = current?.id ?? null;
    $('padNone').hidden = !!current;
    $('padSettings').hidden = !current;
    $('padAll').hidden = $('padReset').hidden = !current;
    [...$('padPlayers').children].forEach((tab, i) => {
      const other = gamepads.getPad(i);
      tab.textContent = `Player ${i + 1}: ${other ? padName(other) : 'none'}`;
      tab.setAttribute('aria-pressed', i === player);
    });
    if (!current) return;
    const { map, deadzone } = gamepads.profile(current);
    for (const [id, row] of rows) {
      if (listening?.id === id) continue;
      const text = sourceName(map[id], current);
      row.querySelector('kbd').textContent = text;
      row.querySelector('kbd').classList.toggle('unset', !map[id]);
    }
    if (!listening) $('padHelp').textContent = 'Click a PS2 button, then press what you want to use for it. Rows light up as you press them.';
    $('padDeadzone').value = Math.round(deadzone * 100);
    $('padDeadzoneValue').textContent = `${Math.round(deadzone * 100)}%`;
  }

  const saved = (ok) => {
    $('padSaved').textContent = ok ? 'Saved' : "Your browser is blocking storage, so this won't be remembered.";
  };

  function update() {
    if (!dialog.open) return;
    requestAnimationFrame(update);
    const current = pad();
    if ((current?.id ?? null) !== shownPad) {
      listening = null;
      rows.forEach((row) => row.classList.remove('listening'));
      refresh();
    }
    if (!current) return;

    if (listening) {
      const source = listening.detector.detect(current);
      if (source) {
        const { id, rest } = listening;
        saved(gamepads.assign(current, id, source));
        stopListening();
        // A new detector ignores what is still held. Sticks need time to return to the center.
        if (rest.length) setTimeout(() => dialog.open && !listening && listen(rest[0], rest.slice(1)), 450);
      }
      return;
    }

    const { buttons, left, right } = gamepads.read(current);
    for (const { id, bit } of BUTTONS) rows.get(id).classList.toggle('on', !!(buttons & (1 << bit)));
    const moved = { lLeft: -left[0], lRight: left[0], lUp: -left[1], lDown: left[1], rLeft: -right[0], rRight: right[0], rUp: -right[1], rDown: right[1] };
    for (const id in moved) rows.get(id).classList.toggle('on', moved[id] > 0.3);
    for (const [name, [x, y]] of [['padLeft', left], ['padRight', right]]) {
      $(name).firstElementChild.style.transform = `translate(${x * 24}px, ${y * 24}px)`;
    }
  }

  [...$('padPlayers').children].forEach((tab, i) => {
    tab.onclick = () => {
      player = i;
      stopListening();
    };
  });
  $('padAll').onclick = () => {
    const [first, ...rest] = [...BUTTONS, ...STICKS].map((input) => input.id);
    listen(first, rest);
  };
  $('padReset').onclick = () => {
    saved(gamepads.reset(pad()));
    stopListening();
  };
  $('padDeadzone').oninput = (e) => {
    gamepads.profile(pad()).deadzone = e.target.value / 100;
    saved(gamepads.save(pad()));
    refresh();
  };
  $('padClose').onclick = () => dialog.close();
  dialog.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !listening) return;
    e.preventDefault(); // cancel the change, not the window
    stopListening();
  });
  dialog.addEventListener('close', () => {
    if (listening) stopListening();
    gamepads.suspended = false;
    onClose();
  });

  return {
    open() {
      gamepads.suspended = true; // the game shouldn't react to buttons pressed here
      gamepads.release();
      $('padSaved').textContent = '';
      dialog.showModal();
      refresh();
      update();
    },
    refresh: () => dialog.open && refresh(),
  };
}
