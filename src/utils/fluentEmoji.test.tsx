import { describe, expect, it } from 'vitest';
import { emojifyHtml, fluentUrl, splitEmoji } from './fluentEmoji';

describe('Fluent emoji', () => {
  it('splits a text into words and emoji, keeping joined emoji, skin tones and flags whole', () => {
    expect(splitEmoji('hi 😀!').map((p) => p.text)).toEqual(['hi ', '😀', '!']);
    expect(splitEmoji('👍🏽').map((p) => p.text)).toEqual(['👍🏽']);
    expect(splitEmoji('🧑‍💻 🇮🇳').filter((p) => p.emoji).map((p) => p.text)).toEqual(['🧑‍💻', '🇮🇳']);
  });

  it('leaves plain symbols and digits alone', () => {
    expect(splitEmoji('© 2026 ™ 1 2').every((p) => !p.emoji)).toBe(true);
  });

  it('names the picture by code point', () => {
    expect(fluentUrl('1F600')).toMatch(/\/assets\/1f600\.webp$/);
  });

  it('turns emoji in HTML into lazy pictures that keep the character, and never touches tags or attributes', () => {
    const html = emojifyHtml('<p class="x">hi 😀</p><a href="https://a.b/😀">go</a>');
    expect(html).toContain('<img class="fluent-emoji"');
    expect(html).toContain('alt="😀"');
    expect(html).toContain('loading="lazy"');
    expect(html).toContain('<p class="x">hi ');
    expect(html).toContain('href="https://a.b/😀"');
  });
});
