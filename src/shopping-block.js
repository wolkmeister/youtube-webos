/**
 * Strips YouTube Shopping / product overlays (the "buy this" cards with QR codes)
 * from API responses before the player sees them.
 *
 * YouTube's renderer names vary by client and change over time, so this matches
 * on key names instead of fixed paths. Anything removed is logged with
 * "[shopping-block]" so new names can be spotted in the console.
 */
import { configRead } from './config';

const SHOPPING_KEY = /shopping|productsinvideo|productlist|productitem|merchandise|merchshelf/i;

function strip(node, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 50) return;

  if (Array.isArray(node)) {
    for (let i = node.length - 1; i >= 0; i--) {
      const el = node[i];
      // Drop array entries that are just a wrapper around a shopping renderer.
      if (el && typeof el === 'object' && !Array.isArray(el)) {
        const keys = Object.keys(el);
        if (keys.length && keys.every((k) => SHOPPING_KEY.test(k))) {
          console.info('[shopping-block] removed item', keys.join(','));
          node.splice(i, 1);
          continue;
        }
      }
      strip(el, depth + 1);
    }
    return;
  }

  for (const key of Object.keys(node)) {
    if (SHOPPING_KEY.test(key)) {
      console.info('[shopping-block] removed', key);
      delete node[key];
    } else {
      strip(node[key], depth + 1);
    }
  }
}

const origParse = JSON.parse;
JSON.parse = function () {
  const r = origParse.apply(this, arguments);
  if (r && typeof r === 'object' && configRead('enableAdBlock')) {
    strip(r);
  }
  return r;
};
