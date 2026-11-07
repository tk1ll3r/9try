import { t } from "../../../kernel/i18n";

/** The kinds of relationship two friends can agree on. The database stores the key; the words are the app's. */
export type RelationshipKind = "friend" | "close_friend" | "love" | "babe" | "family" | "work" | "custom";

export const relationshipKinds: readonly { kind: RelationshipKind; label: string; emoji: string }[] = [
  { kind: "close_friend", label: t("Bạn thân"), emoji: "🤞" },
  { kind: "friend", label: t("Tình bạn"), emoji: "🤝" },
  { kind: "love", label: t("Tình yêu"), emoji: "💞" },
  { kind: "babe", label: t("Mập"), emoji: "🥰" },
  { kind: "family", label: t("Gia đình"), emoji: "🏡" },
  { kind: "work", label: t("Đồng nghiệp"), emoji: "💼" },
  { kind: "custom", label: t("Khác"), emoji: "✨" },
];

const known = new Set<string>(relationshipKinds.map(item => item.kind));
export const isRelationshipKind = (value: unknown): value is RelationshipKind => typeof value === "string" && known.has(value);

/** What a relationship is called on screen, in the app's language; a kind of their own keeps its name. */
export function relationshipName(kind: string | null | undefined, customLabel?: string | null, fallback = ""): string {
  if (kind === "custom") return customLabel?.trim() || fallback || t("Khác");
  return relationshipKinds.find(item => item.kind === kind)?.label ?? fallback;
}

export const relationshipEmoji = (kind: string | null | undefined) => relationshipKinds.find(item => item.kind === kind)?.emoji ?? "✨";

/** The color of a kind, from the theme's relationship tokens. */
export function relationshipKindColor(kind: string | null | undefined): string {
  switch (kind) {
    case "love": case "babe": return "var(--relationship-love)";
    case "family": return "var(--relationship-family)";
    case "work": return "var(--relationship-work)";
    case "friend": case "close_friend": return "var(--relationship-friendship)";
    default: return "var(--relationship-custom)";
  }
}

/** Whole days since `since`: "Bên nhau 26 ngày". */
export const daysSince = (since: string, now = Date.now()) => Math.max(0, Math.floor((now - Date.parse(since)) / 86_400_000));
