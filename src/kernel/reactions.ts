import { t } from "./i18n";

/** What a person can answer a message or a post with, in one tap. */
export type Reaction = "heart" | "laugh" | "wow" | "sad" | "angry" | "like";

/** The six reactions in the order they are offered, each with the sign a person sees. */
export const reactionSigns: readonly (readonly [Reaction, string])[] = [["heart", "❤️"], ["laugh", "😂"], ["wow", "😮"], ["sad", "😢"], ["angry", "😡"], ["like", "👍"]];
export const reactionSign = (reaction: string | null | undefined) => reactionSigns.find(([key]) => key === reaction)?.[1] ?? "";
/** How each is read out. */
export const reactionNames: Record<Reaction, string> = { heart: t("Tim"), laugh: t("Cười"), wow: t("Ngạc nhiên"), sad: t("Buồn"), angry: t("Giận"), like: t("Thích") };

export type ReactionCounts = Partial<Record<Reaction, number>>;

/** The counts as they stand after `mine` changed to `next`: the screen shows a tap before the server answers. */
export function withReaction(counts: ReactionCounts, mine: Reaction | null, next: Reaction | null): ReactionCounts {
  const result: ReactionCounts = { ...counts };
  if (mine) { const left = (result[mine] ?? 1) - 1; if (left > 0) result[mine] = left; else delete result[mine]; }
  if (next) result[next] = (result[next] ?? 0) + 1;
  return result;
}

/** The signs that were given, most used first, and how many reactions there are in all. */
export function reactionSummary(counts: ReactionCounts): { signs: string[]; total: number } {
  const given = reactionSigns.filter(([key]) => (counts[key] ?? 0) > 0).sort((a, b) => (counts[b[0]] ?? 0) - (counts[a[0]] ?? 0));
  return { signs: given.map(([, sign]) => sign), total: given.reduce((sum, [key]) => sum + (counts[key] ?? 0), 0) };
}
