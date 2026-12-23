import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { normaliserEmail } from '../lib/email-normalise';
import { DOMAINES_JETABLES, estDomaineJetable } from '../lib/domaines-jetables';
import { cleQuotaRecherches, empreinteEmail } from '../lib/quota-email';

// Quota par adresse normalisée. Adresses inventées uniquement.

test('normalisation : les alias d’une boîte Gmail donnent la même forme', () => {
  for (const a of ['exemple@gmail.com', 'exemple+tag@gmail.com', 'e.xe.mple@gmail.com', 'EXEMPLE@GOOGLEMAIL.COM', ' Exemple@Gmail.com '])
    expect(normaliserEmail(a), a).toBe('exemple@gmail.com');
});

test('normalisation : « +étiquette » partout, points conservés hors Gmail, domaines distincts, entrées invalides', () => {
  expect(normaliserEmail('exemple+x@exemple.fr')).toBe(normaliserEmail('exemple@exemple.fr'));
  expect(normaliserEmail('e.xemple@exemple.fr')).toBe('e.xemple@exemple.fr');
  expect(normaliserEmail('exemple@exemple.fr')).not.toBe(normaliserEmail('exemple@autre.fr'));
  for (const a of ['', 'exemple', '@exemple.fr', 'exemple@', 'a@b@exemple.fr', 'exemple@exemple', 'exemple@.fr', '+x@exemple.fr', '...@gmail.com', null, undefined, 42])
    expect(normaliserEmail(a), String(a)).toBeNull();
});

test('empreinte : déterministe, dépend du secret, sans l’adresse en clair', () => {
  const a = empreinteEmail('exemple@exemple.fr', 'secret-un');
  expect(a).toMatch(/^e:[0-9a-f]{64}$/);
  expect(empreinteEmail('Exemple+x@exemple.fr', 'secret-un')).toBe(a);
  expect(empreinteEmail('exemple@exemple.fr', 'secret-deux')).not.toBe(a);
  expect(a).not.toContain('exemple');
  expect(empreinteEmail('exemple@exemple.fr', undefined)).toBeNull();
});

test('clé de quota : repli sur l’identifiant si le secret est absent ou l’adresse invalide', async () => {
  // Sans compteur configuré dans ce processus, l'avertissement journalier ne part pas : le repli reste effectif.
  expect(await cleQuotaRecherches({ id: 'u-1', email: 'exemple@exemple.fr' }, {})).toBe('u-1');
  expect(await cleQuotaRecherches({ id: 'u-1', email: '' }, { QUOTA_EMAIL_PEPPER: 's' })).toBe('u-1');
  expect(await cleQuotaRecherches({ id: 'u-1', email: 'exemple@exemple.fr' }, { QUOTA_EMAIL_PEPPER: 's' })).toBe(empreinteEmail('exemple@exemple.fr', 's'));
});

test('domaines jetables refusés (sous-domaines compris) ; redirections légitimes et boîtes courantes acceptées', () => {
  expect(DOMAINES_JETABLES.size).toBeGreaterThan(300);
  for (const d of ['mailinator.com', 'yopmail.com', 'YOPMAIL.FR', 'guerrillamail.com', 'x.mailinator.com']) expect(estDomaineJetable(`a@${d}`), d).toBe(true);
  for (const d of ['duck.com', 'simplelogin.com', 'simplelogin.co', 'aleeas.com', 'slmail.me', 'privaterelay.appleid.com', 'icloud.com', 'proton.me', 'passmail.net', 'mozmail.com', 'anonaddy.me', 'gmail.com', 'orange.fr', 'free.fr', 'outlook.fr', 'exemple.fr'])
    expect(estDomaineJetable(`a@${d}`), d).toBe(false);
});

test('le secret n’est jamais exposé au navigateur', () => {
  expect(readFileSync('.env.example', 'utf8')).toContain('QUOTA_EMAIL_PEPPER=');
  expect(readFileSync('.env.example', 'utf8')).not.toContain('NEXT_PUBLIC_QUOTA');
});

test('connexion : le contrôle préalable affiche le message et n’envoie pas le lien ; une adresse durable passe', async ({ page }) => {
  let envois = 0;
  await page.route('**/auth/v1/otp**', (route) => {
    envois++;
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });
  await page.goto('/login');
  const bouton = page.getByRole('button', { name: 'Recevoir mon lien' });
  await page.locator('#email').fill('exemple@mailinator.com');
  await bouton.click();
  await expect(page.getByText('Les adresses e-mail temporaires ne sont pas acceptées.')).toBeVisible({ timeout: 30_000 });
  expect(envois).toBe(0);
  await page.locator('#email').fill('exemple@exemple.fr');
  await bouton.click();
  await expect(page.getByTestId('login-sent')).toBeVisible({ timeout: 30_000 });
  expect(envois).toBe(1);
});
