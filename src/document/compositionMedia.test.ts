import { describe, expect, it } from 'vitest';
import { newMediaPlacement } from './compositionMedia';

describe('newMediaPlacement', () => {
  it('floats one image beside a line that has writing in it', () => {
    expect(newMediaPlacement(1, true)).toEqual({ mode: 'float-right', width: 280 });
  });
  it('gives an image on an empty line, or several at once, their own lines', () => {
    expect(newMediaPlacement(1, false)).toEqual({ mode: 'inline', width: 420 });
    expect(newMediaPlacement(3, true)).toEqual({ mode: 'inline', width: 420 });
  });
});
