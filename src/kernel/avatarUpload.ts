import type { SupabaseClient } from "@supabase/supabase-js";
import { r2AvatarPathPattern } from "./avatar";

const DATA_IMAGE_RE = /^data:(image\/(?:webp|jpeg|png));base64,([A-Za-z0-9+/]+=*)$/;
const EXT_BY_MIME: Record<string, string> = {
  "image/webp": "webp",
  "image/jpeg": "jpg",
  "image/png": "png",
};

let r2AvatarDisabled = false;

function dataUrlToBlob(dataUrl: string): { blob: Blob; ext: string; mime: string } | null {
  const match = DATA_IMAGE_RE.exec(dataUrl);
  if (!match) return null;
  const mime = match[1];
  const ext = EXT_BY_MIME[mime];
  if (!ext) return null;
  const binary = atob(match[2]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return { blob: new Blob([bytes], { type: mime }), ext, mime };
}

/**
 * Uploads an inline avatar data URL to Cloudflare R2 in production and returns the compact
 * same-origin `/media/avatars/...` path (~75 bytes instead of up to 60 KB inline base64 in Postgres).
 * Falls back cleanly to the inline data URL in dev/test or if R2 is not yet bound on the Worker.
 */
export async function uploadAvatarToR2(
  db: SupabaseClient,
  scope: "users" | "groups",
  ownerId: string,
  picture: string,
  { forceR2 = false } = {},
): Promise<string> {
  if (!picture || !picture.startsWith("data:image/")) return picture;
  if (!forceR2 && (!import.meta.env.PROD || r2AvatarDisabled)) return picture;

  const decoded = dataUrlToBlob(picture);
  if (!decoded) return picture;

  try {
    const token = (await db.auth.getSession()).data.session?.access_token;
    if (!token) return picture;

    const key = `${scope}/${ownerId}/${crypto.randomUUID()}.${decoded.ext}`;
    const res = await fetch(`/api/media/upload/avatars/${key}`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": decoded.mime,
      },
      body: decoded.blob,
    });

    if (res.status === 503 || res.status === 404) {
      if (!forceR2) r2AvatarDisabled = true;
      return picture;
    }
    if (!res.ok) return picture;

    const body = (await res.json()) as { url?: unknown };
    if (typeof body?.url === "string" && r2AvatarPathPattern.test(body.url)) return body.url;
  } catch {
    // Keep profile/group save working even if the Worker edge endpoint is momentarily unreachable.
  }
  return picture;
}

/** Best-effort removal of a replaced or cleared R2 avatar object. */
export async function deleteOldR2Avatar(db: SupabaseClient, oldUrl?: string | null): Promise<void> {
  if (!oldUrl || !r2AvatarPathPattern.test(oldUrl)) return;
  try {
    const token = (await db.auth.getSession()).data.session?.access_token;
    if (!token) return;
    const path = oldUrl.slice("/media/avatars/".length);
    await fetch("/api/media/delete", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ bucket: "avatars", paths: [path] }),
    });
  } catch {
    // Unreferenced avatars are also swept automatically by orphan_r2_media_files().
  }
}
