/** Lecture du contenu d'une QR-facture suisse (norme SIX, en-tête « SPC »). */
import type { Devise } from '../db';

export interface QrFacture {
  iban: string;
  creancier: string;
  montant: number | null;
  devise: Devise;
  reference?: string;
  message?: string;
}

export function lireQrFacture(contenu: string): QrFacture | null {
  const l = contenu.replace(/\r/g, '').split('\n');
  if (l[0]?.trim() !== 'SPC' || !l[1]?.startsWith('02')) return null;
  // 0 SPC · 1 version · 2 codage · 3 IBAN · 4-10 créancier · 11-17 créancier final
  // 18 montant · 19 devise · 20-26 débiteur · 27 type réf. · 28 référence · 29 message
  const montant = l[18]?.trim() ? Number(l[18].trim()) : null;
  const devise = l[19]?.trim() === 'EUR' ? 'EUR' : 'CHF';
  return {
    iban: (l[3] ?? '').trim(),
    creancier: (l[5] ?? '').trim(),
    montant: montant !== null && Number.isFinite(montant) ? montant : null,
    devise,
    reference: l[28]?.trim() || undefined,
    message: l[29]?.trim() || undefined,
  };
}
