import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type Depense, type StatutDepense } from '../db';
import { useReferentiels } from '../hooks';
import { enregistrerDepense, estDoublon } from '../lib/depenses';
import { excelDepenses, telecharger } from '../lib/exports';
import { arrondi2, aujourdhui, formatDate, formatMontant } from '../lib/money';
import { normaliser } from '../lib/text';
import { FicheDepense } from '../components/FicheDepense';

const LIB_STATUT: Record<StatutDepense, string> = {
  a_valider: 'À vérifier',
  a_rembourser: 'À rembourser',
  rembourse: 'Remboursé',
};

export function Depenses() {
  const { membres, projets, categories } = useReferentiels();
  const toutes = useLiveQuery(() => db.depenses.orderBy('date').reverse().toArray(), []) ?? [];
  const [f, setF] = useState({ membre: 0, projet: 0, categorie: 0, statut: '' as '' | StatutDepense, du: '', au: '', q: '' });
  const [ouverte, setOuverte] = useState<number>();

  const nom = useMemo(
    () => ({
      m: new Map(membres.map((x) => [x.id, x.nom])),
      p: new Map(projets.map((x) => [x.id, x.nom])),
      c: new Map(categories.map((x) => [x.id, x.nom])),
    }),
    [membres, projets, categories],
  );

  const liste = toutes.filter((d) => {
    if (d.statut === 'a_valider' && f.statut !== 'a_valider') return false;
    if (f.membre && d.membreId !== f.membre) return false;
    if (f.projet && d.projetId !== f.projet) return false;
    if (f.categorie && d.categorieId !== f.categorie) return false;
    if (f.statut && d.statut !== f.statut) return false;
    if (f.du && d.date < f.du) return false;
    if (f.au && d.date > f.au) return false;
    if (f.q) {
      const q = normaliser(f.q);
      const champ = normaliser([d.piece ?? '', d.fournisseur, d.description, d.texteOCR ?? '', d.montantOrigine.toFixed(2)].join(' '));
      if (!champ.includes(q)) return false;
    }
    return true;
  });
  const total = arrondi2(liste.reduce((s, d) => s + d.montantTTC, 0));
  const courante = toutes.find((d) => d.id === ouverte);

  const sel = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLSelectElement | HTMLInputElement>) =>
    setF({ ...f, [k]: ['membre', 'projet', 'categorie'].includes(k) ? Number(e.target.value) : e.target.value });

  return (
    <>
      <section className="panneau filtres">
        <input className="recherche" placeholder="Rechercher (n° de pièce, fournisseur, description, texte du ticket, montant)…" value={f.q} onChange={sel('q')} />
        <select value={f.membre} onChange={sel('membre')}>
          <option value={0}>Tous les membres</option>
          {membres.map((m) => <option key={m.id} value={m.id}>{m.nom}</option>)}
        </select>
        <select value={f.projet} onChange={sel('projet')}>
          <option value={0}>Tous les projets</option>
          {projets.map((p) => <option key={p.id} value={p.id}>{p.nom}</option>)}
        </select>
        <select value={f.categorie} onChange={sel('categorie')}>
          <option value={0}>Toutes catégories</option>
          {categories.map((c) => <option key={c.id} value={c.id}>{c.nom}</option>)}
        </select>
        <select value={f.statut} onChange={sel('statut')}>
          <option value="">Validées (tous statuts)</option>
          <option value="a_rembourser">À rembourser</option>
          <option value="rembourse">Remboursées</option>
          <option value="a_valider">À vérifier</option>
        </select>
        <label className="en-ligne">du <input type="date" value={f.du} max={aujourdhui()} onChange={sel('du')} /></label>
        <label className="en-ligne">au <input type="date" value={f.au} onChange={sel('au')} /></label>
      </section>

      <div className="titre-section">
        <h2>
          {liste.length} dépense{liste.length > 1 ? 's' : ''} · CHF {formatMontant(total)}
        </h2>
        <button className="bouton secondaire" disabled={!liste.length}
          onClick={async () => telecharger(await excelDepenses(liste), `depenses_${aujourdhui()}.xlsx`)}>
          Exporter en Excel
        </button>
      </div>

      <div className="tableau-defilant">
        <table className="tableau">
          <thead>
            <tr>
              <th>Pièce</th><th>Date</th><th>Fournisseur</th><th>Membre</th><th>Projet</th><th>Catégorie</th>
              <th className="nombre">Montant</th><th>Statut</th><th>Rangé</th>
            </tr>
          </thead>
          <tbody>
            {liste.map((d) => (
              <tr key={d.id} onClick={() => setOuverte(d.id)} className="cliquable">
                <td className="mono">{d.piece ?? '—'}</td>
                <td>{formatDate(d.date)}</td>
                <td>{d.fournisseur}{d.description && <span className="discret"> — {d.description}</span>}</td>
                <td>{nom.m.get(d.membreId) ?? '—'}</td>
                <td>{nom.p.get(d.projetId) ?? '—'}</td>
                <td>{nom.c.get(d.categorieId) ?? '—'}</td>
                <td className="nombre">
                  {formatMontant(d.montantTTC)}
                  {d.devise !== 'CHF' && <div className="discret">{formatMontant(d.montantOrigine)} {d.devise}</div>}
                </td>
                <td><span className={`etiquette ${d.statut}`}>{LIB_STATUT[d.statut]}</span></td>
                <td>{d.rangement === 'range' ? '✓' : d.rangement === 'a_synchroniser' ? 'en attente' : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {courante && (
        <Fenetre onFermer={() => setOuverte(undefined)}>
          <FicheDepense
            key={courante.id}
            depense={courante}
            doublon={estDoublon(courante, toutes)}
            mode={courante.statut === 'a_valider' ? 'validation' : 'edition'}
            onFermer={() => setOuverte(undefined)}
            onEnregistrer={async (d: Depense) => {
              await enregistrerDepense(d);
              setOuverte(undefined);
            }}
          />
          {courante.releveId && <p className="discret">Cette dépense fait partie d'un relevé : si vous la modifiez, le total du relevé est recalculé. Retéléchargez ensuite le PDF du relevé.</p>}
        </Fenetre>
      )}
    </>
  );
}

export function Fenetre({ children, onFermer }: { children: React.ReactNode; onFermer: () => void }) {
  return (
    <div className="voile" onClick={onFermer}>
      <div className="fenetre" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <button className="fermer" onClick={onFermer} aria-label="Fermer">×</button>
        {children}
      </div>
    </div>
  );
}
