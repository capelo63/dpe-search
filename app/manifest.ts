import type { MetadataRoute } from 'next';
import { BRAND_NAME, BRAND_SUBTITLE } from '@/lib/brand';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: BRAND_NAME,
    short_name: BRAND_NAME,
    description: BRAND_SUBTITLE,
    lang: 'fr',
    start_url: '/',
    display: 'browser',
    background_color: '#F6F7FB',
    theme_color: '#14213D',
    icons: [
      { src: '/icons/icon-32.png', sizes: '32x32', type: 'image/png' },
      { src: '/icons/apple-touch-icon.png', sizes: '180x180', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
  };
}
