/** A description as HTML for the editor: older ones are plain text. */
export function asHtml(text: string, isHtml: boolean): string {
  if (isHtml || !text) return text;
  const escaped = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return escaped
    .split(/\r?\n/)
    .map((line) => `<p>${line}</p>`)
    .join('');
}
