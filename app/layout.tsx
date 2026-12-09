import type { Metadata } from 'next';
import localFont from 'next/font/local';
import './globals.css';
import { COPY } from '@/lib/copy';
import { BRAND_NAME, BRAND_URL } from '@/lib/brand';
import { siteRobots } from '@/lib/seo';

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

// Titre « <page> — Where is le bien ? » (gabarit) ; l'accueil garde le titre complet (default).
// Indexation fermée par défaut (lib/seo.ts) : robots noindex hérité par toutes les pages ; les
// pages privées (parcours, résultats, connexion) ajoutent leur propre noindex en toute circonstance.
const OG_IMAGE = { url: '/og-image.png', width: 1200, height: 630, alt: `${BRAND_NAME} — ${COPY.home.answer}` };

export const metadata: Metadata = {
  metadataBase: new URL(BRAND_URL),
  title: { default: COPY.meta.title, template: `%s — ${BRAND_NAME}` },
  description: COPY.meta.description,
  robots: siteRobots(),
  icons: {
    icon: [
      { url: '/icon.svg', type: 'image/svg+xml' },
      { url: '/icons/icon-32.png', sizes: '32x32', type: 'image/png' },
      { url: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: [{ url: '/icons/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
  openGraph: {
    type: 'website',
    siteName: BRAND_NAME,
    title: COPY.meta.title,
    description: COPY.meta.description,
    locale: 'fr_FR',
    images: [OG_IMAGE],
  },
  twitter: { card: 'summary_large_image', title: COPY.meta.title, description: COPY.meta.description, images: [OG_IMAGE.url] },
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
