import { db, lireConfig, type Depense } from '../db';
import { versXlsx, type Cellule, type Colonne } from './xlsx';

const STATUTS: Record<Depense['statut'], string> = {
  a_valider: 'À valider',
  a_rembourser: 'À rembourser',
  rembourse: 'Remboursé',
};

/** Export Excel des dépenses (vraies dates et montants, colonnes à la bonne largeur). */
export async function excelDepenses(depenses: Depense[]): Promise<Blob> {
  const [membres, projets, categories, releves, config] = await Promise.all([
    db.membres.toArray(),
    db.projets.toArray(),
    db.categories.toArray(),
    db.releves.toArray(),
    lireConfig(),
  ]);
  const tva = config.gererTVA;
  const m = new Map(membres.map((x) => [x.id, x.nom]));
  const p = new Map(projets.map((x) => [x.id, x.nom]));
  const c = new Map(categories.map((x) => [x.id, x.nom]));
  const r = new Map(releves.map((x) => [x.id, x]));
  const colonnes: Colonne[] = [
    { titre: 'N° pièce', largeur: 10 },
    { titre: 'Date', largeur: 11, format: 'date' },
    { titre: 'Membre', largeur: 18 },
    { titre: 'Projet', largeur: 16 },
    { titre: 'Catégorie', largeur: 14 },
    { titre: 'Fournisseur', largeur: 28 },
    { titre: 'Description', largeur: 28 },
    { titre: 'Devise', largeur: 7 },
    { titre: 'Montant origine', largeur: 14, format: 'montant' },
    { titre: 'Taux de change', largeur: 13, format: 'taux' },
    { titre: 'Source du taux', largeur: 18 },
    { titre: 'Montant CHF', largeur: 12, format: 'montant' },
    ...(tva ? [{ titre: 'Taux TVA %', largeur: 10, format: 'nombre' as const }, { titre: 'TVA CHF', largeur: 10, format: 'montant' as const }] : []),
    { titre: 'Statut', largeur: 14 },
    { titre: 'Relevé', largeur: 13 },
    { titre: 'Remboursé le', largeur: 12, format: 'date' },
    { titre: 'Fichier', largeur: 60 },
  ];
  const lignes: Cellule[][] = [...depenses]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((d) => {
      const rel = d.releveId ? r.get(d.releveId) : undefined;
      return [
        d.piece ?? '',
        d.date,
        m.get(d.membreId) ?? '',
        p.get(d.projetId) ?? '',
        c.get(d.categorieId) ?? '',
        d.fournisseur,
        d.description,
        d.devise,
        d.montantOrigine,
        d.devise === 'CHF' ? null : d.tauxChange,
        d.devise === 'CHF' ? null : d.sourceTaux ?? '',
        d.montantTTC,
        ...(tva ? [d.tauxTVA ?? null, d.montantTVA ?? 0] : []),
        STATUTS[d.statut],
        rel?.numero ?? '',
        rel?.dateRemboursement ?? '',
        d.cheminRange?.join('/') ?? '',
      ];
    });
  return versXlsx('Dépenses', colonnes, lignes);
}

export function telecharger(blob: Blob, nom: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nom;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function ouvrir(blob: Blob) {
  const url = URL.createObjectURL(blob);
  window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
