import type { SupabaseClient } from "@supabase/supabase-js";
import { SignedFiles } from "../../../kernel/files";
import type { ChallengeStatus, HomeRepository, WeekPhoto, WeekRecap } from "../domain/Week";

export class SupabaseHomeRepository implements HomeRepository {
  private readonly files: SignedFiles;

  constructor(private readonly db: SupabaseClient) {
    this.files = new SignedFiles(db, "moments");
  }

  async recap(): Promise<WeekRecap> {
    const { data, error } = await this.db.rpc("my_week_recap");
    if (error) throw error;
    const row = (data && typeof data === "object" && !Array.isArray(data) ? data : {}) as Record<string, unknown>;
    const n = (key: string) => Number(row[key] ?? 0) || 0;
    // A server before 0123 lists no photos.
    const photos: WeekPhoto[] = (Array.isArray(row.photos) ? row.photos : []).map((item: any) => ({
      id: String(item.id), path: String(item.path), width: Number(item.width) || 1080, height: Number(item.height) || 1350,
      caption: String(item.caption ?? ""), createdAt: String(item.created_at ?? ""), reactions: Number(item.reactions) || 0,
    }));
    return {
      from: String(row.from ?? ""), to: String(row.to ?? ""), moments: n("moments"), momentDays: n("moment_days"), streak: n("streak"),
      practiceSeconds: n("practice_seconds"), messages: n("messages"), posts: n("posts"), reactions: n("reactions"), photos,
    };
  }

  photoAddresses(paths: readonly string[]): Promise<Map<string, string>> {
    return this.files.addresses(paths);
  }

  photo(path: string): Promise<Blob> {
    return this.files.download(path);
  }

  async challenge(): Promise<ChallengeStatus | null> {
    const { data, error } = await this.db.rpc("challenge_status");
    // A server without the challenge (before 0122) has none.
    if (error) { if (error.code === "PGRST202") return null; throw error; }
    if (!data || typeof data !== "object" || Array.isArray(data) || !("id" in data)) return null;
    const row = data as Record<string, any>;
    return {
      id: String(row.id), title: String(row.title ?? ""), startsOn: String(row.starts_on), days: Number(row.days) || 7, today: String(row.today),
      upcoming: !!row.upcoming, done: Number(row.done) || 0, badge: !!row.badge,
      mine: (row.mine ?? []).map((item: any) => ({ day: String(item.day), moment: !!item.moment, practice: !!item.practice })),
      friends: (row.friends ?? []).map((item: any) => ({ userId: String(item.user_id), name: String(item.name ?? ""), avatarUrl: item.avatar ?? null, done: Number(item.done) || 0 })),
    };
  }
}
