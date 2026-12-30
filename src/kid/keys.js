/**
 * Works out which color button was pressed.
 *
 * TVs and remotes disagree about this. Most send 403 to 406. Some send another
 * set, and no code for red is known in it. YouTube's page can also move the code
 * from `keyCode` to `charCode`. So this looks in every place, and the Kids menu
 * can learn the buttons of a remote that fits none of them.
 */

export const COLOR_NAMES = ['red', 'green', 'yellow', 'blue'];

const STORAGE_KEY = 'ytaf-kid-buttons';

const BY_CODE = { 403: 'red', 404: 'green', 405: 'yellow', 406: 'blue' };

/** The other set. As a `keyCode` these can be ordinary keyboard keys. */
const BY_OTHER_CODE = { 172: 'green', 170: 'yellow', 167: 'blue', 191: 'blue' };

const BY_NAME = {
  ColorF0Red: 'red',
  ColorF1Green: 'green',
  ColorF2Yellow: 'yellow',
  ColorF3Blue: 'blue'
};

/** Keys that move around or type, which can never become a color button. */
const TAKEN = new Set([0, 8, 13, 27, 37, 38, 39, 40, 461]);

/** Reads the saved buttons, leaving out anything that makes no sense. */
export function readButtons(text) {
  const out = {};
  try {
    const saved = JSON.parse(text);
    for (const code in saved) {
      if (canLearn(Number(code)) && COLOR_NAMES.includes(saved[code])) {
        out[code] = saved[code];
      }
    }
  } catch {
    // Nothing saved yet, or not readable.
  }
  return out;
}

export function canLearn(code) {
  return Number.isInteger(code) && code > 0 && !TAKEN.has(code);
}

/** The number that stands for a press, whichever field the TV put it in. */
export const codeOf = (evt) => evt.charCode || evt.keyCode || evt.which || 0;

let learned = {};

export function loadButtons() {
  learned = readButtons(window.localStorage.getItem(STORAGE_KEY));
}

export function saveButtons(buttons) {
  learned = { ...buttons };
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(learned));
}

/**
 * @param {KeyboardEvent} evt
 * @param {boolean} [onlyColors] true while nothing can be typed, as in a puzzle
 * @param {Record<string, string>} [own] Buttons that this TV was taught
 * @returns {'red' | 'green' | 'yellow' | 'blue' | null}
 */
export function colorOf(evt, onlyColors = false, own = learned) {
  const { charCode, keyCode } = evt;
  return (
    own[charCode] ??
    own[keyCode] ??
    BY_CODE[charCode] ??
    BY_CODE[keyCode] ??
    BY_NAME[evt.key] ??
    BY_OTHER_CODE[charCode] ??
    (onlyColors ? BY_OTHER_CODE[keyCode] : null) ??
    null
  );
}
