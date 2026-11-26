import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type Membre } from '../db';
import { rerangerLiees } from '../lib/filing';
import { formatIban, normaliserIban, validerIban } from '../lib/iban';
import { arrondi2, formatMontant } from '../lib/money';

const vide: Membre = { nom: '', iban: '', email: '', adresse: '', actif: true };

export function Membres() {
  const membres = useLiveQuery(() => db.membres.orderBy('nom').toArray(), []) ?? [];
  const depenses = useLiveQuery(() => db.depenses.where('statut').anyOf('a_rembourser', 'rembourse').toArray(), []) ?? [];
  const [edition, setEdition] = useState<Membre | null>(null);
  const [erreur, setErreur] = useState('');

  const totaux = (id?: number) => {
    const d = depenses.filter((x) => x.membreId === id);
    return {
      aRembourser: arrondi2(d.filter((x) => x.statut === 'a_rembourser').reduce((s, x) => s + x.montantTTC, 0)),
      rembourse: arrondi2(d.filter((x) => x.statut === 'rembourse').reduce((s, x) => s + x.montantTTC, 0)),
      n: d.length,
    };
  };

  const enregistrer = async () => {
    if (!edition) return;
    if (!edition.nom.trim()) return setErreur('Le nom est obligatoire.');
    if (edition.iban.trim()) {
      const v = validerIban(edition.iban);
      if (!v.ok) return setErreur(`IBAN : ${v.message}`);
    }
    const m = { ...edition, nom: edition.nom.trim(), iban: normaliserIban(edition.iban) };
    const ancien = m.id ? await db.membres.get(m.id) : undefined;
    const id = await db.membres.put(m);
    setEdition(null);
    setErreur('');
    if (ancien && ancien.nom !== m.nom) void rerangerLiees('membreId', id); // les noms de fichiers contiennent le membre
  };

  const ibanEtat = edition?.iban.trim() ? validerIban(edition.iban) : null;

  return (
    <>
      <div className="titre-section">
        <h2>Membres</h2>
        <button className="bouton" onClick={() => setEdition({ ...vide })}>Ajouter un membre</button>
      </div>

      {edition && (
        <div className="sous-panneau">
          <h3>{edition.id ? 'Modifier' : 'Nouveau membre'}</h3>
          <div className="grille deux">
            <label>
              Nom et prénom
              <input autoFocus value={edition.nom} onChange={(e) => setEdition({ ...edition, nom: e.target.value })} />
            </label>
            <label className={ibanEtat && !ibanEtat.ok ? 'invalide' : ''}>
              IBAN (pour le remboursement)
              <input
                value={edition.iban}
                placeholder="CH93 0076 2011 6238 5295 7"
                onChange={(e) => setEdition({ ...edition, iban: e.target.value })}
                onBlur={() => setEdition({ ...edition, iban: formatIban(edition.iban) })}
              />
              {ibanEtat && <small>{ibanEtat.ok ? '✓ IBAN valide' : ibanEtat.message}</small>}
            </label>
            <label>
              E-mail (facultatif)
              <input type="email" value={edition.email ?? ''} onChange={(e) => setEdition({ ...edition, email: e.target.value })} />
            </label>
            <label>
              Adresse (facultatif)
              <textarea rows={2} value={edition.adresse ?? ''} onChange={(e) => setEdition({ ...edition, adresse: e.target.value })} />
            </label>
            <label className="case">
              <input type="checkbox" checked={edition.actif} onChange={(e) => setEdition({ ...edition, actif: e.target.checked })} />
              Membre actif (proposé lors des imports)
            </label>
          </div>
          {erreur && <p className="alerte">{erreur}</p>}
          <div className="actions">
            <button className="bouton secondaire" onClick={() => { setEdition(null); setErreur(''); }}>Annuler</button>
            <button className="bouton" onClick={enregistrer}>Enregistrer</button>
          </div>
        </div>
      )}

      {!membres.length && !edition && <p className="discret">Aucun membre pour l'instant.</p>}
      <div className="cartes">
        {membres.map((m) => {
          const t = totaux(m.id);
          return (
            <article key={m.id} className={`carte${m.actif ? '' : ' inactif'}`} onClick={() => setEdition({ ...m, iban: formatIban(m.iban) })}>
              <h3>{m.nom}</h3>
              <p className="mono">{m.iban ? formatIban(m.iban) : <span className="alerte-texte">IBAN manquant</span>}</p>
              <p>
                À rembourser : <strong>CHF {formatMontant(t.aRembourser)}</strong>
                <br />
                <span className="discret">Déjà remboursé : CHF {formatMontant(t.rembourse)} · {t.n} dépense{t.n > 1 ? 's' : ''}</span>
              </p>
            </article>
          );
        })}
      </div>
    </>
  );
}
