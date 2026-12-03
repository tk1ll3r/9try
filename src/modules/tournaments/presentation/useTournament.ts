import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import { missedEventMs } from "../../../kernel/realtime";
import { useModule } from "../../../kernel/session";
import type { TournamentGameState, TournamentResult } from "../domain/Tournament";
import { tournamentsModule } from "../tournaments.module";

export const tournamentKey = ["tournaments"] as const;

/** Every open Hội thao screen listens on the private topic; one event reloads what changed within a second. */
export function useTournamentLive() {
  const tournament = useModule(tournamentsModule);
  const queries = useQueryClient();
  useEffect(() => tournament.subscribe(() => void queries.invalidateQueries({ queryKey: tournamentKey })), [tournament, queries]);
}

export function useStructure() {
  const tournament = useModule(tournamentsModule);
  return useQuery({ queryKey: [...tournamentKey, "structure"], queryFn: () => tournament.structure(), staleTime: 300_000, refetchInterval: missedEventMs });
}

export function useResults() {
  const tournament = useModule(tournamentsModule);
  const state = useQuery({ queryKey: [...tournamentKey, "state"], queryFn: () => tournament.state(), staleTime: 60_000, refetchInterval: missedEventMs });
  const map = useMemo(() => new Map<string, TournamentResult>((state.data ?? []).map(item => [item.matchId, item])), [state.data]);
  return { ...state, map };
}

export const emptyGame: TournamentGameState = { balance: 0, isAdmin: false, treasuryBalance: null, reservedLiability: null, markets: {}, requests: [], pendingRequestAmount: null };
export function useGame() {
  const tournament = useModule(tournamentsModule);
  return useQuery({ queryKey: [...tournamentKey, "game"], queryFn: () => tournament.gameState(), staleTime: 60_000, refetchInterval: missedEventMs });
}

export function useAdminGame(enabled: boolean) {
  const tournament = useModule(tournamentsModule);
  return useQuery({ queryKey: [...tournamentKey, "admin", "game"], queryFn: () => tournament.adminGameState(), enabled, staleTime: 60_000, refetchInterval: missedEventMs });
}

export function useCoinBoard() {
  const tournament = useModule(tournamentsModule);
  return useQuery({ queryKey: [...tournamentKey, "board"], queryFn: () => tournament.coinBoard(), staleTime: 60_000, refetchInterval: missedEventMs });
}

export function useTransfers() {
  const tournament = useModule(tournamentsModule);
  return useQuery({ queryKey: [...tournamentKey, "transfers"], queryFn: () => tournament.transfers(), staleTime: 60_000, refetchInterval: missedEventMs });
}
