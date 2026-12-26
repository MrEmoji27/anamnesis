// @vitest-environment jsdom
/**
 * The anchor-click download, which was copied into six files before it lived
 * here and had never been tested in any of them.
 *
 * The anchor exists for one instant inside the call, so the assertions that
 * matter are taken at click time: by then it is in the document, and a moment
 * later it is gone again. Checking afterwards can only prove the cleanup.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { downloadBlob, downloadText } from './download';

type ClickedAnchor = { download: string; href: string; inDocument: boolean };

let created: Blob[];
let revoked: string[];
let clicked: ClickedAnchor[];
let restoreUrl: () => void;

beforeEach(() => {
  created = [];
  revoked = [];
  clicked = [];

  // jsdom implements neither of these, so there is nothing to spy on -- they
  // have to be installed and taken away again.
  const url = URL as unknown as Record<string, unknown>;
  const hadCreate = 'createObjectURL' in url;
  const hadRevoke = 'revokeObjectURL' in url;
  const prevCreate = url.createObjectURL;
  const prevRevoke = url.revokeObjectURL;

  url.createObjectURL = (blob: Blob) => {
    created.push(blob);
    return `blob:test-${created.length}`;
  };
  url.revokeObjectURL = (value: string) => { revoked.push(value); };

  restoreUrl = () => {
    if (hadCreate) url.createObjectURL = prevCreate; else delete url.createObjectURL;
    if (hadRevoke) url.revokeObjectURL = prevRevoke; else delete url.revokeObjectURL;
  };

  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    clicked.push({
      download: this.download,
      href: this.href,
      inDocument: document.body.contains(this),
    });
  });
});

afterEach(() => {
  restoreUrl();
  vi.restoreAllMocks();
});

describe('downloadBlob', () => {
  it('gives the anchor the filename it was asked for', () => {
    // The line this covers is the whole difference between downloading a file
    // and navigating to it. Removing `a.download = filename` used to leave
    // every test in this file green.
    downloadBlob(new Blob(['test']), 'my-file.txt');
    expect(clicked).toHaveLength(1);
    expect(clicked[0].download).toBe('my-file.txt');
  });

  it('points the anchor at the blob it was given', () => {
    downloadBlob(new Blob(['test']), 'my-file.txt');
    expect(clicked[0].href).toBe('blob:test-1');
  });

  it('has the anchor in the document at the moment it is clicked', () => {
    // Firefox ignores a click on an anchor that is not in the document, which
    // is why the appendChild is there at all.
    downloadBlob(new Blob(['test']), 'my-file.txt');
    expect(clicked[0].inDocument).toBe(true);
  });

  it('leaves no anchor behind', () => {
    downloadBlob(new Blob(['test']), 'my-file.txt');
    expect(document.body.querySelectorAll('a')).toHaveLength(0);
  });

  it('revokes the url it created, so the blob can be collected', () => {
    downloadBlob(new Blob(['test']), 'my-file.txt');
    expect(revoked).toEqual(['blob:test-1']);
  });

  it('passes the caller blob through untouched', () => {
    const blob = new Blob(['unchanged'], { type: 'application/octet-stream' });
    downloadBlob(blob, 'pass-through.bin');
    expect(created[0]).toBe(blob);
  });
});

describe('downloadText', () => {
  it('wraps the content in a blob carrying the mime type it was given', () => {
    downloadText('hello world', 'greeting.txt', 'text/csv');
    expect(created[0].type).toBe('text/csv');
    expect(created[0].size).toBe('hello world'.length);
  });

  it('goes through the same anchor, so the filename still arrives', () => {
    downloadText('hello world', 'greeting.txt', 'text/plain');
    expect(clicked[0].download).toBe('greeting.txt');
  });
});
