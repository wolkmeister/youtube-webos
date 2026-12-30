/** Stands in for packages that the page test doesn't need. */
export default function stub(value) {
  return value === undefined
    ? ''
    : Object.prototype.toString.call(value).slice(8, -1);
}
