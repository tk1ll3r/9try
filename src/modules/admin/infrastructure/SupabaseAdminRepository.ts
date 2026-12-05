import type { SupabaseClient } from "@supabase/supabase-js";
import {
  actionArgs,
  type AccountAction, type AdminAction, type AdminApproval, type AdminFeedPost, type AdminGroup, type AdminPin, type AdminRepository, type Analytics, type Audience, type BannerTone,
  type Broadcast, type BulkActionRequest, type ClientError, type Cohorts, type CronJob, type Dashboard, type DashboardDay, type ErrorState,
  type FeedbackItem, type FeedbackState, type Figures, type GroupFilter, type Health, type Member, type MemberDetail, type MemberFilter,
  type MemberPage, type MemberSort, type Mute, type Period, type PinKind, type PublicChatMode, type PublicItem, type PublicKind, type PushCounts,
  type PushStats, type Report, type ReportKind, type ReportState, type RuntimeConfig, type Season, type SlowSeconds, type SystemInfo,
} from "../domain/Admin";

const number = (value: unknown) => Number(value ?? 0) || 0;
const text = (value: unknown) => value == null ? null : String(value);
const maybe = (value: unknown) => value == null ? null : Number(value);
const figures = (row: any): Figures => ({
  dau: maybe(row?.dau), wau: maybe(row?.wau), mau: maybe(row?.mau), active: number(row?.active), newMembers: number(row?.new_members),
  activated: number(row?.activated), d1: number(row?.d1), d1Base: number(row?.d1_base), d7: number(row?.d7), d7Base: number(row?.d7_base),
  actions: number(row?.actions), minutes: number(row?.minutes), views: maybe(row?.views), reports: number(row?.reports),
});
const counts = (row: any): PushCounts => ({ delivered: number(row?.delivered), failed: number(row?.failed), canceled: number(row?.canceled), waiting: number(row?.waiting) });
const services = (row: unknown): [string, number][] => Object.entries((row ?? {}) as Record<string, unknown>).map(([name, count]) => [name, number(count)]);
const mapConfig = (row: any): RuntimeConfig => ({
  bannerEnabled: !!row?.banner_enabled,
  bannerTone: (row?.banner_tone === "warn" || row?.banner_tone === "promo" ? row.banner_tone : "info") as BannerTone,
  bannerTitle: String(row?.banner_title ?? ""),
  bannerBody: String(row?.banner_body ?? ""),
  bannerPath: String(row?.banner_path ?? ""),
  publicChatMode: (row?.public_chat_mode === "username_only" || row?.public_chat_mode === "locked" ? row.public_chat_mode : "open") as PublicChatMode,
  publicChatSlowSeconds: ([0, 10, 30, 60].includes(Number(row?.public_chat_slow_seconds)) ? Number(row?.public_chat_slow_seconds) : 0) as SlowSeconds,
  publicWelcomeEnabled: row?.public_welcome_enabled !== false,
  updatedAt: text(row?.updated_at),
  updatedByName: text(row?.updated_by_name),
});

export class SupabaseAdminRepository implements AdminRepository {
  private gatewayClient: Promise<import("./AdminGatewayClient").AdminGatewayClient> | null = null;

  constructor(private readonly db: SupabaseClient) {}

  private gateway() {
    this.gatewayClient ??= import("./AdminGatewayClient").then(m => new m.AdminGatewayClient(this.db));
    return this.gatewayClient;
  }

  /** All 35 privileged app_admin RPCs flow through the CryptoTrust DPoP gateway. */
  private async call<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
    const client = await this.gateway();
    return client.rpc<T>(name, args);
  }

  async health(): Promise<Health> {
    const row = await this.call<Record<string, any>>("admin_health");
    const n = (key: string) => number(row?.[key]);
    return {
      users: n("users"), new7d: n("new_7d"), dau: n("dau"), wau: n("wau"), mau: n("mau"),
      daily: (row?.daily ?? []).map((item: any) => ({ day: String(item.day), active: number(item.active) })),
      pushUsers: n("push_users"), pushServices: services(row?.push_services),
      withUsername: n("with_username"), withAvatar: n("with_avatar"), withName: n("with_name"),
      openReports: n("open_reports"), unreadFeedback: n("unread_feedback"),
      suspendedUsers: row?.suspended_users != null ? n("suspended_users") : undefined,
      errors24h: n("errors_24h"), errorKinds24h: n("error_kinds_24h"),
      databaseBytes: n("database_bytes"), mediaFiles: n("media_files"), mediaToday: n("media_today"),
      adminsCount: row?.admins_count != null ? n("admins_count") : undefined,
      cryptoAdminsCount: row?.crypto_admins_count != null ? n("crypto_admins_count") : undefined,
      runtime: row?.runtime ? {
        bannerEnabled: !!row.runtime.banner_enabled,
        bannerTone: (row.runtime.banner_tone === "warn" || row.runtime.banner_tone === "promo" ? row.runtime.banner_tone : "info") as BannerTone,
        publicChatMode: (row.runtime.public_chat_mode === "username_only" || row.runtime.public_chat_mode === "locked" ? row.runtime.public_chat_mode : "open") as PublicChatMode,
        publicChatSlowSeconds: ([0, 10, 30, 60].includes(Number(row.runtime.public_chat_slow_seconds)) ? Number(row.runtime.public_chat_slow_seconds) : 0) as SlowSeconds,
        publicWelcomeEnabled: row.runtime.public_welcome_enabled !== false,
      } : undefined,
    };
  }

  async dashboard(days: Period): Promise<Dashboard> {
    const row = await this.call<Record<string, any>>("admin_dashboard", { p_days: days });
    return {
      days, from: String(row.from), to: String(row.to), known: text(row.known), viewsFrom: text(row.views_from),
      current: figures(row.current), previous: figures(row.previous), pushReach: number(row.push_reach), errors: number(row.errors),
      openReports: number(row.open_reports), unreadFeedback: number(row.unread_feedback),
      series: (row.series ?? []).map((item: any): DashboardDay => ({
        day: String(item.day), dau: maybe(item.dau), wau: maybe(item.wau), mau: maybe(item.mau), signups: number(item.signups), members: number(item.members),
        views: maybe(item.views), moments: number(item.moments), chat: number(item.chat), channel: number(item.channel), posts: number(item.posts),
        comments: number(item.comments), reactions: number(item.reactions), wishes: number(item.wishes), events: number(item.events), games: number(item.games),
        minutes: number(item.minutes), reports: number(item.reports),
      })),
    };
  }

  async analytics(days: Period): Promise<Analytics> {
    const row = await this.call<Record<string, any>>("admin_analytics", { p_days: days });
    const funnel = row.funnel ?? {};
    const friends = row.friends ?? {};
    const invites = row.invites ?? {};
    return {
      days, active: number(row.active),
      funnel: { joined: number(funnel.joined), username: number(funnel.username), avatar: number(funnel.avatar), friend: number(funnel.friend), made: number(funnel.made),
        push: number(funnel.push), returned: number(funnel.returned), active7: number(funnel.active7) },
      reach: Object.fromEntries(Object.entries(row.reach ?? {}).map(([key, value]) => [key, number(value)])),
      hours: (row.hours ?? []).map((item: any) => ({ dow: number(item.dow), hour: number(item.hour), n: number(item.n) })),
      friends: { none: number(friends.none), few: number(friends.few), some: number(friends.some), many: number(friends.many), lots: number(friends.lots),
        average: maybe(friends.average), groups: number(friends.groups), groupMedian: maybe(friends.group_median) },
      notifications: (row.notifications ?? []).map((item: any) => ({ category: String(item.category), inbox: number(item.inbox), read: number(item.read),
        pushed: number(item.pushed), failed: number(item.failed), turnedOff: number(item.turned_off) })),
      top: (row.top ?? []).map((item: any) => ({ id: String(item.id), name: String(item.name ?? ""), username: item.username ?? null, avatarUrl: item.avatar_url ?? null,
        actions: number(item.actions), moments: number(item.moments), messages: number(item.messages), posts: number(item.posts), minutes: number(item.minutes),
        lastActive: text(item.last_active) })),
      invites: { since: text(invites.since), friend: number(invites.friend), group: number(invites.group), newcomers: number(invites.newcomers),
        inviters: (invites.inviters ?? []).map((item: any) => ({ id: String(item.id), name: String(item.name ?? ""), n: number(item.n) })) },
    };
  }

  async cohorts(weeks: number): Promise<Cohorts> {
    const row = await this.call<Record<string, any>>("admin_cohorts", { p_weeks: weeks });
    return {
      known: text(row.known), weeks: number(row.weeks),
      cohorts: (row.cohorts ?? []).map((item: any) => ({ start: String(item.start), size: number(item.size), weeks: (item.weeks ?? []).map(maybe) })),
    };
  }

  async reports(state: ReportState = "open"): Promise<Report[]> {
    const rows = await this.call<any[]>("admin_list_reports", { p_status: state });
    return (rows ?? []).map(row => ({
      kind: row.target_kind as ReportKind, id: row.target_id, reports: number(row.reports), reasons: row.reasons ?? [], note: row.note ?? null,
      excerpt: row.excerpt ?? "", lastAt: row.last_at, ownerId: row.owner_id ?? null, ownerName: row.owner_name ?? "", mutedUntil: row.muted_until ?? null,
      status: (row.status ?? state) as ReportState,
    }));
  }

  async resolve(kind: ReportKind, id: string, action: "remove" | "dismiss", muteMinutes: number): Promise<void> {
    await this.call("admin_resolve_report", { p_kind: kind, p_id: id, p_action: action, p_mute_minutes: muteMinutes });
  }

  async members(query: string, filter: MemberFilter, sort: MemberSort, limit: number): Promise<MemberPage> {
    const rows = await this.call<any[]>("admin_list_members", { p_query: query, p_filter: filter, p_sort: sort, p_limit: limit, p_offset: 0 });
    const members: Member[] = (rows ?? []).map(row => ({
      id: row.user_id, name: row.name ?? "", username: row.username ?? null, email: row.email ?? null, avatarUrl: row.avatar_url ?? null, joinedAt: row.joined_at,
      lastActive: text(row.last_active), friends: number(row.friends), pushDevices: number(row.push_devices), reports: number(row.reports),
      actions30d: number(row.actions_30d), mutedUntil: row.muted_until ?? null, suspendedUntil: row.suspended_until ?? null, admin: !!row.admin,
      bot: !!row.bot, test: !!row.test,
    }));
    return { members, total: number(rows?.[0]?.total) };
  }

  async member(id: string): Promise<MemberDetail> {
    const row = await this.call<Record<string, any>>("admin_member", { p_user: id });
    const last30 = row?.last30 ?? {};
    return {
      id: String(row.id), name: row.name ?? "", displayName: row.display_name ?? "", username: row.username ?? null, bio: row.bio ?? null, email: row.email ?? null,
      lastSignInAt: row.last_sign_in_at ?? null,
      authSessions: number(row.auth_sessions),
      authProviders: Array.isArray(row.auth_providers) ? row.auth_providers.map(String) : [],
      avatarUrl: row.avatar_url ?? null, joinedAt: row.joined_at, timeZone: row.time_zone ?? null,
      admin: !!row.admin, cryptoAdmin: !!row.crypto_admin, bot: !!row.bot, test: !!row.test, suspendedUntil: row.suspended_until ?? null,
      mutedUntil: row.muted_until ?? null, muteReason: row.mute_reason ?? null, lastActive: text(row.last_active), activeDays: (row.active_days ?? []).map(String),
      friends: number(row.friends), groups: number(row.groups), actions30d: number(row.actions_30d),
      last30: { moments: number(last30.moments), messages: number(last30.messages), posts: number(last30.posts), practiceMinutes: number(last30.practice_minutes), wishes: number(last30.wishes) },
      devices: (row.devices ?? []).map((item: any) => ({ service: String(item.service), since: String(item.since) })),
      reports: (row.reports ?? []).map((item: any) => ({ kind: item.kind, reason: item.reason, status: item.status, createdAt: item.created_at, excerpt: item.excerpt ?? null })),
      roles: (row.roles ?? []).map((item: any) => ({ role: String(item.role), scope: String(item.scope ?? "*"), grantedAt: String(item.granted_at), revokedAt: text(item.revoked_at), grantedBy: text(item.granted_by) })),
      features: (row.features ?? []).map(String),
      friendsList: (row.friends_list ?? []).map((item: any) => ({
        id: String(item.id), name: String(item.name ?? ""), username: text(item.username), avatarUrl: text(item.avatar_url),
        status: String(item.status ?? "accepted"), direction: item.direction === "sent" ? "sent" : "received",
        since: String(item.since ?? ""), relationship: text(item.relationship),
      })),
      blocksList: (row.blocks_list ?? []).map((item: any) => ({
        id: String(item.id), name: String(item.name ?? ""), username: text(item.username),
        direction: item.direction === "blocks" ? "blocks" : "blocked_by", createdAt: String(item.created_at ?? ""),
      })),
      groupsList: (row.groups_list ?? []).map((item: any) => ({
        id: String(item.id), name: String(item.name ?? ""), role: String(item.role ?? "member"), joinedAt: String(item.joined_at ?? ""), archived: !!item.archived,
      })),
      posts: (row.posts ?? []).map((item: any) => ({
        id: String(item.id), body: String(item.body ?? ""), hasPhoto: !!item.has_photo, music: text(item.music), createdAt: String(item.created_at ?? ""),
        reactions: number(item.reactions), comments: number(item.comments), pinnedEveryone: !!item.pinned_everyone,
      })),
      comments: (row.comments ?? []).map((item: any) => ({
        id: String(item.id), postId: String(item.post_id ?? ""), body: String(item.body ?? ""), createdAt: String(item.created_at ?? ""), postAuthor: text(item.post_author),
      })),
      moments: (row.moments ?? []).map((item: any) => ({
        id: String(item.id), caption: String(item.caption ?? ""), audience: String(item.audience ?? "friends"), createdAt: String(item.created_at ?? ""),
        expiresAt: String(item.expires_at ?? ""), live: !!item.live,
      })),
      history: (row.history ?? []).map((item: any) => ({ action: String(item.action), detail: (item.detail ?? {}) as Record<string, unknown>, createdAt: item.created_at, adminName: String(item.admin_name ?? "") })),
    };
  }

  async act(userId: string, request: AccountAction, reason: string): Promise<Record<string, unknown>> {
    return await this.call<Record<string, unknown>>("admin_account_action", { p_user: userId, p_action: request.action, p_args: actionArgs(request), p_reason: reason });
  }

  async bulkAct(userIds: string[], request: BulkActionRequest, reason: string): Promise<number> {
    const args = request.action === "notify.send" ? { title: request.title, body: request.body } : { minutes: request.minutes };
    const row = await this.call<Record<string, unknown>>("admin_bulk_action", { p_users: userIds, p_action: request.action, p_args: args, p_reason: reason });
    return number(row?.affected);
  }

  async deleteAccount(userId: string, confirm: string, reason: string): Promise<void> {
    const client = await this.gateway();
    await client.deleteAccount(userId, confirm, reason);
  }

  async recent(kind: PublicKind, before?: string): Promise<PublicItem[]> {
    const rows = await this.call<any[]>("admin_recent_public", { p_kind: kind, p_before: before ?? null, p_limit: 40 });
    return (rows ?? []).map(row => ({
      id: row.id, authorId: row.author_id, authorName: row.author_name ?? "", authorAvatar: row.author_avatar ?? null, body: row.body ?? "",
      detail: row.detail ?? "", anonymous: !!row.anonymous, reports: number(row.reports), createdAt: row.created_at,
    }));
  }

  async recentFeedPosts(before?: string): Promise<AdminFeedPost[]> {
    const rows = await this.call<any[]>("admin_recent_feed_posts", { p_before: before ?? null, p_limit: 30 });
    return (rows ?? []).map(row => ({
      id: String(row.id), authorId: String(row.author_id), authorName: String(row.author_name ?? ""), authorAvatar: text(row.author_avatar),
      body: String(row.body ?? ""), hasPhoto: !!row.has_photo, musicTitle: text(row.music_title),
      reactions: number(row.reactions), comments: number(row.comments), reports: number(row.reports), pinnedEveryone: !!row.pinned_everyone,
      createdAt: String(row.created_at),
    }));
  }

  async remove(kind: ReportKind, id: string, reason: string): Promise<void> {
    await this.call("admin_remove_content", { p_kind: kind, p_id: id, p_reason: reason });
  }

  async pinContent(kind: PinKind, id: string, pinned: boolean, reason: string): Promise<void> {
    await this.call("admin_pin_content", { p_kind: kind, p_id: id, p_pinned: pinned, p_reason: reason });
  }

  async postPublicMessage(body: string, pin: boolean, reason: string): Promise<string> {
    return String(await this.call<string>("admin_post_public_message", { p_body: body, p_pin: pin, p_reason: reason }));
  }

  async mutes(): Promise<Mute[]> {
    const rows = await this.call<any[]>("admin_list_mutes");
    return (rows ?? []).map(row => ({
      userId: row.user_id, name: row.name ?? "", username: row.username ?? null, avatarUrl: row.avatar_url ?? null, mutedUntil: row.muted_until,
      reason: row.reason ?? null, mutedBy: row.muted_by_name ?? null, createdAt: row.created_at,
    }));
  }

  async mute(userId: string, minutes: number, reason: string): Promise<void> {
    await this.call("mute_public_chat_user", { p_user_id: userId, p_minutes: minutes, p_reason: reason || null });
  }

  async feedback(state: FeedbackState): Promise<FeedbackItem[]> {
    const rows = await this.call<any[]>("admin_list_feedback", { p_state: state, p_limit: 80 });
    return (rows ?? []).map(row => ({
      id: String(row.id), senderId: String(row.sender_id), senderName: String(row.sender_name ?? ""), senderUsername: text(row.sender_username),
      senderAvatar: text(row.sender_avatar), message: String(row.message ?? ""), createdAt: String(row.created_at), readAt: text(row.read_at),
    }));
  }

  async markFeedback(ids: string[], read: boolean): Promise<number> {
    return number(await this.call<number>("admin_mark_feedback", { p_ids: ids, p_read: read }));
  }

  async replyFeedback(id: string, reply: string): Promise<void> {
    await this.call("admin_reply_feedback", { p_feedback_id: id, p_reply: reply });
  }

  async groups(query: string, filter: GroupFilter): Promise<AdminGroup[]> {
    const rows = await this.call<any[]>("admin_list_groups", { p_query: query, p_filter: filter, p_limit: 100 });
    return (rows ?? []).map(row => ({
      id: String(row.id), name: String(row.name ?? ""), description: text(row.description), avatarUrl: text(row.avatar_url),
      ownerId: String(row.owner_id), ownerName: String(row.owner_name ?? ""), memberCount: number(row.member_count),
      messageCount: number(row.message_count), momentCount: number(row.moment_count), activeDays: number(row.active_days),
      badgeTier: String(row.badge_tier ?? "none"), archivedAt: text(row.archived_at), createdAt: String(row.created_at),
    }));
  }

  async archiveGroup(id: string, archive: boolean, reason: string): Promise<void> {
    await this.call("admin_archive_group", { p_group_id: id, p_archive: archive, p_reason: reason });
  }

  async pins(): Promise<AdminPin[]> {
    const rows = await this.call<any[]>("admin_list_pins");
    return (rows ?? []).map(row => ({
      kind: row.kind as PinKind, id: String(row.id), conversationId: text(row.conversation_id),
      authorId: String(row.author_id), authorName: String(row.author_name ?? ""), excerpt: String(row.excerpt ?? ""),
      pinnedByName: text(row.pinned_by_name), pinnedAt: String(row.pinned_at),
    }));
  }

  async unpin(kind: PinKind, id: string, reason: string): Promise<void> {
    await this.call("admin_unpin_content", { p_kind: kind, p_id: id, p_reason: reason });
  }

  /** Read-only global banner & public-chat posture: stays direct so normal users on Home never load the gateway client. */
  async runtimeConfig(): Promise<RuntimeConfig> {
    const { data, error } = await this.db.rpc("get_app_runtime_config");
    if (error) throw error;
    return mapConfig(data);
  }

  async updateRuntimeConfig(patch: Partial<Omit<RuntimeConfig, "updatedAt" | "updatedByName">>, reason: string): Promise<RuntimeConfig> {
    const body: Record<string, unknown> = {};
    if (patch.bannerEnabled !== undefined) body.banner_enabled = patch.bannerEnabled;
    if (patch.bannerTone !== undefined) body.banner_tone = patch.bannerTone;
    if (patch.bannerTitle !== undefined) body.banner_title = patch.bannerTitle;
    if (patch.bannerBody !== undefined) body.banner_body = patch.bannerBody;
    if (patch.bannerPath !== undefined) body.banner_path = patch.bannerPath;
    if (patch.publicChatMode !== undefined) body.public_chat_mode = patch.publicChatMode;
    if (patch.publicChatSlowSeconds !== undefined) body.public_chat_slow_seconds = patch.publicChatSlowSeconds;
    if (patch.publicWelcomeEnabled !== undefined) body.public_welcome_enabled = patch.publicWelcomeEnabled;
    return mapConfig(await this.call<Record<string, any>>("admin_update_runtime_config", { p_patch: body, p_reason: reason }));
  }

  async push(): Promise<PushStats> {
    const row = await this.call<Record<string, any>>("admin_push_stats");
    return {
      day: counts(row?.day), week: counts(row?.week), late: number(row?.late),
      delay: { p50: row?.delay?.p50 == null ? null : Number(row.delay.p50), p90: row?.delay?.p90 == null ? null : Number(row.delay.p90) },
      errors: (row?.errors ?? []).map((item: any) => ({ error: String(item.error ?? ""), count: number(item.count) })),
      devices: number(row?.devices), people: number(row?.people), members: number(row?.members), newDevices7d: number(row?.new_devices_7d),
      services: services(row?.services),
    };
  }

  async broadcasts(): Promise<Broadcast[]> {
    const rows = await this.call<any[]>("admin_list_broadcasts");
    return (rows ?? []).map(row => ({
      id: row.id, title: row.title, body: row.body ?? "", path: row.path ?? "/", audience: row.audience as Audience, recipients: number(row.recipients),
      opened: number(row.opened), sentBy: row.sent_by_name ?? null, createdAt: row.created_at,
    }));
  }

  async broadcast(title: string, body: string, path: string, audience: Audience): Promise<number> {
    return number(await this.call<number>("admin_broadcast", { p_title: title, p_body: body, p_path: path, p_audience: audience }));
  }

  async system(): Promise<SystemInfo> {
    const row = await this.call<Record<string, any>>("admin_system");
    return {
      jobs: (row?.jobs ?? []).map((item: any): CronJob => ({
        name: String(item.name), schedule: String(item.schedule ?? ""), runs: number(item.runs), failed: number(item.failed),
        lastRun: item.last_run ?? null, lastStatus: item.last_status ?? null, avgMs: item.avg_ms == null ? null : Number(item.avg_ms), lastError: item.last_error ?? null,
      })),
      tables: (row?.tables ?? []).map((item: any) => ({ name: String(item.name), bytes: number(item.bytes), rows: number(item.rows) })),
      databaseBytes: number(row?.database_bytes),
      mediaDaily: (row?.media_daily ?? []).map((item: any) => ({
        day: String(item.day), moments: number(item.moments), chat: number(item.chat), feed: number(item.feed), avatars: number(item.avatars),
      })),
    };
  }

  async errors(state: ErrorState): Promise<ClientError[]> {
    const rows = await this.call<any[]>("admin_list_client_errors", { p_state: state });
    return (rows ?? []).map(row => ({
      fingerprint: row.fingerprint, kind: row.kind, message: row.message, stack: row.stack ?? null, path: row.path ?? null, release: row.release ?? null,
      agent: row.agent ?? null, count: number(row.count), firstSeen: row.first_seen, lastSeen: row.last_seen, resolvedAt: row.resolved_at ?? null,
    }));
  }

  async resolveError(fingerprint: string, resolved: boolean): Promise<void> {
    await this.call("admin_resolve_error", { p_fingerprint: fingerprint, p_resolved: resolved });
  }

  async seasons(): Promise<Season[]> {
    const rows = await this.call<any[]>("admin_list_challenges");
    return (rows ?? []).map(row => ({
      id: row.id, title: row.title, startsOn: String(row.starts_on), days: number(row.days), state: row.state,
      participants: number(row.participants), finished: number(row.finished), badges: number(row.badges),
    }));
  }

  async startChallenge(startsOn: string, title: string): Promise<void> {
    await this.call("admin_start_challenge", { p_starts_on: startsOn, p_title: title });
  }

  async cancelChallenge(id: string): Promise<void> {
    await this.call("admin_cancel_challenge", { p_id: id });
  }

  async actions(): Promise<AdminAction[]> {
    const rows = await this.call<any[]>("admin_list_actions", { p_limit: 150 });
    return (rows ?? []).map(row => ({
      id: number(row.id), adminName: row.admin_name ?? "", action: row.action, targetKind: row.target_kind ?? null, targetId: row.target_id ?? null,
      targetName: row.target_name ?? null, detail: (row.detail ?? {}) as Record<string, unknown>, createdAt: row.created_at,
    }));
  }

  async requestApproval(kind: "role_grant" | "account_delete", target: string, args: Record<string, unknown>, reason: string): Promise<AdminApproval> {
    const row = await this.call<Record<string, any>>("admin_request_approval", {
      p_kind: kind,
      p_target: target,
      p_args: args,
      p_reason: reason,
    });
    return mapApproval(row);
  }

  async myApprovals(target?: string): Promise<AdminApproval[]> {
    const row = await this.call<{ items?: Record<string, any>[] }>("admin_my_approvals", { p_target: target ?? null });
    return (row?.items ?? []).map(mapApproval);
  }

  async cancelApproval(id: string): Promise<AdminApproval> {
    const row = await this.call<Record<string, any>>("admin_cancel_approval", { p_id: id });
    return mapApproval(row);
  }
}

function mapApproval(row: Record<string, any>): AdminApproval {
  return {
    id: String(row.id ?? ""),
    kind: (row.kind ?? "role_grant") as AdminApproval["kind"],
    target: String(row.target ?? ""),
    targetName: text(row.target_name),
    targetUsername: text(row.target_username),
    args: (row.args && typeof row.args === "object" ? row.args : {}) as Record<string, unknown>,
    reason: String(row.reason ?? ""),
    status: (row.status ?? "pending") as AdminApproval["status"],
    requestedBy: String(row.requested_by ?? ""),
    requestedAt: String(row.requested_at ?? ""),
    expiresAt: String(row.expires_at ?? ""),
    decidedBy: text(row.decided_by),
    deciderName: text(row.decider_name),
    decidedAt: text(row.decided_at),
    decisionNote: text(row.decision_note),
    selfApproved: !!row.self_approved,
    executeBy: text(row.execute_by),
    executedAt: text(row.executed_at),
  };
}
