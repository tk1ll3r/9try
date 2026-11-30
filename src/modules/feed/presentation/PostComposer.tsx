import { ImagePlus, Music2, X } from "lucide-react";
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { toJpeg } from "../../../kernel/image";
import { t } from "../../../kernel/i18n";
import { useModule } from "../../../kernel/session";
import { useAutoGrow } from "../../../kernel/useAutoGrow";
import { Avatar } from "../../../kernel/ui/Avatar";
import { Button } from "../../../kernel/ui/Button";
import { GroupBadgeStrip } from "../../groups";
import { bodyLength, canPublish, photoLimits, type PostDraft } from "../domain/Feed";
import { musicOf, parseSpotifyLink, spotifyShortLink, type FreeTrack, type Music } from "../domain/music";
import { feedModule } from "../feed.module";
import { MusicCard, MusicCover } from "./MusicCard";

interface Photo { blob: Blob; width: number; height: number; preview: string }

/**
 * The box a post is written in: words, one photo, one piece of music. A Spotify link pasted into the
 * words is taken out of them and becomes the music. `restore` is a post that could not go out: it comes
 * back into the box, where nothing took its place meanwhile.
 */
export function PostComposer({ name, avatarUrl, onPublish, restore }: {
  name: string; avatarUrl: string | null;
  onPublish(draft: PostDraft): void;
  restore: (PostDraft & { reason: string }) | null;
}) {
  const { music: lookup, catalog } = useModule(feedModule);
  const [text, setText] = useState("");
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [music, setMusic] = useState<Music | null>(null);
  const [picking, setPicking] = useState(false);
  const [paste, setPaste] = useState(false);
  const [query, setQuery] = useState("");
  const [shelf, setShelf] = useState<FreeTrack[]>([]);
  const [found, setFound] = useState<FreeTrack[]>([]);
  const [looking, setLooking] = useState(false);
  const [shelfNote, setShelfNote] = useState("");
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState<"" | "photo" | "music">("");
  const [problem, setProblem] = useState("");
  const asked = useRef("");
  const postBox = useRef<HTMLTextAreaElement>(null);
  useAutoGrow(postBox, text, 240);

  useEffect(() => {
    if (!restore) return;
    setText(current => current || restore.body);
    setMusic(current => current ?? restore.music);
    setPhoto(current => current ?? (restore.photo ? { ...restore.photo, preview: URL.createObjectURL(restore.photo.blob) } : null));
    setProblem(restore.reason);
  }, [restore?.id]);

  /** Asks Spotify what `address` names and attaches it. A link Spotify does not describe is attached all the same when it names something. */
  async function attach(address: string, typed: boolean) {
    if (asked.current === address) return;
    asked.current = address;
    setBusy("music"); setProblem("");
    try {
      setMusic(await lookup.find(address));
      setPicking(false); setPaste(false); setLink(""); setQuery(""); setFound([]);
    } catch {
      const named = parseSpotifyLink(address);
      if (named) { setMusic({ provider: "spotify", ...named, title: "", cover: null }); setPicking(false); setPaste(false); setLink(""); setQuery(""); setFound([]); }
      else if (typed) setProblem(t("Không tìm thấy trên Spotify. Hãy dán liên kết của một bài hát, album, danh sách phát hoặc podcast."));
    } finally { setBusy(""); asked.current = ""; }
  }

  useEffect(() => {
    if (!picking || paste) return;
    const words = query.trim();
    const hot = words.length < 2;
    let live = true;
    const timer = window.setTimeout(() => {
      setLooking(true); setShelfNote("");
      const ask = hot ? catalog.hot?.() ?? Promise.resolve([]) : catalog.search(words);
      ask.then(tracks => {
        if (!live) return;
        if (hot) setShelf(tracks); else setFound(tracks);
        setLooking(false);
        if (hot && tracks.length === 0) setShelfNote(t("Chưa tải được nhạc hot."));
      }, () => {
        if (!live) return;
        if (hot) setShelf([]); else setFound([]);
        setLooking(false);
        setShelfNote(hot ? t("Chưa tải được nhạc hot.") : t("Chưa tìm được nhạc. Hãy thử lại."));
      });
    }, hot ? 0 : 300);
    return () => { live = false; window.clearTimeout(timer); };
  }, [query, picking, paste, catalog]);

  function write(value: string) {
    setText(value);
    if (music || busy === "music") return;
    const found = /https?:\/\/(?:open\.spotify\.com|spotify(?:\.app)?\.link)\/\S+/.exec(value)?.[0];
    if (!found || (!parseSpotifyLink(found) && !spotifyShortLink(found))) return;
    // The link becomes the card; the words keep what else was written.
    setText(value.replace(found, "").replace(/[ \t]+\n/g, "\n").trim());
    void attach(found, false);
  }

  async function pick(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    setBusy("photo"); setProblem("");
    try {
      const made = await toJpeg(file, photoLimits);
      setPhoto(current => { if (current) URL.revokeObjectURL(current.preview); return { ...made, preview: URL.createObjectURL(made.blob) }; });
    } catch (cause) { setProblem(cause instanceof Error && cause.message ? cause.message : t("Không đọc được ảnh này. Hãy chọn ảnh khác.")); }
    finally { setBusy(""); }
  }
  function dropPhoto() { if (photo) URL.revokeObjectURL(photo.preview); setPhoto(null); }

  const draft = { body: text, photo, music };
  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !canPublish(draft)) return;
    onPublish({ id: crypto.randomUUID(), body: text.trim(), photo: photo && { blob: photo.blob, width: photo.width, height: photo.height }, music });
    if (photo) URL.revokeObjectURL(photo.preview);
    setText(""); setPhoto(null); setMusic(null); setPicking(false); setPaste(false); setQuery(""); setFound([]); setShelfNote(""); setLink(""); setProblem("");
  }

  function choose(track: FreeTrack) {
    setMusic(musicOf(track));
    setPicking(false); setPaste(false); setQuery(""); setFound([]); setProblem("");
  }

  const tool = "pressable inline-flex min-h-11 items-center gap-2 rounded-full px-3 text-sm font-semibold hover:bg-[var(--soft)]";
  return <form onSubmit={submit} aria-label={t("Viết bài")} className="feed-card feed-composer p-4">
    <GroupBadgeStrip compact className="mb-3" />
    <div className="flex items-start gap-3">
      <Avatar name={name || "?"} src={avatarUrl} className="size-11 shrink-0 bg-[var(--lime)] font-black text-[var(--ink)]" />
      <label className="sr-only" htmlFor="feed-post">{t("Nội dung bài viết")}</label>
      <textarea ref={postBox} id="feed-post" rows={1} maxLength={bodyLength} value={text} onChange={event => write(event.target.value)} placeholder={t("Bạn đang nghĩ gì?")}
        className="min-h-11 min-w-0 flex-1 resize-none rounded-xl bg-transparent px-1 py-2.5 text-lg leading-snug outline-none [field-sizing:content] placeholder:text-[var(--muted)] focus-visible:ring-2 focus-visible:ring-[var(--focus)]" />
    </div>

    {photo && <div className="animate-pop relative mt-3 overflow-hidden rounded-[var(--r-md)] border border-[var(--border)] bg-[var(--soft)]" style={photo.width > 0 && photo.height > 0 ? { aspectRatio: `${photo.width} / ${photo.height}`, maxHeight: "20rem" } : undefined}>
      <img src={photo.preview} alt={t("Ảnh sắp đăng")} decoding="async" className="max-h-80 min-h-40 w-full object-contain" />
      <button type="button" aria-label={t("Bỏ ảnh")} onClick={dropPhoto} className="pressable absolute right-2 top-2 grid size-11 place-items-center rounded-full border-2 border-white/25 bg-black/75 text-white"><X size={18} aria-hidden="true" /></button>
    </div>}
    {music && <div className="animate-pop mt-3"><MusicCard music={music} onRemove={() => setMusic(null)} /></div>}
    {picking && !music && <div className="animate-slide-up mt-3 space-y-2">
      {!paste ? <>
        <label className="sr-only" htmlFor="feed-music">{t("Nhạc")}</label>
        <input id="feed-music" autoFocus className="composer-field w-full" value={query} placeholder={t("Tìm bài hát…")}
          onChange={event => setQuery(event.target.value)} />
        <p className="text-xs text-[var(--muted)]">{t("Bản nghe thử 30 giây")}</p>
        {looking && <div role="status" aria-label={query.trim().length < 2 ? t("Đang tải nhạc hot…") : t("Đang tìm nhạc…")} className="flex gap-3 overflow-hidden py-1"><div className="skeleton size-24 shrink-0" /><div className="skeleton size-24 shrink-0" /><div className="skeleton size-24 shrink-0" /></div>}
        {shelfNote && !looking && <p role="status" className="text-sm text-[var(--muted)]">{shelfNote}</p>}
        {query.trim().length < 2 && shelf.length > 0 && <>
          <p id="feed-music-hot" className="text-sm font-semibold">{t("TikTok mới")}</p>
          <ul aria-labelledby="feed-music-hot" className="music-rail">
            {shelf.map(track => <li key={track.id}>
              <button type="button" onClick={() => choose(track)} className="music-rail-item pressable">
                <MusicCover src={track.cover} />
                <b className="line-clamp-2 text-sm leading-snug">{track.title}</b>
                {track.artist && <span className="truncate text-xs text-[var(--muted)]">{track.artist}</span>}
              </button>
            </li>)}
          </ul>
        </>}
        {query.trim().length >= 2 && !looking && found.length === 0 && !shelfNote && <p className="text-sm text-[var(--muted)]">{t("Không có bài nào khớp.")}</p>}
        {query.trim().length >= 2 && found.length > 0 && <ul className="music-shelf" aria-label={t("Nhạc")}>
          {found.map(track => <li key={track.id}>
            <button type="button" onClick={() => choose(track)} className="music-row pressable hover:bg-[var(--soft)]">
              <MusicCover src={track.cover} />
              <span className="min-w-0"><b className="line-clamp-2 text-sm leading-snug">{track.title}</b>{track.artist && <span className="mt-0.5 block truncate text-xs text-[var(--muted)]">{track.artist}</span>}</span>
            </button>
          </li>)}
        </ul>}
        <button type="button" onClick={() => setPaste(true)} className="min-h-11 text-sm font-semibold text-[var(--muted)] underline">{t("Hoặc dán link Spotify")}</button>
      </> : <div className="flex items-center gap-2">
        <label className="sr-only" htmlFor="feed-music-link">{t("Liên kết Spotify")}</label>
        <input id="feed-music-link" autoFocus type="url" inputMode="url" className="composer-field min-w-0 flex-1" value={link} placeholder={t("Dán liên kết Spotify…")}
          onChange={event => { setLink(event.target.value); if (parseSpotifyLink(event.target.value)) void attach(event.target.value, true); }}
          onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing && event.keyCode !== 229) { event.preventDefault(); if (link.trim()) void attach(link.trim(), true); } }} />
        <Button variant="secondary" disabled={!link.trim() || busy === "music"} onClick={() => void attach(link.trim(), true)}>{busy === "music" ? t("Đang tìm…") : t("Thêm")}</Button>
      </div>}
    </div>}
    {busy === "photo" && <p role="status" className="mt-2 text-xs text-[var(--muted)]">{t("Đang chuẩn bị ảnh…")}</p>}
    {busy === "music" && !picking && <p role="status" className="mt-2 text-xs text-[var(--muted)]">{t("Đang tìm trên Spotify…")}</p>}
    {problem && <p role="alert" className="mt-2 text-sm text-[var(--danger)]">{problem}</p>}

    <div className="mt-2 flex items-center gap-1 border-t border-[var(--border)] pt-2">
      <label className={`${tool} cursor-pointer text-[var(--lime-strong)] focus-within:ring-2 focus-within:ring-[var(--focus)]`}>
        <ImagePlus size={19} /> {t("Ảnh")}
        <input type="file" accept="image/*" className="sr-only" disabled={busy === "photo"} onChange={event => void pick(event)} />
      </label>
      <button type="button" aria-pressed={picking || !!music} aria-expanded={picking} disabled={!!music} onClick={() => { setPicking(value => !value); setPaste(false); }} className={`${tool} disabled:opacity-50 ${picking || music ? "text-[var(--ink)]" : "text-[var(--muted)]"}`}><Music2 size={19} /> {t("Nhạc")}</button>
      <Button type="submit" className="ml-auto !rounded-full !px-5" disabled={!!busy || !canPublish(draft)}>{t("Đăng")}</Button>
    </div>
  </form>;
}
