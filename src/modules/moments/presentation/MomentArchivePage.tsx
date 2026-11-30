import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Download, HeartHandshake, Images, Trash2 } from "lucide-react";
import { memo, useCallback, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { errorMessage } from "../../../kernel/errors";
import { warmImages } from "../../../kernel/warmImages";
import { useModule } from "../../../kernel/session";
import { Avatar } from "../../../kernel/ui/Avatar";
import { Button } from "../../../kernel/ui/Button";
import { DialogPanel } from "../../../kernel/ui/DialogPanel";
import { SmoothImage } from "../../../kernel/ui/SmoothImage";
import { useConfirm } from "../../../kernel/ui/Confirm";
import type { ArchivedMoment } from "../domain/Moment";
import { momentsModule } from "../moments.module";
import { momentsKey, useMomentArchive, useMomentArchivePeople, usePhotoAddresses } from "./useMoments";
import { locale, t } from "../../../kernel/i18n";

const ArchiveCard = memo(function ArchiveCard({
  photo,
  address,
  index,
  pending,
  onOpen,
  onRemove,
}: {
  photo: ArchivedMoment;
  address?: string;
  index: number;
  pending: boolean;
  onOpen(photo: ArchivedMoment): void;
  onRemove(photo: ArchivedMoment): void;
}) {
  return (
    <article className="overflow-hidden rounded-3xl border border-[var(--border)] bg-[var(--surface)]" style={{ contentVisibility: "auto", containIntrinsicSize: "200px 300px" }}>
      <button type="button" onPointerDown={() => { if (address) warmImages([address]); }} onClick={() => onOpen(photo)} className="group relative block aspect-[4/5] w-full overflow-hidden bg-[var(--soft)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus)]" aria-label={t("Mở ảnh của {0}", photo.ownerName)}>
        <SmoothImage src={address} alt={photo.caption || t("Ảnh của {0}", photo.ownerName)} loading={index < 6 ? "eager" : "lazy"} fetchPriority={index < 2 ? "high" : "auto"} className="size-full object-cover transition-transform duration-300 [@media(hover:hover)]:group-hover:scale-[1.03]" />
        {photo.caption && <span className="absolute inset-x-0 bottom-0 line-clamp-2 bg-gradient-to-t from-black/75 to-transparent px-3 pb-3 pt-8 text-left text-sm font-semibold text-white">{photo.caption}</span>}
      </button>
      <div className="flex items-center gap-2 p-3">
        <Avatar name={photo.ownerName} src={photo.ownerAvatarUrl} className="size-9 shrink-0 bg-[var(--soft)] text-xs font-black" />
        <div className="min-w-0 flex-1">
          <b className="block truncate text-sm">{photo.ownerName}{photo.mine ? ` · ${t("Bạn")}` : ""}</b>
          <time className="block truncate text-xs text-[var(--muted)]" dateTime={photo.createdAt}>{new Date(photo.createdAt).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" })}</time>
          {photo.relationshipTag && <span className="flex items-center gap-1 truncate text-xs font-semibold text-[var(--lime-strong)]"><HeartHandshake size={12} aria-hidden className="shrink-0" /> <span className="truncate">{photo.relationshipTag.relationship} · {photo.relationshipTag.name}</span></span>}
        </div>
        {photo.mine && <button type="button" aria-label={t("Xóa ảnh của {0}", photo.ownerName)} disabled={pending} onClick={() => onRemove(photo)} className="grid size-11 shrink-0 place-items-center rounded-xl text-[var(--muted)] hover:bg-[var(--soft)] hover:text-[var(--danger)]"><Trash2 size={17} aria-hidden /></button>}
      </div>
    </article>
  );
});

/** Photos that remain after their 24-hour stories finish, with the same audience and photographer attribution. */
export function MomentArchivePage() {
  const repository = useModule(momentsModule);
  const queries = useQueryClient();
  const confirm = useConfirm();
  const [photographer, setPhotographer] = useState<string | null>(null);
  const people = useMomentArchivePeople();
  const archive = useMomentArchive(photographer);
  const [selected, setSelected] = useState<ArchivedMoment | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState("");
  const photos = useMemo(() => (archive.data?.pages ?? []).flatMap(page => page.items), [archive.data?.pages]);
  const selectedPerson = people.data?.find(person => person.ownerId === photographer);
  const totalPhotos = people.data?.reduce((total, person) => total + person.photoCount, 0) ?? 0;
  const addresses = usePhotoAddresses(useMemo(() => photos.map(photo => photo.path), [photos]));

  const removeMutation = useMutation({
    mutationFn: (id: string) => repository.remove(id),
    onSuccess: (_data, id) => {
      setSelected(current => current?.id === id ? null : current);
      void queries.invalidateQueries({ queryKey: [...momentsKey, "archive"] });
      void queries.invalidateQueries({ queryKey: momentsKey, exact: true });
    },
  });
  const pending = removeMutation.isPending;
  const error = removeMutation.isError ? errorMessage(removeMutation.error, t("Thao tác chưa thành công. Hãy thử lại.")) : "";

  const openPhoto = useCallback((photo: ArchivedMoment) => {
    setDownloadError("");
    setSelected(photo);
  }, []);

  const remove = useCallback(async (photo: ArchivedMoment) => {
    if (!await confirm({ title: t("Xóa ảnh đã lưu?"), body: t("Ảnh sẽ bị xóa khỏi kho lưu trữ và không còn xem được."), action: t("Xóa ảnh") })) return;
    removeMutation.mutate(photo.id);
  }, [confirm, removeMutation]);

  async function download(photo: ArchivedMoment) {
    setDownloadingId(photo.id);
    setDownloadError("");
    try {
      const blob = await repository.download(photo.path);
      const address = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = address;
      link.download = `gnouht-photo-${photo.id}.jpg`;
      link.style.display = "none";
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(address), 60_000);
    } catch {
      setDownloadError(t("Không tải được ảnh về máy. Hãy thử lại."));
    } finally {
      setDownloadingId(null);
    }
  }

  const selectedRatio = selected && selected.width > 0 && selected.height > 0 ? `${selected.width} / ${selected.height}` : "4 / 5";

  return <div className="mx-auto max-w-6xl space-y-5">
    <header className="flex items-center gap-3">
      <Link to="/" aria-label={t("Về Mode")} className="grid size-11 shrink-0 place-items-center rounded-xl hover:bg-[var(--soft)]"><ArrowLeft size={18} aria-hidden /></Link>
      <div className="min-w-0 flex-1"><h1 className="text-3xl font-black tracking-tight">{t("Kho ảnh đã lưu")}</h1><p className="mt-1 text-sm text-[var(--muted)]">{t("Ảnh được lưu vào đây ngay khi đăng. Story vẫn chỉ hiện trong 24 giờ, cùng người chụp và quyền xem ban đầu.")}</p></div>
      <Images className="hidden text-[var(--lime-strong)] sm:block" size={25} aria-hidden />
    </header>

    {(totalPhotos > 0 || people.isPending) && <section aria-label={t("Ảnh theo từng người")} className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div><h2 className="font-bold">{t("Album theo người")}</h2><p className="text-sm text-[var(--muted)]">{t("Chọn một người để xem riêng ảnh của họ.")}</p></div>
        {selectedPerson && <span className="text-sm text-[var(--muted)]">{t("{0} ảnh", selectedPerson.photoCount)}</span>}
      </div>
      {people.isPending ? <div role="status" aria-label={t("Đang tải danh sách người chụp")} className="skeleton h-12 rounded-2xl" /> : <div role="group" aria-label={t("Lọc ảnh theo người")} className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
        <button type="button" aria-pressed={photographer === null} onClick={() => setPhotographer(null)} className={`pressable inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full border-2 px-4 text-sm font-semibold transition-colors ${photographer === null ? "border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)]" : "border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--soft)]"}`}>
          {t("Tất cả ảnh")} <span className="opacity-75">{totalPhotos}</span>
        </button>
        {(people.data ?? []).map(person => <button key={person.ownerId} type="button" aria-pressed={photographer === person.ownerId} onClick={() => setPhotographer(person.ownerId)} className={`pressable inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full border-2 py-1 pl-1 pr-4 text-sm font-semibold transition-colors ${photographer === person.ownerId ? "border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)]" : "border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--soft)]"}`}>
          <Avatar name={person.ownerName} src={person.ownerAvatarUrl} className="size-9 shrink-0 bg-[var(--soft)] text-xs font-black" />
          <span>{person.ownerName}{person.mine ? ` · ${t("Bạn")}` : ""}</span>
          <span className="opacity-75">{person.photoCount}</span>
        </button>)}
      </div>}
    </section>}

    {(archive.isError || error) && <p role="alert" className="rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-4 text-sm text-[var(--danger)]">{error || errorMessage(archive.error, t("Chưa tải được kho ảnh."))} <Button variant="ghost" disabled={archive.isFetching} onClick={() => void archive.refetch()}>{t("Thử tải lại")}</Button></p>}
    {archive.isPending && <div role="status" aria-label={t("Đang tải ảnh")} className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">{Array.from({ length: 8 }, (_, index) => <div key={index} className="skeleton aspect-[4/5]" />)}</div>}

    {archive.isSuccess && !photos.length && <div className="rounded-3xl border border-dashed border-[var(--border)] p-8 text-center">
      <Images size={30} aria-hidden className="mx-auto text-[var(--muted)]" />
      <p className="mt-3 font-bold">{selectedPerson ? t("Chưa có ảnh của {0}", selectedPerson.ownerName) : t("Kho ảnh đang trống")}</p>
      <p className="mt-1 text-sm text-[var(--muted)]">{selectedPerson ? t("Ảnh của người này sẽ hiện trong album khi được lưu.") : t("Ảnh bạn đăng sẽ được lưu tại đây ngay, kể cả khi story vẫn đang hiện trong 24 giờ.")}</p>
    </div>}

    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
      {photos.map((photo, index) => <ArchiveCard key={photo.id} photo={photo} address={addresses.get(photo.path)} index={index} pending={pending} onOpen={openPhoto} onRemove={photoItem => void remove(photoItem)} />)}
    </div>

    {archive.hasNextPage && <div className="text-center"><Button variant="secondary" disabled={archive.isFetchingNextPage} onClick={() => void archive.fetchNextPage()}>{archive.isFetchingNextPage ? t("Đang tải thêm…") : t("Tải thêm ảnh")}</Button></div>}

    <DialogPanel open={!!selected} onOpenChange={open => { if (!open) { setSelected(null); setDownloadError(""); } }} title={selected ? t("Ảnh của {0}", selected.ownerName) : t("Ảnh đã lưu")} description={selected ? t("Người chụp: {0} · {1}", selected.ownerName, new Date(selected.createdAt).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" })) : ""} size="lg">
      {selected && <div className="mx-auto max-w-3xl space-y-3">
        <div className="flex items-center gap-3"><Avatar name={selected.ownerName} src={selected.ownerAvatarUrl} className="size-11 shrink-0 bg-[var(--soft)] font-black" /><div><b>{selected.ownerName}{selected.mine ? ` · ${t("Bạn")}` : ""}</b><p className="text-xs text-[var(--muted)]">{selected.audience === "group" ? t("Đã chia sẻ với một nhóm") : selected.audience === "friends" ? t("Đã chia sẻ với bạn bè") : t("Đã chia sẻ với những người được chọn")}</p></div></div>
        <div className="relative mx-auto max-h-[62svh] max-w-full overflow-hidden rounded-2xl bg-[var(--soft)]" style={{ aspectRatio: selectedRatio }}>
          <SmoothImage src={addresses.get(selected.path)} loading="eager" alt={selected.caption || t("Ảnh của {0}", selected.ownerName)} className="size-full object-contain" />
        </div>
        {selected.caption && <p className="whitespace-pre-wrap break-words leading-6">{selected.caption}</p>}
        {selected.relationshipTag && <p className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-[var(--soft)] px-3 py-1.5 text-sm font-semibold text-[var(--lime-strong)]"><HeartHandshake size={15} aria-hidden className="shrink-0" /> <span className="truncate">{selected.relationshipTag.relationship} · {selected.relationshipTag.name}</span></p>}
        {downloadError && <p role="alert" className="text-sm text-[var(--danger)]">{downloadError}</p>}
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" disabled={pending || downloadingId !== null} onClick={() => void download(selected)}>
            <Download size={17} aria-hidden /> {downloadingId === selected.id ? t("Đang tải ảnh về máy…") : t("Tải ảnh về máy")}
          </Button>
          {selected.mine && <Button variant="danger" disabled={pending || downloadingId === selected.id} onClick={() => void remove(selected)}><Trash2 size={17} aria-hidden /> {t("Xóa ảnh")}</Button>}
        </div>
      </div>}
    </DialogPanel>
  </div>;
}
