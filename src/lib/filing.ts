/**
 * Rangement des justificatifs dans un vrai dossier du PC, par année (exercice comptable) :
 *   <dossier>/2026/À rembourser/<Projet>/<Membre>/2026-014_2026-03-14_Autres-frais_CFF_42.50CHF.pdf
 *   <dossier>/2026/Remboursé/<Projet>/<Membre>/…     (déplacé quand le relevé est marqué remboursé)
 *   <dossier>/2026/Relevés/NF-2026-001_Marie-Dupont.pdf
 *   <dossier>/2026/Paiements/Paiement_2026-11-25_….xml
 *   <dossier>/2026/Registre 2026.xlsx                  (tenu à jour automatiquement)
 *   <dossier>/_Sauvegardes/Sauvegarde 2026-11-25.zip   (automatique)
 */
import { db, type Depense } from '../db';
import { extension, nettoyerSegment, nomFichier, variante, compacter } from './naming';

const CLE = 'dossier';
export const DOSSIER_A_REMBOURSER = 'À rembourser';
export const DOSSIER_REMBOURSE = 'Remboursé';
export const DOSSIER_RELEVES = 'Relevés';
export const DOSSIER_PAIEMENTS = 'Paiements';
export const DOSSIER_SAUVEGARDES = '_Sauvegardes';
/** Ancien emplacement des relevés (avant le rangement par année). */
const ANCIEN_DOSSIER_RELEVES = '_Relevés';

export type EtatDossier = 'non_supporte' | 'absent' | 'a_autoriser' | 'autorise';

export const fsSupporte = () => typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';

async function handleEnregistre(): Promise<FileSystemDirectoryHandle | null> {
  const p = await db.parametres.get(CLE);
  return (p?.valeur as FileSystemDirectoryHandle) ?? null;
}

export async function nomDossier(): Promise<string | null> {
  return (await handleEnregistre())?.name ?? null;
}

export async function etatDossier(): Promise<EtatDossier> {
  if (!fsSupporte()) return 'non_supporte';
  const h = await handleEnregistre();
  if (!h) return 'absent';
  try {
    return (await h.queryPermission({ mode: 'readwrite' })) === 'granted' ? 'autorise' : 'a_autoriser';
  } catch {
    return 'a_autoriser';
  }
}

/** À appeler depuis un clic (le navigateur l'exige). */
export async function choisirDossier(): Promise<string | null> {
  if (!window.showDirectoryPicker) return null;
  try {
    const h = await window.showDirectoryPicker({ id: 'notes-de-frais', mode: 'readwrite' });
    await db.parametres.put({ cle: CLE, valeur: h });
    return h.name;
  } catch (e) {
    if ((e as DOMException).name === 'AbortError') return null;
    throw e;
  }
}

/** À appeler depuis un clic. */
export async function autoriserDossier(): Promise<boolean> {
  const h = await handleEnregistre();
  if (!h) return false;
  return (await h.requestPermission({ mode: 'readwrite' })) === 'granted';
}

export async function dossierAutorise(): Promise<FileSystemDirectoryHandle | null> {
  if (!fsSupporte()) return null;
  const h = await handleEnregistre();
  if (!h) return null;
  try {
    return (await h.queryPermission({ mode: 'readwrite' })) === 'granted' ? h : null;
  } catch {
    return null;
  }
}

async function sousDossier(racine: FileSystemDirectoryHandle, segments: string[], creer: boolean) {
  let d = racine;
  for (const s of segments) d = await d.getDirectoryHandle(s, { create: creer });
  return d;
}

async function existe(dir: FileSystemDirectoryHandle, nom: string): Promise<boolean> {
  try {
    await dir.getFileHandle(nom);
    return true;
  } catch {
    return false;
  }
}

async function ecrire(dir: FileSystemDirectoryHandle, nom: string, blob: Blob) {
  const fh = await dir.getFileHandle(nom, { create: true });
  const w = await fh.createWritable();
  await w.write(blob);
  await w.close();
}

async function supprimer(racine: FileSystemDirectoryHandle, chemin: string[]) {
  try {
    const dossiers = chemin.slice(0, -1);
    const dir = await sousDossier(racine, dossiers, false);
    await dir.removeEntry(chemin[chemin.length - 1]);
    // retirer les dossiers devenus vides (removeEntry échoue s'ils ne le sont pas)
    for (let i = dossiers.length; i > 0; i--) {
      const parent = await sousDossier(racine, dossiers.slice(0, i - 1), false);
      try {
        await parent.removeEntry(dossiers[i - 1]);
      } catch {
        break;
      }
    }
  } catch {
    /* déjà absent */
  }
}

// Une seule opération sur le dossier à la fois (évite les collisions de noms).
let file: Promise<unknown> = Promise.resolve();
export function enSerie<T>(f: () => Promise<T>): Promise<T> {
  const p = file.then(f, f);
  file = p.catch(() => undefined);
  return p;
}

/** Année comptable d'une dépense : celle de son numéro de pièce, sinon de sa date. */
export const anneeDepense = (d: Pick<Depense, 'piece' | 'date'>) => d.piece?.slice(0, 4) || d.date?.slice(0, 4) || 'Sans date';
/** "NF-2026-001" → "2026" */
export const anneeReleve = (numero: string) => /-(\d{4})-/.exec(numero)?.[1] ?? String(new Date().getFullYear());

export async function cheminCible(dep: Depense): Promise<string[]> {
  const [membre, projet, categorie] = await Promise.all([
    dep.membreId ? db.membres.get(dep.membreId) : undefined,
    dep.projetId ? db.projets.get(dep.projetId) : undefined,
    dep.categorieId ? db.categories.get(dep.categorieId) : undefined,
  ]);
  const ext = extension(dep.fichier?.nom ?? '', dep.fichier?.type ?? '');
  const nom = nomFichier(
    { piece: dep.piece, date: dep.date, fournisseur: dep.fournisseur, categorie: categorie?.nom ?? '', montant: dep.montantOrigine, devise: dep.devise },
    ext,
  );
  return [
    anneeDepense(dep),
    dep.statut === 'rembourse' ? DOSSIER_REMBOURSE : DOSSIER_A_REMBOURSER,
    nettoyerSegment(projet?.nom ?? 'Sans projet'),
    nettoyerSegment(membre?.nom ?? 'Sans membre'),
    nom,
  ];
}

const memeChemin = (a?: string[], b?: string[]) => !!a && !!b && a.length === b.length && a.every((s, i) => s === b[i]);
/** Même chemin, au suffixe « -2 », « -3 »… près (homonymes). */
const correspond = (actuel: string[], cible: string[]) =>
  memeChemin(actuel.slice(0, -1), cible.slice(0, -1)) &&
  actuel[actuel.length - 1].replace(/-\d+(\.[a-z0-9]+)$/, '$1') === cible[cible.length - 1];

/** Range (ou déplace) le fichier d'une dépense validée. */
export function rangerDepense(id: number): Promise<Depense['rangement']> {
  return enSerie(async () => {
    const dep = await db.depenses.get(id);
    if (!dep || dep.statut === 'a_valider' || !dep.fichier) return 'non';
    const racine = await dossierAutorise();
    if (!racine) {
      await db.depenses.update(id, { rangement: 'a_synchroniser' });
      return 'a_synchroniser';
    }
    const cible = await cheminCible(dep);
    const dossiers = cible.slice(0, -1);
    const dir = await sousDossier(racine, dossiers, true);

    let nouveau: string[];
    if (dep.cheminRange && correspond(dep.cheminRange, cible) && (await existe(dir, dep.cheminRange[dep.cheminRange.length - 1]))) {
      nouveau = dep.cheminRange; // déjà au bon endroit
    } else {
      let nom = cible[cible.length - 1];
      for (let n = 2; await existe(dir, nom); n++) nom = variante(cible[cible.length - 1], n);
      await ecrire(dir, nom, dep.fichier.blob);
      nouveau = [...dossiers, nom];
      if (dep.cheminRange && !memeChemin(dep.cheminRange, nouveau)) await supprimer(racine, dep.cheminRange);
    }

    // La dépense a pu changer pendant le rangement (modification, relevé payé, mise à jour…) :
    // si son emplacement attendu n'est plus le même, on la laisse « à ranger ».
    const apres = await db.depenses.get(id);
    const encoreBon = !!apres && correspond(nouveau, await cheminCible(apres));
    await db.depenses.update(id, { rangement: encoreBon ? 'range' : 'a_synchroniser', cheminRange: nouveau });
    return encoreBon ? 'range' : 'a_synchroniser';
  });
}

/** Retire du dossier le fichier d'une dépense supprimée. */
export function retirerFichier(dep: Depense): Promise<void> {
  return enSerie(async () => {
    const racine = await dossierAutorise();
    if (racine && dep.cheminRange) await supprimer(racine, dep.cheminRange);
  });
}

/** Range tout ce qui attend (après avoir donné l'autorisation). */
export async function synchroniser(): Promise<{ ranges: number; erreurs: number }> {
  let ranges = 0, erreurs = 0;
  // plusieurs passes : une dépense modifiée pendant son rangement redevient « à ranger »
  for (let passe = 0; passe < 3; passe++) {
    const ids = (await db.depenses.where('rangement').equals('a_synchroniser').primaryKeys()) as number[];
    if (!ids.length) break;
    for (const id of ids) {
      try {
        if ((await rangerDepense(id)) === 'range') ranges++;
      } catch {
        erreurs++;
      }
    }
  }
  return { ranges, erreurs };
}

/** Vérifie et refait tout le rangement (après renommage d'un projet, d'une catégorie ou d'un membre). */
export async function toutReranger(): Promise<{ ranges: number; erreurs: number }> {
  await db.depenses.where('statut').anyOf('a_rembourser', 'rembourse').modify({ rangement: 'a_synchroniser' });
  return synchroniser();
}

/** Déplace les fichiers de plusieurs dépenses (ex. relevé marqué remboursé). */
export async function rangerPlusieurs(ids: number[]) {
  for (const id of ids) await rangerDepense(id).catch(() => undefined);
}

/** Rerange les dépenses liées à un membre / projet / catégorie renommé. */
export async function rerangerLiees(champ: 'membreId' | 'projetId' | 'categorieId', id: number) {
  const deps = await db.depenses.where(champ).equals(id).toArray();
  for (const d of deps) if (d.rangement !== 'non') await rangerDepense(d.id!).catch(() => undefined);
}

export function nomReleve(numero: string, membre: string): string {
  return `${numero}_${compacter(membre) || 'Membre'}.pdf`;
}

/** Écrit un fichier dans un sous-dossier. Renvoie false si le dossier n'est pas accessible. */
export function ecrireDansDossier(segments: string[], nom: string, contenu: Blob): Promise<boolean> {
  return enSerie(async () => {
    const racine = await dossierAutorise();
    if (!racine) return false;
    await ecrire(await sousDossier(racine, segments, true), nom, contenu);
    return true;
  });
}

/** Copie un relevé PDF dans <dossier>/<année>/Relevés/ (et retire l'ancienne copie de _Relevés/). */
export async function enregistrerReleve(numero: string, nom: string, blob: Blob): Promise<boolean> {
  const ok = await ecrireDansDossier([anneeReleve(numero), DOSSIER_RELEVES], nom, blob);
  if (ok) {
    await enSerie(async () => {
      const racine = await dossierAutorise();
      if (racine) await supprimer(racine, [ANCIEN_DOSSIER_RELEVES, nom]);
    });
  }
  return ok;
}

/**
 * Écrit un fichier potentiellement gros directement sur le disque, morceau par morceau
 * (sauvegardes). `remplir` reçoit une fonction d'écriture.
 */
export function ecrireEnFlux(
  segments: string[],
  nom: string,
  remplir: (ecrire: (o: Uint8Array<ArrayBuffer>) => Promise<void>) => Promise<void>,
): Promise<boolean> {
  return enSerie(async () => {
    const racine = await dossierAutorise();
    if (!racine) return false;
    const dir = await sousDossier(racine, segments, true);
    const w = await (await dir.getFileHandle(nom, { create: true })).createWritable();
    try {
      await remplir((o) => w.write(o));
      await w.close();
    } catch (e) {
      await w.abort().catch(() => undefined);
      throw e;
    }
    return true;
  });
}

/** Noms des fichiers d'un sous-dossier (vide si absent). */
export function listerFichiers(segments: string[]): Promise<string[]> {
  return enSerie(async () => {
    const racine = await dossierAutorise();
    if (!racine) return [];
    try {
      const dir = await sousDossier(racine, segments, false);
      const noms: string[] = [];
      for await (const [n, h] of dir.entries()) if (h.kind === 'file') noms.push(n);
      return noms.sort();
    } catch {
      return [];
    }
  });
}

export function supprimerFichier(segments: string[], nom: string): Promise<void> {
  return enSerie(async () => {
    const racine = await dossierAutorise();
    if (racine) await supprimer(racine, [...segments, nom]);
  });
}
