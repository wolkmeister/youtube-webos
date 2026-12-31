/** Small helpers for building the page, shared by everything that draws. */
const SVG = 'http://www.w3.org/2000/svg';

export const PAINT = {
  red: '#e5342b',
  green: '#1fa84a',
  yellow: '#ffd21f',
  blue: '#2277e6'
};

export function el(className, parent, tag = 'div') {
  const node = document.createElement(tag);
  node.className = className;
  parent?.appendChild(node);
  return node;
}

export function svg(tag, attrs, parent) {
  const node = document.createElementNS(SVG, tag);
  for (const key in attrs) node.setAttribute(key, String(attrs[key]));
  parent?.appendChild(node);
  return node;
}

export function empty(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

/** In a 100 by 100 box. */
export const HEART =
  'M50 93C18 68 5 51 5 33 5 18 16 8 29 8c9 0 17 5 21 13C54 13 62 8 71 8c13 0 24 10 24 25 0 18-13 35-45 60Z';
