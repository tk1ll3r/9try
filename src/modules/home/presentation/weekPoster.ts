import { drawGMark } from "../../../kernel/brand";
import { locale, t } from "../../../kernel/i18n";
import { canvasBlob, loadFonts, wrap } from "../../../kernel/shareCard";
import { headlineStat, otherStats, statValue, weekRange, type WeekRecap, type WeekStat } from "../domain/Week";

/**
 * "Tuần qua của tôi" as a picture for a Story, 1080×1920, in the app's sticker look: the chosen photo across the top,
 * a strip of rose tape across its foot with the G on it, the week's leading number under a marker stroke, up to three
 * more numbers, and the mark again at the bottom. Its colours are its own, the same in the light and the dark look.
 * It is drawn on the device; the photo never leaves it until the person shares the picture.
 */
export const poster = { width: 1080, height: 1920, photoBottom: 1080, pad: 80 } as const;

const plum = "#1d0f17";
const ink = "#2b1422";
const rose = "#d62872";
const blush = "#f8c6dc";
const paper = "#fff3f8";
const sticker = "#fff6f9";
const display = (size: number) => `800 ${size}px Nunito, 'Be Vietnam Pro', system-ui, sans-serif`;
const body = (size: number) => `600 ${size}px 'Be Vietnam Pro', system-ui, sans-serif`;
const tilt = (degrees: number) => (degrees * Math.PI) / 180;

export interface PosterContent {
  week: WeekRecap;
  /** The photo, decoded; null for the poster without one. */
  photo: ImageBitmap | null;
  caption: string;
  username: string | null;
}

/** The part of a picture that fills a box, cut from a little above its middle, where faces usually are: object-fit: cover. */
export function coverCrop(width: number, height: number, boxWidth: number, boxHeight: number): { x: number; y: number; width: number; height: number } {
  const scale = Math.max(boxWidth / width, boxHeight / height);
  const cropWidth = boxWidth / scale;
  const cropHeight = boxHeight / scale;
  return { x: (width - cropWidth) / 2, y: (height - cropHeight) * 0.4, width: cropWidth, height: cropHeight };
}

/** A number of the week as the picture writes it: the number, and its name in the person's language. */
export function statWords(stat: WeekStat, value: number): [number: string, label: string] {
  switch (stat) {
    case "moments": return [String(value), t("khoảnh khắc", value)];
    case "momentDays": return [`${value}/7`, t("ngày có ảnh")];
    case "practice": return [String(value), t("phút thiền & tập trung", value)];
    case "reactions": return [String(value), t("cảm xúc nhận được", value)];
    case "messages": return [String(value), t("tin nhắn đã gửi", value)];
    case "posts": return [String(value), t("bài viết đã đăng", value)];
  }
}

function setSpacing(g: CanvasRenderingContext2D, spacing: string) {
  if ("letterSpacing" in g) g.letterSpacing = spacing;
}

/** A dot grid, the zine paper the stickers sit on. */
function dots(g: CanvasRenderingContext2D, top: number, bottom: number) {
  g.fillStyle = "rgba(255, 243, 248, .075)";
  g.beginPath();
  for (let y = top + 18; y < bottom; y += 36) for (let x = 18; x < poster.width; x += 36) { g.moveTo(x + 3, y); g.arc(x, y, 3, 0, Math.PI * 2); }
  g.fill();
}

/** A white sticker with a dark rim and a coloured offset shadow, turned by `degrees`, its words in the middle. Returns its width. */
function pill(g: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, degrees: number, shade: string, maxWidth: number = poster.width): number {
  g.save();
  let fontSize = size;
  g.font = display(fontSize);
  while (g.measureText(text).width > maxWidth - fontSize && fontSize > 26) { fontSize -= 2; g.font = display(fontSize); }
  const height = fontSize * 1.9;
  const width = Math.min(g.measureText(text).width + fontSize * 1.3, maxWidth);
  g.translate(x + width / 2, y + height / 2);
  g.rotate(tilt(degrees));
  g.fillStyle = shade;
  g.beginPath();
  g.roundRect(-width / 2 + 8, -height / 2 + 8, width, height, height / 2);
  g.fill();
  g.fillStyle = sticker;
  g.strokeStyle = ink;
  g.lineWidth = 5;
  g.beginPath();
  g.roundRect(-width / 2, -height / 2, width, height, height / 2);
  g.fill();
  g.stroke();
  g.fillStyle = ink;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(text, 0, fontSize * 0.06, width - fontSize);
  g.restore();
  return width;
}

/** Diagonal zine stripes and a big G: the top of the picture when no photo was chosen. */
function noPhoto(g: CanvasRenderingContext2D) {
  const { width, photoBottom } = poster;
  g.fillStyle = ink;
  g.fillRect(0, 0, width, photoBottom);
  g.save();
  g.beginPath();
  g.rect(0, 0, width, photoBottom);
  g.clip();
  g.strokeStyle = "rgba(214, 40, 114, .5)";
  g.lineWidth = 44;
  for (let x = -photoBottom; x < width + photoBottom; x += 124) { g.beginPath(); g.moveTo(x, photoBottom); g.lineTo(x + photoBottom, 0); g.stroke(); }
  g.restore();
  const size = 360;
  g.save();
  g.translate(width / 2, photoBottom / 2 - 40);
  g.rotate(tilt(-6));
  g.fillStyle = plum;
  g.beginPath();
  g.roundRect(-size / 2 + 16, -size / 2 + 16, size, size, size / 4);
  g.fill();
  drawGMark(g, -size / 2, -size / 2, size);
  g.restore();
}

/** The photo's words, on a sticker over its lower left. */
function captionSticker(g: CanvasRenderingContext2D, caption: string) {
  g.save();
  g.font = display(42);
  const lines = wrap(text => g.measureText(text).width, `“${caption}”`, 700, 2);
  const width = Math.max(...lines.map(line => g.measureText(line).width)) + 64;
  const height = lines.length * 56 + 40;
  const left = 56;
  const top = poster.photoBottom - 150 - height;
  g.translate(left + width / 2, top + height / 2);
  g.rotate(tilt(2));
  g.fillStyle = "rgba(29, 15, 23, .55)";
  g.beginPath();
  g.roundRect(-width / 2 + 8, -height / 2 + 8, width, height, 26);
  g.fill();
  g.fillStyle = sticker;
  g.strokeStyle = ink;
  g.lineWidth = 5;
  g.beginPath();
  g.roundRect(-width / 2, -height / 2, width, height, 26);
  g.fill();
  g.stroke();
  g.fillStyle = ink;
  g.textBaseline = "middle";
  g.textAlign = "left";
  lines.forEach((line, index) => g.fillText(line, -width / 2 + 32, -height / 2 + 20 + 28 + index * 56));
  g.restore();
}

/** The strip of tape across the photo's foot, with the G and the picture's name. */
function tape(g: CanvasRenderingContext2D, label: string) {
  const { width, photoBottom } = poster;
  g.save();
  g.translate(width / 2, photoBottom);
  g.rotate(tilt(-4));
  const left = -width * 0.72;
  const span = width * 1.44;
  const top = -70;
  const height = 140;
  g.fillStyle = "rgba(8, 3, 6, .6)";
  g.fillRect(left, top + 16, span, height);
  g.fillStyle = rose;
  g.fillRect(left, top, span, height);
  g.save();
  g.beginPath();
  g.rect(left, top, span, height);
  g.clip();
  g.strokeStyle = "rgba(255, 255, 255, .12)";
  g.lineWidth = 14;
  for (let x = left; x < left + span + height; x += 44) { g.beginPath(); g.moveTo(x, top + height); g.lineTo(x + height, top); g.stroke(); }
  g.restore();
  g.fillStyle = ink;
  g.fillRect(left, top, span, 7);
  g.fillRect(left, top + height - 7, span, 7);
  drawGMark(g, -width / 2 + 70, -44, 88);
  g.fillStyle = paper;
  g.font = display(58);
  g.textAlign = "left";
  g.textBaseline = "middle";
  setSpacing(g, "5px");
  g.fillText(label, -width / 2 + 186, 4, width - 270);
  setSpacing(g, "0px");
  g.restore();
}

/** Draws the picture on `canvas`, `scale` times its size (a small one for the preview, 1 for the picture shared). */
export async function drawWeekPoster(canvas: HTMLCanvasElement, content: PosterContent, scale = 1): Promise<void> {
  const { width, height, photoBottom, pad } = poster;
  const { week, photo, caption, username } = content;
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const g = canvas.getContext("2d");
  if (!g) throw new Error("canvas unavailable");

  const lead = headlineStat(week);
  const others = otherStats(week, lead);
  const leadWords = lead ? statWords(lead, statValue(week, lead)).join(" ") : t("một tuần của tôi");
  const label = t("Tuần qua của tôi").toLocaleUpperCase(locale);
  const range = weekRange(week.from, week.to);
  const handle = username ? `@${username}` : "";
  await loadFonts([label, t("Bảy ngày,"), leadWords, caption, handle, range, ...others.flatMap(stat => statWords(stat, statValue(week, stat))), "Gnouht Together 9try.gnouht.space"].join(" "));

  g.setTransform(scale, 0, 0, scale, 0, 0);
  g.fillStyle = plum;
  g.fillRect(0, 0, width, height);
  dots(g, photoBottom, height);

  if (photo) {
    const crop = coverCrop(photo.width, photo.height, width, photoBottom);
    g.drawImage(photo, crop.x, crop.y, crop.width, crop.height, 0, 0, width, photoBottom);
    const fade = g.createLinearGradient(0, photoBottom - 260, 0, photoBottom + 20);
    fade.addColorStop(0, "rgba(29, 15, 23, 0)");
    fade.addColorStop(1, plum);
    g.fillStyle = fade;
    g.fillRect(0, photoBottom - 260, width, 280);
    if (caption.trim()) captionSticker(g, caption.trim());
  } else {
    noPhoto(g);
  }

  if (range) pill(g, range, 56, 64, 44, -3, rose);
  // The G stamped on the photo's corner; without a photo the big G already stands there.
  if (photo) {
    g.save();
    g.translate(width - 56 - 75, 64 + 75);
    g.rotate(tilt(6));
    g.fillStyle = plum;
    g.beginPath();
    g.roundRect(-75 + 10, -75 + 10, 150, 150, 38);
    g.fill();
    drawGMark(g, -75, -75, 150);
    g.restore();
  }

  tape(g, label);

  // "Bảy ngày," and the leading number over a marker stroke along its foot.
  g.textAlign = "left";
  g.textBaseline = "alphabetic";
  let y = photoBottom + 196;
  g.font = display(74);
  g.fillStyle = blush;
  g.fillText(t("Bảy ngày,"), pad, y);
  y += 126;
  let size = 128;
  g.font = display(size);
  while (g.measureText(leadWords).width > width - pad * 2 && size > 64) { size -= 4; g.font = display(size); }
  const leadWidth = Math.min(g.measureText(leadWords).width, width - pad * 2);
  g.save();
  g.translate(pad - 14, y - size * 0.24);
  g.rotate(tilt(-1.2));
  g.fillStyle = "rgba(214, 40, 114, .92)";
  g.beginPath();
  g.roundRect(0, 0, leadWidth + 28, size * 0.4, 12);
  g.fill();
  g.restore();
  g.fillStyle = paper;
  g.fillText(leadWords, pad, y, width - pad * 2);

  // Up to three more, a sticker dot and a dashed line each.
  y += 12;
  for (const stat of others) {
    y += 100;
    const [number, name] = statWords(stat, statValue(week, stat));
    g.fillStyle = rose;
    g.strokeStyle = ink;
    g.lineWidth = 5;
    g.beginPath();
    g.arc(pad + 16, y - 26, 15, 0, Math.PI * 2);
    g.fill();
    g.stroke();
    g.font = display(80);
    g.fillStyle = paper;
    g.fillText(number, pad + 52, y);
    const numberWidth = g.measureText(number).width;
    g.font = body(40);
    g.fillStyle = blush;
    g.fillText(name, pad + 52 + numberWidth + 22, y, width - pad * 2 - 52 - numberWidth - 22);
    g.save();
    g.setLineDash([14, 12]);
    g.strokeStyle = "rgba(255, 243, 248, .2)";
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(pad, y + 30);
    g.lineTo(width - pad, y + 30);
    g.stroke();
    g.restore();
  }

  // The mark, the name and the address; the person's @username on a sticker beside them.
  const foot = height - 132;
  drawGMark(g, pad, foot, 92);
  g.textAlign = "left";
  g.textBaseline = "alphabetic";
  g.font = display(48);
  g.fillStyle = paper;
  g.fillText("Gnouht Together", pad + 116, foot + 44);
  const nameEnd = pad + 116 + g.measureText("Gnouht Together").width;
  g.font = body(34);
  g.fillStyle = blush;
  g.fillText("9try.gnouht.space", pad + 116, foot + 86);
  if (handle) {
    const room = width - pad - nameEnd - 36;
    if (room > 160) {
      g.font = display(38);
      const wide = Math.min(g.measureText(handle).width + 38 * 1.3, room);
      pill(g, handle, width - pad - wide, foot + 8, 38, -3, rose, room);
    }
  }
}

/** The picture at full size, as a PNG to share. */
export async function weekPosterBlob(content: PosterContent): Promise<Blob> {
  const canvas = document.createElement("canvas");
  await drawWeekPoster(canvas, content, 1);
  return canvasBlob(canvas);
}
