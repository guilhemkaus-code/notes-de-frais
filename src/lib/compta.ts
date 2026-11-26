/**
 * Comptabilité par année (exercice) :
 *  - registre Excel (Informations, Pièces, Récapitulatif, Relevés, Contrôles) ;
 *  - contrôles avant de donner l'année au comptable ;
 *  - « dossier pour le comptable » : un zip avec le registre, les pièces numérotées et les relevés.
 */
import { db, type Categorie, type Config, type Depense, type Membre, type Projet, type Releve, lireConfig } from '../db';
import { estDoublon } from './depenses';
import { fournisseurDouteux } from './extract';
import { anneeDepense, ecrireDansDossier, nomReleve } from './filing';
import { formatIban } from './iban';
import { arrondi2, formatDate, formatMontant } from './money';
import { extension, nomFichier } from './naming';
import { pdfDuReleve } from './releves';
import { classeurXlsx, lettre, TYPE_XLSX, type Cellule, type Colonne, type Feuille } from './xlsx';
import { zipEnMemoire } from './zip';

export interface DonneesAnnee {
  annee: string;
  pieces: Depense[]; // validées, triées par numéro de pièce
  releves: Releve[]; // relevés qui contiennent au moins une pièce de l'année
  enBoite: Depense[]; // encore à vérifier
  membres: Map<number, Membre>;
  projets: Map<number, Projet>;
  categories: Categorie[];
  config: Config;
}

/** Années pour lesquelles il existe des dépenses validées (la plus récente d'abord). */
export async function anneesDisponibles(): Promise<string[]> {
  const deps = await db.depenses.where('statut').anyOf('a_rembourser', 'rembourse').toArray();
  const annees = new Set(deps.map(anneeDepense));
  annees.add(String(new Date().getFullYear()));
  return [...annees].filter((a) => /^\d{4}$/.test(a)).sort().reverse();
}

export async function donneesAnnee(annee: string): Promise<DonneesAnnee> {
  const [deps, releves, membres, projets, categories, config] = await Promise.all([
    db.depenses.toArray(),
    db.releves.toArray(),
    db.membres.toArray(),
    db.projets.toArray(),
    db.categories.toArray(),
    lireConfig(),
  ]);
  const pieces = deps
    .filter((d) => d.statut !== 'a_valider' && anneeDepense(d) === annee)
    .sort((a, b) => (a.piece ?? '').localeCompare(b.piece ?? '') || a.date.localeCompare(b.date));
  const ids = new Set(pieces.map((d) => d.id));
  return {
    annee,
    pieces,
    releves: releves.filter((r) => r.depenseIds.some((id) => ids.has(id))).sort((a, b) => a.numero.localeCompare(b.numero)),
    enBoite: deps.filter((d) => d.statut === 'a_valider' && (!d.date || d.date.startsWith(annee))),
    membres: new Map(membres.map((m) => [m.id!, m])),
    projets: new Map(projets.map((p) => [p.id!, p])),
    categories,
    config,
  };
}

// ------------------------------------------------------------------ contrôles

export interface Controle {
  niveau: 'ok' | 'attention' | 'info';
  titre: string;
  detail?: string;
}

const liste = (deps: Depense[]) => deps.map((d) => d.piece ?? d.fournisseur).join(', ');
const pluriel = (n: number, s: string, p = `${s}s`) => `${n} ${n > 1 ? p : s}`;

export function controler(d: DonneesAnnee): Controle[] {
  const c: Controle[] = [];
  const somme = (x: Depense[]) => arrondi2(x.reduce((s, y) => s + y.montantTTC, 0));

  if (d.enBoite.length) {
    c.push({ niveau: 'attention', titre: `${pluriel(d.enBoite.length, 'justificatif')} encore dans la boîte de réception`, detail: 'À vérifier et valider avant de clôturer l’année.' });
  } else c.push({ niveau: 'ok', titre: 'Boîte de réception vide' });

  const sansReleve = d.pieces.filter((p) => p.statut === 'a_rembourser' && !p.releveId);
  if (sansReleve.length) {
    c.push({ niveau: 'info', titre: `${pluriel(sansReleve.length, 'dépense')} pas encore dans un relevé : CHF ${formatMontant(somme(sansReleve))}`, detail: `Montant dû aux membres. Pièces : ${liste(sansReleve)}` });
  }
  const aPayer = d.releves.filter((r) => !r.dateRemboursement);
  if (aPayer.length) {
    c.push({ niveau: 'attention', titre: `${pluriel(aPayer.length, 'relevé émis', 'relevés émis')} mais pas encore payé${aPayer.length > 1 ? 's' : ''} : CHF ${formatMontant(arrondi2(aPayer.reduce((s, r) => s + r.total, 0)))}`, detail: aPayer.map((r) => r.numero).join(', ') });
  } else if (d.releves.length) c.push({ niveau: 'ok', titre: 'Tous les relevés sont payés' });

  const doublons = d.pieces.filter((p) => estDoublon(p, d.pieces));
  if (doublons.length) c.push({ niveau: 'attention', titre: `${pluriel(doublons.length, 'pièce')} en double possible (même date, montant et fournisseur)`, detail: liste(doublons) });
  else c.push({ niveau: 'ok', titre: 'Aucun doublon détecté' });

  const sansFichier = d.pieces.filter((p) => !p.fichier);
  if (sansFichier.length) c.push({ niveau: 'attention', titre: `${pluriel(sansFichier.length, 'pièce')} sans justificatif`, detail: liste(sansFichier) });
  else c.push({ niveau: 'ok', titre: 'Chaque pièce a son justificatif' });

  const douteux = d.pieces.filter((p) => fournisseurDouteux(p.fournisseur));
  if (douteux.length) c.push({ niveau: 'attention', titre: `${pluriel(douteux.length, 'fournisseur')} à vérifier (nom qui ressemble à un en-tête de facture)`, detail: liste(douteux) });

  const manuels = d.pieces.filter((p) => p.devise !== 'CHF' && p.sourceTaux === 'manuel');
  if (manuels.length) c.push({ niveau: 'info', titre: `${pluriel(manuels.length, 'pièce')} en devise avec un taux saisi à la main`, detail: liste(manuels) });

  const incoherents = d.releves.filter((r) => {
    const deps = d.pieces.filter((p) => r.depenseIds.includes(p.id!));
    return deps.length === r.depenseIds.length && Math.abs(somme(deps) - r.total) >= 0.005;
  });
  if (incoherents.length) c.push({ niveau: 'attention', titre: `${pluriel(incoherents.length, 'relevé')} dont le total ne correspond plus à ses pièces`, detail: `${incoherents.map((r) => r.numero).join(', ')} : une pièce a été modifiée après le relevé.` });
  else if (d.releves.length) c.push({ niveau: 'ok', titre: 'Totaux des relevés = somme de leurs pièces' });

  const max = d.config.compteursPieces?.[d.annee] ?? 0;
  const presents = new Set(d.pieces.map((p) => p.piece));
  const manquants = Array.from({ length: max }, (_, i) => `${d.annee}-${String(i + 1).padStart(3, '0')}`).filter((n) => !presents.has(n));
  if (manquants.length) c.push({ niveau: 'info', titre: `${pluriel(manquants.length, 'numéro')} de pièce non utilisé${manquants.length > 1 ? 's' : ''} (dépense supprimée ou changée d’année)`, detail: manquants.join(', ') });
  else if (d.pieces.length) c.push({ niveau: 'ok', titre: `Numérotation continue de ${d.annee}-001 à ${d.annee}-${String(max).padStart(3, '0')}` });

  const nonRanges = d.pieces.filter((p) => p.fichier && p.rangement !== 'range');
  if (nonRanges.length) c.push({ niveau: 'info', titre: `${pluriel(nonRanges.length, 'fichier')} pas encore rangé${nonRanges.length > 1 ? 's' : ''} dans le dossier du PC`, detail: liste(nonRanges) });

  return c;
}

// ------------------------------------------------------------------ registre Excel

const STATUT: Record<Depense['statut'], string> = { a_valider: 'À vérifier', a_rembourser: 'À rembourser', rembourse: 'Remboursé' };

export async function registreAnnee(d: DonneesAnnee): Promise<Uint8Array<ArrayBuffer>> {
  const tva = d.config.gererTVA;
  const cat = new Map(d.categories.map((c) => [c.id!, c.nom]));
  const rel = new Map(d.releves.map((r) => [r.id!, r]));
  const nomCat = (p: Depense) => (p.categorieId ? cat.get(p.categorieId) : '') ?? '';
  const total = arrondi2(d.pieces.reduce((s, p) => s + p.montantTTC, 0));
  const rembourse = arrondi2(d.pieces.filter((p) => p.statut === 'rembourse').reduce((s, p) => s + p.montantTTC, 0));
  const marge = d.config.margeChange ?? 0;

  // --- Pièces
  const colPieces: Colonne[] = [
    { titre: 'N° pièce', largeur: 10 },
    { titre: 'Date', largeur: 11, format: 'date' },
    { titre: 'Membre', largeur: 18 },
    { titre: 'Projet', largeur: 16 },
    { titre: 'Catégorie', largeur: 19 },
    { titre: 'Fournisseur', largeur: 28 },
    { titre: 'Description', largeur: 24 },
    { titre: 'Devise', largeur: 7 },
    { titre: 'Montant devise', largeur: 14, format: 'montant' },
    { titre: 'Taux', largeur: 9, format: 'taux' },
    { titre: 'Source du taux', largeur: 20 },
    { titre: 'Montant CHF', largeur: 13, format: 'montant' },
    ...(tva ? [{ titre: 'Taux TVA %', largeur: 10, format: 'nombre' as const }, { titre: 'TVA CHF', largeur: 10, format: 'montant' as const }] : []),
    { titre: 'Statut', largeur: 13 },
    { titre: 'Relevé', largeur: 13 },
    { titre: 'Payé le', largeur: 11, format: 'date' },
    { titre: 'Fichier', largeur: 50 },
  ];
  const lignesPieces: Cellule[][] = d.pieces.map((p) => {
    const r = p.releveId ? rel.get(p.releveId) : undefined;
    return [
      p.piece ?? '',
      p.date,
      p.membreId ? d.membres.get(p.membreId)?.nom ?? '' : '',
      p.projetId ? d.projets.get(p.projetId)?.nom ?? '' : '',
      nomCat(p),
      p.fournisseur,
      p.description,
      p.devise,
      p.montantOrigine,
      p.devise === 'CHF' ? null : p.tauxChange,
      p.devise === 'CHF' ? null : p.sourceTaux ?? '',
      p.montantTTC,
      ...(tva ? [p.tauxTVA ?? null, p.montantTVA ?? 0] : []),
      STATUT[p.statut],
      r?.numero ?? '',
      r?.dateRemboursement ?? '',
      `Pièces/${nomPiece(p, nomCat(p))}`,
    ];
  });
  const iCHF = colPieces.findIndex((c) => c.titre === 'Montant CHF');
  const CHF = `'Pièces'!$${lettre(iCHF)}$2:$${lettre(iCHF)}$${d.pieces.length + 1}`;
  const plage = (titre: string) => {
    const i = colPieces.findIndex((c) => c.titre === titre);
    return `'Pièces'!$${lettre(i)}$2:$${lettre(i)}$${d.pieces.length + 1}`;
  };

  // --- Récapitulatif (formules liées à la feuille Pièces, avec les valeurs déjà calculées)
  const recap: Cellule[][] = [];
  const titre = (t: string) => recap.push([{ valeur: t, gras: true }]);
  titre('Par catégorie');
  recap.push([{ valeur: 'Catégorie', gras: true }, { valeur: 'Pièces', gras: true }, { valeur: 'Montant CHF', gras: true }]);
  for (const c of d.categories) {
    const x = d.pieces.filter((p) => p.categorieId === c.id);
    if (!x.length) continue;
    recap.push([
      c.nom,
      { valeur: x.length, formule: `COUNTIF(${plage('Catégorie')},"${c.nom}")` },
      { valeur: arrondi2(x.reduce((s, p) => s + p.montantTTC, 0)), formule: `SUMIF(${plage('Catégorie')},"${c.nom}",${CHF})`, format: 'montant' },
    ]);
  }
  recap.push([{ valeur: 'Total', gras: true }, { valeur: d.pieces.length, gras: true }, { valeur: total, formule: `SUM(${CHF})`, gras: true, format: 'montant' }]);
  recap.push([]);

  titre('Par projet');
  const cats = d.categories.filter((c) => d.pieces.some((p) => p.categorieId === c.id));
  recap.push([{ valeur: 'Projet', gras: true }, ...cats.map((c) => ({ valeur: c.nom, gras: true })), { valeur: 'Total CHF', gras: true }]);
  const projetsAnnee = [...new Set(d.pieces.map((p) => p.projetId))];
  for (const pid of projetsAnnee) {
    const nom = pid ? d.projets.get(pid)?.nom ?? '' : '';
    const x = d.pieces.filter((p) => p.projetId === pid);
    recap.push([
      nom,
      ...cats.map((c) => ({
        valeur: arrondi2(x.filter((p) => p.categorieId === c.id).reduce((s, p) => s + p.montantTTC, 0)),
        formule: `SUMIFS(${CHF},${plage('Projet')},"${nom}",${plage('Catégorie')},"${c.nom}")`,
        format: 'montant' as const,
      })),
      { valeur: arrondi2(x.reduce((s, p) => s + p.montantTTC, 0)), formule: `SUMIF(${plage('Projet')},"${nom}",${CHF})`, format: 'montant', gras: true },
    ]);
  }
  recap.push([]);

  titre('Par membre');
  recap.push([{ valeur: 'Membre', gras: true }, { valeur: 'Total CHF', gras: true }, { valeur: 'Remboursé', gras: true }, { valeur: 'Reste dû', gras: true }]);
  for (const mid of [...new Set(d.pieces.map((p) => p.membreId))]) {
    const nom = mid ? d.membres.get(mid)?.nom ?? '' : '';
    const x = d.pieces.filter((p) => p.membreId === mid);
    const t = arrondi2(x.reduce((s, p) => s + p.montantTTC, 0));
    const r = arrondi2(x.filter((p) => p.statut === 'rembourse').reduce((s, p) => s + p.montantTTC, 0));
    recap.push([nom, { valeur: t, format: 'montant' }, { valeur: r, format: 'montant' }, { valeur: arrondi2(t - r), format: 'montant' }]);
  }

  // --- Relevés
  const colReleves: Colonne[] = [
    { titre: 'Relevé', largeur: 13 },
    { titre: 'Membre', largeur: 18 },
    { titre: 'IBAN', largeur: 28 },
    { titre: 'Date du relevé', largeur: 13, format: 'date' },
    { titre: 'Pièces', largeur: 40 },
    { titre: 'Total CHF', largeur: 12, format: 'montant' },
    { titre: 'Payé le', largeur: 11, format: 'date' },
    { titre: 'Référence du paiement', largeur: 26 },
    { titre: 'Fichier', largeur: 36 },
  ];
  const lignesReleves: Cellule[][] = d.releves.map((r) => {
    const m = d.membres.get(r.membreId);
    const pieces = d.pieces.filter((p) => r.depenseIds.includes(p.id!)).map((p) => p.piece).join(', ');
    return [r.numero, m?.nom ?? '', m?.iban ? formatIban(m.iban) : '', r.date, pieces, r.total, r.dateRemboursement ?? '', r.refPaiement ?? '', `Relevés/${nomReleve(r.numero, m?.nom ?? '')}`];
  });

  // --- Contrôles
  const ctrl = controler(d);
  const lignesCtrl: Cellule[][] = ctrl.map((c) => [{ ok: 'OK', attention: 'À vérifier', info: 'Info' }[c.niveau], c.titre, c.detail ?? '']);

  // --- Informations
  const info: Cellule[][] = [
    ['Compagnie', d.config.nomCompagnie],
    ['Exercice', `${d.annee} (01.01.${d.annee} – 31.12.${d.annee})`],
    ['Registre établi le', formatDate(new Date().toISOString().slice(0, 10))],
    ['Monnaie', 'CHF'],
    ['Nombre de pièces', d.pieces.length],
    ['Total des dépenses', { valeur: total, format: 'montant' }],
    ['dont remboursé aux membres', { valeur: rembourse, format: 'montant' }],
    ['dont encore dû aux membres', { valeur: arrondi2(total - rembourse), format: 'montant' }],
    [],
    [{ valeur: 'Conventions', gras: true }],
    ['Pièces', `Numérotées ${d.annee}-001, ${d.annee}-002… dans l'ordre de validation ; l'année est celle de la date du justificatif.`],
    ['Justificatifs', 'Dossier « Pièces » : un fichier par pièce, nommé par son numéro.'],
    ['Devises', `Converties en CHF au taux officiel de la Banque centrale européenne du jour de la facture${marge ? `, majoré de ${marge} %` : ''} (colonne « Source du taux »). « manuel » = montant réellement débité, saisi à la main.`],
    ['Remboursements', 'Regroupés en relevés (NF-…) par membre, payés par virement : date et référence dans la feuille « Relevés ».'],
    ['TVA', tva ? 'TVA incluse indiquée par pièce.' : 'Non récupérée par la compagnie : montants TTC.'],
    ['Contrôles', `${ctrl.filter((x) => x.niveau === 'attention').length} point(s) à vérifier, voir la feuille « Contrôles ».`],
  ];

  const feuilles: Feuille[] = [
    { nom: 'Informations', colonnes: [{ titre: `Registre des notes de frais ${d.annee}`, largeur: 30 }, { titre: '', largeur: 100 }], lignes: info, tableau: false },
    { nom: 'Pièces', colonnes: colPieces, lignes: lignesPieces },
    {
      nom: 'Récapitulatif',
      colonnes: [{ titre: `Récapitulatif ${d.annee}`, largeur: 26 }, ...Array.from({ length: Math.max(3, cats.length + 1) }, () => ({ titre: '', largeur: 18 }))],
      lignes: recap,
      tableau: false,
    },
    { nom: 'Relevés', colonnes: colReleves, lignes: lignesReleves },
    { nom: 'Contrôles', colonnes: [{ titre: 'État', largeur: 11 }, { titre: 'Contrôle', largeur: 70 }, { titre: 'Détail', largeur: 70 }], lignes: lignesCtrl },
  ];
  return classeurXlsx(feuilles);
}

/** Nom du fichier d'une pièce dans le dossier comptable. */
function nomPiece(p: Depense, categorie: string) {
  return nomFichier(
    { piece: p.piece, date: p.date, fournisseur: p.fournisseur, categorie, montant: p.montantOrigine, devise: p.devise },
    extension(p.fichier?.nom ?? '', p.fichier?.type ?? ''),
  );
}

// ------------------------------------------------------------------ dossier pour le comptable

export async function dossierComptable(annee: string): Promise<{ blob: Blob; nom: string }> {
  const d = await donneesAnnee(annee);
  const cat = new Map(d.categories.map((c) => [c.id!, c.nom]));
  const fichiers: [string, Uint8Array<ArrayBuffer> | string | Blob][] = [
    [`Registre ${annee}.xlsx`, await registreAnnee(d)],
    ['Lisez-moi.txt', lisezMoi(d)],
  ];
  for (const p of d.pieces) {
    if (p.fichier) fichiers.push([`Pièces/${nomPiece(p, p.categorieId ? cat.get(p.categorieId) ?? '' : '')}`, p.fichier.blob]);
  }
  for (const r of d.releves) {
    const pdf = await pdfDuReleve(r.id!, false); // les justificatifs sont déjà dans Pièces/
    fichiers.push([`Relevés/${pdf.nom}`, pdf.blob]);
  }
  const zip = await zipEnMemoire(fichiers);
  const compagnie = d.config.nomCompagnie.replace(/[<>:"/\\|?*]/g, '').trim();
  return { blob: zip.blob(), nom: `Comptabilité ${annee} - ${compagnie}.zip` };
}

function lisezMoi(d: DonneesAnnee): string {
  const total = arrondi2(d.pieces.reduce((s, p) => s + p.montantTTC, 0));
  return [
    `Notes de frais ${d.annee} — ${d.config.nomCompagnie}`,
    `Préparé le ${formatDate(new Date().toISOString().slice(0, 10))}`,
    '',
    `Registre ${d.annee}.xlsx`,
    '  Informations   : conventions (numérotation, conversion des devises, TVA)',
    '  Pièces         : une ligne par justificatif, numéro de pièce, montant CHF, relevé et date de paiement',
    '  Récapitulatif  : totaux par catégorie, par projet et par membre (formules liées à « Pièces »)',
    '  Relevés        : remboursements versés aux membres (IBAN, date, référence du virement)',
    '  Contrôles      : vérifications faites avant l’envoi',
    '',
    `Pièces/   : ${d.pieces.length} justificatifs, nommés « numéro de pièce_date_catégorie_fournisseur_montant »`,
    `Relevés/  : ${d.releves.length} relevés de remboursement signables (PDF)`,
    '',
    `Total des dépenses ${d.annee} : CHF ${formatMontant(total)}`,
    '',
  ].join('\r\n');
}

// ------------------------------------------------------------------ registre tenu à jour dans le dossier

const empreintes = new Map<string, string>();

function empreinte(d: DonneesAnnee): string {
  const s = JSON.stringify([
    d.pieces.map((p) => [p.piece, p.date, p.membreId, p.projetId, p.categorieId, p.fournisseur, p.description, p.montantOrigine, p.tauxChange, p.sourceTaux, p.montantTTC, p.montantTVA, p.statut, p.releveId, p.rangement]),
    d.releves.map((r) => [r.numero, r.total, r.dateRemboursement, r.refPaiement, r.depenseIds]),
    d.enBoite.length,
    [...d.membres.values()].map((m) => [m.nom, m.iban]),
    [...d.projets.values()].map((p) => p.nom),
    d.categories.map((c) => c.nom),
    [d.config.nomCompagnie, d.config.gererTVA, d.config.margeChange, d.config.compteursPieces?.[d.annee]],
  ]);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16);
}

/**
 * Écrit « <année>/Registre <année>.xlsx » dans le dossier pour chaque année qui a changé.
 * Si le fichier est ouvert dans Excel, l'écriture échoue : on réessaiera au prochain changement.
 */
export async function ecrireRegistres(): Promise<void> {
  for (const annee of await anneesDisponibles()) {
    const d = await donneesAnnee(annee);
    if (!d.pieces.length) continue;
    const e = empreinte(d);
    if (empreintes.get(annee) === e) continue;
    try {
      const ok = await ecrireDansDossier([annee], `Registre ${annee}.xlsx`, new Blob([await registreAnnee(d)], { type: TYPE_XLSX }));
      if (ok) empreintes.set(annee, e);
    } catch (err) {
      console.warn(`Registre ${annee} non écrit (ouvert dans Excel ?)`, err);
    }
  }
}
