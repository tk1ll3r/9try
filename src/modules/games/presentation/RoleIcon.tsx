import { Crosshair, Eye, Flag, Flame, FlaskConical, Heart, Hourglass, Moon, PawPrint, Shield, Smile, Sun, Trophy, Users, Wheat, type LucideIcon } from "lucide-react";
import type { GameStatus, Role, Winner } from "../domain/Werewolf";
import { roleInfo } from "../domain/Werewolf";

/** The app's icons for the cards: lucide line icons in a block of the side's colour, as everywhere else in the app. */
const roleIcons: Record<Role, LucideIcon> = {
  wolf: PawPrint, alpha_wolf: Flame, seer: Eye, guard: Shield, witch: FlaskConical, hunter: Crosshair,
  cupid: Heart, elder: Hourglass, idiot: Smile, villager: Wheat,
};
const sizes = { xs: 12, sm: 16, md: 20, lg: 28 } as const;

/** A card's icon in its block: rose for the wolves, blue for the village. Decorative; the name is said next to it. */
export function RoleIcon({ role, size = "md" }: { role: Role; size?: keyof typeof sizes }) {
  const Icon = roleIcons[role];
  return <span className="ww-icon" data-size={size} data-side={roleInfo(role).side} aria-hidden><Icon size={sizes[size]} strokeWidth={2.25} /></span>;
}

/** The icon of a moment of the game: the lobby, a night, a day, the end (with who won). */
export function PhaseIcon({ status, winner = null, size = "md" }: { status: GameStatus; winner?: Winner | null; size?: keyof typeof sizes }) {
  const Icon = status === "night" ? Moon : status === "day" ? Sun : status === "ended" ? (winner === "wolves" ? PawPrint : winner === "none" ? Flag : Trophy) : Users;
  const tone = status === "ended" ? (winner === "wolves" ? "wolves" : winner === "none" ? "lobby" : "village") : status;
  return <span className="ww-icon" data-size={size} data-tone={tone} aria-hidden><Icon size={sizes[size]} strokeWidth={2.25} /></span>;
}
