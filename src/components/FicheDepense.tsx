import { useEffect, useState } from 'react';
import { DEVISES, type ChampIncertain, type Depense, type Devise } from '../db';
import { useConfig, useReferentiels, useUrlObjet } from '../hooks';
import { champsManquants, recalculer, relancerAnalyse, supprimerDepense } from '../lib/depenses';
import { avecMarge, tauxOfficiel } from '../lib/change';
import { ouvrir } from '../lib/exports';
import { arrondi2, formatDate, formatMontant, TAUX_TVA_SUISSE } from '../lib/money';

interface Props {
  depense: Depense;
  doublon?: Depense;
  mode: 'validation' | 'edition';
  onEnregistrer: (d: Depense) => Promise<void> | void;
  onFermer?: () => void;
  enCours?: { etape: string; fraction: number };
}

export function FicheDepense({ depense, doublon, mode, onEnregistrer, onFermer, enCours }: Props) {
  const { membres, projets, categories } = useReferentiels();
  const { gererTVA, derniersTaux, margeChange, tauxParInternet } = useConfig();
  const horsLigne = tauxParInternet === false;
  const [affecter, setAffecter] = useState(false);
  const [d, setD] = useState<Depense>(depense);
  const [occupe, setOccupe] = useState(false);
  const [erreur, setErreur] = useState('');
  const apercu = useUrlObjet(depense.apercu);

  // Quand l'analyse remplit la fiche, on reprend les valeurs.
  useEffect(() => setD(depense), [depense.analyse, depense.id, depense.statut, depense.rangement, depense.tauxChange, depense.sourceTaux]);

  const incertain = (c: ChampIncertain) => (d.incertains.includes(c) ? ' incertain' : '');
  const maj = (champ: ChampIncertain | null, modif: Partial<Depense>, recalc = false) =>
    setD((prev) => {
      const suivant = { ...prev, ...modif, incertains: champ ? prev.incertains.filter((x) => x !== champ) : prev.incertains };
      return recalc ? recalculer(suivant) : suivant;
    });

  // Taux officiel (BCE) du jour de la facture, sauf si le taux a été saisi à la main.
  const [chargementTaux, setChargementTaux] = useState(false);
  const chercherTaux = async (devise: Devise, date: string, forcer = false) => {
    if (devise === 'CHF') return;
    setChargementTaux(true);
    const t = await tauxOfficiel(devise, date || undefined);
    setChargementTaux(false);
    if (!t) return;
    setD((prev) =>
      prev.devise === devise && prev.date === date && (forcer || prev.sourceTaux !== 'manuel')
        ? (() => {
            const { taux, source } = avecMarge(t, margeChange);
            return recalculer({ ...prev, tauxChange: taux, sourceTaux: source, incertains: prev.incertains.filter((c) => c !== 'devise') });
          })()
        : prev,
    );
  };

  const analyseEnCours = d.analyse === 'en_attente' || d.analyse === 'en_cours';
  const manquants = champsManquants(d);

  const enregistrer = async () => {
    setOccupe(true);
    setErreur('');
    try {
      await onEnregistrer(d);
    } catch (e) {
      setErreur(e instanceof Error ? e.message : String(e));
    } finally {
      setOccupe(false);
    }
  };

  const supprimer = async () => {
    const msg = d.cheminRange
      ? 'Supprimer cette dépense ? Le fichier rangé dans le dossier du PC sera aussi supprimé.'
      : 'Supprimer cette dépense ?';
    if (!confirm(msg)) return;
    try {
      await supprimerDepense(d);
      onFermer?.();
    } catch (e) {
      setErreur(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <article className={`fiche${analyseEnCours ? ' en-analyse' : ''}`}>
      <button
        className="vignette"
        title="Ouvrir le justificatif original"
        onClick={() => d.fichier && ouvrir(d.fichier.blob)}
        disabled={!d.fichier}
      >
        {apercu ? <img src={apercu} alt="Justificatif" /> : <span className="vignette-vide">{d.fichier?.type === 'application/pdf' ? 'PDF' : 'Image'}</span>}
        <span className="vignette-nom">{d.fichier?.nom}</span>
      </button>

      <div className="fiche-corps">
        {analyseEnCours ? (
          <div className="analyse">
            <p>{d.analyse === 'en_cours' ? enCours?.etape || 'Lecture en cours…' : 'En attente de lecture…'}</p>
            <progress value={d.analyse === 'en_cours' ? enCours?.fraction ?? 0 : undefined} max={1} />
          </div>
        ) : (
          <>
            {d.analyse === 'erreur' && (
              <p className="alerte">
                Lecture impossible ({d.erreurAnalyse}). Remplissez la fiche à la main ou{' '}
                <button className="lien" onClick={() => relancerAnalyse(d.id!)}>relancez la lecture</button>.
              </p>
            )}
            {doublon && (
              <p className="alerte">
                Doublon possible : même date, montant et fournisseur qu'une dépense du {formatDate(doublon.date)}
                {doublon.statut !== 'a_valider' ? ' déjà enregistrée' : ' dans la boîte de réception'}.
              </p>
            )}
            <div className="affectation">
              {d.piece && <span className="piece" title="Numéro de pièce comptable">Pièce {d.piece}</span>}
              {affecter || !d.membreId || !d.projetId ? (
                <div className="grille">
                  <label>
                    Membre (a payé)
                    <select value={d.membreId ?? ''} onChange={(e) => maj(null, { membreId: Number(e.target.value) || undefined })}>
                      <option value="">—</option>
                      {membres.filter((m) => m.actif || m.id === d.membreId).map((m) => <option key={m.id} value={m.id}>{m.nom}</option>)}
                    </select>
                  </label>
                  <label>
                    Projet / spectacle
                    <select value={d.projetId ?? ''} onChange={(e) => maj(null, { projetId: Number(e.target.value) || undefined })}>
                      <option value="">—</option>
                      {projets.filter((p) => p.actif || p.id === d.projetId).map((p) => <option key={p.id} value={p.id}>{p.nom}</option>)}
                    </select>
                  </label>
                </div>
              ) : (
                <span>
                  Payé par <strong>{membres.find((m) => m.id === d.membreId)?.nom}</strong> · projet{' '}
                  <strong>{projets.find((p) => p.id === d.projetId)?.nom}</strong>{' '}
                  <button className="lien" onClick={() => setAffecter(true)}>modifier</button>
                </span>
              )}
            </div>
            <fieldset className={`segments${incertain('categorie')}`}>
              <legend>Catégorie</legend>
              {categories.map((c) => (
                <label key={c.id} className={d.categorieId === c.id ? 'choisi' : ''}>
                  <input
                    type="radio"
                    name={`categorie-${d.id}`}
                    checked={d.categorieId === c.id}
                    onChange={() => maj('categorie', { categorieId: c.id })}
                  />
                  {c.nom}
                </label>
              ))}
            </fieldset>
            <div className="grille">
              <label className={`large${incertain('fournisseur')}`}>
                Fournisseur
                <input value={d.fournisseur} onChange={(e) => maj('fournisseur', { fournisseur: e.target.value })} />
              </label>
              <label className={incertain('date')}>
                Date
                <input type="date" value={d.date} onChange={(e) => {
                  maj('date', { date: e.target.value });
                  void chercherTaux(d.devise, e.target.value);
                }} />
              </label>
              <label className={incertain('montant')}>
                Montant ({d.devise})
                <input
                  type="number" step="0.01" min="0" inputMode="decimal"
                  value={d.montantOrigine || ''}
                  onChange={(e) => maj('montant', { montantOrigine: Number(e.target.value) || 0 }, true)}
                />
              </label>
              <label className={incertain('devise')}>
                Devise
                <select value={d.devise} onChange={(e) => {
                  const devise = e.target.value as Devise;
                  maj('devise', {
                    devise,
                    tauxChange: devise === 'CHF' ? 1 : derniersTaux[devise] ?? 0,
                    sourceTaux: devise === 'CHF' || !derniersTaux[devise] ? undefined : 'défaut',
                  }, true);
                  void chercherTaux(devise, d.date, true);
                }}>
                  {DEVISES.map((x) => <option key={x}>{x}</option>)}
                </select>
              </label>
              {d.devise !== 'CHF' && (
                <>
                  <label className={incertain('devise')} title={`Combien de francs vaut 1 ${d.devise}`}>
                    Taux : 1 {d.devise} = ? CHF
                    <input
                      type="number" step="0.0001" min="0" inputMode="decimal"
                      value={d.tauxChange || ''}
                      onChange={(e) => maj('devise', { tauxChange: Number(e.target.value) || 0, sourceTaux: 'manuel' }, true)}
                    />
                  </label>
                  <label className={incertain('devise')}>
                    ou débité en CHF
                    <input
                      type="number" step="0.01" min="0" inputMode="decimal"
                      value={d.montantTTC || ''}
                      disabled={!(d.montantOrigine > 0)}
                      onChange={(e) => {
                        const chf = Number(e.target.value) || 0;
                        const taux = d.montantOrigine > 0 ? Math.round((chf / d.montantOrigine) * 1e6) / 1e6 : 0;
                        maj('devise', { tauxChange: taux, sourceTaux: 'manuel' }, true);
                      }}
                    />
                  </label>
                  <p className="discret large">
                    {chargementTaux ? (
                      <>Recherche du taux officiel…</>
                    ) : d.sourceTaux?.startsWith('BCE') ? (
                      <>Taux officiel {d.sourceTaux}. À changer seulement pour rembourser le montant exact débité sur le compte du membre.</>
                    ) : d.sourceTaux === 'manuel' ? (
                      <>Taux saisi à la main.{' '}
                        <button className="lien" onClick={() => chercherTaux(d.devise, d.date, true)}>Reprendre le taux officiel</button></>
                    ) : d.tauxChange > 0 ? (
                      horsLigne ? <>Taux de secours (Réglages → Taux de change).</> : <>Taux par défaut (pas d'internet) : il sera remplacé par le taux officiel du jour de la facture dès que l'ordinateur sera connecté.</>
                    ) : (
                      <>Aucun taux connu pour {d.devise} : {horsLigne ? 'indiquez le taux ou le montant débité en CHF (ou des taux de secours dans Réglages).' : 'connectez l’ordinateur à internet, ou indiquez le taux (ou le montant débité en CHF).'}</>
                    )}
                  </p>
                </>
              )}
              {gererTVA && (
                <>
                  <label className={incertain('tva')}>
                    Taux TVA %
                    <input
                      type="number" step="0.1" min="0" max="30" list="taux-tva"
                      value={d.tauxTVA ?? ''}
                      onChange={(e) => maj('tva', { tauxTVA: e.target.value === '' ? undefined : Number(e.target.value) }, true)}
                    />
                  </label>
                  <label className={incertain('tva')}>
                    dont TVA (CHF)
                    <input
                      type="number" step="0.01" min="0"
                      value={d.montantTVA ?? ''}
                      onChange={(e) => maj('tva', { montantTVA: e.target.value === '' ? undefined : arrondi2(Number(e.target.value)) })}
                    />
                  </label>
                </>
              )}
              <label className="large">
                Description (facultatif)
                <input value={d.description} placeholder="ex. vis et colle pour le décor de l'acte 2" onChange={(e) => maj(null, { description: e.target.value })} />
              </label>
            </div>
            <datalist id="taux-tva">{TAUX_TVA_SUISSE.map((t) => <option key={t} value={t} />)}</datalist>

            <div className="fiche-pied">
              <div className="total">
                À rembourser : <strong>CHF {formatMontant(d.montantTTC)}</strong>
                {d.cheminRange && <span className="discret" title={d.cheminRange.join(' / ')}> · rangé : {d.cheminRange.join(' / ')}</span>}
              </div>
              <div className="actions">
                {manquants.length > 0 && <span className="discret">Manque : {manquants.join(', ')}</span>}
                <button className="bouton danger-texte" onClick={supprimer} disabled={occupe}>Supprimer</button>
                {onFermer && mode === 'edition' && <button className="bouton secondaire" onClick={onFermer}>Annuler</button>}
                <button className="bouton" onClick={enregistrer} disabled={occupe || manquants.length > 0}>
                  {mode === 'validation' ? 'Valider et ranger' : 'Enregistrer'}
                </button>
              </div>
            </div>
            {erreur && <p className="alerte">{erreur}</p>}
            {d.texteOCR && (
              <details className="texte-lu">
                <summary>Texte lu sur le justificatif</summary>
                <pre>{d.texteOCR}</pre>
              </details>
            )}
          </>
        )}
      </div>
    </article>
  );
}
