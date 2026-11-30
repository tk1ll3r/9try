import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useWerewolf } from "../repository";

export const gamesKey = ["games"] as const;

/** Open games and the person's own. Nobody is told of a new game, so the list asks again now and then. */
export function useGameList() {
  const games = useWerewolf();
  return useQuery({
    queryKey: [...gamesKey, "list"],
    queryFn: () => games.list(),
    refetchInterval: 20_000,
    refetchIntervalInBackground: false,
    staleTime: 10_000,
  });
}

/**
 * One game, as this person may know it. The game's realtime topic says when something changed; the
 * timer covers a missed event while it is being played.
 */
export function useGame(gameId: string) {
  const games = useWerewolf();
  const queries = useQueryClient();
  const key = [...gamesKey, "game", gameId];
  const game = useQuery({
    queryKey: key,
    queryFn: () => games.state(gameId),
    staleTime: 3_000,
    refetchIntervalInBackground: false,
    refetchInterval: query => query.state.data?.status === "ended" ? false : query.state.data?.status === "lobby" ? 30_000 : 20_000,
  });
  useEffect(() => {
    let timer: number | undefined, stop: (() => void) | undefined, gone = false;
    void games.watch(gameId, () => {
      // A burst of changes (a night ending: deaths, the day) is one reload.
      if (timer !== undefined) return;
      timer = window.setTimeout(() => { timer = undefined; void queries.invalidateQueries({ queryKey: key }); }, 120);
    }).then(close => { if (gone) close(); else stop = close; }).catch(() => undefined);
    return () => { gone = true; stop?.(); window.clearTimeout(timer); };
  }, [gameId, games, queries]);
  return game;
}
