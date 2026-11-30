import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { missedEventMs } from "../../../kernel/realtime";
import type { CardGameKind, CardGameRoom } from "../domain/CardGame";
import { useCardGames } from "../repository";

export const cardGamesKey = ["card-games"] as const;

export function useCardGameList(kind: CardGameKind) {
  const repo = useCardGames();
  return useQuery({
    queryKey: [...cardGamesKey, "list", kind],
    queryFn: () => repo.list(kind),
    retry: false,
    staleTime: 10_000,
  });
}

export function useCardGameRoom<O = Record<string, unknown>, M = Record<string, unknown>>(gameId: string | undefined) {
  const repo = useCardGames();
  const queries = useQueryClient();
  const key = [...cardGamesKey, "room", gameId];

  useEffect(() => {
    if (!gameId) return;
    let stop: (() => void) | undefined, gone = false;
    void repo.watch(gameId, () => {
      void queries.invalidateQueries({ queryKey: key });
    }).then(close => {
      if (gone) close();
      else stop = close;
    }).catch(() => undefined);
    return () => { gone = true; stop?.(); };
  }, [gameId, repo, queries]);

  return useQuery<CardGameRoom<O, M>>({
    queryKey: key,
    queryFn: () => repo.state<O, M>(gameId!),
    enabled: !!gameId,
    refetchInterval: missedEventMs,
    retry: false,
  });
}
