/**
 * Travail en arrière-plan sur le dossier du PC, dès qu'il est accessible :
 * ranger les fichiers en attente, recopier les relevés, tenir à jour les registres Excel,
 * sauvegarder automatiquement.
 */
import { liveQuery } from 'dexie';
import { db } from '../db';
import { sauvegardeAuto } from './backup';
import { ecrireRegistres } from './compta';
import { dossierAutorise, synchroniser } from './filing';
import { archiverRelevesEnAttente } from './releves';

let minuteur: ReturnType<typeof setTimeout> | undefined;
let enCours: Promise<Bilan> | null = null;

export interface Bilan {
  ranges: number;
  erreurs: number;
  releves: number;
  sauvegarde: string | null;
}

/** Tout ce qui attend, dans l'ordre. Ne fait rien si le dossier n'est pas accessible. */
export function travaillerMaintenant(avecSauvegarde = false): Promise<Bilan> {
  if (enCours) return enCours.then(() => travaillerMaintenant(avecSauvegarde));
  enCours = (async () => {
    const bilan: Bilan = { ranges: 0, erreurs: 0, releves: 0, sauvegarde: null };
    if (!(await dossierAutorise())) return bilan;
    Object.assign(bilan, await synchroniser());
    bilan.releves = await archiverRelevesEnAttente();
    await ecrireRegistres();
    if (avecSauvegarde) bilan.sauvegarde = await sauvegardeAuto();
    return bilan;
  })().finally(() => (enCours = null));
  return enCours;
}

/** Relance le travail un peu après le dernier changement (regroupe les modifications rapprochées). */
export function planifier(delai = 1500) {
  clearTimeout(minuteur);
  minuteur = setTimeout(() => void travaillerMaintenant(), delai);
}

/** À appeler une fois au démarrage : suit les changements et sauvegarde toutes les 30 minutes. */
export function demarrerTaches() {
  liveQuery(() =>
    Promise.all([db.depenses.where('statut').anyOf('a_rembourser', 'rembourse').toArray(), db.releves.toArray()]),
  ).subscribe({ next: () => planifier(), error: (e) => console.warn(e) });
  setInterval(() => void travaillerMaintenant(true), 30 * 60 * 1000);
}
