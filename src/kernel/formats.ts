/**
 * One `Intl.DateTimeFormat` for each language and set of options, made once and kept. `toLocaleTimeString(locale,
 * options)` builds a new one on every call: measured in Chromium, 1000 calls took 124 ms, against 1.8 ms with one kept,
 * and a thread, the list of chats and the inbox call it once a row, every time they are drawn.
 */
const kept = new Map<string, Intl.DateTimeFormat>();

export function dateFormat(locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${locale}|${JSON.stringify(options)}`;
  let format = kept.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat(locale, options);
    kept.set(key, format);
  }
  return format;
}

/** What `toLocaleString(locale)` writes (a date and a time with seconds), from a kept format. */
export const dateTimeOptions: Intl.DateTimeFormatOptions = { year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" };
