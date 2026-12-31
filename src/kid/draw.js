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
