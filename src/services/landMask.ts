/**
 * Where the land is: one bit for every three degrees of the Earth.
 *
 * 120 columns from 180 west, 60 rows from the north pole, eight cells a byte.
 * Drawn from the Natural Earth 1:110m land map, which is in the public domain.
 */
const COLS = 120;
const ROWS = 60;
const STEP = 3;

const BITS =
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAfwP8AAAAAAAAAAAAAAAD////ADwAAAYAAAAAAAHL8f/+AAAAAAHwAAA' +
  'AAA8K8B/+AAAAgH/9hAAA+AX2/g/8AAcAD////+Ax////54/gAB/n///////B////xweDgHv////////B///+DgMAAPf///////8' +
  'AYP/+D4AACPP/////+BAAAD//z8AADGf/////8DAAAB//7+AAHf///////CAAAA///7AAB////////AAAAAf//4AAB///////8AA' +
  'AAA///gAAH/8d////5AAAAAf//AAAHB/8////gAAAAAf/+AAAHAX+///8iAAAAAP/8AAAD8A////8MAAAAAH/4AAAH/b////+AAA' +
  'AAAD8IAAAP//9///+AAAAAAA8AAAAf//+///8AAAAAAAcAAAA///fx//wAAAAAAAcggAA////g+eAAAAAAAAHgAAA///vA4PCAAA' +
  'AAAAAwAAA///8AYHAAAAAAAAAR4AAf//+AYBAAAAAAAAAD8AAP//+AAEBAAAAAAAAD/gAEP/8AAOIAAAAAAAAD/gAAH/4AAGYAAA' +
  'AAAAAH/4AAH/wAAG6IAAAAAAAH//AAD/gAACCHgAAAAAAH//AAD/gAAAADgAAAAAAD//AAD/gAAAAAAAAAAAAD/+AAD/yAAAAZAA' +
  'AAAAAA/+AAD/mAAAB9gAAAAAAA/+AAD/EAAAD/gAAAAAAA/8AAB/MAAAP/wAAAAAAA/wAAB+AAAAP/4AAAAAAA/wAAB+AAAAP/4A' +
  'AAAAAA/gAAA8AAAAP/4AAAAAAA/AAAAgAAAAEHwAAAAAAB+AAAAAAAAAABwCAAAAAB4AAAAAAAAAAAACAAAAABwAAAAAAAAAAAAM' +
  'AAAAABwAAAAAAAAAAAAIAAAAABwAAAAAAAAAAAAAAAAAABgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAYAAAAAH0H///gAAAAAAA4AAAf//+/////gAAAAP98AAf/////////w' +
  'AB////gAP//////////gAH///+AY///////////AAH////9////////////g////////////////////////////////////////';

const bytes = Uint8Array.from(atob(BITS), c => c.charCodeAt(0));

/** Is there land here? Longitude wraps, so 180 and -180 are the same place. */
export function isLand(latDeg: number, lonDeg: number): boolean {
  const row = Math.max(0, Math.min(ROWS - 1, Math.floor((90 - latDeg) / STEP)));
  const col = Math.floor((((lonDeg + 180) % 360) + 360) % 360 / STEP) % COLS;
  const bit = row * COLS + col;
  return (bytes[bit >> 3] & (128 >> (bit & 7))) !== 0;
}
