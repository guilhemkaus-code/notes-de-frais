/**
 * Extraction par règles des informations d'une facture / d'un ticket
 * à partir du texte (PDF ou OCR), en français, allemand et anglais.
 */
import type { ChampIncertain, Devise, Langue } from '../db';
import { normaliserIban, validerIban } from './iban';
import { arrondi2, parseMontant } from './money';
import { ENSEIGNES } from './suppliers';
import { contientMot, normaliser } from './text';

export interface Extraction {
  fournisseur: string;
  date: string; // AAAA-MM-JJ ou ''
  montant: number | null; // dans la devise du document
  devise: Devise;
  tauxTVA?: number;
  montantTVA?: number; // dans la devise du document
  langue: Langue;
  categorieSuggeree?: string; // nom de catégorie liée à l'enseigne connue
  /** Numéros qui identifient le fournisseur (TVA, IBAN, SIRET…), ex. "TVA:CHE-123.456.789". */
  identifiants: string[];
  incertains: ChampIncertain[];
}

// ---------------------------------------------------------------- montants

const RE_MONTANT =
  /(?<![\d.,'’])(\d{1,3}(?:['’]\d{3})+[.,](?:\d{2}|[-–]{1,2})|\d{1,3}(?:[.,]\d{3})+[.,]\d{2}|\d{1,3}(?:[  ]\d{3})+,\d{2}|\d+[.,](?:\d{2}|[-–]{1,2}))(?!\d)/g;

export function montantsDansLigne(ligne: string): number[] {
  const res: number[] = [];
  for (const m of ligne.matchAll(RE_MONTANT)) {
    // ignorer ce qui ressemble à une date (14.03.2026) ou un pourcentage
    const apres = ligne.slice((m.index ?? 0) + m[0].length);
    if (/^[.\/-]\d{2,4}/.test(apres) || /^\s?%/.test(apres)) continue;
    const n = parseMontant(m[0]);
    if (n !== null && n > 0 && n < 1_000_000) res.push(n);
  }
  return res;
}

const TOTAL_FORT = [
  'net a payer', 'a payer', 'total ttc', 'montant du', 'total a payer', 'montant total',
  'zu zahlen', 'gesamtbetrag', 'rechnungsbetrag', 'endbetrag', 'totalbetrag', 'total chf', 'total eur',
  'amount due', 'grand total', 'total due', 'balance due', 'amount payable', 'total amount', 'total to pay',
];
const TOTAL_FAIBLE = ['total', 'montant', 'somme', 'summe', 'gesamt', 'betrag', 'amount', 'paid', 'bezahlt', 'paye'];
const TOTAL_EXCLU = [
  'sous-total', 'sous total', 'subtotal', 'sub-total', 'zwischensumme', 'total ht', 'hors taxe', 'hors tva',
  'excl', 'exkl', 'netto', 'rendu', 'rendre', 'change', 'ruckgeld', 'wechselgeld', 'tva', 'mwst', 'vat',
  'pourboire', 'trinkgeld', 'tip', 'points', 'punkte', 'cumulus', 'supercard', 'rabais', 'rabatt', 'discount',
];

function scoreTotal(ligneNorm: string): number {
  const tvaIncluse = /(incl|inkl|ttc|including|included|compris|enthalten)/.test(ligneNorm);
  const exclus = TOTAL_EXCLU.filter((k) => !(tvaIncluse && ['tva', 'mwst', 'vat'].includes(k)));
  if (exclus.some((k) => contientMot(ligneNorm, k))) return 0;
  if (TOTAL_FORT.some((k) => ligneNorm.includes(k))) return 3;
  if (TOTAL_FAIBLE.some((k) => contientMot(ligneNorm, k))) return 2;
  return 0;
}

function trouverTotal(lignes: string[], norm: string[]): { montant: number | null; ligne: number; sur: boolean } {
  let meilleur = { montant: null as number | null, score: 0, ligne: -1 };
  for (let i = 0; i < lignes.length; i++) {
    const s = scoreTotal(norm[i]);
    if (!s) continue;
    let montants = montantsDansLigne(lignes[i]);
    // libellé et montant parfois sur deux lignes (colonnes)
    if (!montants.length && i + 1 < lignes.length) montants = montantsDansLigne(lignes[i + 1]);
    if (!montants.length) continue;
    const m = montants[montants.length - 1];
    if (s > meilleur.score || (s === meilleur.score && m > (meilleur.montant ?? 0))) {
      meilleur = { montant: m, score: s, ligne: i };
    }
  }
  if (meilleur.montant !== null) return { montant: meilleur.montant, ligne: meilleur.ligne, sur: meilleur.score >= 2 };

  // Repli : plus grand montant du document (hors lignes de TVA / pourcentages)
  let max: number | null = null;
  let ligneMax = -1;
  lignes.forEach((l, i) => {
    if (/%/.test(l) || /tva|mwst|vat/.test(norm[i])) return;
    for (const m of montantsDansLigne(l)) if (max === null || m > max) { max = m; ligneMax = i; }
  });
  return { montant: max, ligne: ligneMax, sur: false };
}

// ---------------------------------------------------------------- dates

function moisDepuisMot(mot: string): number | null {
  const m = normaliser(mot).replace(/\./g, '');
  if (m.startsWith('juil')) return 7;
  if (m.startsWith('juin')) return 6;
  const p = m.slice(0, 3);
  const table: Record<string, number> = {
    jan: 1, fev: 2, feb: 2, mar: 3, maer: 3, avr: 4, apr: 4, mai: 5, may: 5, jun: 6, jul: 7,
    aou: 8, aug: 8, sep: 9, oct: 10, okt: 10, nov: 11, dec: 12, dez: 12,
  };
  if (m.startsWith('maer')) return 3;
  return table[p] ?? null;
}

function dateValide(j: number, m: number, a: number, maintenant: Date): string | null {
  if (a < 100) a += 2000;
  if (m < 1 || m > 12 || j < 1 || j > 31) return null;
  const d = new Date(Date.UTC(a, m - 1, j));
  if (d.getUTCMonth() !== m - 1) return null;
  if (a < 2000) return null;
  const limite = new Date(maintenant.getTime() + 31 * 24 * 3600 * 1000);
  if (d.getTime() > limite.getTime()) return null;
  return `${a}-${String(m).padStart(2, '0')}-${String(j).padStart(2, '0')}`;
}

const MOT_DATE = /\b(date|datum|le|du|vom|am|dated|issued|ausgestellt|emise?|emis)\b/;
const MOT_ECHEANCE = /(echeance|zahlbar bis|fallig|faellig|due date|payable by|payable avant|valable|gultig|gueltig|expir|livraison|lieferdatum|delivery|naissance)/;

function trouverDate(lignes: string[], norm: string[], maintenant: Date): { date: string; sur: boolean } {
  type Cand = { date: string; score: number; pos: number };
  const cands: Cand[] = [];
  lignes.forEach((l, i) => {
    const n = norm[i];
    const bonus = (MOT_DATE.test(n) ? 2 : 0) - (MOT_ECHEANCE.test(n) ? 3 : 0);
    const ajouter = (d: string | null) => d && cands.push({ date: d, score: bonus, pos: i });
    for (const m of l.matchAll(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/g)) ajouter(dateValide(+m[3], +m[2], +m[1], maintenant));
    for (const m of l.matchAll(/\b(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{4}|\d{2})(?![\d.,])/g)) ajouter(dateValide(+m[1], +m[2], +m[3], maintenant));
    for (const m of n.matchAll(/\b(\d{1,2})(?:er)?\.?\s+([a-z]{3,10})\.?,?\s+(\d{4})\b/g)) {
      const mois = moisDepuisMot(m[2]);
      if (mois) ajouter(dateValide(+m[1], mois, +m[3], maintenant));
    }
    for (const m of n.matchAll(/\b([a-z]{3,10})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/g)) {
      const mois = moisDepuisMot(m[1]);
      if (mois) ajouter(dateValide(+m[2], mois, +m[3], maintenant));
    }
  });
  if (!cands.length) return { date: '', sur: false };
  cands.sort((a, b) => b.score - a.score || a.pos - b.pos);
  const dates = new Set(cands.map((c) => c.date));
  return { date: cands[0].date, sur: dates.size === 1 || cands[0].score > 0 };
}

// ---------------------------------------------------------------- devise

// Codes ISO et symboles : indices forts. Les codes sont repérés même collés à un
// chiffre ("12.50EUR", "EUR12.50"), fréquent en sortie d'OCR où \b échoue.
const RE_DEVISES_FORT: Record<Devise, RegExp> = {
  CHF: /(?<![a-z])chf(?![a-z])|(?<![a-z])sfr\.?(?![a-z])/gi,
  EUR: /€|(?<![a-z])eur(?![a-z])|(?<![a-z])euros?(?![a-z])/gi,
  GBP: /£|(?<![a-z])gbp(?![a-z])/gi,
  USD: /US\$|(?<![a-z])usd(?![a-z])|\$\s?\d/gi,
};
// "Fr. 12.50" : indice faible (confusion possible avec "Fr." = Freitag, etc.)
const RE_CHF_FAIBLE = /\bFrs?\.?\s?\d/;

const ORDRE_DEVISES: Devise[] = ['CHF', 'EUR', 'GBP', 'USD'];

function compterDevises(texte: string): [Devise, number] {
  const comptes = ORDRE_DEVISES.map((d) => [d, (texte.match(RE_DEVISES_FORT[d]) ?? []).length] as [Devise, number]);
  return comptes.reduce((a, b) => (b[1] > a[1] ? b : a));
}

function trouverDevise(lignes: string[], ligneTotal: number): { devise: Devise; sur: boolean } {
  // 1. ligne du total (et la suivante, quand le montant est dans une autre colonne)
  if (ligneTotal >= 0) {
    const [d, n] = compterDevises(lignes.slice(ligneTotal, ligneTotal + 2).join('\n'));
    if (n > 0) return { devise: d, sur: true };
  }
  // 2. tout le document, indices forts
  const texte = lignes.join('\n');
  const [d, n] = compterDevises(texte);
  if (n > 0) return { devise: d, sur: true };
  // 3. "Fr." seul → CHF probable
  if (RE_CHF_FAIBLE.test(texte)) return { devise: 'CHF', sur: true };
  return { devise: 'CHF', sur: false };
}

// ---------------------------------------------------------------- TVA

const RE_LIGNE_TVA = /(tva|t\.v\.a|mwst|mw\.st|mehrwertsteuer|\bust\b|umsatzsteuer|\bvat\b|\biva\b)/;

function trouverTVA(
  lignes: string[],
  norm: string[],
  total: number | null,
): { taux?: number; montant?: number; sur: boolean } {
  let taux: number | undefined;
  let montant = 0;
  let trouveMontant = false;
  const tauxVus = new Set<number>();
  lignes.forEach((l, i) => {
    if (!RE_LIGNE_TVA.test(norm[i])) return;
    const pct = l.match(/(\d{1,2}(?:[.,]\d{1,2})?)\s?%/);
    const t = pct ? Number(pct[1].replace(',', '.')) : undefined;
    if (t !== undefined && t > 0 && t < 30) {
      tauxVus.add(t);
      if (taux === undefined) taux = t;
    }
    const montants = montantsDansLigne(l.replace(/(\d{1,2}(?:[.,]\d{1,2})?)\s?%/g, ' ')).filter(
      (m) => total === null || m < total,
    );
    if (montants.length && t !== undefined) {
      // "MWST 8.1% 23.40 1.75" → base et TVA : la TVA est le plus petit
      montant += Math.min(...montants);
      trouveMontant = true;
    }
  });
  if (taux === undefined) return { sur: false };
  if (!trouveMontant && total !== null) {
    montant = (total * taux) / (100 + taux);
  }
  return { taux, montant: arrondi2(montant), sur: tauxVus.size === 1 && trouveMontant };
}

// ---------------------------------------------------------------- fournisseur

const MOTS_PAS_FOURNISSEUR =
  /\b(facture|rechnung|invoice|quittung|quittance|ticket|receipt|beleg|recu|kassenbon|date|datum|tel|fax|page|seite|client|kunde|customer|merci|danke|thank|bienvenue|willkommen|welcome|total|summe|adresse|address|anschrift|iban|bic|swift|contact|kontakt|numero|nummer|tva|vat|mwst|ust|uid|siret|siren|rcs|e-?mail|telephone|telefon|phone)\b|@|www\.|https?:|n°|\bnr\.|\bno\./;

/** Vrai si un nom de fournisseur ressemble à une ligne d'en-tête (adresse, TVA, IBAN, contact…). */
export function fournisseurDouteux(nom: string): boolean {
  return !nom.trim() || MOTS_PAS_FOURNISSEUR.test(normaliser(nom));
}

function trouverEnseigne(norm: string): { nom: string; categorie?: string } | null {
  let meilleur: { nom: string; categorie?: string; pos: number } | null = null;
  for (const e of ENSEIGNES) {
    for (const motif of e.motifs) {
      const esc = motif.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const m = new RegExp(`(^|[^a-z0-9])${esc}($|[^a-z0-9])`).exec(norm);
      if (m && (!meilleur || m.index < meilleur.pos)) meilleur = { nom: e.nom, categorie: e.categorie, pos: m.index };
    }
  }
  return meilleur;
}

/** Forme juridique dans un nom : « … SA », « … Sàrl », « … GmbH »… → c'est bien un nom d'entreprise. */
const FORME_JURIDIQUE = /\b(sa|sarl|s\.a\.r\.l|sas|sasu|eurl|snc|gmbh|ag|kg|ohg|ltd|llc|inc|plc|bv|srl|spa|cie|co)\b\.?$/;

function premiereLigneFournisseur(lignes: string[], norm: string[]): { nom: string; forme: boolean } {
  for (let i = 0; i < Math.min(lignes.length, 8); i++) {
    const l = lignes[i].trim();
    const lettres = (l.match(/\p{L}/gu) ?? []).length;
    if (l.length < 3 || l.length > 45 || lettres < 3 || lettres / l.length < 0.5) continue;
    if (MOTS_PAS_FOURNISSEUR.test(norm[i])) continue;
    if (/^\d{4}\s/.test(l)) continue; // NPA + localité
    const nom = l.replace(/\s{2,}/g, ' ').replace(/[|_*]+/g, '').trim();
    return { nom, forme: FORME_JURIDIQUE.test(normaliser(nom).replace(/[.,]+$/, '')) };
  }
  return { nom: '', forme: false };
}

// ---------------------------------------------------------------- identifiants du fournisseur

/** Somme de Luhn (SIREN / SIRET). */
function luhn(chiffres: string): boolean {
  let s = 0;
  for (let i = 0; i < chiffres.length; i++) {
    let d = Number(chiffres[chiffres.length - 1 - i]);
    if (i % 2) d = d * 2 > 9 ? d * 2 - 9 : d * 2;
    s += d;
  }
  return s % 10 === 0;
}

/**
 * Numéros qui identifient un fournisseur de façon stable : n° de TVA / IDE (CHE, FR, DE, IT, AT…),
 * IBAN (clé de contrôle vérifiée), SIRET / SIREN (clé de Luhn).
 */
export function trouverIdentifiants(texte: string): string[] {
  const t = texte.replace(/[\u00a0]/g, ' ');
  const res = new Set<string>();
  // Suisse : IDE / UID CHE-123.456.789 (souvent suivi de TVA / MWST / IVA)
  for (const m of t.matchAll(/\bCHE[-\s.]?(\d{3})[.\s]?(\d{3})[.\s]?(\d{3})\b/gi)) res.add(`TVA:CHE-${m[1]}.${m[2]}.${m[3]}`);
  // TVA intracommunautaire
  const tva: [RegExp, string][] = [
    [/\bFR\s?([0-9A-Z]{2})\s?(\d{3})\s?(\d{3})\s?(\d{3})\b/g, 'FR'],
    [/\bDE\s?(\d{3})\s?(\d{3})\s?(\d{3})\b/g, 'DE'],
    [/\bATU\s?(\d{8})\b/g, 'ATU'],
    [/\bIT\s?(\d{11})\b/g, 'IT'],
    [/\bBE\s?(0?\d{3})[.\s]?(\d{3})[.\s]?(\d{3})\b/g, 'BE'],
    [/\bLU\s?(\d{8})\b/g, 'LU'],
    [/\bNL\s?(\d{9}B\d{2})\b/g, 'NL'],
  ];
  for (const [re, pays] of tva) for (const m of t.matchAll(re)) res.add(`TVA:${pays}${m.slice(1).join('')}`);
  // IBAN (avec ou sans espaces), seulement si la clé de contrôle est bonne
  for (const m of t.matchAll(/\b([A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){2,7}(?:\s?[A-Z0-9]{1,4})?)\b/g)) {
    const iban = normaliserIban(m[1]);
    if (validerIban(iban).ok) res.add(`IBAN:${iban}`);
  }
  // SIRET (14 chiffres) / SIREN (9 chiffres), précédés du mot-clé
  for (const m of t.matchAll(/\b(?:SIRET|SIREN|RCS)\b[^0-9]{0,15}((?:\d[\s.]?){9,14})/gi)) {
    const n = m[1].replace(/\D/g, '');
    if (n.length === 14 && luhn(n)) res.add(`SIRET:${n}`);
    else if (n.length >= 9 && luhn(n.slice(0, 9))) res.add(`SIREN:${n.slice(0, 9)}`);
  }
  // un SIRET contient le SIREN : garder les deux permet de reconnaître l'un ou l'autre
  for (const id of [...res]) if (id.startsWith('SIRET:')) res.add(`SIREN:${id.slice(6, 15)}`);
  return [...res];
}

// ---------------------------------------------------------------- langue

const MOTS_LANGUE: Record<Langue, string[]> = {
  fr: ['facture', 'montant', 'merci', 'tva', 'quittance', 'le', 'la', 'les', 'de', 'des', 'et', 'pour', 'total ttc', 'a payer', 'recu'],
  de: ['rechnung', 'mwst', 'betrag', 'danke', 'und', 'der', 'die', 'das', 'quittung', 'summe', 'fur', 'mit', 'zu zahlen', 'bezahlt', 'vielen'],
  en: ['invoice', 'receipt', 'thank', 'amount', 'the', 'vat', 'and', 'for', 'with', 'total due', 'paid', 'you', 'order'],
};

function detecterLangue(norm: string): Langue {
  const scores = (Object.keys(MOTS_LANGUE) as Langue[]).map((lg) => {
    const n = MOTS_LANGUE[lg].reduce((acc, mot) => acc + (contientMot(norm, mot) ? 1 : 0), 0);
    return [lg, n] as const;
  });
  return scores.reduce((a, b) => (b[1] > a[1] ? b : a))[0];
}

// ---------------------------------------------------------------- principal

export function extraire(texte: string, maintenant = new Date()): Extraction {
  const lignes = texte
    .replace(/\r/g, '')
    .split('\n')
    .map((l) => l.replace(/[’‘]/g, "'").trim())
    .filter((l) => l.length > 0);
  const norm = lignes.map(normaliser);
  const tout = norm.join('\n');
  const incertains: ChampIncertain[] = [];

  const total = trouverTotal(lignes, norm);
  if (!total.sur) incertains.push('montant');

  const date = trouverDate(lignes, norm, maintenant);
  if (!date.sur) incertains.push('date');

  const devise = trouverDevise(lignes, total.ligne);
  if (!devise.sur) incertains.push('devise');

  const tva = trouverTVA(lignes, norm, total.montant);
  if (!tva.sur) incertains.push('tva');

  const enseigne = trouverEnseigne(tout);
  const ligne = enseigne ? null : premiereLigneFournisseur(lignes, norm);
  const fournisseur = enseigne?.nom ?? ligne!.nom;
  // sûr : enseigne connue, ou nom d'entreprise avec sa forme juridique (« … SA », « … GmbH »)
  if (!enseigne && !ligne!.forme) incertains.push('fournisseur');

  return {
    fournisseur,
    date: date.date,
    montant: total.montant,
    devise: devise.devise,
    tauxTVA: tva.taux,
    montantTVA: tva.montant,
    langue: detecterLangue(tout),
    categorieSuggeree: enseigne?.categorie,
    identifiants: trouverIdentifiants(texte),
    incertains,
  };
}
