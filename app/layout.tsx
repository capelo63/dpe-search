import type { Metadata } from 'next';
import localFont from 'next/font/local';
import './globals.css';
import { COPY } from '@/lib/copy';
import { BRAND_NAME, BRAND_URL } from '@/lib/brand';

// Plus Jakarta Sans (sous-ensemble latin, licence OFL : app/fonts/LICENSE-OFL.txt),
// servie depuis le site : plus d'appel à Google Fonts au build ni à l'exécution.
// Fichiers issus de @fontsource/plus-jakarta-sans 5.3.0 (copiés, pas une dépendance).
const plusJakartaSans = localFont({
  src: [
    { path: './fonts/plus-jakarta-sans-latin-400-normal.woff2', weight: '400', style: 'normal' },
    { path: './fonts/plus-jakarta-sans-latin-500-normal.woff2', weight: '500', style: 'normal' },
    { path: './fonts/plus-jakarta-sans-latin-600-normal.woff2', weight: '600', style: 'normal' },
    { path: './fonts/plus-jakarta-sans-latin-700-normal.woff2', weight: '700', style: 'normal' },
    { path: './fonts/plus-jakarta-sans-latin-800-normal.woff2', weight: '800', style: 'normal' },
  ],
  variable: '--font-plus-jakarta-sans',
  display: 'swap',
});

export const metadata: Metadata = {
  metadataBase: new URL(BRAND_URL),
  title: COPY.meta.title,
  description: COPY.meta.description,
  // Pas d'image Open Graph à ce stade ; pas d'url/canonical ici (hérités par
  // toutes les pages, ils pointeraient tous vers l'accueil).
  openGraph: {
    type: 'website',
    siteName: BRAND_NAME,
    title: COPY.meta.title,
    description: COPY.meta.description,
    locale: 'fr_FR',
  },
};

// Header global délégué à app/(app)/layout.tsx : /recherche (hors du groupe
// (app)) a son propre en-tête immersif (retour/logo centré/progression,
// brief refonte UI) et ne doit pas en cumuler un second.
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="fr" className={plusJakartaSans.variable}>
      <body className="font-sans">{children}</body>
    </html>
  );
}
