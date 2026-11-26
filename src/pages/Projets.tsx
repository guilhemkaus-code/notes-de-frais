import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type Projet } from '../db';
import { useReferentiels } from '../hooks';
import { rerangerLiees } from '../lib/filing';
import { arrondi2, formatMontant } from '../lib/money';

const vide: Projet = { nom: '', saison: '', actif: true };

/** Liste et modification des projets (le bilan par année est dans Comptabilité). */
export function Projets() {
  const { projets } = useReferentiels();
  const depenses = useLiveQuery(() => db.depenses.where('statut').anyOf('a_rembourser', 'rembourse').toArray(), []) ?? [];
  const [edition, setEdition] = useState<Projet | null>(null);

  const enregistrer = async () => {
    if (!edition?.nom.trim()) return;
    const p = { ...edition, nom: edition.nom.trim() };
    const ancien = p.id ? await db.projets.get(p.id) : undefined;
    const id = await db.projets.put(p);
    setEdition(null);
    if (ancien && ancien.nom !== p.nom) void rerangerLiees('projetId', id); // le dossier porte le nom du projet
  };

  const total = (id?: number) => arrondi2(depenses.filter((d) => d.projetId === id).reduce((s, d) => s + d.montantTTC, 0));

  return (
    <>
      <div className="titre-section">
        <h2>Projets et spectacles</h2>
        <button className="bouton" onClick={() => setEdition({ ...vide })}>Ajouter un projet</button>
      </div>

      {edition && (
        <div className="sous-panneau">
          <div className="grille trois">
            <label>
              Nom du projet
              <input autoFocus value={edition.nom} placeholder="ex. Tournée 2026" onChange={(e) => setEdition({ ...edition, nom: e.target.value })} />
            </label>
            <label>
              Saison (facultatif)
              <input value={edition.saison ?? ''} placeholder="2026-2027" onChange={(e) => setEdition({ ...edition, saison: e.target.value })} />
            </label>
            <label className="case">
              <input type="checkbox" checked={edition.actif} onChange={(e) => setEdition({ ...edition, actif: e.target.checked })} />
              En cours (proposé lors des imports)
            </label>
          </div>
          <div className="actions">
            <button className="bouton secondaire" onClick={() => setEdition(null)}>Annuler</button>
            <button className="bouton" onClick={enregistrer} disabled={!edition.nom.trim()}>Enregistrer</button>
          </div>
        </div>
      )}

      {!projets.length && !edition && <p className="discret">Aucun projet pour l'instant.</p>}
      <div className="cartes">
        {projets.map((p) => (
          <article key={p.id} className={`carte${p.actif ? '' : ' inactif'}`} onClick={() => setEdition({ ...p })}>
            <h3>{p.nom}</h3>
            {p.saison && <p className="discret">{p.saison}</p>}
            <p>Total : <strong>CHF {formatMontant(total(p.id))}</strong></p>
          </article>
        ))}
      </div>
    </>
  );
}
