import { t } from "../../../kernel/i18n";
import type { Level } from "./Meditation";

/** Whether a session is silent meditation or scripture chanting. */
/** Sitting, chanting, or focus ("study": 25 or 50 minutes of work with the phone down, counted like a sit). */
export type PracticeKind = "sit" | "chant" | "study";
export type SutraId = "bat_nha" | "niem_phat" | "tu_bi" | "hoi_huong";
export type SanctuaryActivity = "chant" | "sit" | "paused" | "online";
export type SeatTier = "elder" | "ordained" | "lay";
export type ChantTempo = "manual" | "slow" | "medium";

export interface SanctuarySeat {
  userId: string;
  name: string;
  avatarUrl: string | null;
  level: Level;
  dharmaName: string | null;
  activity: SanctuaryActivity;
  sutra: SutraId | null;
  beads: number;
  startedAt: string | null;
  liveSince: string | null;
  creditedSeconds: number;
  plannedSeconds: number;
  isMe: boolean;
  serverNow: string;
}

export interface RingBellAnswer {
  rungAt: string;
  byName: string;
  byLevel: Level;
}

export interface Sutra {
  id: SutraId;
  title: string;
  subtitle: string;
  recommendedMinutes: number;
  targetBeads: number;
  defaultIntervalMs: number;
  lines: readonly string[];
}

export const sutras: readonly Sutra[] = [
  {
    id: "bat_nha",
    title: t("Bát Nhã Tâm Kinh"),
    subtitle: t("Kinh trí tuệ ngắn gọn, tĩnh tâm sâu lắng"),
    recommendedMinutes: 10,
    targetBeads: 16,
    defaultIntervalMs: 2400,
    lines: [
      t("Quán Tự Tại Bồ Tát hành thâm Bát Nhã Ba La Mật Đa thời,"),
      t("chiếu kiến ngũ uẩn giai không, độ nhất thiết khổ ách."),
      t("Xá Lợi Tử, sắc bất dị không, không bất dị sắc,"),
      t("sắc tức thị không, không tức thị sắc."),
      t("Thọ, tưởng, hành, thức, diệc phục như thị."),
      t("Xá Lợi Tử, thị chư pháp không tướng, bất sanh bất diệt,"),
      t("bất cấu bất tịnh, bất tăng bất giảm."),
      t("Thị cố không trung vô sắc, vô thọ tưởng hành thức."),
      t("Vô nhãn nhĩ tỷ thiệt thân ý, vô sắc thanh hương vị xúc pháp."),
      t("Vô vô minh, diệc vô vô minh tận, nãi chí vô lão tử, diệc vô lão tử tận."),
      t("Vô khổ, tập, diệt, đạo, vô trí diệc vô đắc."),
      t("Dĩ vô sở đắc cố, Bồ Đề Tát Đỏa y Bát Nhã Ba La Mật Đa cố,"),
      t("tâm vô quái ngại, vô quái ngại cố, vô hữu khủng bố,"),
      t("viễn ly điên đảo mộng tưởng, cứu cánh Niết Bàn."),
      t("Yết đế yết đế, ba la yết đế,"),
      t("ba la tăng yết đế, bồ đề tát bà ha."),
    ],
  },
  {
    id: "niem_phat",
    title: t("Niệm Phật 108 biến"),
    subtitle: t("Nhất tâm trì niệm, đếm đủ một tràng 108 hạt"),
    recommendedMinutes: 10,
    targetBeads: 108,
    defaultIntervalMs: 1800,
    lines: [
      t("Nam Mô Bổn Sư Thích Ca Mâu Ni Phật"),
      t("Nam Mô A Di Đà Phật"),
      t("Nam Mô Quán Thế Âm Bồ Tát"),
      t("Nam Mô Đại Thế Chí Bồ Tát"),
    ],
  },
  {
    id: "tu_bi",
    title: t("Kinh Từ Bi"),
    subtitle: t("Trải lòng từ ái đến bản thân, gia đình và muôn loài"),
    recommendedMinutes: 5,
    targetBeads: 10,
    defaultIntervalMs: 2500,
    lines: [
      t("Nguyện cho thân tâm con luôn được bình an và nhẹ nhàng."),
      t("Nguyện cho con thoát khỏi sân hận, lo âu và khổ đau."),
      t("Nguyện cho cha mẹ, người thân luôn mạnh khỏe và an vui."),
      t("Nguyện cho bạn bè và đồng tu sống trong hòa hợp, sáng suốt."),
      t("Nguyện cho những ai đang chịu khổ sớm tìm thấy bình yên."),
      t("Nguyện cho mọi hiềm khích được hóa giải bằng lòng bao dung."),
      t("Như mẹ hiền che chở đứa con duy nhất bằng cả đời mình,"),
      t("con xin trải lòng từ bi vô lượng đến khắp muôn loài."),
      t("Không oán hận, không gây tổn thương cho bất kỳ ai."),
      t("Nguyện tất cả chúng sanh đều được an lạc và tự tại."),
    ],
  },
  {
    id: "hoi_huong",
    title: t("Sám Hối & Hồi Hướng"),
    subtitle: t("Buông bỏ lỗi lầm cuối ngày và gửi phước lành"),
    recommendedMinutes: 5,
    targetBeads: 8,
    defaultIntervalMs: 2500,
    lines: [
      t("Xưa nay bao lỗi lầm do tham, sân, si tạo nên,"),
      t("từ thân, miệng và ý, nay con xin chí thành sám hối."),
      t("Nguyện tiêu trừ phiền não, mở sáng trí tuệ chơn tâm."),
      t("Nguyện mọi việc thiện lành hôm nay đều kết duyên lành."),
      t("Nguyện đem công đức này hướng về khắp tất cả,"),
      t("đệ tử và chúng sanh đều trọn thành Phật đạo."),
      t("Nam Mô A Di Đà Phật."),
      t("Nam Mô Bổn Sư Thích Ca Mâu Ni Phật."),
    ],
  },
];

export function sutraById(id: SutraId | null | undefined): Sutra {
  return sutras.find(item => item.id === id) ?? sutras[0];
}

export function seatTierOf(level: Level): SeatTier {
  if (level >= 7) return "elder";
  if (level >= 5) return "ordained";
  return "lay";
}

const activityOrder: Record<SanctuaryActivity, number> = { chant: 0, sit: 1, paused: 2, online: 3 };

/**
 * Arranges ranked seats symmetrically from the center outward so the highest-ranking person
 * sits in the middle of the sanctuary tier (e.g. [0, 1, 2, 3, 4] -> [3, 1, 0, 2, 4]).
 */
export function centerArrange<T>(items: readonly T[]): T[] {
  const result: T[] = [];
  items.forEach((item, index) => {
    if (index % 2 === 1) result.unshift(item);
    else result.push(item);
  });
  return result;
}

export interface ArrangedSanctuary {
  elder: SanctuarySeat[];
  ordained: SanctuarySeat[];
  lay: SanctuarySeat[];
}

export function arrangeSanctuarySeats(seats: readonly SanctuarySeat[]): ArrangedSanctuary {
  const byRank = (a: SanctuarySeat, b: SanctuarySeat) =>
    b.level - a.level
    || activityOrder[a.activity] - activityOrder[b.activity]
    || a.userId.localeCompare(b.userId);
  const elder = centerArrange(seats.filter(seat => seatTierOf(seat.level) === "elder").sort(byRank));
  const ordained = centerArrange(seats.filter(seat => seatTierOf(seat.level) === "ordained").sort(byRank));
  const lay = seats.filter(seat => seatTierOf(seat.level) === "lay").sort(byRank);
  return { elder, ordained, lay };
}

export function malaProgress(beads: number, cycle = 108) {
  const safe = Math.max(0, Math.floor(beads));
  const safeCycle = Math.max(1, cycle);
  const rounds = Math.floor(safe / safeCycle);
  const inRound = safe % safeCycle;
  return {
    total: safe,
    rounds,
    inRound,
    cycle: safeCycle,
    completedRound: safe > 0 && inRound === 0,
    ratio: safe > 0 && inRound === 0 ? 1 : inRound / safeCycle,
  };
}

export function seatSeconds(seat: Pick<SanctuarySeat, "activity" | "creditedSeconds" | "plannedSeconds" | "liveSince">, now: number, skew = 0): number {
  if (seat.activity === "online") return 0;
  if (seat.activity === "paused" || !seat.liveSince) return seat.creditedSeconds;
  const running = Math.max(0, (now - skew - Date.parse(seat.liveSince)) / 1000);
  return seat.creditedSeconds + Math.min(running, Math.max(0, seat.plannedSeconds - seat.creditedSeconds));
}

export function tempoIntervalMs(tempo: ChantTempo, sutra: Sutra): number | null {
  if (tempo === "manual") return null;
  if (tempo === "slow") return Math.round(sutra.defaultIntervalMs * 1.35);
  return sutra.defaultIntervalMs;
}
