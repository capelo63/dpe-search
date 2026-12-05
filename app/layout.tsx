import type { Metadata } from 'next';
import { Plus_Jakarta_Sans } from 'next/font/google';
import './globals.css';
import { COPY } from '@/lib/copy';
import { BRAND_NAME, BRAND_URL } from '@/lib/brand';

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700', '800'],
  variable: '--font-plus-jakarta-sans',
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
