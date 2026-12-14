import { describe, expect, it } from 'vitest';
import { googleKind } from './AssetsDump';

describe('googleKind', () => {
  it('tells Google files apart from other links', () => {
    expect(googleKind('https://docs.google.com/document/d/abc/edit')).toBe('document');
    expect(googleKind('https://docs.google.com/spreadsheets/d/abc')).toBe('spreadsheet');
    expect(googleKind('https://docs.google.com/presentation/d/abc')).toBe('presentation');
    expect(googleKind('https://drive.google.com/drive/u/0/folders/abc')).toBe('folder');
    expect(googleKind('https://drive.google.com/file/d/abc/view')).toBe('other');
    expect(googleKind('https://example.com/?u=https://docs.google.com/document/d/abc')).toBeNull();
  });
});
