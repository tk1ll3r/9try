// Draws public/og.png, the picture Facebook, Zalo, Messenger and other chat apps show when someone shares the
// site's address (index.html names it in its Open Graph and Twitter tags, with a ?v= that must change with
// the picture so their caches take the new one). The look is the app's (design-system/9try/MASTER.md):
// Vibrant Block, Nunito and Be Vietnam Pro from @fontsource. Run it again when the words change:
//   node scripts/build-og.mjs
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "@playwright/test";

const root = new URL("..", import.meta.url).pathname;
const fonts = `file://${root}node_modules/@fontsource`;
const html = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><style>
@font-face{font-family:Nunito;font-weight:900;src:url(${fonts}/nunito/files/nunito-vietnamese-900-normal.woff2) format("woff2");unicode-range:U+0102-0103,U+0110-0111,U+0128-0129,U+0168-0169,U+01A0-01A1,U+01AF-01B0,U+0300-0301,U+0303-0304,U+0308-0309,U+0323,U+0329,U+1EA0-1EF9,U+20AB}
@font-face{font-family:Nunito;font-weight:900;src:url(${fonts}/nunito/files/nunito-latin-900-normal.woff2) format("woff2")}
@font-face{font-family:BVP;font-weight:500;src:url(${fonts}/be-vietnam-pro/files/be-vietnam-pro-vietnamese-500-normal.woff2) format("woff2");unicode-range:U+0102-0103,U+0110-0111,U+0128-0129,U+0168-0169,U+01A0-01A1,U+01AF-01B0,U+0300-0301,U+0303-0304,U+0308-0309,U+0323,U+0329,U+1EA0-1EF9,U+20AB}
@font-face{font-family:BVP;font-weight:500;src:url(${fonts}/be-vietnam-pro/files/be-vietnam-pro-latin-500-normal.woff2) format("woff2")}
@font-face{font-family:BVP;font-weight:700;src:url(${fonts}/be-vietnam-pro/files/be-vietnam-pro-vietnamese-700-normal.woff2) format("woff2");unicode-range:U+0102-0103,U+0110-0111,U+0128-0129,U+0168-0169,U+01A0-01A1,U+01AF-01B0,U+0300-0301,U+0303-0304,U+0308-0309,U+0323,U+0329,U+1EA0-1EF9,U+20AB}
@font-face{font-family:BVP;font-weight:700;src:url(${fonts}/be-vietnam-pro/files/be-vietnam-pro-latin-700-normal.woff2) format("woff2")}
*{box-sizing:border-box;margin:0}
body{width:1200px;height:630px;overflow:hidden;background:#FFF1F2;font-family:BVP,sans-serif;color:#1F1524;position:relative}
.left{position:absolute;left:72px;top:64px;width:640px}
.brand{display:flex;align-items:center;gap:16px;font-family:Nunito;font-weight:900;font-size:34px;color:#BE123C}
.brand svg{width:64px;height:64px;border:3px solid #1F1524;border-radius:18px;box-shadow:4px 4px 0 #1F1524}
h1{margin-top:40px;font-family:Nunito;font-weight:900;font-size:58px;line-height:1.08;letter-spacing:-.02em}
h1 em{font-style:normal;color:#E11D48}
p.sub{margin-top:26px;font-size:26px;line-height:1.45;color:#4B5563;font-weight:500}
.url{position:absolute;left:72px;bottom:56px;display:inline-flex;align-items:center;gap:10px;padding:10px 20px;border:3px solid #1F1524;border-radius:999px;background:#fff;font-weight:700;font-size:22px;box-shadow:4px 4px 0 #1F1524}
.stack{position:absolute;right:56px;top:60px;width:440px;display:flex;flex-direction:column;gap:22px}
.card{display:flex;align-items:center;gap:18px;padding:18px 20px;border:3px solid #1F1524;border-radius:22px;background:#fff;box-shadow:6px 6px 0 var(--s)}
.ico{display:grid;place-items:center;flex-shrink:0;width:64px;height:64px;border:3px solid #1F1524;border-radius:16px;background:var(--s);color:#fff}
.ico svg{width:32px;height:32px;fill:none;stroke:currentColor;stroke-width:2.4;stroke-linecap:round;stroke-linejoin:round}
.card b{display:block;font-family:Nunito;font-weight:900;font-size:27px;line-height:1.15}
.card span{display:block;margin-top:3px;font-size:19px;color:#4B5563;font-weight:500}
.c1{--s:#E11D48;margin-left:30px}.c2{--s:#2563EB}.c3{--s:#B45309;margin-left:30px}.c4{--s:#15803D}
</style></head><body>
<div class="left">
 <div class="brand"><svg viewBox="0 0 512 512"><defs><linearGradient id="b" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f472b6"/><stop offset="1" stop-color="#be185d"/></linearGradient></defs><rect width="512" height="512" fill="url(#b)"/><path d="M124 273c0-76 52-135 133-135 42 0 79 15 104 40l-43 50c-17-16-37-24-60-24-38 0-65 28-65 69 0 43 25 72 70 72 15 0 29-3 39-9v-31h-52v-58h120v127c-28 23-69 38-112 38-83 0-134-55-134-139Z" fill="#fff7fb"/><circle cx="391" cy="119" r="33" fill="#ffd4e7"/></svg>Gnouht Together</div>
 <h1>Bạn bè đang làm gì?<br><em>Hẹn nhau</em> vài chạm.</h1>
 <p class="sub">Cho nhóm bạn thân. Riêng tư cho tới<br>khi bạn chọn chia sẻ.</p>
</div>
<div class="url"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#1F1524" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M2 12h20"/><path d="M12 2a15 15 0 0 1 4 10 15 15 0 0 1-4 10 15 15 0 0 1-4-10 15 15 0 0 1 4-10z"/></svg>9try.gnouht.space</div>
<div class="stack">
 <div class="card c1"><div class="ico"><svg viewBox="0 0 24 24"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/></svg></div><div><b>Khoảnh khắc</b><span>Một chạm là đăng cho nhóm</span></div></div>
 <div class="card c2"><div class="ico"><svg viewBox="0 0 24 24"><path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/></svg></div><div><b>Bảng tin &amp; Kênh chung</b><span>Nhạc, bình luận, chào người mới</span></div></div>
 <div class="card c3"><div class="ico"><svg viewBox="0 0 24 24"><path d="M6 12h4M8 10v4"/><path d="M15 13h.01M18 11h.01"/><rect x="2" y="6" width="20" height="12" rx="2"/></svg></div><div><b>Board game</b><span>Vài ván bài cùng nhóm bạn</span></div></div>
 <div class="card c4"><div class="ico"><svg viewBox="0 0 24 24"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg></div><div><b>Mode &amp; Thiền</b><span>Cây Điều Ước, tập trung cùng bạn</span></div></div>
</div></body></html>
`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
// From a file, so the page may load the fonts from node_modules (about:blank may not).
const dir = mkdtempSync(join(tmpdir(), "og-"));
writeFileSync(join(dir, "og.html"), html);
await page.goto(`file://${join(dir, "og.html")}`);
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: `${root}public/og.png` });
await browser.close();
rmSync(dir, { recursive: true, force: true });
console.log("public/og.png written");
