import type { Metadata } from 'next';
import { Plus_Jakarta_Sans } from 'next/font/google';
import './globals.css';

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700', '800'],
  variable: '--font-plus-jakarta-sans',
});

export const metadata: Metadata = {
  title: 'ouestcebien',
  description: "L'annonce n'a pas d'adresse. On la retrouve — à partir du diagnostic énergétique.",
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
