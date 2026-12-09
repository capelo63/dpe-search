// Génère les icônes (SVG + PNG 32/180/512) et l'image de partage Open Graph (1200x630)
// à partir de l'identité du site (encre #14213D, accent #2B44FF, surlignage #FFE066,
// police Plus Jakarta Sans 800 embarquée). Usage : node scripts/generate-brand-assets.mjs
// Sorties versionnées : app/icon.svg, public/icons/*.png, public/og-image.png.
import { chromium } from '@playwright/test';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const INK = '#14213D';
const ACCENT = '#2B44FF';
const YELLOW = '#FFE066';
const BG = '#F6F7FB';

// Repère de carte (épingle) jaune sur fond encre : aucune dépendance à une police.
const pin = (rounded) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">
  <rect width="64" height="64" ${rounded ? 'rx="14"' : ''} fill="${INK}"/>
  <path d="M32 9c-9.4 0-17 7.4-17 16.5C15 38 32 55 32 55s17-17 17-29.5C49 16.4 41.4 9 32 9z" fill="${YELLOW}"/>
  <circle cx="32" cy="26" r="6.5" fill="${INK}"/>
</svg>`;

mkdirSync(join(root, 'public/icons'), { recursive: true });
writeFileSync(join(root, 'app/icon.svg'), pin(true) + '\n');

const font = readFileSync(join(root, 'app/fonts/plus-jakarta-sans-latin-800-normal.woff2')).toString('base64');
const fontFace = `@font-face{font-family:'PJS';font-weight:800;src:url(data:font/woff2;base64,${font}) format('woff2')}`;

const ogHtml = `<!doctype html><meta charset="utf-8"><style>${fontFace}
html,body{margin:0}
body{width:1200px;height:630px;background:${BG};font-family:'PJS',sans-serif;font-weight:800;color:${INK};position:relative;overflow:hidden}
.bar{position:absolute;left:0;top:0;width:18px;height:630px;background:${YELLOW}}
.wrap{position:absolute;left:96px;top:0;height:630px;display:flex;flex-direction:column;justify-content:center}
.logo{font-size:88px;line-height:1.1;white-space:nowrap}
.logo .a{color:${ACCENT}}
.slogan{margin-top:40px;font-size:50px;line-height:1.3}
.hl{background-image:linear-gradient(transparent 58%,${YELLOW} 58%);padding:0 8px}
.pin{position:absolute;right:72px;top:230px}
</style><div class="bar"></div>
<div class="wrap"><div class="logo">Where is <span class="a">le bien</span> ?</div>
<div class="slogan">Le bien is in the <span class="hl">quartier&nbsp;!</span></div></div>
<div class="pin">${pin(true).replace('width="64" height="64"', 'width="170" height="170"')}</div>`;

const browser = await chromium.launch();
async function shot(html, w, h, file) {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  await page.setContent(html);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(root, file) });
  await page.close();
}
const iconHtml = (svg, size) => `<body style="margin:0">${svg.replace('width="64" height="64"', `width="${size}" height="${size}"`)}</body>`;
await shot(iconHtml(pin(true), 32), 32, 32, 'public/icons/icon-32.png');
await shot(iconHtml(pin(false), 180), 180, 180, 'public/icons/apple-touch-icon.png');
await shot(iconHtml(pin(true), 512), 512, 512, 'public/icons/icon-512.png');
await shot(ogHtml, 1200, 630, 'public/og-image.png');
await browser.close();
console.log('ok');
