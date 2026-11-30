import type { SupabaseClient } from "@supabase/supabase-js";

const hour = 3_600_000;
const week = 7 * 24 * hour;
const renewBefore = 5 * 60_000;

/** Set to true for this page visit if the Worker does not have Cloudflare R2 bound yet (HTTP 503/404). */
let r2Fallback = false;

function storageKey(bucket: string, path: string) {
  return `gnouht-file:${bucket}:${path}`;
}

/** An address kept on this device. A broken or private store means this visit keeps it in memory only. */
function keptAddress(bucket: string, path: string): { address: string; until: number } | null {
  try {
    const raw = localStorage.getItem(storageKey(bucket, path));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { address?: unknown; until?: unknown };
    if (typeof parsed.address !== "string" || typeof parsed.until !== "number" || parsed.until < Date.now() + renewBefore) return null;
    return { address: parsed.address, until: parsed.until };
  } catch { return null; }
}

function keepAddress(bucket: string, path: string, address: string, until: number) {
  try { localStorage.setItem(storageKey(bucket, path), JSON.stringify({ address, until })); }
  catch { /* A full or private store still works for this visit, from memory. */ }
}

function dropAddress(bucket: string, path: string) {
  try { localStorage.removeItem(storageKey(bucket, path)); }
  catch { /* Nothing stored. */ }
}

/**
 * Legacy proxy address used when falling back to Supabase Storage in production.
 * Routes through the Cloudflare Worker media proxy so Edge Cache / R2 still absorbs repeat downloads.
 */
function legacyMediaAddress(bucket: string, path: string, signedUrl: string): string {
  if (!import.meta.env.PROD) return signedUrl;
  return `/media/${bucket}/${path}?origin=${encodeURIComponent(signedUrl)}`;
}

/**
 * The files of one private media bucket (`moments`, `chat`, or `feed`).
 *
 * In production, files are uploaded directly to Cloudflare R2 (`PUT /api/media/upload/...`),
 * batch-signed at the edge (`POST /api/media/sign` -> `/media/<bucket>/<path>?exp=&sig=`), and
 * delivered straight from Cloudflare Edge Cache / R2 with 0 bytes of Supabase Storage egress and
 * no per-image HEAD verification round-trips. If R2 is not bound on the Worker (or in local dev
 * and unit tests), calls fall back transparently to Supabase Storage.
 */
export class SignedFiles {
  private readonly known = new Map<string, { address: string; until: number }>();

  constructor(
    private readonly db: SupabaseClient,
    private readonly bucket: string,
    private readonly options?: { directR2?: boolean },
  ) {}

  private useDirectR2(): boolean {
    return this.options?.directR2 ?? (import.meta.env.PROD && !r2Fallback);
  }

  private async accessToken(): Promise<string | null> {
    try {
      const auth = (this.db as unknown as { auth?: { getSession?: () => Promise<{ data?: { session?: { access_token?: string } | null } }> } }).auth;
      const result = await auth?.getSession?.();
      return result?.data?.session?.access_token ?? null;
    } catch {
      return null;
    }
  }

  /** Where to load these files from, by name. A file the person may not read is left out. */
  async addresses(paths: readonly string[]): Promise<Map<string, string>> {
    const now = Date.now();
    const wanted: string[] = [];
    for (const path of paths) {
      const held = this.known.get(path) ?? keptAddress(this.bucket, path);
      if (held && held.until >= now + renewBefore) this.known.set(path, held);
      else wanted.push(path);
    }

    if (wanted.length) {
      let signedDirectly = false;

      if (this.useDirectR2()) {
        const token = await this.accessToken();
        if (token) {
          const res = await fetch("/api/media/sign", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${token}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ bucket: this.bucket, paths: wanted }),
          });
          if (res.status === 503 || res.status === 404) {
            if (this.options?.directR2 !== true) r2Fallback = true;
          } else {
            if (!res.ok) throw new Error(`Failed to sign media (${res.status})`);
            const body = (await res.json()) as { urls?: Record<string, string>; expiresAt?: number };
            const until = typeof body.expiresAt === "number" ? body.expiresAt : now + week;
            for (const [path, address] of Object.entries(body.urls ?? {})) {
              if (!address) continue;
              const kept = { address, until };
              this.known.set(path, kept);
              keepAddress(this.bucket, path, kept.address, kept.until);
            }
            signedDirectly = true;
          }
        }
      }

      if (!signedDirectly) {
        const { data, error } = await this.db.storage.from(this.bucket).createSignedUrls(wanted, week / 1000);
        if (error) throw error;
        for (const item of data ?? []) if (item.path && item.signedUrl) {
          const address = legacyMediaAddress(this.bucket, item.path, item.signedUrl);
          const kept = { address, until: now + week };
          this.known.set(item.path, kept);
          keepAddress(this.bucket, item.path, kept.address, kept.until);
        }
      }
    }

    return new Map(paths.flatMap(path => { const hit = this.known.get(path); return hit ? [[path, hit.address] as const] : []; }));
  }

  /** Puts a file into the bucket under `path`. */
  async put(path: string, blob: Blob, cacheSeconds: number): Promise<void> {
    const type = blob.type === "image/webp" ? "image/webp" : "image/jpeg";

    if (this.useDirectR2()) {
      const token = await this.accessToken();
      if (token) {
        const res = await fetch(`/api/media/upload/${this.bucket}/${path}`, {
          method: "PUT",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": type,
          },
          body: blob,
        });
        if (res.status === 503 || res.status === 404) {
          if (this.options?.directR2 !== true) r2Fallback = true;
        } else {
          if (!res.ok) {
            const detail = await res.json().catch(() => null) as { error?: string } | null;
            const failure = new Error(detail?.error || `Media upload failed (${res.status})`) as Error & { statusCode?: number };
            failure.statusCode = res.status;
            throw failure;
          }
          return;
        }
      }
    }

    const { error } = await this.db.storage.from(this.bucket).upload(path, blob, { contentType: type, cacheControl: String(cacheSeconds) });
    if (error) throw error;
  }

  /** Downloads a file as a Blob, preferring the signed Cloudflare R2 / Service Worker URL. */
  async download(path: string): Promise<Blob> {
    const urls = await this.addresses([path]).catch(() => new Map<string, string>());
    const address = urls.get(path);
    if (address) {
      const res = await fetch(address);
      if (res.ok) return res.blob();
    }
    const { data, error } = await this.db.storage.from(this.bucket).download(path);
    if (error) throw error;
    return data;
  }

  /** Removes files the person put there. One that is already gone, or is not theirs, is left as it is. */
  async remove(paths: readonly string[]): Promise<void> {
    for (const path of paths) {
      this.known.delete(path);
      dropAddress(this.bucket, path);
    }
    if (!paths.length) return;

    if (this.useDirectR2()) {
      const token = await this.accessToken();
      if (token) {
        const res = await fetch("/api/media/delete", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ bucket: this.bucket, paths: [...paths] }),
        });
        if (res.status !== 503 && res.status !== 404) return;
        if (this.options?.directR2 !== true) r2Fallback = true;
      }
    }

    await this.db.storage.from(this.bucket).remove([...paths]);
  }
}
