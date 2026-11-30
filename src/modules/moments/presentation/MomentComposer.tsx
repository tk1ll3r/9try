import { useQueryClient } from "@tanstack/react-query";
import { Camera, ChevronDown, ImagePlus, Plus, Send, UsersRound } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { Link } from "react-router-dom";
import { toJpeg } from "../../../kernel/image";
import { useModule } from "../../../kernel/session";
import { Button } from "../../../kernel/ui/Button";
import { DialogPanel } from "../../../kernel/ui/DialogPanel";
import { PeoplePicker, useAcceptedFriends, useSharedRelationships } from "../../friends";
import { GroupBadgePill, useMyGroups } from "../../groups";
import { Avatar } from "../../../kernel/ui/Avatar";
import { choices, quickDefaults, choiceOf, modeOnColor, useCustomModes, CustomModeDialog, type CustomActivityMode } from "../../presence";
import { captionLength, photoLimits } from "../domain/Moment";
import { momentsModule } from "../moments.module";
import "./posting.css";
import { queueMomentUpload } from "./uploads";
import { momentsKey } from "./useMoments";
import { t } from "../../../kernel/i18n";

// The group a photo went to last on this device comes first among the quick choices.
const lastGroupKey = "gnouht-moment-last-group";
function lastGroup(): string {
  try { return localStorage.getItem(lastGroupKey) ?? ""; } catch { return ""; }
}

const viewersKey = "gnouht-moment-viewers";
/** The friends the person chose last time on this device. None means the last photo was for every friend. */
function rememberedViewers(): string[] {
  try { const stored = JSON.parse(localStorage.getItem(viewersKey) ?? "[]"); return Array.isArray(stored) ? stored.filter(id => typeof id === "string") : []; } catch { return []; }
}

interface Prepared { blob: Blob; width: number; height: number }
/** The chosen picture: shown at once from the file, made smaller in the worker in the meantime. */
interface Chosen { preview: string; ready: Promise<Prepared> }

/**
 * Posting a photo: take or choose it, add a line and the activity it belongs to, say who sees it.
 * The photo is redrawn smaller on this device before anything is sent, which also drops the place
 * and the device a camera writes into the file. `file` is a picture taken already (the camera button
 * of the bottom bar opens the camera before this form). "Đăng" closes the form at once: the photo goes
 * up in the background (uploads.ts) while the person carries on. `groupId` opens the form for that group
 * (from the group's page): the photo is then for its members, and its chat is told.
 */
export function MomentComposer({ open, onOpenChange, onPosted, mode, modeMinutes = 120, returnFocusId = "post-moment", file, groupId: forGroup }: { open: boolean; onOpenChange(open: boolean): void; onPosted?(): void; mode?: string; modeMinutes?: number; returnFocusId?: string; file?: File | null; groupId?: string }) {
  const repository = useModule(momentsModule);
  const queries = useQueryClient();
  const [photo, setPhoto] = useState<Chosen | null>(null);
  const [shown, setShown] = useState("");
  const [problem, setProblem] = useState("");
  const [caption, setCaption] = useState("");
  const [attached, setAttached] = useState<string | null>(mode ?? null);
  const [creatingMode, setCreatingMode] = useState(false);
  const customModes = useCustomModes();
  const [viewerIds, setViewerIds] = useState(rememberedViewers);
  // Who sees it: every friend, the friends chosen, or one group.
  const [audience, setAudience] = useState<"friends" | "selected" | "group">(() => forGroup ? "group" : rememberedViewers().length > 0 ? "selected" : "friends");
  const [groupId, setGroupId] = useState(forGroup ?? "");
  const groups = useMyGroups();
  const quickGroups = useMemo(() => {
    const first = lastGroup();
    return [...(groups.data ?? [])].sort((a, b) => Number(b.id === first) - Number(a.id === first)).slice(0, 3);
  }, [groups.data]);
  const chosenOnly = audience === "selected";
  const [relationshipUserId, setRelationshipUserId] = useState("");
  const sharedRelationships = useSharedRelationships();
  // Someone chosen last time may no longer be a friend. They are not in the list to untick, and the server refuses a photo for them.
  const friends = useAcceptedFriends();
  const chosen = viewerIds.filter(id => friends.some(friend => friend.userId === id));
  // The preview's address goes to the upload with the photo; one that stays here is let go with the form.
  const handedOver = useRef<string | null>(null);

  useEffect(() => () => { if (photo && handedOver.current !== photo.preview) URL.revokeObjectURL(photo.preview); }, [photo]);
  useEffect(() => () => { if (shown && shown !== photo?.preview) URL.revokeObjectURL(shown); }, [shown]);
  useEffect(() => {
    if (open) { setAttached(mode ?? null); setRelationshipUserId(""); if (forGroup) { setAudience("group"); setGroupId(forGroup); } }
    else { setPhoto(null); setShown(""); setCaption(""); setProblem(""); setRelationshipUserId(""); }
  }, [open, mode, forGroup]);

  const pickTokenRef = useRef(0);

  function choose(picked: File) {
    const token = ++pickTokenRef.current;
    setProblem("");
    const preview = URL.createObjectURL(picked);
    const ready = toJpeg(picked, photoLimits);
    const chosenPhoto = { preview, ready };
    setPhoto(chosenPhoto);
    setShown(preview);
    ready.catch(cause => {
      if (token !== pickTokenRef.current) return;
      setPhoto(current => current === chosenPhoto ? null : current);
      setProblem(cause instanceof Error && cause.message ? cause.message : t("Không đọc được ảnh này. Hãy chọn ảnh khác."));
    });
  }
  useEffect(() => { if (open && file) choose(file); }, [open, file]);

  function pick(event: ChangeEvent<HTMLInputElement>) {
    const picked = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (picked) choose(picked);
  }
  // A format the browser cannot show as it is (HEIC on most browsers): show the smaller copy once it is made.
  function previewFailed() {
    const current = photo;
    const token = pickTokenRef.current;
    if (!current || shown !== current.preview) return;
    void current.ready.then(made => {
      if (token === pickTokenRef.current && open) setShown(URL.createObjectURL(made.blob));
    }).catch(() => undefined);
  }

  function post() {
    if (!photo) return;
    if ((chosenOnly && !chosen.length) || (audience === "group" && !groupId)) return;
    const viewers = chosenOnly ? chosen : null;
    const group = audience === "group" ? groupId : null;
    if (group) try { localStorage.setItem(lastGroupKey, group); } catch { /* the order is then as the list gives it */ }
    if (relationshipUserId && chosenOnly && !chosen.includes(relationshipUserId)) {
      setProblem(t("Hãy thêm người có quan hệ được gắn vào danh sách người xem, hoặc bỏ nhãn quan hệ này."));
      return;
    }
    const draft = { id: crypto.randomUUID(), mode: attached, caption: caption.trim(), viewerIds: group ? null : viewers, groupId: group, relationshipUserId: relationshipUserId || null, activateMode: !!attached && attached !== mode, modeMinutes };
    const { preview, ready } = photo;
    handedOver.current = preview;
    queueMomentUpload(preview, async () => {
      const made = await ready;
      await repository.post({ ...draft, blob: made.blob, width: made.width, height: made.height });
      await queries.invalidateQueries({ queryKey: momentsKey });
      // The frame turns to the new photo once it is there.
      onPosted?.();
    });
    // A photo for a group is a choice for that photo: the next one goes back to friends as before.
    if (!group) try { localStorage.setItem(viewersKey, JSON.stringify(viewers ?? [])); } catch { /* The choice then lasts for this photo only. */ }
    onOpenChange(false);
  }

  // The activity the person has on comes first, then the ones offered for one tap on the Mode screen.
  const offered = [...new Set([...(mode ? [mode] : []), ...quickDefaults])].flatMap(id => {
    const builtin = choices.find(choice => choice.id === id);
    if (builtin) return [builtin];
    const custom = customModes.data?.find(item => item.mode === id);
    return custom ? [choiceOf(custom.mode, custom)!] : [];
  }).concat((customModes.data ?? []).map(item => choiceOf(item.mode, item)!));
  const uniqueOffered = [...new Map(offered.map(choice => [choice.id, choice])).values()];
  const source = "pressable flex min-h-24 cursor-pointer flex-col items-center justify-center gap-2 rounded-3xl border border-[var(--border)] bg-[var(--soft)] p-4 text-sm font-semibold focus-within:ring-2 focus-within:ring-[var(--focus)]";
  const chip = "pressable inline-flex min-h-11 max-w-full items-center gap-2 rounded-full px-3 text-sm font-semibold";

  const relationshipName = sharedRelationships.data?.find(item => item.friendId === relationshipUserId);

  return <DialogPanel open={open} onOpenChange={onOpenChange} size="sm" returnFocusId={returnFocusId} title={t("Đăng ảnh")}
    description={audience === "group"
      ? t("Ảnh hiện với mọi người trong nhóm và nằm lại trong ảnh của nhóm. Vị trí và thông tin máy ảnh ghi trong file không được gửi đi.")
      : t("Story hiện với bạn bè trong 24 giờ. Ảnh được lưu ngay vào kho riêng với cùng quyền xem. Vị trí và thông tin máy ảnh ghi trong file không được gửi đi.")}>
    {!photo && <div className="grid gap-3 sm:grid-cols-2">
      <label className={source}><Camera size={24} /> {t("Chụp ảnh")}<input type="file" accept="image/*" capture="environment" className="sr-only" onChange={pick} /></label>
      <label className={source}><ImagePlus size={24} /> {t("Chọn ảnh có sẵn")}<input type="file" accept="image/*" className="sr-only" onChange={pick} /></label>
    </div>}
    {problem && <p role="alert" className="mt-3 text-sm text-[var(--danger)]">{problem}</p>}

    {photo && <div className="space-y-4">
      <div className="composer-photo">
        <img src={shown} onError={previewFailed} alt={t("Ảnh sắp đăng")} decoding="async" className="max-h-[44svh] w-full object-contain" />
        <div className="absolute right-2 top-2 flex gap-2">
          <label className="composer-photo-tool"><Camera size={18} aria-hidden /><span className="sr-only">{t("Chụp lại")}</span><input type="file" accept="image/*" capture="environment" className="sr-only" onChange={pick} /></label>
          <label className="composer-photo-tool"><ImagePlus size={18} aria-hidden /><span className="sr-only">{t("Chọn ảnh khác")}</span><input type="file" accept="image/*" className="sr-only" onChange={pick} /></label>
        </div>
      </div>
      <label className="block text-sm font-semibold">{t("Chú thích (không bắt buộc)")}
        <input className="field mt-1 w-full" maxLength={captionLength} value={caption} onChange={event => setCaption(event.target.value)} placeholder={t("Viết một dòng…")} enterKeyHint="send"
          onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing && event.keyCode !== 229) { event.preventDefault(); post(); } }} />
      </label>
      <fieldset>
        <legend className="text-sm font-semibold">{t("Bạn đang làm gì? (không bắt buộc)")}</legend>
        <div className="composer-chips mt-2 flex gap-2 overflow-x-auto pb-1">
          {uniqueOffered.map(choice => <button key={choice.id} type="button" aria-pressed={attached === choice.id} onClick={() => setAttached(attached === choice.id ? null : choice.id)}
            className={`${chip} shrink-0 ${attached === choice.id ? "" : "bg-[var(--soft)]"}`} style={attached === choice.id ? { background: choice.color, color: modeOnColor(choice.color) } : undefined}>
            <choice.Icon size={16} aria-hidden /> {choice.label}
          </button>)}
          <button type="button" onClick={() => setCreatingMode(true)} className={`${chip} shrink-0 border-2 border-dashed border-[var(--field-line)] text-[var(--muted)]`}><Plus size={15} aria-hidden />{t("Tạo mode riêng")}</button>
        </div>
        {attached && attached !== mode && <p className="mt-1 text-xs text-[var(--muted)]">{t("Mode này sẽ được bật cho bạn khi đăng ảnh.")}</p>}
      </fieldset>
      <fieldset>
        <legend className="text-sm font-semibold">{t("Ai thấy ảnh này")}</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" aria-pressed={audience === "friends"} onClick={() => setAudience("friends")} className={`${chip} ${audience === "friends" ? "bg-[var(--ink)] text-[var(--paper)]" : "bg-[var(--soft)]"}`}>{t("Mọi bạn bè")}</button>
          {/* Up to three groups, one tap each: a photo for the group, without opening the list. */}
          {quickGroups.map(group => <button key={group.id} type="button" aria-pressed={audience === "group" && groupId === group.id}
            onClick={() => { setAudience("group"); setGroupId(group.id); }}
            className={`${chip} max-w-[12rem] ${audience === "group" && groupId === group.id ? "bg-[var(--ink)] text-[var(--paper)]" : "bg-[var(--soft)]"}`}><UsersRound size={15} aria-hidden /> <span className="truncate">{group.name}</span></button>)}
          {(groups.data?.length ?? 0) > quickGroups.length && <button type="button" aria-pressed={audience === "group" && !quickGroups.some(group => group.id === groupId)} onClick={() => { setAudience("group"); if (!groupId && groups.data?.length === 1) setGroupId(groups.data[0].id); }} className={`${chip} ${audience === "group" ? "bg-[var(--ink)] text-[var(--paper)]" : "bg-[var(--soft)]"}`}><UsersRound size={15} aria-hidden /> {t("Nhóm khác")}</button>}
          <button type="button" aria-pressed={chosenOnly} onClick={() => { setAudience("selected"); if (relationshipUserId) setViewerIds([...new Set([...chosen, relationshipUserId])]); }} className={`${chip} ${chosenOnly ? "bg-[var(--ink)] text-[var(--paper)]" : "bg-[var(--soft)]"}`}>{t("Chỉ những người tôi chọn")}</button>
        </div>
        {audience === "group" && <div className="mt-2 rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-3">
          {groups.isPending ? <div role="status" aria-label={t("Đang tải…")} className="skeleton h-11 rounded-full" />
            : groups.data?.length ? <div role="radiogroup" aria-label={t("Nhóm xem ảnh")} className="flex flex-wrap gap-2">
              {groups.data.map(group => <button key={group.id} type="button" role="radio" aria-checked={groupId === group.id} onClick={() => setGroupId(group.id)}
                className={`${chip} ${groupId === group.id ? "bg-[var(--ink)] text-[var(--paper)]" : "bg-[var(--surface)]"}`}>
                {group.avatarUrl && <Avatar name={group.name} src={group.avatarUrl} className="size-6 shrink-0 bg-[var(--ink)] text-xs font-black text-[var(--paper)]" />}
                <span className="truncate">{group.name}</span>
                <GroupBadgePill tier={group.badgeTier} compact />
                <span className="shrink-0 text-xs opacity-70">· {group.memberCount}</span>
              </button>)}
            </div>
            : <Link to="/groups" className="inline-flex min-h-11 items-center rounded-xl px-3 text-sm font-semibold text-[var(--lime-strong)]">{t("Bạn chưa ở nhóm nào · Mở Nhóm")}</Link>}
          <p className="mt-2 text-xs leading-5 text-[var(--muted)]">{t("Mọi người trong nhóm thấy ảnh, kể cả người chưa là bạn. Chat nhóm sẽ có tin báo ảnh mới.")}</p>
        </div>}
        {chosenOnly && <div className="mt-2"><PeoplePicker legend={t("Gửi cho")} value={chosen} onChange={ids => setViewerIds(relationshipUserId ? [...new Set([...ids, relationshipUserId])] : ids)} />{relationshipUserId && <p className="mt-1 text-xs text-[var(--muted)]">{t("Người có nhãn quan hệ sẽ tự nằm trong danh sách người xem.")}</p>}</div>}
      </fieldset>
      {/* Rarely used: folded, with what is chosen on its line. */}
      <details className="composer-more group" open={!!relationshipUserId || undefined}>
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-sm font-semibold">
          <ChevronDown size={16} aria-hidden className="transition-transform group-open:rotate-180" />
          <span className="min-w-0 flex-1 truncate">{t("Hiện quan hệ trên ảnh (không bắt buộc)")}</span>
          {relationshipName && <span className="truncate text-xs text-[var(--muted)]">{relationshipName.relationship} · {relationshipName.friendName}</span>}
        </summary>
        <p className="mt-1 text-xs leading-5 text-[var(--muted)]">{t("Bạn bè được chọn xem ảnh sẽ thấy nhãn quan hệ này.")}</p>
        {sharedRelationships.isPending ? <div role="status" aria-label={t("Đang tải…")} className="skeleton mt-2 h-11 rounded-full" /> : sharedRelationships.isError ? <p role="alert" className="mt-2 text-sm text-[var(--danger)]">{t("Chưa tải được danh sách quan hệ.")}</p> : sharedRelationships.data?.length ? <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" aria-pressed={!relationshipUserId} onClick={() => setRelationshipUserId("")} className={`${chip} ${!relationshipUserId ? "bg-[var(--ink)] text-[var(--paper)]" : "bg-[var(--soft)]"}`}>{t("Không gắn nhãn")}</button>
          {sharedRelationships.data.map(item => <button key={item.friendId} type="button" aria-pressed={relationshipUserId === item.friendId} onClick={() => { const next = relationshipUserId === item.friendId ? "" : item.friendId; setRelationshipUserId(next); if (next && chosenOnly) setViewerIds([...new Set([...viewerIds, next])]); setProblem(""); }}
            className={`${chip} ${relationshipUserId === item.friendId ? "bg-[var(--ink)] text-[var(--paper)]" : "bg-[var(--soft)]"}`}><span className="truncate">{item.relationship} · {item.friendName}</span></button>)}
        </div> : <Link to="/me/relationships" className="mt-2 inline-flex min-h-11 items-center rounded-xl px-3 text-sm font-semibold text-[var(--lime-strong)] hover:bg-[var(--soft)]">{t("Chưa có quan hệ chung · Mở Quan hệ")}</Link>}
      </details>
      {/* The button stays at the foot of the sheet, however far the form is scrolled. */}
      <div className="composer-send">
        <Button className="w-full" disabled={(chosenOnly && !chosen.length) || (audience === "group" && !groupId)} onClick={post}><Send size={17} /> {t("Đăng")}</Button>
      </div>
    </div>}
    {creatingMode && <CustomModeDialog open={creatingMode} onOpenChange={setCreatingMode} onCreated={(created: CustomActivityMode) => setAttached(created.mode)} />}
  </DialogPanel>;
}
