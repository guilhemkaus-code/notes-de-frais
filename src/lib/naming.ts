/** Nommage et chemins des fichiers rangés (compatibles Windows). */

const RESERVES = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

export function nettoyerSegment(s: string, repli = 'Sans-nom'): string {
  let r = s
    .replace(/[<>:"/\|?*\u0000-\u001f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '');
  if (r.length > 80) r = r.slice(0, 80).trim();
  if (!r || RESERVES.test(r)) r = repli;
  return r;
}

/** "Marie Dupont" → "Marie-Dupont" (pour les noms de fichiers) */
export function compacter(s: string): string {
  return nettoyerSegment(s, '').replace(/[\s_]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
}

export interface InfosNom {
  /** numéro de pièce « 2026-014 » */
  piece?: string;
  date: string;
  fournisseur: string;
  categorie: string;
  montant: number;
  devise: string;
}

export function extension(nomOrigine: string, type: string): string {
  const m = nomOrigine.match(/\.([a-z0-9]{2,5})$/i);
  if (m) return m[1].toLowerCase();
  if (type === 'application/pdf') return 'pdf';
  if (type === 'image/png') return 'png';
  if (type === 'image/webp') return 'webp';
  return 'jpg';
}

/** 2026-014_2026-03-14_Autres-frais_CFF_42.50CHF.pdf (le membre et le projet sont donnés par les dossiers) */
export function nomFichier(i: InfosNom, ext: string): string {
  const parties = [
    ...(i.piece ? [i.piece] : []),
    i.date || 'sans-date',
    compacter(i.categorie) || 'Sans-categorie',
    compacter(i.fournisseur) || 'Fournisseur',
    `${i.montant.toFixed(2)}${i.devise}`,
  ];
  return `${parties.join('_')}.${ext}`;
}

/** Ajoute -2, -3… avant l'extension. */
export function variante(nom: string, n: number): string {
  const i = nom.lastIndexOf('.');
  return i > 0 ? `${nom.slice(0, i)}-${n}${nom.slice(i)}` : `${nom}-${n}`;
}
