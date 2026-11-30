export function deezerTrack(row: unknown): { id: string; title: string; artist: string; cover: string | null } | null;
export function deezerPreviewUrl(value: unknown): string | null;
export function handleMusic(request: Request, ask?: typeof fetch, context?: {
  cache?: { match(key: string): Promise<Response | undefined>; put(key: string, response: Response): Promise<void> };
  waitUntil?(promise: Promise<unknown>): void;
}): Promise<Response>;
