/** Someone a message names with "@", as the words write them after the "@"; `id` null names everyone (0107). */
export interface Mention { id: string | null; name: string }

/** Someone who can be named: a person of the group or the room (not oneself). */
export interface Nameable { id: string | null; name: string; avatarUrl?: string | null }

/** For finding a name typed without its accents: "nguyen" finds "Nguyễn", "dung" finds "Dũng". */
export function folded(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").replace(/\u0111/g, "d").replace(/\u0110/g, "D").toLocaleLowerCase("vi");
}

/**
 * The name being typed after an "@" right before the caret: where the "@" is and what follows it. The "@" starts
 * the text or follows a space or a line break (an e-mail address is not a mention); a name has at most four words
 * and 40 characters, and no line break.
 */
export function mentionAt(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf("@");
  if (at < 0 || (at > 0 && !/\s/.test(before[at - 1]))) return null;
  const query = before.slice(at + 1);
  if (query.length > 40 || /[\n@]/.test(query) || query.split(" ").length > 4 || query.startsWith(" ")) return null;
  return { start: at, query };
}

/** The people whose name fits what is typed: names that start with it first, then the ones that contain it; at most eight. */
export function nameMatches(people: Nameable[], query: string): Nameable[] {
  const wanted = folded(query.trim());
  if (!wanted) return people.slice(0, 8);
  const starts = people.filter(person => folded(person.name).startsWith(wanted) || folded(person.name).split(/\s+/).some(word => word.startsWith(wanted)));
  const contains = people.filter(person => !starts.includes(person) && folded(person.name).includes(wanted));
  return [...starts, ...contains].slice(0, 8);
}

/** The text with "@<name> " in place of the "@…" being typed, and where the caret goes after it. */
export function withMention(text: string, start: number, caret: number, name: string): { text: string; caret: number } {
  const inserted = `@${name} `;
  const after = text.slice(caret).replace(/^ /, "");
  return { text: text.slice(0, start) + inserted + after, caret: start + inserted.length };
}

/** The people chosen while writing who the words still name, each once: what is sent with the message. */
export function mentionsIn(text: string, chosen: Mention[]): Mention[] {
  const seen = new Set<string>();
  return chosen.filter(mention => {
    const key = mention.id ?? "*";
    if (seen.has(key) || !text.includes(`@${mention.name}`)) return false;
    seen.add(key);
    return true;
  });
}

/** A message's words in parts: plain text, and the "@names" it names, so they can be drawn apart. Longer names win. */
export function mentionParts(body: string, mentions: Mention[] | undefined): { text: string; mention?: Mention }[] {
  if (!mentions?.length || !body.includes("@")) return [{ text: body }];
  const names = [...mentions].sort((a, b) => b.name.length - a.name.length);
  const parts: { text: string; mention?: Mention }[] = [];
  let rest = 0, plain = 0;
  while (rest < body.length) {
    const at = body.indexOf("@", rest);
    if (at < 0) break;
    const found = names.find(mention => body.startsWith(`@${mention.name}`, at));
    if (!found) { rest = at + 1; continue; }
    if (at > plain) parts.push({ text: body.slice(plain, at) });
    parts.push({ text: `@${found.name}`, mention: found });
    rest = plain = at + found.name.length + 1;
  }
  if (plain < body.length) parts.push({ text: body.slice(plain) });
  return parts;
}
