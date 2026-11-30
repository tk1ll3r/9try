import { requireSupabase } from "../../kernel/supabase";
import type { CardGameRepository } from "./domain/CardGame";
import type { WerewolfRepository } from "./domain/Werewolf";
import { SupabaseCardGameRepository } from "./infrastructure/SupabaseCardGameRepository";
import { SupabaseWerewolfRepository } from "./infrastructure/SupabaseWerewolfRepository";

let made: WerewolfRepository | undefined;
let madeCards: CardGameRepository | undefined;
/**
 * The games' repositories, for their own screens. They keep nothing of the account (the client's session
 * says who calls), so one serves every sign-in and adds no download to the first screen.
 */
export const useWerewolf = (): WerewolfRepository => (made ??= new SupabaseWerewolfRepository(requireSupabase()));
export const useCardGames = (): CardGameRepository => (madeCards ??= new SupabaseCardGameRepository(requireSupabase()));
