import { useState } from "react";
import { isSafeAvatarSrc } from "../avatar";

/**
 * A person in a circle: their picture, or the first letter of their name when they have none. The
 * size and the colors of the letter come from `className`. Only an inline picture or our own
 * same-origin R2 avatar path is drawn; an address on another server would tell that server who is looking.
 * Falls back cleanly to the initial letter if an image fails to load.
 */
export function Avatar({ name, src, className = "" }: { name: string; src?: string | null; className?: string }) {
  const [brokenSrc, setBrokenSrc] = useState<string | null>(null);
  return isSafeAvatarSrc(src) && brokenSrc !== src
    ? <img src={src} alt="" loading="lazy" decoding="async" onError={() => setBrokenSrc(src)} className={`rounded-full object-cover ${className}`} />
    : <span className={`grid place-items-center rounded-full ${className}`}>{name.slice(0, 1).toUpperCase()}</span>;
}
