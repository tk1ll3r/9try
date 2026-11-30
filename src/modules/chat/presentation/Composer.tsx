import { CornerUpLeft, ImagePlus, Pencil, SendHorizontal, SquareArrowOutUpRight, ThumbsUp, UsersRound, X } from "lucide-react";
import { memo, useCallback, useEffect, useId, useMemo, useRef, useState, type ChangeEvent, type ClipboardEvent, type DragEvent, type FormEvent, type KeyboardEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { toJpeg } from "../../../kernel/image";
import { isPlainPath } from "../../../kernel/module";
import { useAutoGrow } from "../../../kernel/useAutoGrow";
import { chatPhotoLimits, maxPhotos, type ChatMessage, type MessageCard } from "../domain/Chat";
import { folded, mentionAt, mentionsIn, nameMatches, withMention, type Mention, type Nameable } from "../domain/mentions";
import { Avatar } from "../../../kernel/ui/Avatar";
import { t } from "../../../kernel/i18n";
import "./mentions.css";

export interface PreparedPhoto { blob: Blob; width: number; height: number; preview: string }
export interface Outgoing { body: string; photos: PreparedPhoto[]; card: MessageCard | null; mentions?: Mention[] }

const draftKey = (conversationId: string) => `gnouht-chat-draft:${conversationId}`;
function storedDraft(conversationId: string): string {
  try { return localStorage.getItem(draftKey(conversationId)) ?? ""; } catch { return ""; }
}
function storeDraft(conversationId: string, text: string) {
  try { if (text) localStorage.setItem(draftKey(conversationId), text); else localStorage.removeItem(draftKey(conversationId)); } catch { /* The draft then lasts for this visit only. */ }
}

/**
 * The box a message is written in. It keeps what was typed for each conversation on the device,
 * shows what is being answered or changed, takes up to six photos, and can start with a first line
 * or a card that another screen handed over in the address (`?draft=…`, `?ref=/path&title=…`).
 */
export const Composer = memo(function Composer({ conversationId, replying, onCancelReply, editing, onCancelEdit, onSend, onEdit, onTyping, busy, restore, people, onNaming }: {
  conversationId: string;
  /** In a group or a room: who can be named with "@" (empty while they load). Absent elsewhere. */
  people?: Nameable[];
  /** The first "@" typed here: the people are asked for then, not before. */
  onNaming?(): void;
  replying: ChatMessage | null; onCancelReply(): void;
  editing: ChatMessage | null; onCancelEdit(): void;
  onSend(message: Outgoing): void;
  onEdit(messageId: string, body: string): void;
  /** Called while the person writes, for the line that tells the others. */
  onTyping(): void;
  busy: boolean;
  /** A message that could not be sent: its words, its photos and its card come back into the box, where nothing took their place meanwhile. */
  restore: (Outgoing & { token: number }) | null;
}) {
  const [params, setParams] = useSearchParams();
  const [text, setText] = useState(() => params.get("draft")?.slice(0, 4000) ?? storedDraft(conversationId));
  const [card, setCard] = useState<MessageCard | null>(() => {
    const path = params.get("ref");
    return path && isPlainPath(path) ? { path, title: (params.get("title") ?? "").slice(0, 120) } : null;
  });
  const [photos, setPhotos] = useState<PreparedPhoto[]>([]);
  const [preparing, setPreparing] = useState(false);
  const [problem, setProblem] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  const aside = useRef("");
  const told = useRef(0);

  // Naming someone: the "@…" being typed, the suggestion lit by the arrow keys, and who was chosen while writing.
  const [naming, setNaming] = useState<{ start: number; query: string } | null>(null);
  const [lit, setLit] = useState(0);
  const chosen = useRef<Mention[]>([]);
  const listId = useId();
  const matches = useMemo(() => naming && people ? nameMatches(people, naming.query) : [], [naming, people]);
  const suggesting = matches.length > 0;
  function look(value: string, caret: number | null | undefined) {
    let found = !people || editing || caret == null ? null : mentionAt(value, caret);
    // A whole name followed by a space is done: "@Lan " does not ask again.
    if (found && people && /\s$/.test(found.query) && people.some(person => folded(person.name) === folded(found!.query.trim()))) found = null;
    // Nothing changes on most letters (no "@" being typed): nothing is set, so the box is not drawn a second time for
    // each letter (the selection that moves with it asks here again).
    if (found?.start === naming?.start && found?.query === naming?.query) return;
    setNaming(found);
    setLit(0);
    if (found) onNaming?.();
  }
  function chooseName(person: Nameable) {
    const field = box.current;
    if (!naming || !field) return;
    const next = withMention(text, naming.start, field.selectionStart ?? text.length, person.name);
    field.value = next.text;
    setText(next.text);
    storeDraft(conversationId, next.text);
    chosen.current = [...chosen.current, { id: person.id, name: person.name }];
    setNaming(null);
    // The keyboard stays up and the caret goes after the name immediately.
    field.focus({ preventScroll: true });
    field.setSelectionRange(next.caret, next.caret);
  }

  // What another screen handed over leaves the address once it is in the box. The chat screen is kept
  // alive between visits (AppShell), so this box may already be open when something new is handed over.
  useEffect(() => {
    if (!["draft", "ref", "title"].some(name => params.has(name))) return;
    const path = params.get("ref"), draft = params.get("draft");
    if (path && isPlainPath(path)) setCard({ path, title: (params.get("title") ?? "").slice(0, 120) });
    if (draft !== null) setText(draft.slice(0, 4000));
    setParams(current => { for (const name of ["draft", "ref", "title"]) current.delete(name); return current; }, { replace: true });
  }, [params]);
  // Changing a message borrows the box; what was being written waits and comes back.
  useEffect(() => {
    if (editing) { aside.current = text; setText(editing.body); box.current?.focus({ preventScroll: true }); }
    else if (aside.current) { setText(aside.current); aside.current = ""; }
  }, [editing?.id]);
  useEffect(() => { if (replying) box.current?.focus({ preventScroll: true }); }, [replying?.id]);
  useEffect(() => {
    if (!restore) return;
    setText(current => current || restore.body);
    setPhotos(current => current.length ? current : restore.photos);
    setCard(current => current ?? restore.card);
  }, [restore?.token]);

  const draftTimer = useRef(0);
  const pendingDraft = useRef<{ id: string; text: string } | null>(null);
  const flushDraft = useCallback(() => {
    window.clearTimeout(draftTimer.current);
    draftTimer.current = 0;
    if (pendingDraft.current) {
      storeDraft(pendingDraft.current.id, pendingDraft.current.text);
      pendingDraft.current = null;
    }
  }, []);
  const scheduleDraft = useCallback((id: string, value: string) => {
    pendingDraft.current = { id, text: value };
    window.clearTimeout(draftTimer.current);
    draftTimer.current = window.setTimeout(flushDraft, 300);
  }, [flushDraft]);
  useEffect(() => {
    window.addEventListener("pagehide", flushDraft);
    return () => {
      window.removeEventListener("pagehide", flushDraft);
      flushDraft();
    };
  }, [flushDraft]);

  useAutoGrow(box, text, 128);

  function write(value: string) {
    setText(value);
    look(value, box.current?.selectionStart);
    if (editing) return;
    scheduleDraft(conversationId, value);
    // The others are told at most every three seconds.
    if (value.trim() && Date.now() - told.current > 3000) { told.current = Date.now(); onTyping(); }
  }

  async function addFiles(raw: File[]) {
    if (editing || preparing) return;
    const room = maxPhotos - photos.length;
    if (room <= 0) {
      if (raw.some(file => !file.type || file.type.startsWith("image/"))) setProblem(t("Tối đa {0} ảnh mỗi tin nhắn.", maxPhotos));
      return;
    }
    const files = raw.filter(file => !file.type || file.type.startsWith("image/")).slice(0, room);
    if (!files.length) return;
    setProblem(""); setPreparing(true);
    try {
      const made: PreparedPhoto[] = [];
      for (const file of files) { const photo = await toJpeg(file, chatPhotoLimits); made.push({ ...photo, preview: URL.createObjectURL(photo.blob) }); }
      setPhotos(current => [...current, ...made].slice(0, maxPhotos));
    } catch (cause) { setProblem(cause instanceof Error && cause.message ? cause.message : t("Không đọc được ảnh này. Hãy chọn ảnh khác.")); }
    finally { setPreparing(false); }
  }
  async function pick(event: ChangeEvent<HTMLInputElement>) {
    const files = [...event.currentTarget.files ?? []];
    event.currentTarget.value = "";
    await addFiles(files);
  }
  function onPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    if (editing) return;
    const data = event.clipboardData;
    if (!data) return;
    const images: File[] = [];
    for (const item of [...data.items ?? []]) {
      if (item.kind === "file" && item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) images.push(file);
      }
    }
    if (!images.length) {
      for (const file of [...data.files ?? []]) {
        if (file.type.startsWith("image/")) images.push(file);
      }
    }
    if (!images.length) return;
    // Keep text paste working if the clipboard also carries text; prevent only when pasting raw images.
    if (!data.getData("text/plain")) event.preventDefault();
    void addFiles(images);
  }
  function onDragOver(event: DragEvent<HTMLFormElement>) {
    if (editing || photos.length >= maxPhotos) return;
    if ([...event.dataTransfer.types].includes("Files")) event.preventDefault();
  }
  function onDrop(event: DragEvent<HTMLFormElement>) {
    if (editing) return;
    const files = [...event.dataTransfer.files ?? []].filter(file => file.type.startsWith("image/"));
    if (!files.length) return;
    event.preventDefault();
    void addFiles(files);
  }
  function drop(photo: PreparedPhoto) {
    URL.revokeObjectURL(photo.preview);
    setPhotos(current => current.filter(item => item !== photo));
  }

  function submit(event?: FormEvent) {
    event?.preventDefault();
    const body = text.trim();
    if (busy || preparing) return;
    if (editing) {
      if (body && body !== editing.body) onEdit(editing.id, body); else onCancelEdit();
      return;
    }
    if (!body && !photos.length && !card) return;
    const keepFocus = document.activeElement === box.current;
    onSend({ body, photos, card, mentions: mentionsIn(body, chosen.current) });
    chosen.current = []; setNaming(null);
    setText(""); setPhotos([]); setCard(null); setProblem("");
    pendingDraft.current = null;
    window.clearTimeout(draftTimer.current);
    storeDraft(conversationId, "");
    if (keepFocus) box.current?.focus({ preventScroll: true });
  }
  // Enter sends with a keyboard; on a touch screen it starts a new line. Escape lets go of what is being answered or changed.
  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // A Vietnamese (or any) input method that is putting a letter together takes Enter and the arrows for itself:
    // Enter then finishes the letter, it does not send the message or choose a name (Safari says so with 229).
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    // The list of names takes the arrows, Enter and Tab while it is open; Escape closes it.
    if (suggesting) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        setLit(current => (current + (event.key === "ArrowDown" ? 1 : matches.length - 1)) % matches.length);
        return;
      }
      if ((event.key === "Enter" && !event.shiftKey) || event.key === "Tab") { event.preventDefault(); chooseName(matches[Math.min(lit, matches.length - 1)]); return; }
      if (event.key === "Escape") { event.preventDefault(); setNaming(null); return; }
    }
    if (event.key === "Enter" && !event.shiftKey && !window.matchMedia("(pointer: coarse)").matches) { event.preventDefault(); submit(); }
    if (event.key === "Escape" && (editing || replying)) { event.preventDefault(); if (editing) onCancelEdit(); else onCancelReply(); }
  }

  const empty = !text.trim() && !photos.length && !card;
  const bar = "animate-slide-up mb-2 flex items-center gap-2 rounded-2xl border border-[var(--border)] bg-[var(--soft)] py-1.5 pl-3 pr-1 text-sm";
  const close = "pressable grid size-11 shrink-0 place-items-center rounded-full hover:bg-[color-mix(in_srgb,var(--ink)_9%,transparent)]";
  return <form className="chat-composer shrink-0" onSubmit={submit} onDragOver={onDragOver} onDrop={onDrop}>
    {editing && <div className={bar}><Pencil size={15} aria-hidden className="shrink-0 text-[var(--muted)]" /><span className="min-w-0 flex-1 truncate font-semibold">{t("Đang sửa tin nhắn")}</span>
      <button type="button" aria-label={t("Thôi sửa")} className={close} onClick={onCancelEdit}><X size={16} aria-hidden /></button></div>}
    {!editing && replying && <div className={bar}><CornerUpLeft size={15} aria-hidden className="shrink-0 text-[var(--muted)]" />
      <span className="min-w-0 flex-1"><b className="block truncate text-xs">{t("Trả lời {0}", replying.senderName || t("chính bạn"))}</b><span className="block truncate text-xs text-[var(--muted)]">{replying.body || (replying.photos.length ? t("Ảnh") : replying.card?.title ?? "")}</span></span>
      <button type="button" aria-label={t("Thôi trả lời")} className={close} onClick={onCancelReply}><X size={16} aria-hidden /></button></div>}
    {!editing && card && <div className={bar}><SquareArrowOutUpRight size={15} aria-hidden className="shrink-0 text-[var(--muted)]" />
      <span className="min-w-0 flex-1 truncate font-semibold">{card.title || t("Một mục trong ứng dụng")}</span>
      <button type="button" aria-label={t("Bỏ mục đính kèm")} className={close} onClick={() => setCard(null)}><X size={16} aria-hidden /></button></div>}
    {!editing && photos.length > 0 && <ul aria-label={t("Ảnh sắp gửi")} className="mb-2 flex gap-4 overflow-x-auto pb-1 pr-3 pt-2.5">
      {photos.map((photo, index) => <li key={photo.preview} className="relative shrink-0">
        <img src={photo.preview} alt={t("Ảnh {0}/{1}", index + 1, photos.length)} decoding="async" className="size-16 rounded-xl border border-[var(--border)] object-cover" />
        <button type="button" aria-label={t("Bỏ ảnh {0}", index + 1)} onClick={() => drop(photo)} className="pressable absolute -right-2 -top-2 grid size-11 place-items-center rounded-full bg-[var(--ink)] text-[var(--paper)] shadow"><X size={16} aria-hidden /></button>
      </li>)}
    </ul>}
    {preparing && <p role="status" className="mb-2 text-xs text-[var(--muted)]">{t("Đang chuẩn bị ảnh…")}</p>}
    {problem && <p role="alert" className="mb-2 text-sm text-[var(--danger)]">{problem}</p>}
    {/* A screen reader is told the list is there and who is lit: a textarea does not announce the lit option itself. */}
    <p className="sr-only" role="status">{suggesting ? t("{0} người hợp với tên đang gõ. Đang chọn {1}.", matches.length, matches[Math.min(lit, matches.length - 1)].id ? matches[Math.min(lit, matches.length - 1)].name : t("Mọi người trong cuộc trò chuyện")) : ""}</p>
    {suggesting && <ul id={listId} role="listbox" aria-label={t("Nhắc đến ai")} className="mention-list">
      {matches.map((person, index) => <li key={person.id ?? "everyone"} id={`${listId}-${index}`} role="option" aria-selected={index === lit}
        // A press does not take the focus from the box: the keyboard stays up.
        onMouseDown={event => event.preventDefault()} onClick={() => chooseName(person)} className="mention-option">
        {person.id
          ? <Avatar name={person.name} src={person.avatarUrl} className="size-8 shrink-0 bg-[var(--ink)] text-sm font-black text-[var(--paper)]" />
          : <span className="mention-everyone" aria-hidden><UsersRound size={16} /></span>}
        <span className="min-w-0 flex-1 truncate">{person.id ? person.name : t("Mọi người trong cuộc trò chuyện")}</span>
        {/* A person's line is their name already; "@mọi người" is said for everyone, whose line is a description. */}
        {!person.id && <span className="shrink-0 text-xs text-[var(--muted)]">@{person.name}</span>}
      </li>)}
    </ul>}
    <div className="flex items-end gap-2">
      {!editing && <label className={`pressable grid size-11 shrink-0 cursor-pointer place-items-center rounded-full text-[var(--lime-strong)] hover:bg-[var(--soft)] focus-within:ring-2 focus-within:ring-[var(--focus)] ${photos.length >= maxPhotos ? "pointer-events-none opacity-40" : ""}`}>
        <ImagePlus size={21} /><span className="sr-only">{t("Thêm ảnh")}</span>
        <input type="file" accept="image/*" multiple className="sr-only" disabled={preparing || photos.length >= maxPhotos} onChange={event => void pick(event)} />
      </label>}
      <label className="sr-only" htmlFor="chat-message">{t("Tin nhắn")}</label>
      <textarea id="chat-message" data-keeps-draft ref={box} className="composer-field min-w-0 flex-1" rows={1} maxLength={4000} value={text} onChange={event => write(event.target.value)}
        onBlur={flushDraft}
        onSelect={event => { if (people) look(event.currentTarget.value, event.currentTarget.selectionStart); }}
        aria-autocomplete={people ? "list" : undefined} aria-controls={suggesting ? listId : undefined} aria-activedescendant={suggesting ? `${listId}-${Math.min(lit, matches.length - 1)}` : undefined} onFocus={() => { if (window.scrollY !== 0) window.scrollTo(0, 0); }} onKeyDown={onKeyDown} onPaste={onPaste} placeholder={t("Viết tin nhắn…")} />
      {/* With nothing written, the button sends a thumbs-up in one tap. */}
      {empty && !editing
        ? <button type="button" disabled={busy || preparing} aria-label={t("Gửi một lượt thích")} onMouseDown={e => e.preventDefault()} onClick={() => { onSend({ body: "👍", photos: [], card: null, mentions: [] }); }}
            className="pressable grid size-11 shrink-0 place-items-center rounded-full text-[var(--lime-strong)] hover:bg-[var(--soft)] disabled:opacity-40"><ThumbsUp size={22} /></button>
        : <button type="submit" disabled={busy || preparing || (editing ? !text.trim() : empty)} aria-label={editing ? t("Lưu thay đổi") : t("Gửi tin nhắn")} onMouseDown={e => e.preventDefault()} className="send-button animate-pop"><SendHorizontal size={19} /></button>}
    </div>
  </form>;
});
