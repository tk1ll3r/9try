import { useQuery } from "@tanstack/react-query";
import { Ban, Heart, ImagePlus, Share2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { locale, t } from "../../../kernel/i18n";
import { useModule, useUserId } from "../../../kernel/session";
import { shareImage } from "../../../kernel/shareCard";
import { Button } from "../../../kernel/ui/Button";
import { useProfile } from "../../identity";
import { favouritePhoto, hideRecap, recapWorthShowing, statValue, type WeekPhoto, type WeekStat } from "../domain/Week";
import { homeModule } from "../home.module";
import { drawWeekPoster, statWords, weekPosterBlob, type PosterContent } from "./weekPoster";
import "./recap.css";

/** The photo on the picture: one of the week's, one from the device (it never leaves it), or none. */
type Choice = { kind: "week"; photo: WeekPhoto } | { kind: "device"; file: File; address: string } | { kind: "none" };
const keyOf = (choice: Choice) => choice.kind === "week" ? `week:${choice.photo.id}` : choice.kind === "device" ? `device:${choice.address}` : "none";
const cardStats: WeekStat[] = ["moments", "momentDays", "practice", "reactions"];
const shortDay = (instant: string) => new Date(instant).toLocaleDateString(locale, { weekday: "short", day: "numeric", month: "numeric" });

/**
 * "Tuần qua của bạn": the last seven days in a few numbers, on Mode from Sunday evening to Monday night, and a picture
 * for a Story made from one photo the person picks (the most loved of the week to start with). Loaded only then.
 */
export default function WeekRecapCard({ onHide }: { onHide(): void }) {
  const home = useModule(homeModule);
  const userId = useUserId();
  const profile = useProfile();
  const week = useQuery({ queryKey: ["home", "recap"], queryFn: () => home.recap(), staleTime: 10 * 60_000 });
  const photos = week.data?.photos ?? [];
  const paths = photos.map(photo => photo.path);
  const thumbs = useQuery({
    queryKey: ["home", "recap", "photos", paths.join(",")], queryFn: () => home.photoAddresses(paths),
    enabled: paths.length > 0, staleTime: 30 * 60_000,
  });
  const [picked, setPicked] = useState<Choice | null>(null);
  const [device, setDevice] = useState<{ file: File; address: string } | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const preview = useRef<HTMLCanvasElement>(null);
  const decoded = useRef(new Map<string, Promise<ImageBitmap>>());
  // The full-size picture of the current choice, made ahead so that sharing starts at once from the tap.
  const ready = useRef<{ key: string; blob: Blob } | null>(null);

  const best = favouritePhoto(photos);
  const choice: Choice = picked ?? (best ? { kind: "week", photo: best } : { kind: "none" });
  const choiceKey = keyOf(choice);
  const username = profile.data?.username ?? null;

  useEffect(() => () => { if (device) URL.revokeObjectURL(device.address); }, [device]);

  function bitmapOf(current: Choice): Promise<ImageBitmap | null> {
    if (current.kind === "none") return Promise.resolve(null);
    const key = keyOf(current);
    let pending = decoded.current.get(key);
    if (!pending) {
      const source = current.kind === "week" ? home.photo(current.photo.path) : Promise.resolve<Blob>(current.file);
      pending = source.then(blob => createImageBitmap(blob, { imageOrientation: "from-image" }));
      decoded.current.set(key, pending);
      pending.catch(() => decoded.current.delete(key));
    }
    return pending;
  }

  async function contentOf(current: Choice): Promise<PosterContent> {
    const photo = await bitmapOf(current).catch(() => null);
    return { week: week.data!, photo, caption: current.kind === "week" ? current.photo.caption : "", username };
  }

  useEffect(() => {
    if (!week.data) return;
    let live = true;
    const current = choice;
    ready.current = null;
    void (async () => {
      const content = await contentOf(current);
      if (!live) return;
      const small = document.createElement("canvas");
      await drawWeekPoster(small, content, 0.3);
      if (!live || !preview.current) return;
      preview.current.width = small.width;
      preview.current.height = small.height;
      preview.current.getContext("2d")?.drawImage(small, 0, 0);
      const blob = await weekPosterBlob(content);
      if (live) ready.current = { key: keyOf(current), blob };
    })().catch(() => undefined);
    return () => { live = false; };
    // The choice is named by its key; the rest of it does not change under one key.
  }, [week.data, choiceKey, username]);

  if (!week.data || !recapWorthShowing(week.data)) return null;
  const data = week.data;

  function hide() {
    hideRecap(userId, new Date());
    onHide();
  }
  function fromDevice(file: File | undefined) {
    if (!file || !file.type.startsWith("image/")) return;
    const next = { file, address: URL.createObjectURL(file) };
    setDevice(next);
    setPicked({ kind: "device", ...next });
  }
  async function share() {
    setNote("");
    setBusy(true);
    try {
      const blob = ready.current?.key === choiceKey ? ready.current.blob : await weekPosterBlob(await contentOf(choice));
      const result = await shareImage(blob, "tuan-qua", t("Tuần qua của tôi"));
      if (result === "saved") setNote(t("Đã lưu ảnh. Đăng lên Story của bạn nhé."));
    } catch { setNote(t("Chưa tạo được ảnh. Hãy thử lại.")); }
    finally { setBusy(false); }
  }

  return <section aria-labelledby="recap-title" className="recap-card animate-rise">
    <div className="flex items-start gap-3">
      <div className="min-w-0 flex-1">
        <span className="recap-tag">{t("Chủ nhật này")}</span>
        <h2 id="recap-title" className="mt-2 font-display text-xl font-extrabold leading-snug">{t("Tuần qua của bạn")}</h2>
      </div>
      <button type="button" aria-label={t("Ẩn tuần này")} onClick={hide} className="pressable -mr-1 -mt-1 grid size-11 shrink-0 place-items-center rounded-xl text-[var(--muted)] hover:bg-[var(--soft)]"><X size={18} aria-hidden="true" /></button>
    </div>

    <div className="recap-layout">
      <div className="min-w-0">
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {cardStats.map(stat => {
            const [value, label] = statWords(stat, statValue(data, stat));
            return <div key={stat} className="recap-stat">
              <dt className="text-xs font-semibold text-[var(--muted)]">{label}</dt>
              <dd className="font-display text-2xl font-extrabold tabular-nums">{value}</dd>
            </div>;
          })}
        </dl>
        <p className="mt-2 text-sm text-[var(--muted)]">{data.streak > 0 ? t("Chuỗi khoảnh khắc {0} ngày · {1} tin nhắn đã gửi", data.streak, data.messages) : t("{0} tin nhắn đã gửi", data.messages)}</p>

        <fieldset className="mt-3 min-w-0">
          <legend className="text-sm font-bold">{t("Ảnh trên tấm hình")}</legend>
          <div className="recap-strip">
            {photos.map(photo => {
              const address = thumbs.data?.get(photo.path);
              return <label key={photo.id} className="recap-pick">
                <input type="radio" name="recap-photo" className="sr-only" checked={choice.kind === "week" && choice.photo.id === photo.id} onChange={() => setPicked({ kind: "week", photo })} />
                {address ? <img src={address} alt={photo.caption || t("Khoảnh khắc {0}", shortDay(photo.createdAt))} loading="lazy" decoding="async" />
                  : <><span aria-hidden="true" className="skeleton absolute inset-0" /><span className="sr-only">{photo.caption || t("Khoảnh khắc {0}", shortDay(photo.createdAt))}</span></>}
                {photo.reactions > 0 && <span aria-hidden="true" className="recap-pick-hearts"><Heart size={11} fill="currentColor" /> {photo.reactions}</span>}
              </label>;
            })}
            {device && <label className="recap-pick">
              <input type="radio" name="recap-photo" className="sr-only" checked={choice.kind === "device"} onChange={() => setPicked({ kind: "device", ...device })} />
              <img src={device.address} alt={t("Ảnh từ máy")} />
            </label>}
            <label className="recap-pick recap-pick-word">
              <input type="radio" name="recap-photo" className="sr-only" checked={choice.kind === "none"} onChange={() => setPicked({ kind: "none" })} />
              <Ban size={18} aria-hidden="true" /><span>{t("Không ảnh")}</span>
            </label>
            <label className="recap-pick recap-pick-word recap-pick-add">
              <input type="file" accept="image/*" className="sr-only" onChange={event => { fromDevice(event.target.files?.[0]); event.target.value = ""; }} />
              <ImagePlus size={18} aria-hidden="true" /><span>{t("Từ máy")}</span>
            </label>
          </div>
        </fieldset>
      </div>

      <div className="recap-share">
        <canvas ref={preview} role="img" aria-label={t("Xem trước tấm hình để chia sẻ")} className="recap-preview" width={324} height={576} />
        <div className="grid gap-2">
          <Button onClick={() => void share()} disabled={busy} className="recap-share-button"><Share2 size={16} aria-hidden="true" /> {t("Chia sẻ lên Story")}</Button>
          {note && <p role="status" className="text-sm font-semibold">{note}</p>}
        </div>
      </div>
    </div>
  </section>;
}
