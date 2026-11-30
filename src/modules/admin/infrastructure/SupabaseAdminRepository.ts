import type { SupabaseClient } from "@supabase/supabase-js";
import type { AdminRepository, ClientError, Health, Report, ReportKind } from "../domain/Admin";

export class SupabaseAdminRepository implements AdminRepository {
  constructor(private readonly db: SupabaseClient) {}

  private async call<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
    const { data, error } = await this.db.rpc(name, args);
    if (error) throw error;
    return data as T;
  }

  async health(): Promise<Health> {
    const row = await this.call<Record<string, any>>("admin_health");
    const n = (key: string) => Number(row?.[key] ?? 0) || 0;
    return {
      users: n("users"), new7d: n("new_7d"), dau: n("dau"), wau: n("wau"), mau: n("mau"),
      daily: (row?.daily ?? []).map((item: any) => ({ day: String(item.day), active: Number(item.active) || 0 })),
      pushUsers: n("push_users"), pushServices: Object.entries(row?.push_services ?? {}).map(([name, count]) => [name, Number(count) || 0]),
      withUsername: n("with_username"), withAvatar: n("with_avatar"), withName: n("with_name"),
      openReports: n("open_reports"), unreadFeedback: n("unread_feedback"), errors24h: n("errors_24h"), errorKinds24h: n("error_kinds_24h"),
      databaseBytes: n("database_bytes"), mediaFiles: n("media_files"), mediaToday: n("media_today"),
    };
  }

  async reports(): Promise<Report[]> {
    const rows = await this.call<any[]>("admin_list_reports", { p_status: "open" });
    return (rows ?? []).map(row => ({
      kind: row.target_kind as ReportKind, id: row.target_id, reports: Number(row.reports) || 0, reasons: row.reasons ?? [], note: row.note ?? null,
      excerpt: row.excerpt ?? "", lastAt: row.last_at, ownerId: row.owner_id ?? null, ownerName: row.owner_name ?? "", mutedUntil: row.muted_until ?? null,
    }));
  }

  async resolve(kind: ReportKind, id: string, action: "remove" | "dismiss", muteMinutes: number): Promise<void> {
    await this.call("admin_resolve_report", { p_kind: kind, p_id: id, p_action: action, p_mute_minutes: muteMinutes });
  }

  async errors(): Promise<ClientError[]> {
    const rows = await this.call<any[]>("admin_list_client_errors");
    return (rows ?? []).map(row => ({
      kind: row.kind, message: row.message, stack: row.stack ?? null, path: row.path ?? null, release: row.release ?? null,
      agent: row.agent ?? null, count: Number(row.count) || 0, lastSeen: row.last_seen,
    }));
  }

  async startChallenge(startsOn: string, title: string): Promise<void> {
    await this.call("admin_start_challenge", { p_starts_on: startsOn, p_title: title });
  }
}
