import { db, ecrireConfig, lireConfig, type Depense, type Releve } from '../db';
import { DOSSIER_PAIEMENTS, ecrireDansDossier, enregistrerReleve, nomReleve, rangerPlusieurs } from './filing';
import { aujourdhui, arrondi2 } from './money';
import { genererPain001, verifierOrdre, type OrdreDePaiement } from './pain001';
import { genererRelevePdf } from './pdf';

export async function creerReleve(membreId: number, depenseIds: number[]): Promise<Releve> {
  return db.transaction('rw', db.depenses, db.releves, db.parametres, async () => {
    const deps = (await db.depenses.bulkGet(depenseIds)).filter(
      (d): d is Depense => !!d && d.membreId === membreId && d.statut === 'a_rembourser' && !d.releveId,
    );
    if (!deps.length) throw new Error('Aucune dépense à rembourser sélectionnée.');
    const cfg = await lireConfig();
    const annee = new Date().getFullYear();
    const n = cfg.anneeNumero === annee ? cfg.prochainNumero : 1;
    const releve: Releve = {
      numero: `NF-${annee}-${String(n).padStart(3, '0')}`,
      membreId,
      date: aujourdhui(),
      depenseIds: deps.map((d) => d.id!),
      total: arrondi2(deps.reduce((s, d) => s + d.montantTTC, 0)),
    };
    releve.id = await db.releves.add(releve);
    for (const d of deps) await db.depenses.update(d.id!, { releveId: releve.id });
    await ecrireConfig({ prochainNumero: n + 1, anneeNumero: annee });
    return releve;
  });
}

export async function pdfDuReleve(id: number, avecAnnexes = true): Promise<{ blob: Blob; nom: string }> {
  const releve = await db.releves.get(id);
  if (!releve) throw new Error('Relevé introuvable');
  const [membre, depenses, projets, categories, config] = await Promise.all([
    db.membres.get(releve.membreId),
    db.depenses.bulkGet(releve.depenseIds),
    db.projets.toArray(),
    db.categories.toArray(),
    lireConfig(),
  ]);
  if (!membre) throw new Error('Membre introuvable');
  const blob = await genererRelevePdf({
    releve,
    membre,
    depenses: depenses.filter((d): d is Depense => !!d),
    projets: new Map(projets.map((p) => [p.id!, p])),
    categories: new Map(categories.map((c) => [c.id!, c])),
    config,
    avecAnnexes,
  });
  return { blob, nom: nomReleve(releve.numero, membre.nom) };
}

/** Génère le PDF et le copie dans <année>/Relevés/ du dossier (si accessible ; sinon plus tard). */
export async function archiverReleve(id: number): Promise<{ blob: Blob; nom: string; archive: boolean }> {
  const r = await pdfDuReleve(id);
  const releve = await db.releves.get(id);
  const archive = releve ? await enregistrerReleve(releve.numero, r.nom, r.blob).catch(() => false) : false;
  await db.releves.update(id, { aArchiver: !archive });
  return { ...r, archive };
}

/** Recopie les relevés en attente (dossier inaccessible au moment voulu, ou mise à jour). */
export async function archiverRelevesEnAttente(): Promise<number> {
  const ids = (await db.releves.toArray()).filter((r) => r.aArchiver).map((r) => r.id!);
  let n = 0;
  for (const id of ids) {
    const r = await archiverReleve(id).catch((e) => {
      console.warn('Relevé non recopié dans le dossier', e);
      return null;
    });
    if (r?.archive) n++;
  }
  return n;
}

export async function marquerRembourse(id: number, date: string, ref: string) {
  const releve = await db.releves.get(id);
  if (!releve) return;
  await db.transaction('rw', db.releves, db.depenses, async () => {
    await db.releves.update(id, { dateRemboursement: date, refPaiement: ref || undefined });
    await db.depenses.where('id').anyOf(releve.depenseIds).modify({ statut: 'rembourse' });
  });
  await rangerPlusieurs(releve.depenseIds); // À rembourser → Remboursé
  await archiverReleve(id).catch(() => undefined); // version « remboursé » dans le dossier
}

// ------------------------------------------------------------ fichier de paiement e-banking

async function ordreDePaiement(releveIds: number[], dateExecution: string): Promise<{ ordre: OrdreDePaiement; releves: Releve[] }> {
  const [releves, membres, cfg] = await Promise.all([db.releves.bulkGet(releveIds), db.membres.toArray(), lireConfig()]);
  const aPayer = releves.filter((r): r is Releve => !!r && !r.dateRemboursement);
  const m = new Map(membres.map((x) => [x.id, x]));
  const maintenant = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  const ordre: OrdreDePaiement = {
    idMessage: `NDF-${maintenant.getFullYear()}${p(maintenant.getMonth() + 1)}${p(maintenant.getDate())}-${p(maintenant.getHours())}${p(maintenant.getMinutes())}${p(maintenant.getSeconds())}`,
    dateExecution,
    creeLe: maintenant,
    compagnie: { nom: cfg.nomCompagnie, iban: cfg.ibanCompagnie ?? '' },
    virements: aPayer.map((r) => ({
      reference: r.numero,
      montant: r.total,
      nom: m.get(r.membreId)?.nom ?? '',
      iban: m.get(r.membreId)?.iban ?? '',
      adresse: m.get(r.membreId)?.adresse,
      communication: `Remboursement notes de frais ${r.numero} - ${cfg.nomCompagnie}`,
    })),
  };
  return { ordre, releves: aPayer };
}

/** Problèmes qui empêchent de créer le fichier de paiement (IBAN manquant, etc.). */
export async function verifierPaiement(releveIds: number[]): Promise<string[]> {
  return verifierOrdre((await ordreDePaiement(releveIds, aujourdhui())).ordre).erreurs;
}

/**
 * Crée le fichier pain.001 à importer dans l'e-banking de la compagnie, le range dans
 * <année>/Paiements/ et le note sur chaque relevé.
 */
export async function creerFichierPaiement(releveIds: number[], dateExecution: string): Promise<{ blob: Blob; nom: string; id: string; total: number; archive: boolean }> {
  const { ordre, releves } = await ordreDePaiement(releveIds, dateExecution);
  const xml = genererPain001(ordre);
  const blob = new Blob([xml], { type: 'application/xml' });
  const nom = `Paiement ${dateExecution} ${ordre.idMessage}.xml`;
  const archive = await ecrireDansDossier([dateExecution.slice(0, 4), DOSSIER_PAIEMENTS], nom, blob).catch(() => false);
  for (const r of releves) await db.releves.update(r.id!, { fichierPaiement: ordre.idMessage });
  return { blob, nom, id: ordre.idMessage, total: arrondi2(ordre.virements.reduce((s, v) => s + v.montant, 0)), archive };
}

export async function annulerRemboursement(id: number) {
  const releve = await db.releves.get(id);
  if (!releve) return;
  await db.transaction('rw', db.releves, db.depenses, async () => {
    await db.releves.update(id, { dateRemboursement: undefined, refPaiement: undefined });
    await db.depenses.where('id').anyOf(releve.depenseIds).modify({ statut: 'a_rembourser' });
  });
  await rangerPlusieurs(releve.depenseIds); // Remboursé → À rembourser
}

export async function supprimerReleve(id: number) {
  const releve = await db.releves.get(id);
  if (!releve) return;
  if (releve.dateRemboursement) throw new Error('Ce relevé est déjà remboursé : annulez d’abord le remboursement.');
  await db.transaction('rw', db.releves, db.depenses, async () => {
    await db.depenses.where('id').anyOf(releve.depenseIds).modify((d: Depense) => {
      delete d.releveId;
    });
    await db.releves.delete(id);
  });
}
