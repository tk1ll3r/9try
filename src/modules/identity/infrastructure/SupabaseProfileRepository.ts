import type { SupabaseClient } from "@supabase/supabase-js";
import { deleteOldR2Avatar, uploadAvatarToR2 } from "../../../kernel/avatarUpload";
import { Profile, type ProfileCard, type ProfileRepository } from "../domain/Profile";

export class SupabaseProfileRepository implements ProfileRepository {
  constructor(private readonly db: SupabaseClient, private readonly userId: string) {}

  async get(): Promise<Profile> {
    // "*" and not a list of columns: a database without the newer ones still answers.
    const { data, error } = await this.db.from("profiles").select("*").eq("id", this.userId).single();
    if (error) throw error;
    const shown = (data.profile_visibility ?? {}) as Record<string, string>;
    return new Profile(data.display_name ?? "", data.username ?? "", data.bio ?? "",
      data.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone, data.birthday ?? "",
      data.avatar_url ?? "", shown.bio === "private" ? "private" : "friends", shown.birthday === "friends" ? "friends" : "private");
  }

  async save(profile: Profile): Promise<void> {
    const { data: current, error: readError } = await this.db.from("profiles").select("profile_visibility,avatar_url").eq("id", this.userId).single();
    if (readError) throw readError;

    // Make the tiny push-notification thumbnail while any freshly cropped picture is still inline,
    // then offload the full avatar to Cloudflare R2 so Postgres only stores a ~75-byte URL.
    let thumb: string | null = null;
    if (profile.avatarUrl && profile.avatarUrl !== current.avatar_url) {
      const { avatarThumb } = await import("../../../kernel/avatarThumb");
      thumb = await avatarThumb(profile.avatarUrl).catch(() => null);
    }
    const storedAvatar = profile.avatarUrl
      ? await uploadAvatarToR2(this.db, "users", this.userId, profile.avatarUrl)
      : null;

    const patch: Record<string, unknown> = {
      display_name: profile.displayName,
      username: profile.username || null,
      bio: profile.bio,
      timezone: profile.timezone,
      birthday: profile.birthday || null,
      avatar_url: storedAvatar,
      // The stored choices this form does not show are kept as they are.
      profile_visibility: { ...(current.profile_visibility as object | null), bio: profile.bioAudience, birthday: profile.birthdayAudience },
    };
    if (thumb) patch.avatar_thumb = thumb;

    const { error } = await this.db.from("profiles").update(patch).eq("id", this.userId);
    if (error) throw error;

    // Clean up replaced or cleared R2 avatar in the background.
    if (typeof current.avatar_url === "string" && current.avatar_url !== storedAvatar) {
      void deleteOldR2Avatar(this.db, current.avatar_url);
    }
  }

  private async saveThumb(picture: string): Promise<void> {
    const { avatarThumb } = await import("../../../kernel/avatarThumb");
    const thumb = await avatarThumb(picture);
    if (thumb) await this.db.from("profiles").update({ avatar_thumb: thumb }).eq("id", this.userId);
  }

  async ensureAvatarThumb(): Promise<void> {
    // At most once a day per device: the question is small, the picture is not.
    const key = `gnouht-thumb-checked:${this.userId}`;
    try { if (Number(localStorage.getItem(key)) > Date.now() - 86_400_000) return; } catch { /* Asked every visit, then. */ }
    const { data, error } = await this.db.from("profiles").select("avatar_thumb").eq("id", this.userId).maybeSingle();
    // A database from before the small copy (0107) answers with an error: asked again tomorrow, not at every visit.
    if (!error && data && !data.avatar_thumb) {
      const { data: full } = await this.db.from("profiles").select("avatar_url").eq("id", this.userId).maybeSingle();
      if (typeof full?.avatar_url === "string" && full.avatar_url) await this.saveThumb(full.avatar_url);
    }
    try { localStorage.setItem(key, String(Date.now())); } catch { /* Private mode. */ }
  }

  async usernameAvailable(username: string): Promise<boolean> {
    const { data, error } = await this.db.rpc("username_available", { p_username: username });
    if (error) throw error;
    return data === true;
  }

  async card(userId: string): Promise<ProfileCard | null> {
    const { data, error } = await this.db.rpc("get_profile_card", { p_user_id: userId });
    if (error) throw error;
    const row = (data ?? [])[0];
    return row ? { userId: row.user_id, displayName: row.display_name || row.username || "", username: row.username, avatarUrl: row.avatar_url, bio: row.bio, birthday: row.birthday } : null;
  }

  async exportData(): Promise<unknown> {
    const { data, error } = await this.db.rpc("export_my_data");
    if (error) throw error;
    // What the person posted, wrote and reacted with on the Home feed. A server without the feed leaves it out.
    const feed = await this.db.rpc("export_my_feed");
    return feed.error ? data : { ...(data as object), feed: feed.data };
  }

  async deleteAccount(): Promise<void> {
    const { data, error } = await this.db.functions.invoke("delete-account", { body: { confirm: true } });
    if (error) {
      // The error only says that the function refused; the reason is in the function's answer.
      const reason = await (error as { context?: Response }).context?.json?.().then(body => body?.error, () => undefined);
      throw new Error(typeof reason === "string" ? reason : error.message);
    }
    if (data?.error) throw new Error(data.error);
    await this.signOut();
  }

  async signOut(): Promise<void> {
    await this.db.auth.signOut();
  }
}
