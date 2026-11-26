/** Montants, TVA et dates au format suisse. */

export const TAUX_TVA_SUISSE = [8.1, 2.6, 3.8, 0];

export function arrondi2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/** 1234.5 → "1'234.50" */
export function formatMontant(n: number): string {
  const neg = n < 0;
  const [ent, dec] = Math.abs(arrondi2(n)).toFixed(2).split('.');
  const groupes = ent.replace(/\B(?=(\d{3})+(?!\d))/g, "'");
  return `${neg ? '-' : ''}${groupes}.${dec}`;
}

export function formatCHF(n: number): string {
  return `CHF ${formatMontant(n)}`;
}

/** TVA contenue dans un montant TTC. */
export function tvaIncluse(ttc: number, taux: number): number {
  if (!taux) return 0;
  return arrondi2((ttc * taux) / (100 + taux));
}

/**
 * Lit un montant écrit sous diverses formes :
 * "1'234.50", "1’234.50", "1.234,50", "1,234.50", "1 234,50", "12.-", "12.–", "42,5".
 * Renvoie null si illisible.
 */
export function parseMontant(brut: string): number | null {
  let s = brut.trim().replace(/[  ]/g, ' ');
  s = s.replace(/^[^\d-]+/, '').replace(/[^\d.,'’\s–-]+$/, '');
  if (!s) return null;
  // Notation suisse "12.-" / "12.–"
  const tiret = s.match(/^(\d[\d'’\s]*)[.,]\s?[-–]+$/);
  if (tiret) return Number(tiret[1].replace(/[^\d]/g, ''));
  s = s.replace(/[-–]+$/, '').replace(/['’\s]/g, '');
  const derPoint = s.lastIndexOf('.');
  const derVirgule = s.lastIndexOf(',');
  const sep = Math.max(derPoint, derVirgule);
  let n: number;
  if (sep === -1) {
    n = Number(s);
  } else {
    const decimales = s.length - sep - 1;
    const entier = s.slice(0, sep).replace(/[.,]/g, '');
    if (decimales === 3) {
      // "1.234" ou "1,234" = séparateur de milliers
      n = Number(entier + s.slice(sep + 1));
    } else {
      n = Number(`${entier}.${s.slice(sep + 1)}`);
    }
  }
  return Number.isFinite(n) ? n : null;
}

/** "2026-03-14" → "14.03.2026" */
export function formatDate(iso: string): string {
  const m = iso?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : iso || '';
}

export function aujourdhui(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
