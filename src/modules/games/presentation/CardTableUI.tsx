import { ArrowLeft, BookOpen, Bot, Check, Copy, Crown, Play, Plus, RefreshCw, RotateCcw, RotateCw, Sparkles, Trash2, Trophy, Users, Volume2, VolumeX, X, Zap } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { t } from "../../../kernel/i18n";
import { Avatar } from "../../../kernel/ui/Avatar";
import { Button } from "../../../kernel/ui/Button";
import { useConfirm } from "../../../kernel/ui/Confirm";
import { DialogPanel } from "../../../kernel/ui/DialogPanel";
import { ShareToChatButton } from "../../chat";
import { boardGamePath, botNameForSeat, type CardGameKind, type CardGameRoom, type CardGameSeat, type CardGameSummary } from "../domain/CardGame";
import { CardStackIcon } from "./GameArtHero";

export interface SeatStatusInfo {
  seat: number;
  id: string;
  name: string;
  avatarUrl: string | null;
  isBot: boolean;
  cardCount: number;
  active: boolean;
  passed?: boolean;
  dead?: boolean;
  finished?: boolean;
  roleBadge?: { text: string; tone?: "turn" | "warn" | "ok" | "danger" };
}

/** Opponent seat pill displaying avatar/bot badge, card count, active turn spotlight, and role status. */
export function SeatPill({ info, onClick }: { info: SeatStatusInfo; onClick?: () => void }) {
  const inner = (
    <>
      <div className="relative shrink-0">
        {info.isBot
          ? <span className="grid size-10 place-items-center rounded-full border border-[var(--border)] bg-[var(--soft)] text-[var(--ink)]"><Bot size={20} /></span>
          : <Avatar name={info.name} src={info.avatarUrl} className="size-10 border border-[var(--border)] bg-[var(--ink)] text-sm font-black text-[var(--paper)]" />}
        {info.active && <span aria-hidden className="absolute -right-1 -top-1 size-3.5 rounded-full border-2 border-[var(--surface)] bg-[var(--brand)]" />}
      </div>
      <div className="min-w-0 flex-1 text-left">
        <p className="truncate text-xs font-black">{info.name}</p>
        <div className="mt-0.5 flex flex-wrap items-center gap-1">
          <span className="cg-seat-cards" data-low={info.cardCount > 0 && info.cardCount <= 2}>
            <CardStackIcon size={12} className="shrink-0" /> {info.cardCount}
          </span>
          {info.roleBadge && <span className="cg-role-tag" data-tone={info.roleBadge.tone}>{info.roleBadge.text}</span>}
        </div>
      </div>
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="cg-seat pressable cursor-pointer"
        data-active={info.active}
        data-passed={info.passed}
        data-dead={info.dead}
        data-finished={info.finished}
      >
        {inner}
      </button>
    );
  }

  return (
    <div
      className="cg-seat"
      data-active={info.active}
      data-passed={info.passed}
      data-dead={info.dead}
      data-finished={info.finished}
    >
      {inner}
    </div>
  );
}

export function cardRoomChatTitle(kind: CardGameKind, title: string, code: string): string {
  switch (kind) {
    case "tien_len": return t("Tiến Lên · {0} · mã {1}", title, code);
    case "uno": return t("UNO · {0} · mã {1}", title, code);
    case "meo_no": return t("Mèo Nổ · {0} · mã {1}", title, code);
  }
}

/** Sends this online table into a chat and stays on the table. */
export function RoomChatButton({ room, className = "w-full" }: { room: { kind: CardGameKind; id: string; title: string; code: string }; className?: string }) {
  return <ShareToChatButton stay className={className} path={boardGamePath(room.kind, room.id)} title={cardRoomChatTitle(room.kind, room.title, room.code)} />;
}

/** Top toolbar shared across Tiến Lên, UNO, and Mèo Nổ arenas. */
export function GameTopBar({
  backTo,
  onBack,
  title,
  code,
  soundOn,
  onToggleSound,
  onOpenRules,
  onRematch,
  share,
}: {
  backTo: string;
  onBack?: () => void;
  title: string;
  code?: string | null;
  soundOn: boolean;
  onToggleSound(): void;
  onOpenRules(): void;
  onRematch?: () => void;
  /** Online room: send this table into a chat without leaving it. */
  share?: { kind: CardGameKind; id: string; title: string; code: string };
}) {
  const [copied, setCopied] = useState(false);

  async function copyCode() {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch { /* ignore */ }
  }

  return (
    <header className="space-y-2">
    <div className="flex flex-wrap items-center gap-2">
      {onBack ? (
        <button type="button" onClick={onBack} className="werewolf-toolbar-btn" aria-label={t("Quay lại sảnh game")}>
          <ArrowLeft size={17} /> <span className="hidden sm:inline">{t("Sảnh")}</span>
        </button>
      ) : (
        <Link to={backTo} className="werewolf-toolbar-btn" aria-label={t("Quay lại sảnh game")}>
          <ArrowLeft size={17} /> <span className="hidden sm:inline">{t("Sảnh")}</span>
        </Link>
      )}
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-xl font-black tracking-[-.03em] sm:text-2xl">{title}</h1>
      </div>
      {code && (
        <button type="button" onClick={() => void copyCode()} className="werewolf-toolbar-btn font-mono tracking-wider" aria-label={t("Sao chép mã phòng")}>
          <span>{code}</span>
          {copied ? <Check size={15} className="text-[var(--ok)]" /> : <Copy size={14} />}
        </button>
      )}
      <button type="button" onClick={onOpenRules} className="werewolf-toolbar-btn" aria-label={t("Luật chơi & Lá bài")}>
        <BookOpen size={17} /> <span className="hidden sm:inline">{t("Luật chơi")}</span>
      </button>
      <button type="button" aria-pressed={soundOn} onClick={onToggleSound} className="werewolf-toolbar-btn" aria-label={soundOn ? t("Tắt âm thanh") : t("Bật âm thanh")}>
        {soundOn ? <Volume2 size={17} /> : <VolumeX size={17} />}
      </button>
      {onRematch && (
        <button type="button" onClick={onRematch} className="werewolf-toolbar-btn" aria-label={t("Ván mới")}>
          <RefreshCw size={16} /> <span className="hidden sm:inline">{t("Ván mới")}</span>
        </button>
      )}
    </div>
    {share && <RoomChatButton room={share} />}
    </header>
  );
}

/** Turn banner with optional animated clockwise/counter-clockwise orbital indicator. */
export function TurnBanner({
  tone,
  title,
  detail,
  direction = 1,
  showDirection = true,
  bannerKey,
}: {
  tone: string;
  title: string;
  detail: string;
  direction?: 1 | -1;
  showDirection?: boolean;
  bannerKey: number;
}) {
  return (
    <div key={bannerKey} className="cg-banner" data-tone={tone} role="status" aria-live="polite">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-black">{title}</p>
        <p className="truncate text-xs font-semibold text-[var(--muted)]">{detail}</p>
      </div>
      {showDirection && (
        <span className="cg-orbit" data-dir={direction} title={direction === 1 ? t("Theo chiều kim đồng hồ") : t("Ngược chiều kim đồng hồ")} aria-hidden="true">
          {direction === 1 ? <RotateCw size={16} /> : <RotateCcw size={16} />}
        </span>
      )}
    </div>
  );
}

/** Promax Lobby screen offering Grand Hero Banner, Mode Switcher Tabs, Bot Lineup preview, and Visual Rules. */
export function CardGameHubLobby({
  kind,
  name,
  subtitle,
  theme,
  heroArt,
  badges,
  rulesOverview,
  minPlayers,
  maxPlayers,
  botCount,
  onBotCountChange,
  optionsPanel,
  onStartLocalBots,
  rooms,
  roomsLoading,
  roomsError,
  onCreateOnline,
  creatingOnline,
  openRoomBasePath,
}: {
  kind: CardGameKind;
  name: string;
  subtitle: string;
  theme: "tienlen" | "uno" | "meono";
  heroArt: ReactNode;
  badges?: ReactNode;
  rulesOverview?: ReactNode;
  minPlayers: number;
  maxPlayers: number;
  botCount: number;
  onBotCountChange(count: number): void;
  optionsPanel?: ReactNode;
  onStartLocalBots(): void;
  rooms: CardGameSummary[];
  roomsLoading: boolean;
  roomsError: string;
  onCreateOnline(title: string): void;
  creatingOnline: boolean;
  openRoomBasePath: string;
}) {
  const [activeTab, setActiveTab] = useState<"bots" | "online" | "rules">("bots");
  const [roomTitle, setRoomTitle] = useState("");

  const seatChoices: number[] = [];
  for (let n = minPlayers; n <= Math.min(maxPlayers, 6); n++) seatChoices.push(n);

  function submitCreate(event: FormEvent) {
    event.preventDefault();
    onCreateOnline(roomTitle.trim());
    setRoomTitle("");
  }

  // Pre-generate live bot lineup preview for the selected seat count
  const botLineup = Array.from({ length: botCount }, (_, idx) => {
    if (idx === 0) return { seat: 1, name: t("Bạn (Người chơi)"), isBot: false };
    return { seat: idx + 1, name: botNameForSeat(idx), isBot: true };
  });

  return (
    <div className="space-y-6" data-game-kind={kind}>
      <nav>
        <Link to="/games" className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-[var(--muted)] hover:text-[var(--ink)]">
          <ArrowLeft size={16} /> {t("Về trung tâm Board game")}
        </Link>
      </nav>

      {/* ── Grand Thematic Hero Banner ── */}
      <section className="cg-entrance-hero" data-theme={theme}>
        <div className="cg-entrance-hero-inner">
          <div className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full border border-current bg-current/10 px-2.5 py-0.5 text-xs font-black">
                <Sparkles size={12} /> {t("Board Game 60fps")}
              </span>
              <span className="inline-flex items-center gap-1 text-xs font-bold text-[var(--muted)]">
                <Users size={13} /> {t("{0}–{1} người", minPlayers, maxPlayers)}
              </span>
            </div>
            <h1 className="text-3xl font-black tracking-[-.04em] sm:text-4xl">{name}</h1>
            <p className="text-sm leading-6 text-[var(--muted)]">{subtitle}</p>
            {badges && <div className="flex flex-wrap gap-1.5 pt-1">{badges}</div>}
          </div>
          <div className="cg-entrance-art-frame">
            {heroArt}
          </div>
        </div>
      </section>

      {/* ── Mode Switcher Tabs (Bot AI / Online Rooms / Rules) ── */}
      <div className="cg-mode-tabs" role="tablist" aria-label={t("Chế độ chơi")}>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "bots"}
          onClick={() => setActiveTab("bots")}
          className="cg-mode-tab"
        >
          <Bot size={18} />
          <span>{t("Đấu Bot AI (Chơi ngay)")}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "online"}
          onClick={() => setActiveTab("online")}
          className="cg-mode-tab"
        >
          <Users size={18} />
          <span>{t("Phòng Bạn Bè (Online)")}</span>
          {rooms.length > 0 && (
            <span data-dense className="rounded-full bg-[var(--brand)] px-1.5 py-0.5 text-[11px] font-black text-[var(--on-brand)]">
              {rooms.length}
            </span>
          )}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "rules"}
          onClick={() => setActiveTab("rules")}
          className="cg-mode-tab"
        >
          <BookOpen size={18} />
          <span>{t("Bí kíp & Luật chơi")}</span>
        </button>
      </div>

      {/* ── Tab 1: Instant Local Table vs Smart Bots ── */}
      {activeTab === "bots" && (
        <section className="werewolf-hero space-y-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--lime)] px-2.5 py-0.5 text-xs font-black text-[#1f1524]">
                <Zap size={14} /> {t("0ms trễ · Chơi mượt cục bộ")}
              </p>
              <h2 className="mt-2 text-xl font-black">{t("Chọn số ghế và vào bàn ngay")}</h2>
              <p className="mt-0.5 text-sm text-[var(--muted)]">
                {t("Bot AI được lập trình thông minh theo từng loại bài, tự động tính nước đi và chuyển lượt siêu mượt.")}
              </p>
            </div>
          </div>

          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">{t("Số người trong bàn (gồm bạn + Bot)")}</p>
            <div className="mt-2 flex flex-wrap gap-2" role="radiogroup" aria-label={t("Số người chơi")}>
              {seatChoices.map(n => (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={botCount === n}
                  onClick={() => onBotCountChange(n)}
                  className="werewolf-chip-btn"
                  data-accent={botCount === n ? "" : undefined}
                >
                  <Users size={15} /> {t("{0} người", n)}
                </button>
              ))}
            </div>
          </div>

          {/* Live Lineup Preview of the Table */}
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">{t("Danh sách người ngồi vào bàn:")}</p>
            <div className="cg-bot-lineup mt-2">
              {botLineup.map((seat) => (
                <div key={seat.seat} className="cg-bot-seat-card" data-is-me={!seat.isBot}>
                  {seat.isBot ? (
                    <span className="grid size-7 place-items-center rounded-full bg-[var(--soft)] text-[var(--ink)]">
                      <Bot size={15} />
                    </span>
                  ) : (
                    <span className="grid size-7 place-items-center rounded-full bg-[#1f1524] text-xs font-black text-[#fff]">
                      1
                    </span>
                  )}
                  <span className="text-xs font-bold">{seat.name}</span>
                </div>
              ))}
            </div>
          </div>

          {optionsPanel}

          <Button className="w-full text-base font-black py-3" onClick={onStartLocalBots}>
            <Play size={19} /> {t("Bắt đầu chơi ngay ({0} người)", botCount)}
          </Button>
        </section>
      )}

      {/* ── Tab 2: Online Multiplayer Rooms ── */}
      {activeTab === "online" && (
        <section className="werewolf-panel space-y-4">
          <div>
            <h2 className="text-lg font-black">{t("Chơi cùng bạn bè (Mã phòng online)")}</h2>
            <p className="text-xs text-[var(--muted)]">
              {t("Tạo bàn để nhận mã phòng, rủ bạn bè nhập mã vào bàn và thêm Bot vào ghế trống nếu cần.")}
            </p>
          </div>
          <form onSubmit={submitCreate} className="flex flex-wrap gap-2">
            <input
              className="field min-w-0 flex-1"
              maxLength={60}
              value={roomTitle}
              onChange={e => setRoomTitle(e.target.value)}
              placeholder={t("Tên bàn (tùy chọn)…")}
              aria-label={t("Tên bàn")}
            />
            <Button type="submit" variant="secondary" disabled={creatingOnline}>
              <Plus size={17} /> {creatingOnline ? t("Đang tạo…") : t("Tạo phòng")}
            </Button>
          </form>

          {roomsLoading && <div role="status" aria-label={t("Đang tải…")} className="skeleton h-16 rounded-2xl" />}
          {roomsError && (
            <p className="rounded-xl bg-[var(--soft)] p-3 text-xs text-[var(--muted)]">
              {t("Chế độ phòng online cần kết nối Supabase local. Bạn vẫn có thể chơi ngay với Bot ở tab trên!")}
            </p>
          )}
          {!roomsLoading && !roomsError && rooms.length === 0 && (
            <p className="rounded-xl bg-[var(--soft)] p-3 text-sm text-[var(--muted)]">
              {t("Chưa có phòng nào đang mở. Hãy bấm Tạo phòng mới hoặc chơi ngay với Bot ở tab bên.")}
            </p>
          )}
          {rooms.length > 0 && (
            <ul className="space-y-2">
              {rooms.map(room => (
                <li key={room.id} className="space-y-2">
                  <Link to={`${openRoomBasePath}/${room.id}`} className="werewolf-row pressable">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-black">{room.title}</p>
                      <p className="truncate text-xs text-[var(--muted)] flex items-center gap-1.5">
                        <span>{room.code}</span>
                        <span>· {t("{0}/{1} người", room.players, room.capacity)}</span>
                        {room.bots > 0 && <span>({t("{0} Bot", room.bots)})</span>}
                        {room.winnerName && (
                          <span className="inline-flex items-center gap-1 text-[var(--warn)] font-bold">
                            · <Trophy size={12} /> {room.winnerName}
                          </span>
                        )}
                      </p>
                    </div>
                    <span className="cg-role-tag" data-tone={room.status === "playing" ? "turn" : room.status === "ended" ? "ok" : undefined}>
                      {room.status === "lobby" ? t("Đang chờ") : room.status === "playing" ? t("Đang chơi") : t("Đã xong")}
                    </span>
                  </Link>
                  <RoomChatButton room={room} />
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* ── Tab 3: Visual Quick Rules & Card Combos ── */}
      {activeTab === "rules" && (
        <section className="werewolf-panel space-y-4">
          <div className="border-b border-[var(--border)] pb-3">
            <h2 className="text-xl font-black">{t("Tóm tắt luật chơi & Bí kíp")}</h2>
            <p className="text-xs text-[var(--muted)]">{t("Xem nhanh các tổ hợp bài, quyền chặt và mẹo đánh trước khi vào bàn.")}</p>
          </div>
          {rulesOverview}
        </section>
      )}
    </div>
  );
}

/** Waiting room for an Online Multiplayer card table before the host starts. */
export function OnlineRoomWaiting({
  room,
  me,
  minPlayers,
  maxPlayers,
  pending,
  error,
  onJoin,
  onLeave,
  onCancel,
  onAddBot,
  onRemoveSeat,
  onStart,
}: {
  room: CardGameRoom<any, any>;
  me: string;
  minPlayers: number;
  maxPlayers: number;
  pending: boolean;
  error: string;
  onJoin(): void;
  onLeave(): void;
  onCancel(): void;
  onAddBot(): void;
  onRemoveSeat(seat: number): void;
  onStart(): void;
}) {
  const confirm = useConfirm();
  const isHost = room.hostId === me;
  const seated = room.players.some(p => p.userId === me);
  const canStart = isHost && room.players.length >= minPlayers && room.players.length <= maxPlayers;
  const cancel = async () => {
    if (await confirm({
      title: t("Hủy phòng?"),
      body: t("Phòng đóng ngay. Mã không vào được nữa, và người đang chờ cũng rời bàn."),
      action: t("Hủy phòng"),
    })) onCancel();
  };

  return (
    <section className="werewolf-panel space-y-4">
      <div className="werewolf-room-code">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">{t("Mã vào bàn")}</p>
          <p className="font-mono text-2xl font-black tracking-[.14em]">{room.code}</p>
        </div>
        <span className="text-sm font-black">{t("{0}/{1} ghế", room.players.length, maxPlayers)}</span>
      </div>

      <ul className="space-y-2">
        {room.players.map((p: CardGameSeat) => (
          <li key={p.id} className="flex items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-2.5">
            {p.isBot
              ? <span className="grid size-10 shrink-0 place-items-center rounded-full border border-[var(--border)] bg-[var(--surface)]"><Bot size={19} /></span>
              : <Avatar name={p.name} src={p.avatarUrl} className="size-10 shrink-0 bg-[var(--ink)] text-sm font-black text-[var(--paper)]" />}
            <div className="min-w-0 flex-1">
              <p className="truncate font-bold">{p.name}{p.userId === me ? t(" · Bạn") : ""}</p>
              <p className="text-xs text-[var(--muted)]">
                {p.userId === room.hostId ? t("Chủ phòng") : p.isBot ? t("Bot AI") : t("Người chơi")}
              </p>
            </div>
            {p.userId === room.hostId && <Crown size={17} className="shrink-0 text-[var(--warn)]" />}
            {isHost && p.userId !== me && (
              <button type="button" disabled={pending} onClick={() => onRemoveSeat(p.seat)} aria-label={t("Gỡ {0} khỏi bàn", p.name)} className="grid size-11 place-items-center rounded-xl text-[var(--danger)] hover:bg-[var(--surface)]">
                <Trash2 size={17} />
              </button>
            )}
          </li>
        ))}
      </ul>

      {error && <p role="alert" className="text-sm font-semibold text-[var(--danger)]">{error}</p>}

      <div className="flex flex-wrap gap-2">
        {!seated && room.players.length < maxPlayers && (
          <Button disabled={pending} onClick={onJoin}>{t("Ngồi vào bàn")}</Button>
        )}
        {seated && !isHost && (
          <Button variant="ghost" disabled={pending} onClick={onLeave}>{t("Rời bàn")}</Button>
        )}
        {isHost && room.players.length < maxPlayers && (
          <Button variant="secondary" disabled={pending} onClick={onAddBot}><Bot size={17} /> {t("+ Thêm Bot")}</Button>
        )}
        {isHost && (
          <Button className="flex-1" disabled={pending || !canStart} onClick={onStart}>
            <Play size={17} /> {canStart ? t("Chia bài bắt đầu!") : t("Cần ít nhất {0} người", minPlayers)}
          </Button>
        )}
        {isHost && (
          <Button variant="ghost" className="text-[var(--danger)]" disabled={pending} onClick={() => void cancel()}>
            <X size={16} aria-hidden /> {t("Hủy phòng")}
          </Button>
        )}
      </div>
    </section>
  );
}

/** Shared rules drawer dialog. */
export function RulesDialog({ open, onOpenChange, title, children }: { open: boolean; onOpenChange(open: boolean): void; title: string; children: ReactNode }) {
  return (
    <DialogPanel open={open} onOpenChange={onOpenChange} size="lg" title={title} description={t("Tóm tắt luật chơi nhanh ngay trên bàn.")}>
      <div className="space-y-3 text-sm leading-6">{children}</div>
    </DialogPanel>
  );
}
