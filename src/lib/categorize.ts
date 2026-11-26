/** Proposition de catégorie : mémoire apprise, puis enseigne connue, puis mots-clés, sinon « Autres frais ». */
import {
  AUTRES_FRAIS, CATEGORIES_PAR_DEFAUT, db, ecrireConfig, GROUPE_CATEGORIE, lireConfig, type Categorie, type Fournisseur,
} from '../db';
import { cleFournisseur, contientMot, normaliser } from './text';

/** « tissu » trouve aussi « tissus », « câble » → « câbles », « chapeau » → « chapeaux ». */
const contientMotOuPluriel = (texte: string, mot: string) =>
  contientMot(texte, mot) || contientMot(texte, mot + 's') || contientMot(texte, mot + 'x');

const parNom = (categories: Categorie[], nom: string) => categories.find((c) => normaliser(c.nom) === normaliser(nom));

export function proposerCategorie(
  texte: string,
  fournisseur: string,
  categories: Categorie[],
  memoire: Fournisseur[],
  categorieEnseigne?: string,
): { categorieId?: number; sur: boolean } {
  const cle = cleFournisseur(fournisseur);
  if (cle) {
    const appris = memoire.find((f) => f.cle === cle);
    if (appris && categories.some((c) => c.id === appris.categorieId)) {
      return { categorieId: appris.categorieId, sur: true };
    }
  }
  const norm = normaliser(texte);
  const scores = categories.map((c) => ({
    id: c.id,
    score: c.motsCles.reduce((acc, mot) => acc + (mot && contientMotOuPluriel(norm, normaliser(mot)) ? 1 : 0), 0),
  }));
  const autresQue = (id?: number) => scores.some((s) => s.id !== id && s.score > 0);

  if (categorieEnseigne) {
    // l'enseigne connue donne une catégorie détaillée (« Repas ») : on prend son groupe si elle n'existe pas
    const c = parNom(categories, categorieEnseigne) ?? parNom(categories, GROUPE_CATEGORIE[categorieEnseigne] ?? '');
    // sûr, sauf si les mots du ticket pointent vers une autre catégorie (ex. du tissu acheté à la Coop)
    if (c) return { categorieId: c.id, sur: !autresQue(c.id) };
  }
  const meilleur = scores.reduce<{ id?: number; score: number }>((a, b) => (b.score > a.score ? b : a), { score: 0 });
  if (meilleur.score > 0) return { categorieId: meilleur.id, sur: !autresQue(meilleur.id) };
  // aucun indice : « Autres frais » par défaut, à vérifier
  return { categorieId: parNom(categories, AUTRES_FRAIS)?.id, sur: false };
}

/**
 * Migration (une seule fois) des catégories détaillées vers « Frais de production » / « Autres frais ».
 * Les catégories créées à la main (hors liste d'origine) sont conservées.
 */
export async function migrerCategories(): Promise<boolean> {
  const cfg = await lireConfig();
  if ((cfg.versionCategories ?? 1) >= 2) return false;
  await db.transaction('rw', db.categories, db.depenses, db.fournisseurs, async () => {
    const cibles = new Map<string, number>();
    for (const def of CATEGORIES_PAR_DEFAUT) {
      const existante = parNom(await db.categories.toArray(), def.nom);
      cibles.set(def.nom, existante?.id ?? ((await db.categories.add({ ...def })) as number));
    }
    for (const c of await db.categories.toArray()) {
      const groupe = Object.keys(GROUPE_CATEGORIE).find((n) => normaliser(n) === normaliser(c.nom));
      if (!groupe) continue;
      const cible = cibles.get(GROUPE_CATEGORIE[groupe])!;
      // (le renommage des fichiers est déclenché une seule fois, à la fin de migrerRangement)
      await db.depenses.where('categorieId').equals(c.id!).modify({ categorieId: cible });
      await db.fournisseurs.filter((f) => f.categorieId === c.id).modify({ categorieId: cible });
      await db.categories.delete(c.id!);
    }
  });
  await ecrireConfig({ versionCategories: 2 });
  return true;
}
