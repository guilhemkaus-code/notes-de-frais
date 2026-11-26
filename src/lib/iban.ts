/** Validation et mise en forme des IBAN (contrôle ISO 13616 mod-97). */

const LONGUEURS: Record<string, number> = {
  CH: 21, LI: 21, FR: 27, DE: 22, IT: 27, AT: 20, BE: 16, NL: 18, ES: 24, PT: 25, LU: 20, GB: 22, MC: 27,
};

export function normaliserIban(iban: string): string {
  return iban.replace(/[^0-9A-Za-z]/g, '').toUpperCase();
}

export function formatIban(iban: string): string {
  return normaliserIban(iban).replace(/(.{4})/g, '$1 ').trim();
}

export function validerIban(iban: string): { ok: boolean; message?: string } {
  const s = normaliserIban(iban);
  if (!s) return { ok: false, message: 'IBAN vide' };
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(s)) return { ok: false, message: 'Format invalide' };
  const pays = s.slice(0, 2);
  const attendu = LONGUEURS[pays];
  if (attendu && s.length !== attendu) {
    return { ok: false, message: `Un IBAN ${pays} compte ${attendu} caractères (ici ${s.length})` };
  }
  if (s.length < 15 || s.length > 34) return { ok: false, message: 'Longueur invalide' };
  const reordonne = s.slice(4) + s.slice(0, 4);
  let reste = 0;
  for (const c of reordonne) {
    const v = c >= 'A' ? String(c.charCodeAt(0) - 55) : c;
    for (const chiffre of v) reste = (reste * 10 + Number(chiffre)) % 97;
  }
  return reste === 1 ? { ok: true } : { ok: false, message: 'Clé de contrôle incorrecte (faute de frappe ?)' };
}
