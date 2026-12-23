import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { ImageResponse } from 'next/og';
import { BRAND_LOGO_PARTS } from '@/lib/brand';
import { COPY } from '@/lib/copy';
import { OG_IMAGE } from '@/lib/seo';

// Image de partage (Open Graph et Twitter) : nom, accroche et épingle de app/icon.svg. Aucune photo ni donnée.
export const alt = OG_IMAGE.alt;
export const size = { width: OG_IMAGE.width, height: OG_IMAGE.height };
export const contentType = 'image/png';

const police = (graisse: 700 | 800) => readFile(path.join(process.cwd(), `app/fonts/plus-jakarta-sans-latin-${graisse}-normal.woff`));

export default async function Image() {
  const [bold, extrabold] = await Promise.all([police(700), police(800)]);
  const [debut, surligne] = [COPY.home.answer.slice(0, COPY.home.answer.indexOf('quartier')), COPY.home.answer.slice(COPY.home.answer.indexOf('quartier'))];
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: '#F6F7FB', color: '#14213D', fontFamily: 'Jakarta', padding: '0 72px 0 96px', borderLeft: '18px solid #FFE066' }}>
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <div style={{ display: 'flex', fontSize: 84, fontWeight: 800, whiteSpace: 'pre' }}>
            <span>{BRAND_LOGO_PARTS.before.charAt(0).toUpperCase() + BRAND_LOGO_PARTS.before.slice(1)}</span>
            <span style={{ color: '#2B44FF' }}>{BRAND_LOGO_PARTS.accent}</span>
            <span>{BRAND_LOGO_PARTS.after}</span>
          </div>
          <div style={{ display: 'flex', marginTop: 36, fontSize: 48, fontWeight: 700, whiteSpace: 'pre' }}>
            <span>{debut}</span>
            <span style={{ background: 'linear-gradient(transparent 55%, #FFE066 55%)', padding: '0 10px' }}>{surligne}</span>
          </div>
        </div>
        <svg width="170" height="170" viewBox="0 0 64 64">
          <rect width="64" height="64" rx="14" fill="#14213D" />
          <path d="M32 9c-9.4 0-17 7.4-17 16.5C15 38 32 55 32 55s17-17 17-29.5C49 16.4 41.4 9 32 9z" fill="#FFE066" />
          <circle cx="32" cy="26" r="6.5" fill="#14213D" />
        </svg>
      </div>
    ),
    {
      ...size,
      fonts: [
        { name: 'Jakarta', data: bold, weight: 700, style: 'normal' },
        { name: 'Jakarta', data: extrabold, weight: 800, style: 'normal' },
      ],
    }
  );
}
