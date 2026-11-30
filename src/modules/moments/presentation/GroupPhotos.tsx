import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, Camera, ImageOff } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { errorMessage } from "../../../kernel/errors";
import { useModule } from "../../../kernel/session";
import { Button } from "../../../kernel/ui/Button";
import { DialogPanel } from "../../../kernel/ui/DialogPanel";
import { SmoothImage } from "../../../kernel/ui/SmoothImage";
import type { GroupMoment } from "../domain/Moment";
import { momentsModule } from "../moments.module";
import { momentsKey, usePhotoAddresses, usePhotoAddressQuery } from "./useMoments";
import { locale, t } from "../../../kernel/i18n";

const MomentComposer = lazy(() => import("./MomentComposer").then(module => ({ default: module.MomentComposer })));
const groupPhotosKey = (groupId: string) => [...momentsKey, "group", groupId] as const;
const when = (instant: string) => new Date(instant).toLocaleString(locale, { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });

/**
 * One photo, large, over the screen where it was tapped. A group's photos stay after their 24-hour story,
 * and the story screen shows only the last 24 hours, so a group's page and its chat open them here.
 */
function PhotoView({ photo, address, onClose, returnFocusId }: { photo: { ownerName: string; caption: string; createdAt?: string } | null; address?: string; onClose(): void; returnFocusId?: string }) {
  return <DialogPanel open={!!photo} onOpenChange={open => { if (!open) onClose(); }} returnFocusId={returnFocusId}
    title={photo ? t("Ảnh của {0}", photo.ownerName) : ""} description={photo ? [photo.caption, photo.createdAt ? when(photo.createdAt) : ""].filter(Boolean).join(" · ") : ""}>
    {address && <img src={address} alt={photo?.caption || (photo ? t("Ảnh của {0}", photo.ownerName) : "")} decoding="async" className="max-h-[70svh] w-full rounded-2xl bg-[var(--soft)] object-contain" />}
  </DialogPanel>;
}

/**
 * A group's photos, for its page: the newest first, each opening large, and a button that posts one for
 * the group. The composer is loaded on the first tap only.
 */
export function GroupPhotos({ groupId }: { groupId: string }) {
  const repository = useModule(momentsModule);
  const photos = useQuery({ queryKey: groupPhotosKey(groupId), queryFn: () => repository.groupPhotos(groupId) });
  const addresses = usePhotoAddresses((photos.data ?? []).map(photo => photo.path));
  const [posting, setPosting] = useState(false);
  const [open, setOpen] = useState<GroupMoment | null>(null);

  return <section aria-label={t("Ảnh của nhóm")} className="space-y-3">
    <div className="flex items-center gap-2">
      <h2 className="flex-1 text-lg font-black">{t("Ảnh của nhóm")}</h2>
      <Button id="post-group-moment" variant="secondary" onClick={() => setPosting(true)}><Camera size={17} /> {t("Đăng ảnh vào nhóm")}</Button>
    </div>
    {photos.isPending && <div role="status" aria-label={t("Đang tải…")} className="grid grid-cols-3 gap-1.5 sm:grid-cols-4">{[0, 1, 2].map(n => <div key={n} className="skeleton aspect-square rounded-xl" />)}</div>}
    {photos.isError && <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-[var(--danger)]">
      <span>{errorMessage(photos.error, t("Chưa tải được ảnh của nhóm."))}</span>
      <Button variant="ghost" disabled={photos.isFetching} onClick={() => void photos.refetch()}>{t("Thử tải lại")}</Button>
    </div>}
    {photos.data?.length === 0 && <p className="rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-4 text-sm leading-6 text-[var(--muted)]">{t("Chưa có ảnh nào cho nhóm. Ảnh đăng cho nhóm chỉ người trong nhóm thấy, và chat nhóm được báo.")}</p>}
    {!!photos.data?.length && <ul className="grid grid-cols-3 gap-1.5 sm:grid-cols-4">
      {photos.data.map(photo => <li key={photo.id}>
        <button type="button" id={`group-photo-${photo.id}`} onClick={() => setOpen(photo)} className="pressable relative block aspect-square w-full overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--soft)]"
          aria-label={photo.caption ? t("Ảnh của {0}: {1}", photo.ownerName, photo.caption) : t("Ảnh của {0}", photo.ownerName)}>
          <SmoothImage src={addresses.get(photo.path)} alt="" className="size-full object-cover" />
          <span className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/70 to-transparent px-2 pb-1 pt-4 text-left text-xs font-semibold text-white">{photo.ownerName}</span>
        </button>
      </li>)}
    </ul>}
    <PhotoView photo={open} address={open ? addresses.get(open.path) : undefined} onClose={() => setOpen(null)} returnFocusId={open ? `group-photo-${open.id}` : undefined} />
    {posting && <Suspense fallback={null}>
      <MomentComposer open={posting} onOpenChange={setPosting} groupId={groupId} returnFocusId="post-group-moment" />
    </Suspense>}
  </section>;
}

/**
 * A chat card that is a photo (`/moments/<owner>/<photo>`): the photo, which opens large here, and the
 * card's line. When the reader may not see the photo (no longer in the group, a block, the photo removed),
 * the card says so instead of leading to an empty page.
 */
export function MomentCard({ ownerId, momentId, title, ownerName, caption, mine }: { ownerId: string; momentId: string; title: string; ownerName: string; caption: string; mine: boolean }) {
  const path = `${ownerId}/${momentId}.jpg`;
  const addresses = usePhotoAddressQuery([path]);
  const address = addresses.data?.get(path);
  const [open, setOpen] = useState(false);
  const tone = mine ? "bg-[color-mix(in_srgb,var(--on-brand)_14%,transparent)]" : "bg-[var(--surface)]";
  if (!address && (addresses.isPending || addresses.isPlaceholderData)) return <span role="status" aria-label={t("Đang tải…")} className="skeleton mb-1 block aspect-[4/5] max-h-72 w-full rounded-xl" />;
  if (!address) return <span className={`mb-1 flex min-h-11 items-center gap-2 rounded-xl px-3 py-2 text-sm ${tone}`}><ImageOff size={16} aria-hidden className="shrink-0" /> {t("Ảnh không còn hoặc bạn không xem được.")}</span>;
  return <>
    <button type="button" id={`moment-card-${momentId}`} onClick={() => setOpen(true)} className={`pressable mb-1 block w-full overflow-hidden rounded-xl text-left ${tone}`} aria-label={t("Xem ảnh của {0}", ownerName)}>
      <span className="relative block aspect-[4/5] max-h-72 w-full overflow-hidden">
        <SmoothImage src={address} alt="" className="size-full object-cover" />
      </span>
      <span className="flex min-h-11 items-center gap-2 px-3 py-2 font-semibold"><span className="min-w-0 flex-1 break-words">{title}</span><ArrowUpRight size={16} aria-hidden className="shrink-0" /></span>
    </button>
    <PhotoView photo={open ? { ownerName, caption } : null} address={address} onClose={() => setOpen(false)} returnFocusId={`moment-card-${momentId}`} />
  </>;
}
