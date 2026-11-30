import { drawGMark } from "./brand";

/**
 * A picture to post on a Story (Instagram, Facebook, Zalo): 1080×1920, drawn on a canvas in the app's colours,
 * then handed to the phone's share sheet, or saved where a browser cannot share files. Nothing leaves the
 * device until the person picks where it goes.
 */
export interface ShareCard {
  /** A short line above the title, such as "Tuần qua của tôi". */
  eyebrow: string;
  title: string;
  /** Up to four numbers, each with its name. */
  stats?: [label: string, value: string][];
  /** A sentence or two under the numbers, such as a wish. */
  quote?: string;
  /** The colour of the light behind the title. */
  hue?: string;
}

export const cardSize = { width: 1080, height: 1920 } as const;
const display = "800 {size}px Nunito, 'Be Vietnam Pro', system-ui, sans-serif";
const body = "600 {size}px 'Be Vietnam Pro', system-ui, sans-serif";
const font = (pattern: string, size: number) => pattern.replace("{size}", String(size));

/** The lines a text breaks into at `width`, at most `max` (the last one ends with "…" when cut). */
export function wrap(measure: (text: string) => number, text: string, width: number, max: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (measure(next) <= width || !line) { line = next; continue; }
    lines.push(line);
    line = word;
    if (lines.length === max) break;
  }
  if (line && lines.length < max) lines.push(line);
  if (lines.length === max && words.join(" ") !== lines.join(" ")) {
    let last = lines[max - 1]!;
    while (measure(`${last}…`) > width && last.includes(" ")) last = last.replace(/\s*\S*$/, "");
    lines[max - 1] = `${last}…`;
  }
  return lines;
}

/**
 * Loads the fonts a picture is drawn with, for the letters it holds: a font's Vietnamese letters come in a file of
 * their own, which the page may not have needed yet. A canvas draws with whatever is loaded when it draws.
 */
export async function loadFonts(text: string): Promise<void> {
  const fonts = document.fonts;
  if (!fonts) return;
  try {
    await Promise.all(["800 64px Nunito", "600 40px 'Be Vietnam Pro'", "700 40px 'Be Vietnam Pro'"].map(spec => fonts.load(spec, text)));
    await fonts.ready;
  } catch { /* the system font draws it then */ }
}

/** The canvas as a PNG. */
export function canvasBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("canvas unavailable")), "image/png"));
}

export async function drawShareCard(card: ShareCard): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = cardSize.width;
  canvas.height = cardSize.height;
  const g = canvas.getContext("2d");
  if (!g) throw new Error("canvas unavailable");
  await loadFonts([card.eyebrow, card.title, card.quote ?? "", ...(card.stats ?? []).flat()].join(" "));
  const { width, height } = cardSize;
  const pad = 96;

  const sky = g.createLinearGradient(0, 0, width, height);
  sky.addColorStop(0, "#2b1422");
  sky.addColorStop(1, "#150a0f");
  g.fillStyle = sky;
  g.fillRect(0, 0, width, height);
  const glow = g.createRadialGradient(width * 0.25, height * 0.22, 40, width * 0.25, height * 0.22, width * 0.9);
  glow.addColorStop(0, `${card.hue ?? "#d62872"}cc`);
  glow.addColorStop(1, "#d6287200");
  g.fillStyle = glow;
  g.fillRect(0, 0, width, height);

  g.fillStyle = "#fff3f8";
  g.textBaseline = "top";
  g.font = font(body, 44);
  g.fillStyle = "#f8c6dc";
  g.fillText(card.eyebrow.toUpperCase(), pad, 260);

  g.font = font(display, 104);
  g.fillStyle = "#fff3f8";
  const titleLines = wrap(text => g.measureText(text).width, card.title, width - pad * 2, 3);
  titleLines.forEach((line, index) => g.fillText(line, pad, 340 + index * 120));
  let y = 340 + titleLines.length * 120 + 80;

  const stats = (card.stats ?? []).slice(0, 4);
  const cell = (width - pad * 2 - 32) / 2;
  stats.forEach(([label, value], index) => {
    const x = pad + (index % 2) * (cell + 32);
    const top = y + Math.floor(index / 2) * 260;
    g.fillStyle = "rgba(255, 243, 248, .1)";
    g.beginPath();
    g.roundRect(x, top, cell, 228, 44);
    g.fill();
    g.fillStyle = "#fff3f8";
    g.font = font(display, 92);
    g.fillText(value, x + 44, top + 40, cell - 88);
    g.font = font(body, 38);
    g.fillStyle = "#f8c6dc";
    g.fillText(label, x + 44, top + 150, cell - 88);
  });
  y += Math.ceil(stats.length / 2) * 260 + (stats.length ? 60 : 0);

  if (card.quote) {
    g.font = font(display, 64);
    g.fillStyle = "#fff3f8";
    wrap(text => g.measureText(text).width, `“${card.quote}”`, width - pad * 2, 6).forEach((line, index) => g.fillText(line, pad, y + index * 84));
  }

  drawGMark(g, pad, height - 262, 104);
  g.font = font(display, 52);
  g.fillStyle = "#fff3f8";
  g.fillText("Gnouht Together", pad + 132, height - 254);
  g.font = font(body, 40);
  g.fillStyle = "#f8c6dc";
  g.fillText("9try.gnouht.space", pad + 132, height - 190);

  return await canvasBlob(canvas);
}

/** Draws the card and shares it; where files cannot be shared it is saved. "cancelled" when the person closed the sheet. */
export async function shareCard(card: ShareCard, name: string): Promise<"shared" | "saved" | "cancelled"> {
  return shareImage(await drawShareCard(card), name, card.title);
}

/** Hands a picture to the phone's share sheet; where files cannot be shared it is saved. "cancelled" when the person closed the sheet. */
export async function shareImage(blob: Blob, name: string, title: string): Promise<"shared" | "saved" | "cancelled"> {
  const file = new File([blob], `${name}.png`, { type: "image/png" });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title }); return "shared"; }
    catch (cause) { if ((cause as Error)?.name === "AbortError") return "cancelled"; }
  }
  const address = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement("a"), { href: address, download: file.name });
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(address), 10_000);
  return "saved";
}
