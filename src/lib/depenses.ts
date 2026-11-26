/** Import, analyse en file d'attente, validation et suppression des dépenses. */
import { db, depenseVide, ecrireConfig, lireConfig, type Depense, type Devise } from '../db';
import { proposerCategorie } from './categorize';
import { extraire, trouverIdentifiants } from './extract';
import { normaliserIban } from './iban';
import { rangerDepense, retirerFichier } from './filing';
import { avecMarge, tauxOfficiel } from './change';
import { arrondi2, tvaIncluse } from './money';
import { formatAccepte, lireJustificatif } from './ocr';
import { cleFournisseur } from './text';

// ------------------------------------------------------------ suivi de progression

export interface EtatFile {
  enCours?: number;
  etape: string;
  fraction: number;
  restantes: number;
}

let etat: EtatFile = { etape: '', fraction: 0, restantes: 0 };
const abonnes = new Set<() => void>();
const publier = (e: Partial<EtatFile>) => {
  etat = { ...etat, ...e };
  abonnes.forEach((f) => f());
};
export const fileAnalyse = {
  abonner: (f: () => void) => (abonnes.add(f), () => abonnes.delete(f)),
  lire: () => etat,
};

// ------------------------------------------------------------ import

export async function importerFichiers(
  fichiers: File[],
  membreId?: number,
  projetId?: number,
): Promise<{ ajoutes: number; refus: string[] }> {
  const refus: string[] = [];
  let ajoutes = 0;
  for (const f of fichiers) {
    const pb = formatAccepte(f);
    if (pb) {
      refus.push(`${f.name} : ${pb}`);
      continue;
    }
    const type = f.type || (f.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg');
    await db.depenses.add({
      ...depenseVide(),
      membreId,
      projetId,
      fichier: { blob: f, nom: f.name, type },
      creeLe: Date.now() + ajoutes,
    });
    ajoutes++;
  }
  await ecrireConfig({ dernierMembreId: membreId, dernierProjetId: projetId });
  lancerFile();
  return { ajoutes, refus };
}

// ------------------------------------------------------------ analyse

let actif = false;

export async function reprendreFile() {
  await db.depenses.where('analyse').equals('en_cours').modify({ analyse: 'en_attente' });
  lancerFile();
}

export function lancerFile() {
  if (actif) return;
  actif = true;
  void (async () => {
    try {
      for (;;) {
        const attente = await db.depenses.where('analyse').equals('en_attente').sortBy('creeLe');
        publier({ restantes: attente.length });
        const dep = attente[0];
        if (!dep) break;
        publier({ enCours: dep.id, etape: 'Ouverture', fraction: 0 });
        await db.depenses.update(dep.id!, { analyse: 'en_cours' });
        try {
          await analyser(dep);
        } catch (e) {
          console.error(e);
          await db.depenses.update(dep.id!, {
            analyse: 'erreur',
            erreurAnalyse: e instanceof Error ? e.message : String(e),
            incertains: ['date', 'montant', 'fournisseur', 'tva', 'categorie'],
          });
        }
      }
    } finally {
      actif = false;
      publier({ enCours: undefined, etape: '', fraction: 0, restantes: 0 });
    }
  })();
}

async function analyser(dep: Depense) {
  if (!dep.fichier) throw new Error('Aucun fichier');
  const lecture = await lireJustificatif(dep.fichier.blob, dep.fichier.type, (etape, fraction) =>
    publier({ etape, fraction }),
  );
  const ex = extraire(lecture.texte);
  const incertains = new Set(ex.incertains);

  let fournisseur = ex.fournisseur;
  let montant = ex.montant;
  let devise = ex.devise;
  if (lecture.qr) {
    if (lecture.qr.creancier) {
      fournisseur = lecture.qr.creancier;
      incertains.delete('fournisseur');
    }
    if (lecture.qr.montant !== null) {
      montant = lecture.qr.montant;
      incertains.delete('montant');
    }
    devise = lecture.qr.devise;
    incertains.delete('devise');
  }

  const [categories, memoire, config, membres] = await Promise.all([
    db.categories.toArray(),
    db.fournisseurs.toArray(),
    lireConfig(),
    db.membres.toArray(),
  ]);

  // Fournisseur reconnu par un de ses numéros (TVA, IBAN, SIRET) déjà vu sur une facture validée
  if (!lecture.qr?.creancier) {
    const ignores = identifiantsAExclure(config, membres);
    const ids = ex.identifiants.filter((i) => !ignores.has(i));
    const connus = memoire.filter((f) => f.identifiants?.some((i) => ids.includes(i)));
    if (connus.length === 1) {
      fournisseur = connus[0].nom;
      incertains.delete('fournisseur');
    }
  }
  // Fournisseur déjà validé une fois sous ce nom
  if (memoire.some((f) => f.cle === cleFournisseur(fournisseur))) incertains.delete('fournisseur');

  const cat = proposerCategorie(lecture.texte, fournisseur, categories, memoire, ex.categorieSuggeree);
  if (!cat.sur) incertains.add('categorie');
  if (!config.gererTVA) incertains.delete('tva');

  // Taux officiel du jour de la facture si internet, sinon taux par défaut des Paramètres.
  const officiel = devise === 'CHF' ? null : await tauxOfficiel(devise, ex.date);
  const marge = config.margeChange ?? 0;
  const defaut = devise === 'CHF' ? undefined : config.derniersTaux[devise];
  const applique = officiel ? avecMarge(officiel, marge) : defaut ? avecMarge({ taux: defaut, date: '' }, marge) : null;
  const tauxChange = devise === 'CHF' ? 1 : applique?.taux ?? 0;
  const sourceTaux = devise === 'CHF' ? undefined : officiel ? applique!.source : tauxChange ? 'défaut' : undefined;
  if (devise !== 'CHF' && !tauxChange) incertains.add('devise'); // aucun taux connu pour cette devise
  const montantOrigine = montant ?? 0;
  const montantTTC = arrondi2(montantOrigine * tauxChange);
  // Sans taux de change connu, la TVA en CHF sera calculée quand le taux sera saisi.
  const montantTVA = !tauxChange
    ? undefined
    : ex.montantTVA !== undefined
      ? arrondi2(ex.montantTVA * tauxChange)
      : ex.tauxTVA
        ? tvaIncluse(montantTTC, ex.tauxTVA)
        : undefined;

  await db.depenses.update(dep.id!, {
    fournisseur,
    date: ex.date,
    devise,
    montantOrigine,
    tauxChange,
    sourceTaux,
    montantTTC,
    tauxTVA: ex.tauxTVA,
    montantTVA,
    langue: ex.langue,
    categorieId: cat.categorieId,
    texteOCR: lecture.texte,
    apercu: lecture.apercu,
    analyse: 'ok',
    incertains: [...incertains],
    description: lecture.qr?.message ?? dep.description,
  });
}

/** Relance la lecture (après une erreur, ou pour repartir de zéro). */
export async function relancerAnalyse(id: number) {
  await db.depenses.update(id, { analyse: 'en_attente', erreurAnalyse: undefined });
  lancerFile();
}

// ------------------------------------------------------------ calculs et contrôles

/** Recalcule CHF et TVA après une modification de montant, devise, taux ou TVA. */
export function recalculer(d: Depense): Depense {
  const tauxChange = d.devise === 'CHF' ? 1 : d.tauxChange;
  const montantTTC = arrondi2(d.montantOrigine * tauxChange);
  return { ...d, tauxChange, montantTTC, montantTVA: d.tauxTVA ? tvaIncluse(montantTTC, d.tauxTVA) : 0 };
}

export function champsManquants(d: Depense): string[] {
  const m: string[] = [];
  if (!d.membreId) m.push('membre');
  if (!d.projetId) m.push('projet');
  if (!d.categorieId) m.push('catégorie');
  if (!d.date) m.push('date');
  if (!d.fournisseur.trim()) m.push('fournisseur');
  if (!(d.montantOrigine > 0)) m.push('montant');
  if (d.devise !== 'CHF' && !(d.tauxChange > 0)) m.push('taux de change');
  return m;
}

export function estDoublon(d: Depense, autres: Depense[]): Depense | undefined {
  if (!d.date || !d.montantOrigine) return undefined;
  const cle = cleFournisseur(d.fournisseur);
  return autres.find(
    (o) =>
      o.id !== d.id &&
      o.date === d.date &&
      Math.abs(o.montantOrigine - d.montantOrigine) < 0.005 &&
      (!cle || cleFournisseur(o.fournisseur) === cle),
  );
}

// ------------------------------------------------------------ taux de change

/** Enregistre le taux par défaut d'une devise et l'applique aux fiches en attente qui n'en ont pas. */
export async function enregistrerTaux(devise: Devise, taux: number) {
  const cfg = await lireConfig();
  await ecrireConfig({ derniersTaux: { ...cfg.derniersTaux, [devise]: taux } });
  if (!(taux > 0)) return;
  const enAttente = await db.depenses
    .where('statut').equals('a_valider')
    .filter((d) => d.devise === devise && !(d.tauxChange > 0))
    .toArray();
  for (const d of enAttente) {
    await db.depenses.put({ ...recalculer({ ...d, tauxChange: taux, sourceTaux: 'défaut' }), incertains: d.incertains.filter((c) => c !== 'devise') });
  }
}

// ------------------------------------------------------------ pièces et fournisseurs

/** Prochain numéro de pièce de l'année : « 2026-001 », « 2026-002 »… (à appeler dans une transaction). */
export async function attribuerPiece(annee: string): Promise<string> {
  const cfg = await lireConfig();
  const n = (cfg.compteursPieces?.[annee] ?? 0) + 1;
  await ecrireConfig({ compteursPieces: { ...cfg.compteursPieces, [annee]: n } });
  return `${annee}-${String(n).padStart(3, '0')}`;
}

/** Numéros qui ne doivent pas servir à reconnaître un fournisseur : ceux des membres, de la compagnie, les ambigus. */
function identifiantsAExclure(cfg: { ibanCompagnie?: string; identifiantsIgnores?: string[] }, membres: { iban: string }[]) {
  return new Set([
    ...(cfg.identifiantsIgnores ?? []),
    ...membres.filter((m) => m.iban).map((m) => `IBAN:${normaliserIban(m.iban)}`),
    ...(cfg.ibanCompagnie ? [`IBAN:${normaliserIban(cfg.ibanCompagnie)}`] : []),
  ]);
}

/**
 * Retient la catégorie du fournisseur et ses numéros (TVA, IBAN…) lus sur la facture.
 * Un numéro vu chez deux fournisseurs différents (ex. le n° de TVA de la compagnie imprimé
 * comme client) est mis de côté et ne sert plus à reconnaître personne.
 */
async function memoriserFournisseur(d: Depense) {
  const cle = cleFournisseur(d.fournisseur);
  if (!cle || !d.categorieId) return;
  const [cfg, membres, tous] = await Promise.all([lireConfig(), db.membres.toArray(), db.fournisseurs.toArray()]);
  const exclus = identifiantsAExclure(cfg, membres);
  const ids = (d.texteOCR ? trouverIdentifiants(d.texteOCR) : []).filter((i) => !exclus.has(i));
  const ambigus = ids.filter((i) => tous.some((f) => f.cle !== cle && f.identifiants?.includes(i)));
  if (ambigus.length) {
    await ecrireConfig({ identifiantsIgnores: [...new Set([...(cfg.identifiantsIgnores ?? []), ...ambigus])] });
    for (const f of tous.filter((f) => f.identifiants?.some((i) => ambigus.includes(i)))) {
      await db.fournisseurs.update(f.cle, { identifiants: f.identifiants!.filter((i) => !ambigus.includes(i)) });
    }
  }
  const avant = tous.find((f) => f.cle === cle);
  const garder = ids.filter((i) => !ambigus.includes(i));
  await db.fournisseurs.put({
    cle,
    nom: d.fournisseur.trim(),
    categorieId: d.categorieId,
    identifiants: [...new Set([...(avant?.identifiants ?? []), ...garder])],
  });
}

// ------------------------------------------------------------ validation

/** Enregistre une dépense vérifiée, mémorise la catégorie du fournisseur et range le fichier. */
export async function validerDepense(d: Depense): Promise<{ ok: boolean; manquants: string[]; rangement?: string }> {
  const manquants = champsManquants(d);
  if (manquants.length) return { ok: false, manquants };
  await memoriserFournisseur(d);
  if (d.devise !== 'CHF') {
    // Le premier taux saisi pour une devise devient le taux par défaut (modifiable dans Paramètres).
    // Ensuite on ne l'écrase plus : un taux calculé depuis un débit bancaire ne vaut que pour cette facture.
    const cfg = await lireConfig();
    if (!cfg.derniersTaux[d.devise]) await enregistrerTaux(d.devise, d.tauxChange);
  }
  const statut = d.statut === 'a_valider' ? 'a_rembourser' : d.statut;
  await db.transaction('rw', db.depenses, db.parametres, async () => {
    // numéro de pièce de l'année de la dépense (nouveau si l'année a changé)
    const piece = d.piece && d.piece.slice(0, 4) === d.date.slice(0, 4) ? d.piece : await attribuerPiece(d.date.slice(0, 4));
    await db.depenses.put({ ...d, piece, fournisseur: d.fournisseur.trim(), statut, incertains: [] });
  });
  let rangement: string | undefined;
  try {
    rangement = await rangerDepense(d.id!);
  } catch (e) {
    console.error(e);
    await db.depenses.update(d.id!, { rangement: 'a_synchroniser' });
    rangement = 'a_synchroniser';
  }
  return { ok: true, manquants: [], rangement };
}

/** Enregistre une modification d'une dépense déjà validée (et déplace son fichier si besoin). */
export async function enregistrerDepense(d: Depense) {
  if (d.statut === 'a_valider') {
    await db.depenses.put(d);
    return;
  }
  const r = await validerDepense(d);
  if (!r.ok) throw new Error(`Champs manquants : ${r.manquants.join(', ')}`);
  if (d.releveId) {
    const releve = await db.releves.get(d.releveId);
    if (releve) {
      const deps = await db.depenses.bulkGet(releve.depenseIds);
      const total = arrondi2(deps.reduce((s, x) => s + (x?.montantTTC ?? 0), 0));
      await db.releves.update(releve.id!, { total });
    }
  }
}

export async function supprimerDepense(d: Depense) {
  if (d.releveId) throw new Error('Cette dépense fait partie d’un relevé : annulez le relevé avant de la supprimer.');
  if (d.cheminRange) await retirerFichier(d).catch(() => undefined);
  await db.depenses.delete(d.id!);
}
