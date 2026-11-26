/**
 * Mises à jour des données, exécutées une seule fois, dans l'ordre, AVANT l'affichage de l'appli.
 * Chaque étape est idempotente ; le rangement des fichiers n'est relancé qu'à la toute fin,
 * quand toutes les données sont corrigées (sinon un fichier pourrait être renommé avec d'anciennes infos).
 */
import { db, ecrireConfig, lireConfig, type Depense } from '../db';
import { migrerCategories } from './categorize';
import { attribuerPiece } from './depenses';
import { extraire, fournisseurDouteux } from './extract';
import { cleFournisseur } from './text';

export const VERSION_DONNEES = 4;

/** 2 : fournisseurs mal lus (ligne d'en-tête « Adresse, TVA, IBAN… ») relus depuis le texte déjà extrait. */
async function corrigerFournisseurs() {
  for (const d of await db.depenses.toArray()) {
    if (!d.texteOCR || !fournisseurDouteux(d.fournisseur)) continue;
    const nouveau = extraire(d.texteOCR).fournisseur;
    if (!nouveau || fournisseurDouteux(nouveau)) continue;
    await db.fournisseurs.delete(cleFournisseur(d.fournisseur)); // oublier la catégorie apprise pour le faux nom
    await db.depenses.update(d.id!, { fournisseur: nouveau });
  }
}

/** 3 : numéros de pièce pour les dépenses déjà validées, par année, dans l'ordre des dates. */
async function numeroterPieces() {
  await db.transaction('rw', db.depenses, db.parametres, async () => {
    const deps = (await db.depenses.where('statut').anyOf('a_rembourser', 'rembourse').toArray())
      .filter((d) => !d.piece && d.date)
      .sort((a: Depense, b: Depense) => a.date.localeCompare(b.date) || a.creeLe - b.creeLe);
    for (const d of deps) await db.depenses.update(d.id!, { piece: await attribuerPiece(d.date.slice(0, 4)) });
  });
}

export async function migrer(): Promise<void> {
  const cfg = await lireConfig();
  const v = cfg.versionDonnees ?? 0;
  if (v >= VERSION_DONNEES) return;
  if (v < 1) await migrerCategories(); // ne fait rien si déjà passé (versionCategories)
  if (v < 2) await corrigerFournisseurs();
  if (v < 3) await numeroterPieces();
  // 4 : rangement par année et numéro de pièce ; relevés dans <année>/Relevés
  await db.releves.toCollection().modify({ aArchiver: true });
  await db.depenses.where('rangement').equals('range').modify({ rangement: 'a_synchroniser' });
  await ecrireConfig({ versionDonnees: VERSION_DONNEES });
}
