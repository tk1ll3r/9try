import { useQuery } from "@tanstack/react-query";
import { AtSign, Camera, Check, ExternalLink } from "lucide-react";
import { lazy, Suspense, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../../../kernel/auth";
import { t } from "../../../kernel/i18n";
import { useModule } from "../../../kernel/session";
import { useAction } from "../../../kernel/useAction";
import { Avatar } from "../../../kernel/ui/Avatar";
import { Button } from "../../../kernel/ui/Button";
import { Profile, usernamePattern } from "../domain/Profile";
import { identityModule } from "../identity.module";
import { profileKey, useProfile } from "./useProfile";

const AvatarEditor = lazy(() => import("./AvatarEditor").then(m => ({ default: m.AvatarEditor })));

/**
 * Compact inline setup card for the Mode onboarding guide: lets a new or username-less account
 * set their `@username` (with live availability check) and upload/crop their avatar without leaving Mode.
 */
export function QuickProfileSetup({ onNavigate }: { onNavigate?: () => void }) {
  const profiles = useModule(identityModule);
  const profile = useProfile();
  const { run, pending, error } = useAction(profileKey);
  const givenName = useAuth().user?.user_metadata?.full_name;
  const offeredName = typeof givenName === "string" ? givenName.trim().slice(0, 80) : "";

  const [username, setUsername] = useState("");
  const [editingUsername, setEditingUsername] = useState(false);
  const [photo, setPhoto] = useState<File | null>(null);
  const [savedNote, setSavedNote] = useState("");

  useEffect(() => {
    if (profile.data?.username && !editingUsername) {
      setUsername(profile.data.username);
    }
  }, [profile.data?.username, editingUsername]);

  const data = profile.data;
  const typed = username.trim().toLowerCase();
  const [asked, setAsked] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setAsked(typed), 400);
    return () => window.clearTimeout(timer);
  }, [typed]);

  const wellFormed = usernamePattern.test(typed);
  const isOwn = !!data?.username && typed === data.username;
  const free = useQuery({
    queryKey: [...profileKey, "username", asked],
    queryFn: () => profiles.usernameAvailable(asked),
    enabled: !!data && asked === typed && wellFormed && !isOwn,
    staleTime: 30_000,
  });
  const taken = !isOwn && wellFormed && asked === typed && free.data === false;

  if (profile.isPending) {
    return (
      <div role="status" aria-label={t("Đang tải hồ sơ")} className="space-y-2">
        <div className="skeleton h-16 !rounded-2xl" />
        <div className="skeleton h-20 !rounded-2xl" />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-3">
        <p className="text-sm font-semibold">{t("Đặt tên hiển thị và username để bạn bè tìm thấy bạn.")}</p>
        <Link to="/me" onClick={onNavigate} className="pressable mt-2 inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-[var(--surface)] px-3.5 text-sm font-semibold text-[var(--ink)]">
          <ExternalLink size={15} aria-hidden="true" /> {t("Mở hồ sơ")}
        </Link>
      </div>
    );
  }

  const effectiveName = data.displayName || offeredName || t("Bạn");
  const hasAvatar = !!data.avatarUrl;
  const hasUsername = !!data.username;
  const showUsernameForm = !hasUsername || editingUsername;

  const usernameNote: [text: string, tone: string] = !typed
    ? [t("3–20 ký tự: chữ thường không dấu, số, gạch dưới."), "text-[var(--muted)]"]
    : !wellFormed
      ? [t("Username gồm 3–20 ký tự: chữ thường không dấu, số hoặc dấu gạch dưới."), "text-[var(--danger)]"]
      : isOwn
        ? [t("Đây là username hiện tại của bạn."), "text-[var(--muted)]"]
        : taken
          ? [t("Username này đã có người dùng. Hãy chọn username khác."), "text-[var(--danger)]"]
          : free.data === true && asked === typed
            ? [t("Username này dùng được."), "text-[var(--success)]"]
            : free.isError ? ["", ""] : [t("Đang kiểm tra username…"), "text-[var(--muted)]"];

  function saveUsername(event: FormEvent) {
    event.preventDefault();
    if (!data || pending || !wellFormed || taken || isOwn) return;
    setSavedNote("");
    run(async () => {
      const checked = Profile.check({
        displayName: effectiveName,
        username: typed,
        bio: data.bio,
        timezone: data.timezone,
        birthday: data.birthday,
        avatarUrl: data.avatarUrl,
        bioAudience: data.bioAudience,
        birthdayAudience: data.birthdayAudience,
      });
      await profiles.save(checked);
    }, () => {
      setEditingUsername(false);
      setSavedNote(t("Đã lưu username."));
    });
  }

  function saveAvatar(avatarUrl: string) {
    if (!data) return;
    setPhoto(null);
    setSavedNote("");
    run(async () => {
      const checked = Profile.check({
        displayName: effectiveName,
        username: data.username,
        bio: data.bio,
        timezone: data.timezone,
        birthday: data.birthday,
        avatarUrl,
        bioAudience: data.bioAudience,
        birthdayAudience: data.birthdayAudience,
      });
      await profiles.save(checked);
    }, () => {
      setSavedNote(t("Đã cập nhật ảnh đại diện."));
    });
  }

  return (
    <div className="space-y-2.5">
      {/* Avatar row */}
      <div className="flex items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-2.5">
        <Avatar name={effectiveName} src={data.avatarUrl} className="size-12 shrink-0 border border-[var(--border)] bg-[var(--surface)] text-lg font-black text-[var(--ink)]" />
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-sm font-bold">
            {hasAvatar && <span aria-hidden="true" className="grid size-4 shrink-0 place-items-center rounded-full bg-[var(--ok-bg)] text-[var(--ok)]"><Check size={11} strokeWidth={3} /></span>}
            <span className="truncate">{t("Ảnh đại diện")}</span>
          </p>
          <p className="truncate text-xs text-[var(--muted)]">
            {hasAvatar ? t("Bạn bè dễ dàng nhận ra bạn.") : t("Thêm ảnh để bạn bè nhận ra ngay.")}
          </p>
        </div>
        <label className="pressable inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 text-xs font-bold text-[var(--ink)] shadow-[var(--e1)] focus-within:ring-2 focus-within:ring-[var(--focus)]">
          <Camera size={15} aria-hidden="true" />
          <span>{hasAvatar ? t("Đổi ảnh") : t("Thêm ảnh")}</span>
          <input type="file" accept="image/*" disabled={pending} className="sr-only" onChange={event => { setPhoto(event.target.files?.[0] ?? null); event.target.value = ""; }} />
        </label>
      </div>
      {photo && (
        <Suspense fallback={null}>
          <AvatarEditor file={photo} onCancel={() => setPhoto(null)} onDone={saveAvatar} />
        </Suspense>
      )}

      {/* Username row */}
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-2.5">
        {!showUsernameForm ? (
          <div className="flex items-center gap-2.5">
            <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-full bg-[var(--ok-bg)] text-[var(--ok)]"><Check size={16} strokeWidth={2.8} /></span>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-[var(--muted)]">{t("Username của bạn")}</p>
              <p className="truncate text-sm font-bold">@{data.username}</p>
            </div>
            <button type="button" onClick={() => { setUsername(data.username); setEditingUsername(true); setSavedNote(""); }}
              className="pressable min-h-11 shrink-0 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 text-xs font-bold text-[var(--ink)]">
              {t("Đổi")}
            </button>
          </div>
        ) : (
          <form onSubmit={saveUsername} className="space-y-1.5">
            <label htmlFor="guide-username" className="flex items-center gap-1.5 text-xs font-bold text-[var(--ink)]">
              <AtSign size={14} aria-hidden="true" className="text-[var(--brand-ink)]" />
              <span>{t("Đặt username để bạn bè tìm thấy bạn")}</span>
            </label>
            <div className="flex items-center gap-2">
              <input
                id="guide-username"
                className="field min-w-0 flex-1 !py-2 text-sm"
                maxLength={20}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={username}
                onChange={event => { setSavedNote(""); setUsername(event.target.value); }}
                placeholder="vi_du_123"
                aria-describedby="guide-username-help"
                aria-invalid={taken || (!!typed && !wellFormed)}
              />
              <Button type="submit" disabled={pending || !wellFormed || taken || isOwn} className="shrink-0 !rounded-full !px-4">
                {pending ? t("Đang lưu…") : t("Lưu")}
              </Button>
            </div>
            {usernameNote[0] && (
              <p id="guide-username-help" role="status" className={`text-xs ${usernameNote[1]}`}>{usernameNote[0]}</p>
            )}
          </form>
        )}
      </div>

      {error && <p role="alert" className="rounded-xl bg-[var(--danger-bg)] px-3 py-2 text-xs font-semibold text-[var(--danger)]">{error}</p>}
      {savedNote && <p role="status" className="rounded-xl bg-[var(--ok-bg)] px-3 py-2 text-xs font-semibold text-[var(--ok)]">{savedNote}</p>}

      <div className="flex justify-end">
        <Link to="/me" onClick={onNavigate} className="inline-flex min-h-11 items-center gap-1 rounded-xl px-2 text-xs font-semibold text-[var(--muted)] underline underline-offset-2 hover:text-[var(--ink)]">
          {t("Mở hồ sơ đầy đủ")} <ExternalLink size={13} aria-hidden="true" />
        </Link>
      </div>
    </div>
  );
}
