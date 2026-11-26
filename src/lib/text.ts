/** Minuscules sans accents, pour comparer des textes. */
export function normaliser(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[’‘`]/g, "'")
    .toLowerCase();
}

/** Recherche d'un motif comme mot entier (texte et motif déjà normalisés). */
export function contientMot(texte: string, motif: string): boolean {
  const esc = motif.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^a-z0-9])${esc}($|[^a-z0-9])`).test(texte);
}

export function cleFournisseur(nom: string): string {
  return normaliser(nom).replace(/[^a-z0-9]+/g, ' ').trim();
}
