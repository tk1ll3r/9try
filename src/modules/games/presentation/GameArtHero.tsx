import { t } from "../../../kernel/i18n";
import { PlayingCardSvg, UnoCardSvg, MeoNoCardSvg } from "./CardArt";
import type { PlayingCard } from "../domain/TienLen";
import type { UnoCard } from "../domain/Uno";

/** Clean minimalist hero artwork for Tiến Lên Miền Nam showing a balanced 3-card fan (3♠, A♦, 2♥). */
export function TienLenArtHero({ className = "" }: { className?: string }) {
  const c1: PlayingCard = { id: "hero-3s", rank: 3, suit: 0 };
  const c2: PlayingCard = { id: "hero-ad", rank: 14, suit: 2 };
  const c3: PlayingCard = { id: "hero-2h", rank: 15, suit: 3 };

  return (
    <div className={`cg-hero-art cg-hero-art-tienlen ${className}`} aria-hidden="true">
      <div className="cg-fan-stage">
        <div className="cg-fan-card cg-fan-left">
          <PlayingCardSvg card={c1} size="md" />
        </div>
        <div className="cg-fan-card cg-fan-center">
          <PlayingCardSvg card={c2} size="md" />
        </div>
        <div className="cg-fan-card cg-fan-right">
          <PlayingCardSvg card={c3} size="md" />
        </div>
      </div>
    </div>
  );
}

/** High-DPI vector hero artwork for UNO showing 3D-tilted classic UNO cards + Wild wheel. */
export function UnoArtHero({ className = "" }: { className?: string }) {
  const c1: UnoCard = { id: "hero-r7", color: "red", value: "7" };
  const c2: UnoCard = { id: "hero-yskip", color: "yellow", value: "skip" };
  const c3: UnoCard = { id: "hero-w4", color: "wild", value: "wild4" };

  return (
    <div className={`cg-hero-art cg-hero-art-uno ${className}`} aria-hidden="true">
      <div className="cg-hero-uno-energy">
        <svg viewBox="0 0 280 180" className="w-full h-full" fill="none">
          <circle cx="140" cy="90" r="120" stroke="rgba(255,255,255,0.08)" strokeWidth="40" />
          <circle cx="140" cy="90" r="85" stroke="rgba(255,255,255,0.12)" strokeWidth="16" />
        </svg>
      </div>

      <div className="cg-fan-stage">
        <div className="cg-fan-card cg-uno-left">
          <UnoCardSvg card={c1} size="md" />
        </div>
        <div className="cg-fan-card cg-uno-center">
          <UnoCardSvg card={c2} size="md" />
        </div>
        <div className="cg-fan-card cg-uno-right">
          <div className="cg-uno-wild-glow" />
          <UnoCardSvg card={c3} size="md" />
        </div>
      </div>

      <div className="cg-uno-emblem">
        <span>UNO</span>
      </div>
    </div>
  );
}

/** Authentic Exploding Kittens hero artwork showing a 3-card fan of Defuse, Exploding Kitten, and Taco Cat. */
export function MeoNoArtHero({ className = "" }: { className?: string }) {
  return (
    <div className={`cg-hero-art cg-hero-art-meono ${className}`} aria-hidden="true">
      <div className="cg-fan-stage">
        <div className="cg-fan-card cg-meono-left">
          <MeoNoCardSvg kind="defuse" size="md" />
        </div>
        <div className="cg-fan-card cg-meono-right">
          <MeoNoCardSvg kind="cat_taco" size="md" />
        </div>
        <div className="cg-fan-card cg-meono-center">
          <MeoNoCardSvg kind="exploding" size="md" />
        </div>
      </div>
    </div>
  );
}

/** High-DPI vector hero artwork for Ma Sói (Werewolf) showing misty moonlit forest & role pills. */
export function WerewolfArtHero({ className = "" }: { className?: string }) {
  return (
    <div className={`cg-hero-art cg-hero-art-werewolf ${className}`} aria-hidden="true">
      <div className="cg-werewolf-night">
        <svg viewBox="0 0 280 180" className="w-full h-full" fill="none">
          <circle cx="210" cy="55" r="38" fill="#fef08a" opacity="0.9" />
          <circle cx="210" cy="55" r="46" fill="none" stroke="#fef08a" strokeWidth="3" opacity="0.25" />
          <circle cx="210" cy="55" r="58" fill="none" stroke="#fef08a" strokeWidth="2" opacity="0.12" />

          <path d="M0,180 L35,120 L48,180 L80,105 L95,180 L140,115 L155,180 L200,95 L218,180 L250,110 L280,180 Z" fill="#0f0c24" opacity="0.7" />

          <g transform="translate(60, 68)">
            <path
              d="M10,80 C15,65 24,55 35,48 C42,44 48,30 52,18 C54,12 58,10 62,12 C64,13 65,18 63,24 C68,20 72,18 76,22 C78,24 76,28 73,32 C82,30 88,34 84,40 C78,50 68,58 64,70 C62,76 62,80 62,80 Z"
              fill="#1e1b4b"
              stroke="#6366f1"
              strokeWidth="2"
            />
            <circle cx="68" cy="30" r="2.5" fill="#f59e0b" />
          </g>
        </svg>
      </div>

      <div className="cg-werewolf-badges">
        <span className="cg-ww-pill">{t("Bầy Sói")}</span>
        <span className="cg-ww-pill">{t("Tiên Tri")}</span>
        <span className="cg-ww-pill">{t("Bảo Vệ")}</span>
      </div>
    </div>
  );
}

/** Vector SVG icon of a fan of playing cards. */
export function CardStackIcon({ size = 16, className = "" }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={`inline-block shrink-0 ${className}`} aria-hidden="true">
      <rect x="3" y="5" width="12" height="16" rx="2.5" fill="currentColor" opacity="0.4" transform="rotate(-10 9 13)" />
      <rect x="7" y="3" width="12" height="16" rx="2.5" fill="currentColor" stroke="currentColor" strokeWidth="1.75" />
      <circle cx="13" cy="11" r="2.2" fill="var(--paper, #fff)" />
    </svg>
  );
}

/** Vector SVG bomb icon for clean game UI. */
export function BombVectorIcon({ size = 16, className = "" }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={`inline-block shrink-0 ${className}`} aria-hidden="true">
      <circle cx="11" cy="13" r="8" fill="currentColor" stroke="currentColor" strokeWidth="1.5" />
      <path d="M16 8L19 5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <path d="M19 3L21 5" stroke="#f59e0b" strokeWidth="2" strokeLinecap="round" />
      <path d="M21 3L19 5" stroke="#ef4444" strokeWidth="2" strokeLinecap="round" />
      <circle cx="9" cy="11" r="1.5" fill="var(--paper, #fff)" opacity="0.6" />
    </svg>
  );
}
