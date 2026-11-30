import { Music2, Pause, Play, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { audiusStream, deezerPreview, playerHeight, spotifyPage, spotifyPlayer, type Music, type MusicKind } from "../domain/music";
import { t } from "../../../kernel/i18n";

const kindNames: Record<MusicKind, string> = { track: t("Bài hát"), album: t("Album"), playlist: t("Danh sách phát"), episode: t("Tập podcast"), show: t("Podcast"), artist: t("Nghệ sĩ") };

let speaking: HTMLAudioElement | null = null;

/** One clip at a time. Opening another pauses the one that was playing. */
function claim(audio: HTMLAudioElement) {
  if (speaking && speaking !== audio) speaking.pause();
  speaking = audio;
}

/**
 * Play and pause a clip whose address is known only when the reader asks. A preview's address stops
 * working after a while, so a clip that does not play is let go: the next press asks for a new address.
 */
function useClip(source: () => Promise<string | null>) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const asking = useRef(false);
  const [playing, setPlaying] = useState(false);
  const [ratio, setRatio] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => () => {
    const el = audio.current;
    if (el) {
      el.pause();
      if (speaking === el) speaking = null;
      el.src = "";
      try { el.load(); } catch { /* Ignore */ }
      audio.current = null;
    }
  }, []);
  const fail = (element: HTMLAudioElement) => {
    if (audio.current !== element) return;
    element.pause();
    audio.current = null;
    setPlaying(false); setRatio(0); setFailed(true);
  };
  async function toggle() {
    // A second press while the address is on its way would make a second player.
    if (asking.current) return;
    setFailed(false);
    if (!audio.current) {
      asking.current = true;
      const src = await source().catch(() => null).finally(() => { asking.current = false; });
      if (!src) { setFailed(true); return; }
      const element = new Audio(src);
      element.preload = "none";
      element.addEventListener("timeupdate", () => setRatio(element.duration ? element.currentTime / element.duration : 0));
      element.addEventListener("ended", () => { setPlaying(false); setRatio(0); });
      element.addEventListener("pause", () => setPlaying(false));
      element.addEventListener("play", () => setPlaying(true));
      element.addEventListener("error", () => fail(element));
      audio.current = element;
    }
    const element = audio.current;
    if (element.paused) {
      claim(element);
      // A press the browser refuses for its own reasons (another press came first) is not a dead address.
      try { await element.play(); } catch (cause) { if ((cause as { name?: string } | null)?.name !== "AbortError") fail(element); }
    } else element.pause();
  }
  return { playing, ratio, failed, toggle };
}

/** The cover, or a plain mark when there is none or the picture does not load. */
export function MusicCover({ src }: { src: string | null }) {
  const [brokenSrc, setBrokenSrc] = useState<string | null>(null);
  if (!src || brokenSrc === src) return <span className="music-cover grid place-items-center text-[var(--muted)]"><Music2 size={22} aria-hidden="true" /></span>;
  return <img src={src} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setBrokenSrc(src)} className="music-cover" />;
}

/**
 * A piece of music on a post or in the box a post is written in. It stays a still row until the reader
 * asks to listen. Spotify's player is loaded only then. A chart song plays Deezer's 30-second preview.
 * `onRemove` is for the composer.
 */
export function MusicCard({ music, onRemove }: { music: Music; onRemove?: () => void }) {
  const [spotifyOn, setSpotifyOn] = useState(false);
  const clip = useClip(async () => music.provider === "audius" ? audiusStream(music.id) : music.provider === "deezer" ? deezerPreview(music.id) : null);
  const title = music.title || kindNames[music.kind];
  const chart = music.provider === "deezer";
  const byline = music.artist
    || (music.provider === "audius" ? t("Nhạc miễn phí") : music.provider === "deezer" ? t("30 giây") : `Spotify · ${kindNames[music.kind]}`);
  const line = chart && music.artist ? `${music.artist} · ${t("30 giây")}` : byline;
  if (spotifyOn && music.provider === "spotify") return <div className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--soft)]">
    <iframe title={t("Trình phát Spotify: {0}", title)} src={spotifyPlayer(music)} height={playerHeight(music.kind)} loading="lazy"
      allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture" sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-forms"
      referrerPolicy="no-referrer" className="block w-full border-0" />
  </div>;
  const listening = music.provider !== "spotify" && clip.playing;
  return <div className="music-card">
    <MusicCover src={music.cover} />
    <div className="min-w-0">
      <p className="line-clamp-2 text-base font-semibold leading-snug">{title}</p>
      <p className="mt-0.5 truncate text-xs text-[var(--muted)]">{clip.failed ? t("Chưa phát được. Hãy thử lại.") : line}</p>
      {listening && <span className="music-progress overflow-hidden" aria-hidden><i style={{ width: "100%", transformOrigin: "left", transform: `scaleX(${Math.min(1, Math.max(0, clip.ratio))})` }} /></span>}
      {music.provider === "spotify" && !onRemove && <a href={spotifyPage(music)} target="_blank" rel="noreferrer noopener" className="mt-0.5 inline-flex min-h-11 items-center text-xs font-semibold text-[var(--ink)] underline decoration-[var(--border)] underline-offset-2">{t("Mở trong Spotify")}</a>}
    </div>
    {onRemove
      ? <button type="button" aria-label={t("Bỏ nhạc")} onClick={onRemove} className="pressable grid size-11 place-items-center rounded-full text-[var(--muted)] hover:bg-[color-mix(in_srgb,var(--ink)_8%,transparent)]"><X size={18} /></button>
      : <button type="button" aria-label={listening ? t("Dừng: {0}", title) : t("Nghe: {0}", title)} data-playing={listening || undefined}
          onClick={() => { if (music.provider === "spotify") setSpotifyOn(true); else void clip.toggle(); }}
          className="music-play pressable">{listening ? <Pause size={14} fill="currentColor" /> : <><Play size={14} fill="currentColor" /> {t("Nghe")}</>}</button>}
  </div>;
}
