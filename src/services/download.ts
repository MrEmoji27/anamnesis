/**
 * v0.8.6 - handing the user a file.
 *
 * The make-a-blob, click-a-hidden-anchor, revoke-the-url shape had been copied
 * into six files -- backup, exportService twice, ExpensesModal, LooksPanel and
 * AudioPanel -- and was tested in none of them. One copy, one set of tests.
 *
 * The anchor goes into the document before the click because Firefox ignores a
 * click on one that is not, and comes out immediately after because nothing
 * should be able to find it.
 */
/** Hand the user a Blob as a file. */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/** Hand the user text as a file; wraps it in a Blob of the given mime type. */
export function downloadText(content: string, filename: string, mime: string): void {
  downloadBlob(new Blob([content], { type: mime }), filename);
}
