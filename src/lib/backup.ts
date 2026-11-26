/**
 * Sauvegarde complète (données + justificatifs) dans un .zip, et restauration.
 *  - manuelle : téléchargement ;
 *  - automatique : « _Sauvegardes/Sauvegarde AAAA-MM-JJ.zip » dans le dossier du PC, à l'ouverture
 *    puis toutes les 30 minutes si quelque chose a changé ; on garde les 5 derniers jours.
 * Le zip est écrit fichier par fichier : pas besoin de tout garder en mémoire.
 * Les anciennes sauvegardes .json (version 1) restent lisibles.
 */
import { db, ecrireConfig, lireConfig } from '../db';
import { DOSSIER_SAUVEGARDES, dossierAutorise, ecrireEnFlux, listerFichiers, supprimerFichier } from './filing';
import { aujourdhui } from './money';
import { EcrivainZip, lireZip, SortieMemoire, type Sortie } from './zip';

const FORMAT = 'notes-de-frais/sauvegarde';
const VERSION = 2;
const TABLES = ['membres', 'projets', 'categories', 'fournisseurs', 'depenses', 'releves', 'parametres'] as const;
const GARDER = 5;

type RefFichier = { __fichier: string; type: string };
type Encode = { __blob: string; type: string }; // format 1 (base64 dans le JSON)

const EXT: Record<string, string> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

/** Remplace chaque Blob par une référence vers un fichier du zip. */
async function extraireBlobs(v: unknown, ajouter: (b: Blob) => Promise<string>): Promise<unknown> {
  if (v instanceof Blob) return { __fichier: await ajouter(v), type: v.type } satisfies RefFichier;
  if (Array.isArray(v)) {
    const r = [];
    for (const x of v) r.push(await extraireBlobs(x, ajouter));
    return r;
  }
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    if (typeof (v as FileSystemHandle).kind === 'string' && 'name' in (v as object)) return undefined; // handle de dossier
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) o[k] = await extraireBlobs(x, ajouter);
    return o;
  }
  return v;
}

async function ecrireSauvegarde(sortie: Sortie): Promise<{ depenses: number }> {
  const zip = new EcrivainZip(sortie);
  let n = 0;
  const ajouter = async (b: Blob) => {
    const nom = `fichiers/${String(++n).padStart(5, '0')}.${EXT[b.type] ?? 'bin'}`;
    await zip.ajouter(nom, b);
    return nom;
  };
  const tables: Record<string, unknown[]> = {};
  for (const t of TABLES) {
    let lignes = await db.table(t).toArray();
    // le dossier du PC ne peut pas être sauvegardé (il faudra le rechoisir)
    if (t === 'parametres') lignes = lignes.filter((p) => p.cle !== 'dossier');
    tables[t] = (await extraireBlobs(lignes, ajouter)) as unknown[];
  }
  await zip.ajouter('donnees.json', JSON.stringify({ format: FORMAT, version: VERSION, date: new Date().toISOString(), tables }));
  await zip.terminer();
  return { depenses: tables.depenses.length };
}

/** Sauvegarde à télécharger. */
export async function creerSauvegarde(): Promise<Blob> {
  const s = new SortieMemoire();
  await ecrireSauvegarde(s);
  return s.blob();
}

// ------------------------------------------------------------------ restauration

function base64VersBlob(e: Encode): Blob {
  const bin = atob(e.__blob);
  const octets = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) octets[i] = bin.charCodeAt(i);
  return new Blob([octets], { type: e.type });
}

function decoder(v: unknown, fichiers?: Map<string, Uint8Array>): unknown {
  if (Array.isArray(v)) return v.map((x) => decoder(x, fichiers));
  if (v && typeof v === 'object') {
    if ('__blob' in v) return base64VersBlob(v as Encode);
    if ('__fichier' in v) {
      const r = v as RefFichier;
      const o = fichiers?.get(r.__fichier);
      if (!o) throw new Error(`Sauvegarde incomplète : ${r.__fichier} manquant.`);
      return new Blob([o.slice()], { type: r.type });
    }
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) o[k] = decoder(x, fichiers);
    return o;
  }
  return v;
}

export async function restaurerSauvegarde(fichier: File): Promise<{ depenses: number }> {
  const octets = new Uint8Array(await fichier.arrayBuffer());
  let json: { format?: string; version?: number; tables?: Record<string, unknown[]> };
  let fichiers: Map<string, Uint8Array> | undefined;
  if (octets[0] === 0x50 && octets[1] === 0x4b) {
    fichiers = lireZip(octets);
    const d = fichiers.get('donnees.json');
    if (!d) throw new Error("Ce zip n'est pas une sauvegarde de Notes de frais.");
    json = JSON.parse(new TextDecoder().decode(d));
  } else {
    json = JSON.parse(new TextDecoder().decode(octets));
  }
  if (json?.format !== FORMAT) throw new Error("Ce fichier n'est pas une sauvegarde de Notes de frais.");
  if ((json.version ?? 1) > VERSION) throw new Error('Sauvegarde créée par une version plus récente de l’appli.');
  const tables = json.tables ?? {};
  // décoder avant d'effacer quoi que ce soit : une sauvegarde abîmée ne doit rien détruire
  const decode = Object.fromEntries(TABLES.map((t) => [t, decoder(tables[t] ?? [], fichiers) as object[]]));
  await db.transaction('rw', TABLES.map((t) => db.table(t)), async () => {
    for (const t of TABLES) {
      const tab = db.table(t);
      const dossier = t === 'parametres' ? await tab.get('dossier') : undefined;
      await tab.clear();
      await tab.bulkPut(decode[t]);
      if (dossier) await tab.put(dossier);
    }
  });
  // les fichiers seront rangés à nouveau dans le dossier du PC
  await db.depenses.where('rangement').equals('range').modify({ rangement: 'a_synchroniser' });
  return { depenses: (tables.depenses ?? []).length };
}

// ------------------------------------------------------------------ sauvegarde automatique

/** Empreinte des données (sans le contenu des fichiers) : pour ne sauvegarder que s'il y a du nouveau. */
async function empreinteDonnees(): Promise<string> {
  const parties: unknown[] = [];
  for (const t of TABLES) {
    let lignes = await db.table(t).toArray();
    if (t === 'parametres') lignes = lignes.filter((p) => p.cle !== 'dossier').map((p) => (p.cle === 'config' ? { ...p, valeur: { ...p.valeur, derniereSauvegarde: 0, empreinteSauvegarde: 0, tauxMisAJourLe: 0 } } : p));
    parties.push(lignes);
  }
  const s = JSON.stringify(parties, (_, v) => (v instanceof Blob ? v.size : v));
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return `${s.length}-${(h >>> 0).toString(16)}`;
}

let enCours = false;

/** Sauvegarde dans _Sauvegardes/ si quelque chose a changé depuis la dernière. Renvoie le nom du fichier écrit. */
export async function sauvegardeAuto(): Promise<string | null> {
  if (enCours || !(await dossierAutorise())) return null;
  enCours = true;
  try {
    const cfg = await lireConfig();
    const e = await empreinteDonnees();
    const nb = await db.depenses.count();
    if (!nb || e === cfg.empreinteSauvegarde) return null;
    const nom = `Sauvegarde ${aujourdhui()}.zip`;
    const ok = await ecrireEnFlux([DOSSIER_SAUVEGARDES], nom, (ecrire) => ecrireSauvegarde({ ecrire }).then(() => undefined));
    if (!ok) return null;
    await ecrireConfig({ derniereSauvegarde: new Date().toISOString(), empreinteSauvegarde: e });
    // ne garder que les plus récentes
    const anciennes = (await listerFichiers([DOSSIER_SAUVEGARDES])).filter((n) => /^Sauvegarde \d{4}-\d{2}-\d{2}\.zip$/.test(n));
    for (const n of anciennes.slice(0, Math.max(0, anciennes.length - GARDER))) await supprimerFichier([DOSSIER_SAUVEGARDES], n);
    return nom;
  } catch (err) {
    console.warn('Sauvegarde automatique impossible', err);
    return null;
  } finally {
    enCours = false;
  }
}
