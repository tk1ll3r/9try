import { memo, useId } from "react";
import { t } from "../../../kernel/i18n";
import { isRedSuit, rankText, type PlayingCard, type Suit } from "../domain/TienLen";
import { type UnoCard, type UnoCardColor } from "../domain/Uno";
import { type MeoNoCardKind } from "../domain/MeoNo";

/** Crisp custom vector suit glyph (avoids OS-dependent Unicode emoji rendering). */
function SuitPip({ suit, x, y, size, color }: {
  suit: Suit;
  x: number;
  y: number;
  size: number;
  color: string;
}) {
  const s = size / 24;
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`} fill={color}>
      {suit === 0 && (
        <path d="M12 2C9 6.5 4 10 4 14.5C4 17.5 6.3 19.5 9 19.5C10.5 19.5 11.4 18.8 11.8 18.2C11.7 19.7 10.9 21 9.5 22H14.5C13.1 21 12.3 19.7 12.2 18.2C12.6 18.8 13.5 19.5 15 19.5C17.7 19.5 20 17.5 20 14.5C20 10 15 6.5 12 2Z" />
      )}
      {suit === 1 && (
        <path d="M12 2.5C9.8 2.5 8 4.3 8 6.5C8 7.7 8.5 8.8 9.4 9.5C8.9 9.2 8.2 9 7.5 9C5 9 3 11 3 13.5C3 16 5 18 7.5 18C9.2 18 10.7 17 11.4 15.6C11.3 18.1 10.6 20.3 9.3 22H14.7C13.4 20.3 12.7 18.1 12.6 15.6C13.3 17 14.8 18 16.5 18C19 18 21 16 21 13.5C21 11 19 9 16.5 9C15.8 9 15.1 9.2 14.6 9.5C15.5 8.8 16 7.7 16 6.5C16 4.3 14.2 2.5 12 2.5Z" />
      )}
      {suit === 2 && (
        <path d="M12 2L20.5 12L12 22L3.5 12Z" />
      )}
      {suit === 3 && (
        <path d="M12 21.5L10.6 20.2C5.4 15.5 2 12.4 2 8.5C2 5.3 4.5 3 7.5 3C9.3 3 11 3.9 12 5.3C13 3.9 14.7 3 16.5 3C19.5 3 22 5.3 22 8.5C22 12.4 18.6 15.5 13.4 20.2L12 21.5Z" />
      )}
    </g>
  );
}

/** Minimalist high-DPI inline SVG playing card for Tiến Lên Miền Nam. */
export const PlayingCardSvg = memo(function PlayingCardSvg({ card, size = "md", faceDown = false }: {
  card?: PlayingCard;
  size?: "sm" | "md" | "lg";
  faceDown?: boolean;
}) {
  const uid = useId();
  const patternId = `tl-back-${uid}`;

  if (faceDown || !card) {
    return (
      <svg viewBox="0 0 100 140" className="cg-card-svg" data-size={size} aria-hidden="true">
        <defs>
          <pattern id={patternId} width="12" height="12" patternUnits="userSpaceOnUse">
            <path d="M6 0L12 6L6 12L0 6Z" fill="none" stroke="#94a3b8" strokeOpacity="0.22" strokeWidth="0.9" />
          </pattern>
        </defs>
        <rect x="2" y="2" width="96" height="136" rx="10" fill="#ffffff" stroke="#d4d4d8" strokeWidth="1.5" />
        <rect x="6" y="6" width="88" height="128" rx="7" fill="#1e293b" />
        <rect x="6" y="6" width="88" height="128" rx="7" fill={`url(#${patternId})`} />
        <polygon points="50,57 60,70 50,83 40,70" fill="none" stroke="#cbd5e1" strokeOpacity="0.45" strokeWidth="1.5" />
        <polygon points="50,64 55,70 50,76 45,70" fill="#cbd5e1" fillOpacity="0.3" />
      </svg>
    );
  }

  const red = isRedSuit(card.suit);
  const ink = red ? "#dc2626" : "#18181b";
  const rank = rankText(card.rank);
  const isTwo = card.rank === 15;
  const isRoyal = card.rank >= 11 && card.rank <= 13;

  return (
    <svg viewBox="0 0 100 140" className="cg-card-svg" data-size={size} aria-hidden="true">
      <rect x="2" y="2" width="96" height="136" rx="10" fill="#ffffff" stroke="#d4d4d8" strokeWidth="1.5" />
      {isTwo && (
        <rect x="6" y="6" width="88" height="128" rx="6" fill="none" stroke="#d97706" strokeOpacity="0.45" strokeWidth="1.2" />
      )}

      {/* Top-left index (stays crisp & visible when fanned) */}
      <text
        x="14"
        y="25"
        textAnchor="middle"
        fill={ink}
        fontSize={rank === "10" ? "16" : "18"}
        fontWeight="800"
        fontFamily="Nunito, system-ui, sans-serif"
      >
        {rank}
      </text>
      <SuitPip suit={card.suit} x={7} y={29} size={14} color={ink} />

      {/* Center motif */}
      {isRoyal ? (
        <g>
          <rect
            x="26"
            y="38"
            width="48"
            height="64"
            rx="6"
            fill={red ? "#fef2f2" : "#f4f4f5"}
            stroke={ink}
            strokeOpacity="0.24"
            strokeWidth="1"
          />
          <text
            x="50"
            y="77"
            textAnchor="middle"
            fill={ink}
            fontSize="30"
            fontWeight="800"
            fontFamily="Nunito, system-ui, sans-serif"
          >
            {rank}
          </text>
          <SuitPip suit={card.suit} x={43} y={82} size={14} color={ink} />
        </g>
      ) : (
        <SuitPip suit={card.suit} x={31} y={51} size={38} color={ink} />
      )}

      {/* Bottom-right mirrored index */}
      <g transform="rotate(180 50 70)">
        <text
          x="14"
          y="25"
          textAnchor="middle"
          fill={ink}
          fontSize={rank === "10" ? "16" : "18"}
          fontWeight="800"
          fontFamily="Nunito, system-ui, sans-serif"
        >
          {rank}
        </text>
        <SuitPip suit={card.suit} x={7} y={29} size={14} color={ink} />
      </g>
    </svg>
  );
});

const unoPalette: Record<UnoCardColor, { bg: string; accent: string; glyph: string }> = {
  red: { bg: "#e11d48", accent: "#9f1239", glyph: "●" },
  yellow: { bg: "#eab308", accent: "#a16207", glyph: "▲" },
  green: { bg: "#15803d", accent: "#166534", glyph: "■" },
  blue: { bg: "#2563eb", accent: "#1e40af", glyph: "◆" },
  wild: { bg: "#18181b", accent: "#3f3f46", glyph: "★" },
};

/** High-contrast UNO SVG card with color-blind shape corner badges and bold tilted oval. */
export const UnoCardSvg = memo(function UnoCardSvg({ card, size = "md", faceDown = false }: {
  card?: UnoCard;
  size?: "sm" | "md" | "lg";
  faceDown?: boolean;
}) {
  if (faceDown || !card) {
    return (
      <svg viewBox="0 0 100 140" className="cg-card-svg" data-size={size} aria-hidden="true">
        <rect x="2" y="2" width="96" height="136" rx="13" fill="#18181b" stroke="#09090b" strokeWidth="3.5" />
        <ellipse cx="50" cy="70" rx="34" ry="52" transform="rotate(-24 50 70)" fill="#e11d48" stroke="#fff" strokeWidth="3" />
        <text x="50" y="78" textAnchor="middle" fill="#fde047" stroke="#18181b" strokeWidth="2" paintOrder="stroke" fontSize="24" fontWeight="900" fontFamily="Nunito, system-ui, sans-serif" transform="rotate(-14 50 70)">UNO</text>
      </svg>
    );
  }

  const pal = unoPalette[card.color];
  const cornerText = card.value === "skip" ? "⊘"
    : card.value === "reverse" ? "⇄"
    : card.value === "draw2" ? "+2"
    : card.value === "wild" ? "W"
    : card.value === "wild4" ? "+4"
    : card.value;

  return (
    <svg viewBox="0 0 100 140" className="cg-card-svg" data-size={size} aria-hidden="true">
      <rect x="2" y="2" width="96" height="136" rx="13" fill={pal.bg} stroke="#111827" strokeWidth="3.5" />
      <rect x="7" y="7" width="86" height="126" rx="9" fill="none" stroke="#ffffff" strokeWidth="2.5" opacity=".92" />
      <ellipse cx="50" cy="70" rx="34" ry="50" transform="rotate(-25 50 70)" fill="#ffffff" opacity={card.color === "wild" ? "0.14" : "0.95"} />

      <text x="14" y="29" fill="#ffffff" stroke="#111827" strokeWidth="2.2" paintOrder="stroke" fontSize="19" fontWeight="900" fontFamily="Nunito, system-ui, sans-serif">{cornerText}</text>
      <text x="84" y="25" textAnchor="end" fill="#ffffff" fontSize="12" opacity=".9">{pal.glyph}</text>

      {card.color === "wild" ? (
        <g>
          <path d="M50,38 A30,30 0 0,1 80,68 L50,68 Z" fill="#e11d48" />
          <path d="M80,68 A30,30 0 0,1 50,98 L50,68 Z" fill="#2563eb" />
          <path d="M50,98 A30,30 0 0,1 20,68 L50,68 Z" fill="#16a34a" />
          <path d="M20,68 A30,30 0 0,1 50,38 L50,68 Z" fill="#eab308" />
          <circle cx="50" cy="68" r="30" fill="none" stroke="#ffffff" strokeWidth="3" />
          {card.value === "wild4" && (
            <text x="50" y="77" textAnchor="middle" fill="#ffffff" stroke="#111827" strokeWidth="3.5" paintOrder="stroke" fontSize="28" fontWeight="900" fontFamily="Nunito, system-ui, sans-serif">+4</text>
          )}
        </g>
      ) : (
        <text
          x="50"
          y={cornerText.length > 1 ? "80" : "84"}
          textAnchor="middle"
          fill={pal.bg}
          stroke="#111827"
          strokeWidth="3"
          paintOrder="stroke"
          fontSize={cornerText.length > 1 ? "34" : "44"}
          fontWeight="900"
          fontFamily="Nunito, system-ui, sans-serif"
        >
          {cornerText}
        </text>
      )}

      <g transform="rotate(180 50 70)">
        <text x="14" y="29" fill="#ffffff" stroke="#111827" strokeWidth="2.2" paintOrder="stroke" fontSize="19" fontWeight="900" fontFamily="Nunito, system-ui, sans-serif">{cornerText}</text>
      </g>
    </svg>
  );
});

interface MeoNoCardVisual {
  header: string;
  panelBg: string;
  panelStroke: string;
  hintBg: string;
  hintInk: string;
  title: () => string;
  hint: () => string;
}

const meoNoVisuals: Record<MeoNoCardKind, MeoNoCardVisual> = {
  exploding: {
    header: "#111111",
    panelBg: "#dc2626",
    panelStroke: "#7f1d1d",
    hintBg: "#111111",
    hintInk: "#fef08a",
    title: () => t("MÈO NỔ"),
    hint: () => t("Nổ nếu thiếu Gỡ Bom"),
  },
  defuse: {
    header: "#15803d",
    panelBg: "#ecfdf5",
    panelStroke: "#86efac",
    hintBg: "#dcfce7",
    hintInk: "#14532d",
    title: () => t("GỠ BOM"),
    hint: () => t("Cứu mạng · Giấu bom"),
  },
  attack: {
    header: "#ea580c",
    panelBg: "#fff7ed",
    panelStroke: "#fdba74",
    hintBg: "#ffedd5",
    hintInk: "#7c2d12",
    title: () => t("TẤN CÔNG"),
    hint: () => t("Kế tiếp đi +2 lượt"),
  },
  skip: {
    header: "#0284c7",
    panelBg: "#f0f9ff",
    panelStroke: "#7dd3fc",
    hintBg: "#e0f2fe",
    hintInk: "#0c4a6e",
    title: () => t("BỎ LƯỢT"),
    hint: () => t("Bỏ 1 lượt an toàn"),
  },
  see_future: {
    header: "#9333ea",
    panelBg: "#faf5ff",
    panelStroke: "#d8b4fe",
    hintBg: "#f3e8ff",
    hintInk: "#581c87",
    title: () => t("TƯƠNG LAI"),
    hint: () => t("Soi 3 lá trên cùng"),
  },
  shuffle: {
    header: "#b45309",
    panelBg: "#fffbeb",
    panelStroke: "#fcd34d",
    hintBg: "#fef3c7",
    hintInk: "#78350f",
    title: () => t("XÀO BÀI"),
    hint: () => t("Trộn lại xấp bài"),
  },
  favor: {
    header: "#475569",
    panelBg: "#f8fafc",
    panelStroke: "#cbd5e1",
    hintBg: "#e2e8f0",
    hintInk: "#1e293b",
    title: () => t("ĐÒI BÀI"),
    hint: () => t("Lấy 1 lá đối thủ"),
  },
  nope: {
    header: "#be123c",
    panelBg: "#fff1f2",
    panelStroke: "#fda4af",
    hintBg: "#ffe4e6",
    hintInk: "#881337",
    title: () => t("NOPE!"),
    hint: () => t("Chặn đứng hành động"),
  },
  cat_taco: {
    header: "#d97706",
    panelBg: "#faf7f2",
    panelStroke: "#e7dcc8",
    hintBg: "#f3ece0",
    hintInk: "#78350f",
    title: () => t("MÈO TACO"),
    hint: () => t("Cặp 2–3 lá cướp bài"),
  },
  cat_melon: {
    header: "#16a34a",
    panelBg: "#faf7f2",
    panelStroke: "#d8e7d6",
    hintBg: "#eef5ed",
    hintInk: "#14532d",
    title: () => t("DƯA HẤU"),
    hint: () => t("Cặp 2–3 lá cướp bài"),
  },
  cat_potato: {
    header: "#854d0e",
    panelBg: "#faf7f2",
    panelStroke: "#e6dec8",
    hintBg: "#f2ebd9",
    hintInk: "#713f12",
    title: () => t("KHOAI TÂY"),
    hint: () => t("Cặp 2–3 lá cướp bài"),
  },
  cat_beard: {
    header: "#0369a1",
    panelBg: "#faf7f2",
    panelStroke: "#d6e2ea",
    hintBg: "#eaf1f6",
    hintInk: "#0c4a6e",
    title: () => t("MÈO RÂU"),
    hint: () => t("Cặp 2–3 lá cướp bài"),
  },
  cat_rainbow: {
    header: "#db2777",
    panelBg: "#faf7f2",
    panelStroke: "#ebd6e1",
    hintBg: "#f9e8f0",
    hintInk: "#831843",
    title: () => t("CẦU VỒNG"),
    hint: () => t("Cặp 2–3 lá cướp bài"),
  },
};

/** Small distinct corner icon inside (9..24, 9..24) so fanned cards remain immediately readable. */
function MeoNoCornerGlyph({ kind, color }: { kind: MeoNoCardKind; color: string }) {
  return (
    <g transform="translate(8.5 8.5)">
      <rect x="0" y="0" width="16" height="16" rx="4.5" fill="#ffffff" stroke="#18181b" strokeWidth="1.2" />
      <g transform="translate(1 1) scale(0.583)" strokeLinecap="round" strokeLinejoin="round">
        {kind === "exploding" && (
          <g>
            <circle cx="11" cy="14" r="6.5" fill="#18181b" />
            <path d="M15 9Q18 5 21 6" fill="none" stroke="#ea580c" strokeWidth="2.4" />
            <circle cx="21" cy="6" r="2.2" fill="#facc15" />
          </g>
        )}
        {kind === "defuse" && (
          <g fill="none" stroke={color} strokeWidth="2.4">
            <circle cx="7" cy="18" r="2.8" />
            <circle cx="17" cy="18" r="2.8" />
            <path d="M8.5 15.5L17 5M15.5 15.5L7 5" />
          </g>
        )}
        {kind === "attack" && (
          <g fill="none" stroke={color} strokeWidth="2.6">
            <path d="M5 18L10 6M11 19L15 5M16 18L20 7" />
          </g>
        )}
        {kind === "skip" && (
          <g fill={color}>
            <polygon points="4,6 12,12 4,18" />
            <polygon points="12,6 20,12 12,18" />
          </g>
        )}
        {kind === "see_future" && (
          <g>
            <path d="M3 12C5.5 7 9 5.5 12 5.5C15 5.5 18.5 7 21 12C18.5 17 15 18.5 12 18.5C9 18.5 5.5 17 3 12Z" fill="none" stroke={color} strokeWidth="2.2" />
            <circle cx="12" cy="12" r="3.2" fill={color} />
          </g>
        )}
        {kind === "shuffle" && (
          <g fill="none" stroke={color} strokeWidth="2.3">
            <path d="M4 7H9L15 17H20" />
            <path d="M4 17H9L15 7H20" />
            <polyline points="17,4 20,7 17,10" />
            <polyline points="17,14 20,17 17,20" />
          </g>
        )}
        {kind === "favor" && (
          <g>
            <rect x="6" y="4" width="12" height="16" rx="2.5" fill={color} />
            <path d="M9 12H15M12 9V15" stroke="#ffffff" strokeWidth="2.2" />
          </g>
        )}
        {kind === "nope" && (
          <g fill="none" stroke={color} strokeWidth="2.5">
            <circle cx="12" cy="12" r="8" />
            <path d="M7.5 16.5L16.5 7.5" />
          </g>
        )}
        {kind === "cat_taco" && (
          <g>
            <path d="M4 17C4 10 20 10 20 17Z" fill="#f59e0b" stroke="#18181b" strokeWidth="2" />
            <circle cx="12" cy="11" r="3" fill="#fef3c7" stroke="#18181b" strokeWidth="1.6" />
          </g>
        )}
        {kind === "cat_melon" && (
          <g>
            <path d="M4 15A8 8 0 0 1 20 15Z" fill="#16a34a" stroke="#18181b" strokeWidth="1.8" />
            <path d="M6.5 15A5.5 5.5 0 0 1 17.5 15Z" fill="#fb7185" />
          </g>
        )}
        {kind === "cat_potato" && (
          <ellipse cx="12" cy="12" rx="6.5" ry="8" fill="#ca8a04" stroke="#18181b" strokeWidth="1.8" />
        )}
        {kind === "cat_beard" && (
          <path d="M6 7Q12 10 18 7Q19 16 12 20Q5 16 6 7Z" fill={color} stroke="#18181b" strokeWidth="1.8" />
        )}
        {kind === "cat_rainbow" && (
          <g fill="none" strokeWidth="2.4">
            <path d="M4 17A8 8 0 0 1 20 17" stroke="#ef4444" />
            <path d="M6.5 17A5.5 5.5 0 0 1 17.5 17" stroke="#eab308" />
            <path d="M9 17A3 3 0 0 1 15 17" stroke="#3b82f6" />
          </g>
        )}
      </g>
    </g>
  );
}

/** Expressive comic-inked SVG art for each of the 13 Exploding Kittens cards. */
function MeoNoArtwork({ kind }: { kind: MeoNoCardKind }) {
  switch (kind) {
    case "exploding":
      return (
        <g strokeLinecap="round" strokeLinejoin="round">
          {/* Jagged yellow-orange blast burst */}
          <polygon
            points="50,31 58,42 72,34 71,48 86,51 77,63 88,75 74,80 80,94 64,90 58,104 49,92 36,103 36,89 21,92 27,78 13,72 26,61 17,48 33,47 33,34 45,42"
            fill="#fde047"
            stroke="#18181b"
            strokeWidth="1.8"
          />
          <polygon
            points="50,39 56,48 66,43 65,53 76,56 69,65 76,74 66,77 68,88 57,84 51,95 45,84 34,88 36,77 25,73 33,64 26,55 37,52 38,42 46,48"
            fill="#fb923c"
          />
          {/* Frantic orange tabby cat behind bomb */}
          <polygon points="34,54 36,39 46,49" fill="#fb923c" stroke="#18181b" strokeWidth="1.8" />
          <polygon points="66,54 64,39 54,49" fill="#fb923c" stroke="#18181b" strokeWidth="1.8" />
          <ellipse cx="50" cy="61" rx="17" ry="14" fill="#fb923c" stroke="#18181b" strokeWidth="2" />
          {/* Wide bulging panicked eyes */}
          <circle cx="43" cy="58" r="5" fill="#ffffff" stroke="#18181b" strokeWidth="1.6" />
          <circle cx="43.5" cy="59" r="1.8" fill="#18181b" />
          <circle cx="57" cy="58" r="5" fill="#ffffff" stroke="#18181b" strokeWidth="1.6" />
          <circle cx="56.5" cy="59" r="1.8" fill="#18181b" />
          {/* Screaming mouth */}
          <ellipse cx="50" cy="67" rx="3.2" ry="4" fill="#7f1d1d" stroke="#18181b" strokeWidth="1.4" />
          {/* Lit round bomb */}
          <path d="M58,72 Q68,61 77,66" fill="none" stroke="#18181b" strokeWidth="2.4" />
          <polygon points="78,58 80,63 85,64 81,68 82,73 78,70 74,73 75,68 71,64 76,63" fill="#fde047" stroke="#dc2626" strokeWidth="1" />
          <circle cx="50" cy="85" r="14" fill="#18181b" stroke="#ffffff" strokeWidth="1.4" />
          <path d="M43,79 A7,7 0 0 1 51,76" fill="none" stroke="#94a3b8" strokeWidth="2" />
          <ellipse cx="36" cy="83" rx="4.5" ry="3.5" fill="#fb923c" stroke="#18181b" strokeWidth="1.6" />
          <ellipse cx="64" cy="83" rx="4.5" ry="3.5" fill="#fb923c" stroke="#18181b" strokeWidth="1.6" />
        </g>
      );

    case "defuse":
      return (
        <g strokeLinecap="round" strokeLinejoin="round">
          <circle cx="50" cy="68" r="30" fill="#bbf7d0" opacity="0.6" />
          {/* Red fuse cord being snipped */}
          <path d="M18,74 Q32,85 45,73" fill="none" stroke="#dc2626" strokeWidth="3.2" />
          <path d="M55,67 Q68,54 81,64" fill="none" stroke="#dc2626" strokeWidth="3.2" strokeDasharray="5 3" />
          {/* Calm cat head on top */}
          <polygon points="34,53 37,37 46,47" fill="#e2e8f0" stroke="#18181b" strokeWidth="2" />
          <polygon points="66,53 63,37 54,47" fill="#e2e8f0" stroke="#18181b" strokeWidth="2" />
          <ellipse cx="50" cy="57" rx="16" ry="12.5" fill="#e2e8f0" stroke="#18181b" strokeWidth="2" />
          {/* Chill half-lidded eyes */}
          <path d="M39,55 H47 M41,55 A3,3 0 0 0 46,55" fill="none" stroke="#18181b" strokeWidth="1.8" />
          <path d="M53,55 H61 M54,55 A3,3 0 0 0 59,55" fill="none" stroke="#18181b" strokeWidth="1.8" />
          <path d="M47,62 Q50,64.5 53,62" fill="none" stroke="#18181b" strokeWidth="1.6" />
          {/* Wire-cutter pliers snipping center */}
          <g transform="translate(50 75) rotate(-18)">
            <path d="M-2,-11 L3,2 M2,-11 L-3,2" fill="none" stroke="#64748b" strokeWidth="3.2" />
            <path d="M-2,2 Q-7,12 -9,20" fill="none" stroke="#15803d" strokeWidth="4" />
            <path d="M2,2 Q7,12 9,20" fill="none" stroke="#15803d" strokeWidth="4" />
            <circle cx="0" cy="1" r="2.5" fill="#e2e8f0" stroke="#18181b" strokeWidth="1.4" />
          </g>
          {/* Green snip spark */}
          <path d="M46,61 L42,57 M54,61 L58,57" stroke="#16a34a" strokeWidth="2" />
        </g>
      );

    case "attack":
      return (
        <g strokeLinecap="round" strokeLinejoin="round">
          {/* Fierce peeking battle cat left */}
          <polygon points="18,62 21,46 31,55" fill="#fed7aa" stroke="#18181b" strokeWidth="2" />
          <polygon points="44,60 44,45 36,54" fill="#fed7aa" stroke="#18181b" strokeWidth="2" />
          <circle cx="31" cy="68" r="14" fill="#fed7aa" stroke="#18181b" strokeWidth="2" />
          <path d="M24,63 L29,65 M38,63 L33,65" stroke="#18181b" strokeWidth="2" />
          <circle cx="26.5" cy="67" r="1.8" fill="#18181b" />
          <circle cx="35.5" cy="67" r="1.8" fill="#18181b" />
          <path d="M27,74 L31,72 L35,74" fill="none" stroke="#18181b" strokeWidth="1.8" />
          {/* 3 Bold diagonal claw slash scars */}
          <path d="M40,94 Q54,67 66,43 Q58,69 44,97 Z" fill="#ea580c" stroke="#18181b" strokeWidth="1.6" />
          <path d="M51,98 Q65,71 78,47 Q70,74 56,100 Z" fill="#ea580c" stroke="#18181b" strokeWidth="1.6" />
          <path d="M63,97 Q76,74 86,55 Q79,78 68,99 Z" fill="#ea580c" stroke="#18181b" strokeWidth="1.6" />
          {/* Bold x2 comic pill */}
          <rect x="64" y="34" width="24" height="16" rx="5" fill="#18181b" />
          <text x="76" y="45.5" textAnchor="middle" fill="#fde047" fontSize="11" fontWeight="900" fontFamily="Nunito, system-ui, sans-serif">x2</text>
        </g>
      );

    case "skip":
      return (
        <g strokeLinecap="round" strokeLinejoin="round">
          {/* Speed motion trails */}
          <line x1="12" y1="54" x2="36" y2="54" stroke="#0284c7" strokeWidth="3" />
          <line x1="16" y1="67" x2="32" y2="67" stroke="#38bdf8" strokeWidth="2.5" />
          <line x1="13" y1="80" x2="38" y2="80" stroke="#0284c7" strokeWidth="3" />
          {/* Cheetah-cat mid-sprint */}
          <ellipse cx="52" cy="70" rx="18" ry="10" transform="rotate(-12 52 70)" fill="#fbbf24" stroke="#18181b" strokeWidth="2" />
          {/* Tail trailing */}
          <path d="M34,74 Q22,70 19,60" fill="none" stroke="#fbbf24" strokeWidth="5" />
          <path d="M34,74 Q22,70 19,60" fill="none" stroke="#18181b" strokeWidth="2" />
          {/* Head forward */}
          <polygon points="62,51 64,40 70,49" fill="#fbbf24" stroke="#18181b" strokeWidth="1.8" />
          <polygon points="73,50 76,39 78,49" fill="#fbbf24" stroke="#18181b" strokeWidth="1.8" />
          <circle cx="71" cy="57" r="10.5" fill="#fbbf24" stroke="#18181b" strokeWidth="2" />
          <circle cx="74" cy="56" r="1.8" fill="#18181b" />
          <path d="M71,61 L77,61" stroke="#18181b" strokeWidth="1.6" />
          {/* Spots + sprinting legs */}
          <circle cx="48" cy="68" r="2" fill="#78350f" />
          <circle cx="56" cy="71" r="2" fill="#78350f" />
          <path d="M40,78 L31,91 M64,74 L79,86" stroke="#18181b" strokeWidth="3.2" />
        </g>
      );

    case "see_future":
      return (
        <g strokeLinecap="round" strokeLinejoin="round">
          {/* Wizard hat */}
          <polygon points="34,54 53,31 66,54" fill="#6b21a8" stroke="#18181b" strokeWidth="2" />
          <ellipse cx="50" cy="54" rx="22" ry="4" fill="#7e22ce" stroke="#18181b" strokeWidth="1.8" />
          <circle cx="51" cy="43" r="2" fill="#fde047" />
          {/* Mystic lavender cat face */}
          <ellipse cx="50" cy="64" rx="14" ry="10" fill="#e9d5ff" stroke="#18181b" strokeWidth="2" />
          <circle cx="44" cy="62" r="3.5" fill="#ffffff" stroke="#18181b" strokeWidth="1.4" />
          <circle cx="44" cy="62" r="1.5" fill="#9333ea" />
          <circle cx="56" cy="62" r="3.5" fill="#ffffff" stroke="#18181b" strokeWidth="1.4" />
          <circle cx="56" cy="62" r="1.5" fill="#9333ea" />
          {/* Crystal ball stand & sphere */}
          <path d="M38,96 L62,96 L58,88 L42,88 Z" fill="#7e22ce" stroke="#18181b" strokeWidth="1.8" />
          <circle cx="50" cy="80" r="15" fill="#f3e8ff" stroke="#18181b" strokeWidth="2" />
          {/* 3 miniature cards peeking inside sphere */}
          <rect x="40" y="75" width="7" height="10" rx="1.2" fill="#ffffff" stroke="#9333ea" strokeWidth="1.3" transform="rotate(-12 43 80)" />
          <rect x="46.5" y="73" width="7" height="10" rx="1.2" fill="#ef4444" stroke="#18181b" strokeWidth="1.2" />
          <rect x="53" y="75" width="7" height="10" rx="1.2" fill="#ffffff" stroke="#9333ea" strokeWidth="1.3" transform="rotate(12 56 80)" />
        </g>
      );

    case "shuffle":
      return (
        <g strokeLinecap="round" strokeLinejoin="round">
          {/* Arc of mini flying crimson cards */}
          <g transform="translate(29 58) rotate(-32)">
            <rect x="-7" y="-10" width="14" height="20" rx="2" fill="#b91c1c" stroke="#ffffff" strokeWidth="1.5" />
            <rect x="-7" y="-10" width="14" height="20" rx="2" fill="none" stroke="#18181b" strokeWidth="1.3" />
          </g>
          <g transform="translate(39 46) rotate(-14)">
            <rect x="-7" y="-10" width="14" height="20" rx="2" fill="#b91c1c" stroke="#ffffff" strokeWidth="1.5" />
            <rect x="-7" y="-10" width="14" height="20" rx="2" fill="none" stroke="#18181b" strokeWidth="1.3" />
          </g>
          <g transform="translate(50 42)">
            <rect x="-7" y="-10" width="14" height="20" rx="2" fill="#b91c1c" stroke="#ffffff" strokeWidth="1.5" />
            <rect x="-7" y="-10" width="14" height="20" rx="2" fill="none" stroke="#18181b" strokeWidth="1.3" />
          </g>
          <g transform="translate(61 46) rotate(14)">
            <rect x="-7" y="-10" width="14" height="20" rx="2" fill="#b91c1c" stroke="#ffffff" strokeWidth="1.5" />
            <rect x="-7" y="-10" width="14" height="20" rx="2" fill="none" stroke="#18181b" strokeWidth="1.3" />
          </g>
          <g transform="translate(71 58) rotate(32)">
            <rect x="-7" y="-10" width="14" height="20" rx="2" fill="#b91c1c" stroke="#ffffff" strokeWidth="1.5" />
            <rect x="-7" y="-10" width="14" height="20" rx="2" fill="none" stroke="#18181b" strokeWidth="1.3" />
          </g>
          {/* Left & right cat paws with pink toe-beans */}
          <path d="M12,86 C18,74 30,72 36,80 C39,85 33,96 22,96 L12,96 Z" fill="#f8fafc" stroke="#18181b" strokeWidth="2" />
          <circle cx="29" cy="81" r="2.2" fill="#fda4af" />
          <circle cx="24" cy="84" r="2.2" fill="#fda4af" />
          <path d="M88,86 C82,74 70,72 64,80 C61,85 67,96 78,96 L88,96 Z" fill="#f8fafc" stroke="#18181b" strokeWidth="2" />
          <circle cx="71" cy="81" r="2.2" fill="#fda4af" />
          <circle cx="76" cy="84" r="2.2" fill="#fda4af" />
        </g>
      );

    case "favor":
      return (
        <g strokeLinecap="round" strokeLinejoin="round">
          {/* Pleading cream kitty */}
          <polygon points="31,56 35,38 45,48" fill="#fef3c7" stroke="#18181b" strokeWidth="2" />
          <polygon points="69,56 65,38 55,48" fill="#fef3c7" stroke="#18181b" strokeWidth="2" />
          <ellipse cx="50" cy="64" rx="20" ry="16" fill="#fef3c7" stroke="#18181b" strokeWidth="2" />
          {/* Huge glistening pleading eyes */}
          <circle cx="42" cy="61" r="5" fill="#18181b" />
          <circle cx="40.5" cy="59.5" r="2" fill="#ffffff" />
          <circle cx="44" cy="63" r="1" fill="#ffffff" />
          <circle cx="58" cy="61" r="5" fill="#18181b" />
          <circle cx="56.5" cy="59.5" r="2" fill="#ffffff" />
          <circle cx="60" cy="63" r="1" fill="#ffffff" />
          {/* Blush + little w mouth */}
          <ellipse cx="36" cy="68" rx="3" ry="1.8" fill="#fda4af" />
          <ellipse cx="64" cy="68" rx="3" ry="1.8" fill="#fda4af" />
          <path d="M46,69 Q48,72 50,69 Q52,72 54,69" fill="none" stroke="#18181b" strokeWidth="1.6" />
          {/* Extended paws offering ribbon-wrapped card */}
          <ellipse cx="35" cy="87" rx="6" ry="5" fill="#fef3c7" stroke="#18181b" strokeWidth="1.8" />
          <ellipse cx="65" cy="87" rx="6" ry="5" fill="#fef3c7" stroke="#18181b" strokeWidth="1.8" />
          <rect x="40" y="79" width="20" height="22" rx="3" fill="#ffffff" stroke="#18181b" strokeWidth="1.8" />
          <path d="M40,90 H60 M50,79 V101" stroke="#ec4899" strokeWidth="2.4" />
        </g>
      );

    case "nope":
      return (
        <g strokeLinecap="round" strokeLinejoin="round">
          {/* Comic starburst backdrop */}
          <polygon
            points="50,34 57,46 71,40 69,54 84,59 73,69 83,82 68,84 69,98 55,91 46,102 41,89 26,95 30,81 15,79 25,67 16,54 31,52 33,38 45,46"
            fill="#fecdd3"
            stroke="#18181b"
            strokeWidth="1.8"
          />
          {/* Outstretched blocking cat paw */}
          <path d="M42,102 L44,75 C44,68 56,68 56,75 L58,102 Z" fill="#f8fafc" stroke="#18181b" strokeWidth="2" />
          <circle cx="50" cy="78" r="6" fill="#f8fafc" stroke="#18181b" strokeWidth="1.8" />
          {/* Bold comic NOPE! badge */}
          <g transform="rotate(-11 50 59)">
            <rect x="20" y="47" width="60" height="23" rx="6" fill="#be123c" stroke="#18181b" strokeWidth="2.2" />
            <text x="50" y="63.5" textAnchor="middle" fill="#ffffff" fontSize="14.5" fontWeight="900" fontFamily="Nunito, system-ui, sans-serif">NOPE!</text>
          </g>
        </g>
      );

    case "cat_taco":
      return (
        <g strokeLinecap="round" strokeLinejoin="round">
          {/* Lettuce & tomato inside taco */}
          <circle cx="34" cy="68" r="7" fill="#22c55e" stroke="#18181b" strokeWidth="1.6" />
          <circle cx="66" cy="68" r="7" fill="#22c55e" stroke="#18181b" strokeWidth="1.6" />
          <circle cx="29" cy="74" r="4" fill="#ef4444" stroke="#18181b" strokeWidth="1.4" />
          <circle cx="71" cy="74" r="4" fill="#ef4444" stroke="#18181b" strokeWidth="1.4" />
          {/* Plump happy cat peeking out of taco */}
          <polygon points="36,56 39,40 47,49" fill="#fffbeb" stroke="#18181b" strokeWidth="2" />
          <polygon points="64,56 61,40 53,49" fill="#fffbeb" stroke="#18181b" strokeWidth="2" />
          <circle cx="50" cy="60" r="14.5" fill="#fffbeb" stroke="#18181b" strokeWidth="2" />
          <circle cx="44.5" cy="58" r="2.2" fill="#18181b" />
          <circle cx="55.5" cy="58" r="2.2" fill="#18181b" />
          <path d="M47,64 Q50,67 53,64" fill="none" stroke="#18181b" strokeWidth="1.6" />
          {/* Crispy golden folded taco shell */}
          <path d="M18,74 C18,98 82,98 82,74 Q50,67 18,74 Z" fill="#f59e0b" stroke="#18181b" strokeWidth="2.2" />
          <circle cx="34" cy="83" r="1.4" fill="#b45309" />
          <circle cx="48" cy="87" r="1.4" fill="#b45309" />
          <circle cx="63" cy="82" r="1.4" fill="#b45309" />
        </g>
      );

    case "cat_melon":
      return (
        <g strokeLinecap="round" strokeLinejoin="round">
          {/* Striped watermelon helmet */}
          <path d="M22,70 A28,28 0 0 1 78,70 Z" fill="#16a34a" stroke="#18181b" strokeWidth="2.2" />
          <path d="M36,45 Q39,58 34,70 M50,42 Q53,55 50,70 M64,45 Q61,58 66,70" fill="none" stroke="#14532d" strokeWidth="3" />
          {/* Pink melon rim underneath */}
          <path d="M26,70 A24,22 0 0 1 74,70 Z" fill="#fb7185" stroke="#18181b" strokeWidth="1.6" />
          <circle cx="34" cy="61" r="1.1" fill="#18181b" />
          <circle cx="66" cy="61" r="1.1" fill="#18181b" />
          {/* Grumpy white cat face */}
          <ellipse cx="50" cy="79" rx="18" ry="15" fill="#f8fafc" stroke="#18181b" strokeWidth="2" />
          <path d="M39,74 L46,76 M61,74 L54,76" stroke="#18181b" strokeWidth="1.8" />
          <circle cx="43" cy="78" r="2.2" fill="#18181b" />
          <circle cx="57" cy="78" r="2.2" fill="#18181b" />
          <path d="M46,87 Q50,83 54,87" fill="none" stroke="#18181b" strokeWidth="1.7" />
        </g>
      );

    case "cat_potato":
      return (
        <g strokeLinecap="round" strokeLinejoin="round">
          {/* Tiny scruffy cat ears on top of potato */}
          <polygon points="36,46 39,35 46,43" fill="#ca8a04" stroke="#18181b" strokeWidth="1.8" />
          <polygon points="64,46 61,35 54,43" fill="#ca8a04" stroke="#18181b" strokeWidth="1.8" />
          {/* Lumpy potato body */}
          <path
            d="M50,41 C69,41 75,54 73,72 C71,91 63,99 49,99 C35,99 26,90 27,70 C28,53 34,41 50,41 Z"
            fill="#ca8a04"
            stroke="#18181b"
            strokeWidth="2.2"
          />
          {/* Potato dimples */}
          <ellipse cx="36" cy="84" rx="2.5" ry="1.4" fill="#854d0e" />
          <ellipse cx="64" cy="79" rx="2" ry="1.2" fill="#854d0e" />
          {/* Goofy deadpan eyes + whiskers */}
          <circle cx="43" cy="62" r="3.6" fill="#ffffff" stroke="#18181b" strokeWidth="1.5" />
          <circle cx="43.5" cy="62" r="1.4" fill="#18181b" />
          <circle cx="57" cy="63" r="3.6" fill="#ffffff" stroke="#18181b" strokeWidth="1.5" />
          <circle cx="56.5" cy="63" r="1.4" fill="#18181b" />
          <path d="M47,71 Q50,74 53,71" fill="none" stroke="#18181b" strokeWidth="1.6" />
          <path d="M23,65 H34 M24,71 H34 M66,65 H77 M66,71 H76" stroke="#18181b" strokeWidth="1.4" />
        </g>
      );

    case "cat_beard":
      return (
        <g strokeLinecap="round" strokeLinejoin="round">
          {/* Stoic cat head */}
          <polygon points="34,51 37,36 46,45" fill="#e2e8f0" stroke="#18181b" strokeWidth="2" />
          <polygon points="66,51 63,36 54,45" fill="#e2e8f0" stroke="#18181b" strokeWidth="2" />
          <circle cx="50" cy="56" r="15" fill="#e2e8f0" stroke="#18181b" strokeWidth="2" />
          <circle cx="44" cy="53" r="2" fill="#18181b" />
          <circle cx="56" cy="53" r="2" fill="#18181b" />
          <polygon points="50,57 48,60 52,60" fill="#f43f5e" />
          {/* Huge billowing flowing brown beard */}
          <path
            d="M32,60 Q50,65 68,60 C75,72 69,85 63,92 C60,96 55,103 50,103 C45,103 40,96 37,92 C31,85 25,72 32,60 Z"
            fill="#78350f"
            stroke="#18181b"
            strokeWidth="2.2"
          />
          <path d="M40,68 Q41,83 45,94 M50,67 Q50,84 50,97 M60,68 Q59,83 55,94" fill="none" stroke="#451a03" strokeWidth="1.8" />
        </g>
      );

    case "cat_rainbow":
      return (
        <g strokeLinecap="round" strokeLinejoin="round">
          {/* Chubby amazed white cat */}
          <polygon points="33,51 36,36 45,45" fill="#ffffff" stroke="#18181b" strokeWidth="2" />
          <polygon points="67,51 64,36 55,45" fill="#ffffff" stroke="#18181b" strokeWidth="2" />
          <ellipse cx="50" cy="59" rx="17" ry="14" fill="#ffffff" stroke="#18181b" strokeWidth="2" />
          {/* Giant sparkly wide eyes */}
          <circle cx="43" cy="55" r="4" fill="#18181b" />
          <circle cx="42" cy="53.5" r="1.6" fill="#ffffff" />
          <circle cx="57" cy="55" r="4" fill="#18181b" />
          <circle cx="56" cy="53.5" r="1.6" fill="#ffffff" />
          {/* 5-band rainbow waterfall pouring from mouth */}
          <path d="M45,67 C43,79 34,88 30,101" fill="none" stroke="#ef4444" strokeWidth="3.5" />
          <path d="M47.5,67 C46,80 41,89 39,101" fill="none" stroke="#f97316" strokeWidth="3.5" />
          <path d="M50,67 L50,101" fill="none" stroke="#eab308" strokeWidth="3.5" />
          <path d="M52.5,67 C54,80 59,89 61,101" fill="none" stroke="#22c55e" strokeWidth="3.5" />
          <path d="M55,67 C57,79 66,88 70,101" fill="none" stroke="#3b82f6" strokeWidth="3.5" />
          <ellipse cx="50" cy="65.5" rx="6.5" ry="3.5" fill="#881337" stroke="#18181b" strokeWidth="1.6" />
        </g>
      );
  }
}

/** Authentic Exploding Kittens card artwork (distinct comic-inked SVG art & white printed rims). */
export const MeoNoCardSvg = memo(function MeoNoCardSvg({ kind, size = "md", faceDown = false }: {
  kind?: MeoNoCardKind;
  size?: "sm" | "md" | "lg";
  faceDown?: boolean;
}) {
  if (faceDown || !kind) {
    return (
      <svg viewBox="0 0 100 140" className="cg-card-svg" data-size={size} aria-hidden="true">
        <rect x="1.5" y="1.5" width="97" height="137" rx="11" fill="#ffffff" stroke="#18181b" strokeWidth="1.5" />
        <rect x="6" y="6" width="88" height="128" rx="7" fill="#b91c1c" />
        <rect x="10" y="10" width="80" height="120" rx="5" fill="none" stroke="#7f1d1d" strokeWidth="2" />
        {/* Central dark cat-bomb crest */}
        <circle cx="50" cy="60" r="22" fill="#18181b" stroke="#fef3c7" strokeWidth="2" />
        <polygon points="37,49 41,38 47,45" fill="#18181b" stroke="#fef3c7" strokeWidth="1.5" />
        <polygon points="63,49 59,38 53,45" fill="#18181b" stroke="#fef3c7" strokeWidth="1.5" />
        <circle cx="44" cy="58" r="2.6" fill="#fef08a" />
        <circle cx="56" cy="58" r="2.6" fill="#fef08a" />
        <path d="M50,38 Q56,30 64,33" fill="none" stroke="#fde047" strokeWidth="2.4" strokeLinecap="round" />
        <circle cx="64" cy="33" r="2.5" fill="#fde047" />
        <rect x="14" y="99" width="72" height="20" rx="5" fill="#18181b" stroke="#fef3c7" strokeWidth="1.4" />
        <text
          x="50"
          y="112.5"
          textAnchor="middle"
          fill="#fef08a"
          fontSize="10.5"
          fontWeight="900"
          fontFamily="Nunito, system-ui, sans-serif"
        >
          {t("MÈO NỔ")}
        </text>
      </svg>
    );
  }

  const v = meoNoVisuals[kind];
  const isBomb = kind === "exploding";

  return (
    <svg viewBox="0 0 100 140" className="cg-card-svg" data-size={size} aria-hidden="true">
      {isBomb ? (
        <rect x="1.5" y="1.5" width="97" height="137" rx="10" fill="#111111" stroke="#09090b" strokeWidth="2" />
      ) : (
        <rect x="1.5" y="1.5" width="97" height="137" rx="10" fill="#ffffff" stroke="#27272a" strokeWidth="1.5" />
      )}
      <rect x="5" y="5" width="90" height="130" rx="7" fill={v.panelBg} stroke={v.panelStroke} strokeWidth="1.2" />

      {/* Top colored title band */}
      <path d="M5,12 Q5,5 12,5 H88 Q95,5 95,12 V29 H5 Z" fill={v.header} />
      <MeoNoCornerGlyph kind={kind} color={v.header} />
      <text
        x="28"
        y="20.5"
        fill="#ffffff"
        fontSize="9.2"
        fontWeight="900"
        letterSpacing="-0.02em"
        fontFamily="Nunito, system-ui, sans-serif"
      >
        {v.title()}
      </text>

      {/* Main custom comic illustration */}
      <MeoNoArtwork kind={kind} />

      {/* Bottom concise Vietnamese effect strip */}
      <rect x="7" y="109" width="86" height="21" rx="4.5" fill={v.hintBg} stroke={isBomb ? "#facc15" : v.panelStroke} strokeWidth="1" />
      <text
        x="50"
        y="122"
        textAnchor="middle"
        fill={v.hintInk}
        fontSize="6.3"
        fontWeight="700"
        fontFamily="Be Vietnam Pro, system-ui, sans-serif"
      >
        {v.hint()}
      </text>
    </svg>
  );
});
