import { memo, useId, useMemo, type CSSProperties } from "react";
import { t } from "../../../kernel/i18n";
import { ribbonMeta, treeStageOf, type BodhiWish } from "../domain/BodhiTree";
import "./meditation.css";

interface Anchor { x: number; y: number; high?: boolean }

/** Curated hanging points on branches for each of the 5 growth stages. High points prioritize Elder gold ribbons. */
const stageAnchors: Record<1 | 2 | 3 | 4 | 5, readonly Anchor[]> = {
  1: [
    { x: 180, y: 175, high: true }, { x: 158, y: 194 }, { x: 202, y: 194 },
    { x: 145, y: 212 }, { x: 215, y: 212 },
  ],
  2: [
    { x: 180, y: 132, high: true }, { x: 148, y: 148, high: true }, { x: 212, y: 148, high: true },
    { x: 126, y: 174 }, { x: 164, y: 174 }, { x: 196, y: 174 }, { x: 234, y: 174 },
    { x: 140, y: 198 }, { x: 220, y: 198 }, { x: 180, y: 194 },
  ],
  3: [
    { x: 180, y: 98, high: true }, { x: 142, y: 112, high: true }, { x: 218, y: 112, high: true },
    { x: 108, y: 136 }, { x: 160, y: 132, high: true }, { x: 200, y: 132, high: true }, { x: 252, y: 136 },
    { x: 96, y: 166 }, { x: 132, y: 162 }, { x: 172, y: 160 }, { x: 228, y: 162 }, { x: 264, y: 166 },
    { x: 118, y: 190 }, { x: 156, y: 188 }, { x: 204, y: 188 }, { x: 242, y: 190 },
  ],
  4: [
    { x: 180, y: 74, high: true }, { x: 138, y: 88, high: true }, { x: 222, y: 88, high: true },
    { x: 102, y: 110, high: true }, { x: 160, y: 104, high: true }, { x: 200, y: 104, high: true }, { x: 258, y: 110, high: true },
    { x: 76, y: 138 }, { x: 120, y: 134 }, { x: 154, y: 138 }, { x: 206, y: 138 }, { x: 240, y: 134 }, { x: 284, y: 138 },
    { x: 68, y: 170 }, { x: 104, y: 166 }, { x: 140, y: 168 }, { x: 220, y: 168 }, { x: 256, y: 166 }, { x: 292, y: 170 },
    { x: 88, y: 196 }, { x: 130, y: 196 }, { x: 230, y: 196 }, { x: 272, y: 196 }, { x: 180, y: 158 },
  ],
  5: [
    { x: 180, y: 60, high: true }, { x: 136, y: 72, high: true }, { x: 224, y: 72, high: true },
    { x: 96, y: 94, high: true }, { x: 158, y: 88, high: true }, { x: 202, y: 88, high: true }, { x: 264, y: 94, high: true },
    { x: 66, y: 124 }, { x: 112, y: 118 }, { x: 148, y: 124 }, { x: 212, y: 124 }, { x: 248, y: 118 }, { x: 294, y: 124 },
    { x: 52, y: 158 }, { x: 92, y: 154 }, { x: 132, y: 158 }, { x: 180, y: 146 }, { x: 228, y: 158 }, { x: 268, y: 154 }, { x: 308, y: 158 },
    { x: 74, y: 188 }, { x: 118, y: 188 }, { x: 242, y: 188 }, { x: 286, y: 188 },
  ],
};

const fireflies = [
  { cx: 72, cy: 96, r: 2.2, dur: "4.8s", delay: "0s" },
  { cx: 292, cy: 88, r: 2, dur: "5.4s", delay: "0.7s" },
  { cx: 114, cy: 62, r: 1.8, dur: "4.2s", delay: "1.4s" },
  { cx: 248, cy: 64, r: 2.3, dur: "5.1s", delay: "2.1s" },
  { cx: 48, cy: 178, r: 1.9, dur: "5.8s", delay: "0.4s" },
  { cx: 314, cy: 176, r: 2.1, dur: "4.6s", delay: "1.8s" },
  { cx: 180, cy: 40, r: 2.4, dur: "5.2s", delay: "1.1s" },
];

export interface BodhiTreeSvgProps {
  totalWishes: number;
  wishes: readonly BodhiWish[];
  selectedWishId: string | null;
  onSelectWish: (wish: BodhiWish) => void;
}

/**
 * Interactive 5-stage Vector SVG of the Server-Wide Ancient Bodhi Wishing Tree.
 * Grows from a young Bodhi sprout (0–4 wishes) to a luminous sacred ancient tree (150+ wishes).
 * Gold and saffron ribbons naturally hang from the upper branches.
 */
export const BodhiTreeSvg = memo(function BodhiTreeSvg({ totalWishes, wishes, selectedWishId, onSelectWish }: BodhiTreeSvgProps) {
  const uid = useId();
  const moonGlowId = `${uid}-moon`;
  const trunkId = `${uid}-trunk`;
  const canopyDarkId = `${uid}-canopy-d`;
  const canopyMidId = `${uid}-canopy-m`;
  const canopyLitId = `${uid}-canopy-l`;
  const groundId = `${uid}-ground`;
  const stage = treeStageOf(totalWishes);
  const anchors = stageAnchors[stage.stage];

  const placed = useMemo(() => {
    const highSlots = anchors.filter(slot => slot.high);
    const lowSlots = anchors.filter(slot => !slot.high);
    const orderedSlots = [...highSlots, ...lowSlots];
    // Put gold & saffron wishes onto upper branches first, preserving newest order within each tier.
    const sorted = [...wishes].slice(0, orderedSlots.length).sort((a, b) => {
      const weight = (r: BodhiWish["ribbon"]) => r === "gold" ? 0 : r === "saffron" ? 1 : 2;
      return weight(a.ribbon) - weight(b.ribbon);
    });
    return sorted.map((wish, index) => ({ wish, anchor: orderedSlots[index], index }));
  }, [anchors, wishes]);

  const canopyScale = [0.48, 0.68, 0.85, 0.96, 1.04][stage.stage - 1];
  const trunkScale = [0.46, 0.68, 0.84, 0.96, 1.05][stage.stage - 1];

  return <svg viewBox="0 0 360 288" role="group"
    aria-label={t("Cây Cổ Thụ Điều Ước · {0} · {1} điều ước", stage.name, totalWishes)}
    className="mx-auto block w-full max-w-[420px] select-none overflow-visible">
    <defs>
      <radialGradient id={moonGlowId} cx="50%" cy="46%" r="50%">
        <stop offset="0%" stopColor={stage.stage >= 5 ? "#fde047" : "#fef08a"} stopOpacity={stage.stage >= 4 ? "0.34" : "0.2"} />
        <stop offset="55%" stopColor="#34d399" stopOpacity={stage.stage >= 3 ? "0.14" : "0.06"} />
        <stop offset="100%" stopColor="#070b10" stopOpacity="0" />
      </radialGradient>
      <linearGradient id={trunkId} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#7c563a" />
        <stop offset="55%" stopColor="#573926" />
        <stop offset="100%" stopColor="#382216" />
      </linearGradient>
      <linearGradient id={canopyDarkId} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#1e6f4f" />
        <stop offset="100%" stopColor="#0f3d2d" />
      </linearGradient>
      <linearGradient id={canopyMidId} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#2e9668" />
        <stop offset="100%" stopColor="#16573f" />
      </linearGradient>
      <linearGradient id={canopyLitId} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor={stage.stage >= 5 ? "#86efac" : "#52c48c"} />
        <stop offset="100%" stopColor="#1d7a55" />
      </linearGradient>
      <linearGradient id={groundId} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#1c382c" />
        <stop offset="100%" stopColor="#0b1612" />
      </linearGradient>
    </defs>

    {/* Moonlit sacred aura behind the crown */}
    <circle cx="180" cy="126" r={92 + stage.stage * 11} fill={`url(#${moonGlowId})`} />
    {stage.stage >= 4 && <circle cx="180" cy="112" r={62 + stage.stage * 4} fill="none" stroke="#fde68a" strokeOpacity={stage.stage === 5 ? "0.35" : "0.18"} strokeWidth="1.2" strokeDasharray="3 6" />}

    {/* Ground hill */}
    <ellipse cx="180" cy="266" rx="158" ry="24" fill={`url(#${groundId})`} />
    <ellipse cx="180" cy="260" rx="92" ry="11" fill="#254c3b" opacity="0.55" />

    {/* Tree trunk & branches scaled smoothly by stage */}
    <g transform={`translate(180 258) scale(${trunkScale}) translate(-180 -258)`}>
      {/* Spreading roots */}
      <path d="M162 250 C142 256 122 260 108 263 C128 264 150 262 168 258 Z" fill={`url(#${trunkId})`} />
      <path d="M198 250 C218 256 238 260 252 263 C232 264 210 262 192 258 Z" fill={`url(#${trunkId})`} />
      <path d="M174 252 C170 260 162 264 154 266 C168 266 178 263 182 257 Z" fill="#462b1c" />
      {/* Main ancient trunk */}
      <path d="M164 256 C167 224 166 196 158 172 C145 154 118 144 92 140 C118 134 146 142 164 156 C168 134 166 112 162 96 L196 96 C192 114 192 134 196 156 C214 142 242 134 268 140 C242 144 215 154 202 172 C194 196 193 224 196 256 Z" fill={`url(#${trunkId})`} />
      {/* Secondary upper boughs */}
      <path d="M172 138 C154 120 132 106 110 100" stroke="#5d3d29" strokeWidth="7" strokeLinecap="round" fill="none" />
      <path d="M188 138 C206 120 228 106 250 100" stroke="#5d3d29" strokeWidth="7" strokeLinecap="round" fill="none" />
      <path d="M180 128 C178 102 178 82 180 68" stroke="#64432d" strokeWidth="6" strokeLinecap="round" fill="none" />
      {/* Bark highlight */}
      <path d="M174 244 C176 212 175 186 173 160" stroke="#9a6d4d" strokeOpacity="0.35" strokeWidth="2.5" strokeLinecap="round" fill="none" />
    </g>

    {/* Layered Bodhi leaf canopy */}
    <g transform={`translate(180 144) scale(${canopyScale}) translate(-180 -144)`}>
      {/* Back depth foliage */}
      <ellipse cx="180" cy="128" rx="128" ry="64" fill={`url(#${canopyDarkId})`} />
      <circle cx="96" cy="146" r="50" fill={`url(#${canopyDarkId})`} />
      <circle cx="264" cy="146" r="50" fill={`url(#${canopyDarkId})`} />
      {/* Mid foliage */}
      <circle cx="132" cy="112" r="56" fill={`url(#${canopyMidId})`} />
      <circle cx="228" cy="112" r="56" fill={`url(#${canopyMidId})`} />
      <circle cx="180" cy="84" r="58" fill={`url(#${canopyMidId})`} />
      <circle cx="82" cy="142" r="40" fill={`url(#${canopyMidId})`} />
      <circle cx="278" cy="142" r="40" fill={`url(#${canopyMidId})`} />
      {/* Sunlit upper crown foliage */}
      <circle cx="180" cy="70" r="40" fill={`url(#${canopyLitId})`} opacity="0.88" />
      <circle cx="136" cy="96" r="34" fill={`url(#${canopyLitId})`} opacity="0.72" />
      <circle cx="224" cy="96" r="34" fill={`url(#${canopyLitId})`} opacity="0.72" />
      {/* Symbolic Bodhi heart-leaf silhouettes on the crown */}
      <path d="M180 42 C173 50 166 56 172 64 C176 68 180 65 180 65 C180 65 184 68 188 64 C194 56 187 50 180 42 Z" fill="#bbf7d0" opacity="0.45" />
      <path d="M114 96 C108 102 103 107 108 113 C111 116 114 114 114 114 C114 114 117 116 120 113 C125 107 120 102 114 96 Z" fill="#bbf7d0" opacity="0.34" />
      <path d="M246 96 C240 102 235 107 240 113 C243 116 246 114 246 114 C246 114 249 116 252 113 C257 107 252 102 246 96 Z" fill="#bbf7d0" opacity="0.34" />
    </g>

    {/* Subtle golden fireflies from stage 2 onward */}
    {stage.stage >= 2 && fireflies.slice(0, stage.stage + 2).map((dot, idx) => (
      <circle key={idx} cx={dot.cx} cy={dot.cy} r={dot.r} fill="#fde047" className="bodhi-firefly"
        style={{ "--ff-dur": dot.dur, "--ff-delay": dot.delay } as CSSProperties} />
    ))}

    {/* Interactive hanging wish ribbons */}
    {placed.map(({ wish, anchor, index }) => {
      const meta = ribbonMeta(wish.ribbon);
      const isSelected = selectedWishId === wish.id;
      const isGold = wish.ribbon === "gold";
      const swayStyle = {
        "--sway-dur": `${4 + (index % 4) * 0.7}s`,
        "--sway-delay": `${(index % 5) * 0.35}s`,
      } as CSSProperties;
      return <g key={wish.id} transform={`translate(${anchor.x}, ${anchor.y})`}>
        <g className="bodhi-ribbon" style={swayStyle}
          role="button" tabIndex={0}
          aria-label={t("Xem điều ước: {0}", wish.body.slice(0, 48))}
          onClick={() => onSelectWish(wish)}
          onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSelectWish(wish); } }}>
          {/* Generous invisible hit area for easy touch */}
          <rect x="-12" y="-4" width="24" height="36" fill="transparent" />
          {/* Silk thread tied to branch */}
          <line x1="0" y1="0" x2="0" y2="7" stroke="#fde68a" strokeOpacity="0.8" strokeWidth="1" />
          {/* Subtle luminous halo on gold ribbons or selected ribbon */}
          {(isGold || isSelected) && <rect x="-7" y="5" width="14" height="24" rx="4" fill={isGold ? "#fde047" : "#ffffff"} opacity={isSelected ? "0.42" : "0.22"} />}
          {/* Notched silk wish ribbon */}
          <path d="M-4.5 7 H4.5 V26 L0 22.8 L-4.5 26 Z" fill={meta.fill} stroke={isSelected ? "#ffffff" : meta.stroke} strokeWidth={isSelected ? "1.6" : "0.8"} />
          {/* Gold calligraphy accent line */}
          <line x1="0" y1="10.5" x2="0" y2="19.5" stroke="#fef9c3" strokeOpacity="0.72" strokeWidth="0.9" strokeLinecap="round" />
        </g>
      </g>;
    })}
  </svg>;
});
