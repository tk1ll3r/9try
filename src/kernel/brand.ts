/**
 * The G of Gnouht Together, as public/icon.svg draws it: a white G on a rounded square of rose, and a pale dot at its
 * top right. One description for every place that draws it: the pages (kernel/ui/GMark) and pictures made on a canvas.
 */
export const gMark = {
  size: 512,
  radius: 128,
  from: "#f472b6",
  to: "#be185d",
  glyph: "M124 273c0-76 52-135 133-135 42 0 79 15 104 40l-43 50c-17-16-37-24-60-24-38 0-65 28-65 69 0 43 25 72 70 72 15 0 29-3 39-9v-31h-52v-58h120v127c-28 23-69 38-112 38-83 0-134-55-134-139Z",
  glyphColor: "#fff7fb",
  dot: { x: 391, y: 119, r: 33, color: "#ffd4e7" },
} as const;

/** Draws the mark on a canvas with its top left at (x, y), `size` pixels wide. */
export function drawGMark(g: CanvasRenderingContext2D, x: number, y: number, size: number): void {
  const scale = size / gMark.size;
  g.save();
  g.translate(x, y);
  g.scale(scale, scale);
  const fill = g.createLinearGradient(0, 0, gMark.size, gMark.size);
  fill.addColorStop(0, gMark.from);
  fill.addColorStop(1, gMark.to);
  g.fillStyle = fill;
  g.beginPath();
  g.roundRect(0, 0, gMark.size, gMark.size, gMark.radius);
  g.fill();
  g.fillStyle = gMark.glyphColor;
  g.fill(new Path2D(gMark.glyph));
  g.fillStyle = gMark.dot.color;
  g.beginPath();
  g.arc(gMark.dot.x, gMark.dot.y, gMark.dot.r, 0, Math.PI * 2);
  g.fill();
  g.restore();
}
