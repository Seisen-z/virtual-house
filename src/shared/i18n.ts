// Minimal stand-in for Habblaud's i18n: strings are shown as written (English).
export const tr = (text: string, _vars?: Record<string, string | number>): string =>
  _vars ? text.replace(/\{(\w+)\}/g, (m, k) => (k in _vars ? String(_vars[k]) : m)) : text;
