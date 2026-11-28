import React from 'react';

/**
 * Microsoft Fluent Emoji (3D, MIT licence, https://github.com/microsoft/fluentui-emoji) shown as pictures, so emoji look the same on
 * every device. The pictures come from the @lobehub/fluent-emoji-3d npm package through jsDelivr, named by code point
 * ("1f600.webp", "2764-fe0f.webp") and loaded lazily. The stored text always stays real emoji characters (copy and search keep
 * working): only the display swaps them for pictures, and a picture that cannot load falls back to the character.
 */
const BASE = 'https://cdn.jsdelivr.net/npm/@lobehub/fluent-emoji-3d@1.1.0/assets';

/** One emoji: a flag, a keycap, or a pictograph with its skin tone / variation selector / ZWJ joins. */
const EMOJI =
  /\p{RI}\p{RI}|[#*0-9]️?⃣|\p{Extended_Pictographic}(?:️|\p{Emoji_Modifier})?(?:‍\p{Extended_Pictographic}(?:️|\p{Emoji_Modifier})?)*/gu;

const hex = (s: string) => Array.from(s, (c) => c.codePointAt(0)!.toString(16)).join('-');

/** Plain symbols that are emoji only when written with the emoji selector (©, ™, arrows...): not turned into pictures otherwise. */
const isPicture = (e: string) => {
  const first = e.codePointAt(0)!;
  if (first >= 0x1f000 || e.includes('️') || e.includes('‍') || e.includes('⃣')) return true;
  return (first >= 0x2600 && first <= 0x27bf) || (first >= 0x2b00 && first <= 0x2bff);
};

/** The picture's address for an emoji given as its code points ("1f600", "2764-fe0f"). */
export const fluentUrl = (unified: string) => `${BASE}/${unified.toLowerCase()}.webp`;

/** Addresses to try for an emoji character: as written, then with the emoji selector added ("2764" -> "2764-fe0f"). */
const candidates = (e: string): string[] => {
  const plain = hex(e);
  const parts = plain.split('-');
  const withSelector = parts.includes('fe0f') ? plain : [parts[0], 'fe0f', ...parts.slice(1)].join('-');
  return withSelector === plain ? [fluentUrl(plain)] : [fluentUrl(plain), fluentUrl(withSelector)];
};

/** Split a text into plain pieces and emoji pieces. */
export function splitEmoji(text: string): { text: string; emoji: boolean }[] {
  const out: { text: string; emoji: boolean }[] = [];
  let last = 0;
  for (const m of text.matchAll(EMOJI)) {
    if (!isPicture(m[0])) continue;
    if (m.index! > last) out.push({ text: text.slice(last, m.index), emoji: false });
    out.push({ text: m[0], emoji: true });
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last), emoji: false });
  return out;
}

/** A picture that cannot load: try the next address, and in the end show the plain character again. */
function failed(img: HTMLImageElement) {
  const left = (img.dataset.next ?? '').split('|').filter(Boolean);
  const next = left.shift();
  if (next) {
    img.dataset.next = left.join('|');
    img.src = next;
  } else {
    img.replaceWith(document.createTextNode(img.alt));
  }
}

if (typeof document !== 'undefined') {
  // Pictures made as HTML text (see emojifyHtml) report their failure here: "error" does not bubble, so it is caught on the way down.
  document.addEventListener(
    'error',
    (e) => {
      const t = e.target;
      if (t instanceof HTMLImageElement && t.dataset.html) failed(t); // (the React ones handle their own)
    },
    true
  );
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** Emoji in already-safe HTML (a chat message) turned into pictures. Only text between tags is touched. */
export function emojifyHtml(html: string): string {
  return html
    .split(/(<[^>]*>)/)
    .map((part) => {
      if (part.startsWith('<')) return part;
      return splitEmoji(part)
        .map((p) => {
          if (!p.emoji) return p.text;
          const [src, ...rest] = candidates(p.text);
          return `<img class="fluent-emoji" data-html="1" alt="${esc(p.text)}" src="${src}" data-next="${rest.join('|')}" loading="lazy" draggable="false">`;
        })
        .join('');
    })
    .join('');
}

/** One emoji as a picture (falls back to the character). Sized with the text around it. */
export const FluentEmoji: React.FC<{ emoji: string; className?: string }> = ({ emoji, className = '' }) => {
  const urls = candidates(emoji);
  const [tried, setTried] = React.useState(0);
  if (tried >= urls.length) return <>{emoji}</>; // no picture for it: the plain character
  return <img className={`fluent-emoji ${className}`} alt={emoji} src={urls[tried]} loading="lazy" draggable={false} onError={() => setTried((n) => n + 1)} />;
};

/** A text with its emoji shown as pictures. */
export const Emojified: React.FC<{ text: string }> = ({ text }) => (
  <>
    {splitEmoji(text).map((p, i) => (p.emoji ? <FluentEmoji key={i} emoji={p.text} /> : <React.Fragment key={i}>{p.text}</React.Fragment>))}
  </>
);
