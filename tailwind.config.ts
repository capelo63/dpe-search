import type { Config } from 'tailwindcss';

const config: Config = {
  darkMode: ['class'],
  content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['var(--font-plus-jakarta-sans)', 'system-ui', 'sans-serif'],
      },
      colors: {
        border: 'hsl(var(--border))',
        input: 'hsl(var(--input))',
        ring: 'hsl(var(--ring))',
        background: 'hsl(var(--background))',
        foreground: 'hsl(var(--foreground))',
        primary: {
          DEFAULT: 'hsl(var(--primary))',
          foreground: 'hsl(var(--primary-foreground))',
        },
        secondary: {
          DEFAULT: 'hsl(var(--secondary))',
          foreground: 'hsl(var(--secondary-foreground))',
        },
        destructive: {
          DEFAULT: 'hsl(var(--destructive))',
          foreground: 'hsl(var(--destructive-foreground))',
        },
        muted: {
          DEFAULT: 'hsl(var(--muted))',
          foreground: 'hsl(var(--muted-foreground))',
        },
        accent: {
          DEFAULT: 'hsl(var(--accent))',
          foreground: 'hsl(var(--accent-foreground))',
        },
        card: {
          DEFAULT: 'hsl(var(--card))',
          foreground: 'hsl(var(--card-foreground))',
        },
        // Tokens de marque explicites (brief refonte UI Ouestcebien) : utiles
        // là où le nommage shadcn générique (primary/accent/muted...) ne
        // suffit pas à exprimer une intention précise du design (ex. le
        // jaune de surlignage, distinct de tout bouton/accent).
        ink: '#14213D',
        'ink-secondary': '#3F4A63',
        highlight: '#FFE066',
      },
      borderRadius: {
        lg: 'var(--radius)',
        md: 'calc(var(--radius) - 2px)',
        sm: 'calc(var(--radius) - 4px)',
        card: '22px',
        field: '16px',
      },
      boxShadow: {
        // Seule ombre autorisée par le design system (brief) : réservée à la
        // carte de saisie de l'accueil, jamais utilisée ailleurs.
        hero: '0 12px 40px rgba(20,33,61,0.10)',
      },
    },
  },
  plugins: [],
};

export default config;
