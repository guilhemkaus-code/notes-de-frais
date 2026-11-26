import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { anneesDisponibles, controler, donneesAnnee, dossierComptable, registreAnnee } from '../lib/compta';
import { telecharger } from '../lib/exports';
import { arrondi2, formatMontant } from '../lib/money';
import { TYPE_XLSX } from '../lib/xlsx';

const ICONE = { ok: '✓', attention: '!', info: 'i' } as const;

export function Comptabilite() {
  const annees = useLiveQuery(() => anneesDisponibles(), []) ?? [];
  const [annee, setAnnee] = useState<string>();
  useEffect(() => {
    if (!annee && annees.length) setAnnee(annees[0]);
  }, [annees.join()]);
  const d = useLiveQuery(() => (annee ? donneesAnnee(annee) : undefined), [annee]);
  const [occupe, setOccupe] = useState('');
  const [erreur, setErreur] = useState('');

  const action = async (lib: string, f: () => Promise<void>) => {
    setOccupe(lib);
    setErreur('');
    try {
      await f();
    } catch (e) {
      setErreur(e instanceof Error ? e.message : String(e));
    } finally {
      setOccupe('');
    }
  };

  if (!annee || !d) return <p className="discret">Chargement…</p>;

  const somme = (x: typeof d.pieces) => arrondi2(x.reduce((s, p) => s + p.montantTTC, 0));
  const total = somme(d.pieces);
  const rembourse = somme(d.pieces.filter((p) => p.statut === 'rembourse'));
  const cats = d.categories.filter((c) => d.pieces.some((p) => p.categorieId === c.id));
  const projets = [...new Set(d.pieces.map((p) => p.projetId))];
  const membres = [...new Set(d.pieces.map((p) => p.membreId))];
  const controles = controler(d);
  const aVerifier = controles.filter((c) => c.niveau === 'attention').length;

  return (
    <>
      <div className="titre-section">
        <h2>Comptabilité</h2>
        <div className="puces" role="tablist" aria-label="Année">
          {annees.map((a) => (
            <button key={a} role="tab" aria-selected={a === annee} className={`puce${a === annee ? ' active' : ''}`} onClick={() => setAnnee(a)}>{a}</button>
          ))}
        </div>
      </div>

      <div className="indicateurs">
        <div className="indicateur"><span className="valeur">{d.pieces.length}</span><span>pièce{d.pieces.length > 1 ? 's' : ''} en {annee}</span></div>
        <div className="indicateur"><span className="valeur">CHF {formatMontant(total)}</span><span>de dépenses</span></div>
        <div className="indicateur"><span className="valeur">CHF {formatMontant(rembourse)}</span><span>remboursés aux membres</span></div>
        <div className="indicateur"><span className="valeur">CHF {formatMontant(arrondi2(total - rembourse))}</span><span>encore dus aux membres</span></div>
      </div>

      <section className="panneau">
        <h2>Pour le comptable</h2>
        <p>
          Un fichier .zip avec tout ce qu'il faut pour vérifier l'année {annee} :
        </p>
        <ul className="liste-simple">
          <li><strong>Registre {annee}.xlsx</strong> : une ligne par pièce, totaux par catégorie, projet et membre (formules vérifiables), relevés payés, contrôles ;</li>
          <li><strong>Pièces/</strong> : les {d.pieces.length} justificatifs, nommés par leur numéro de pièce ({annee}-001, {annee}-002…) ;</li>
          <li><strong>Relevés/</strong> : les relevés de remboursement de chaque membre ;</li>
          <li><strong>Lisez-moi.txt</strong> : comment tout s'organise.</li>
        </ul>
        <p className="discret">
          Ce dossier contient des données personnelles (noms, IBAN et adresses des membres) : remettez-le au comptable sur une clé USB
          plutôt que par e-mail ou par un service en ligne.
        </p>
        {aVerifier > 0 && <p className="alerte">{aVerifier} point{aVerifier > 1 ? 's' : ''} à vérifier avant l'envoi (voir les contrôles ci-dessous).</p>}
        <div className="actions">
          <button className="bouton" disabled={!d.pieces.length || !!occupe} onClick={() => action('zip', async () => {
            const z = await dossierComptable(annee);
            telecharger(z.blob, z.nom);
          })}>{occupe === 'zip' ? 'Préparation…' : `Télécharger le dossier ${annee} pour le comptable`}</button>
          <button className="bouton secondaire" disabled={!d.pieces.length || !!occupe} onClick={() => action('xlsx', async () => {
            telecharger(new Blob([await registreAnnee(d)], { type: TYPE_XLSX }), `Registre ${annee}.xlsx`);
          })}>Registre Excel seul</button>
        </div>
        {erreur && <p className="alerte">{erreur}</p>}
      </section>

      <section className="panneau">
        <h2>Contrôles</h2>
        <ul className="controles">
          {controles.map((c) => (
            <li key={c.titre} className={c.niveau}>
              <span className="icone" aria-hidden="true">{ICONE[c.niveau]}</span>
              <div>
                <strong>{c.titre}</strong>
                {c.detail && <div className="discret">{c.detail}</div>}
              </div>
            </li>
          ))}
        </ul>
      </section>

      {d.pieces.length > 0 && (
        <section className="panneau">
          <h2>Bilan {annee}</h2>
          <div className="tableau-defilant">
            <table className="tableau">
              <thead>
                <tr><th>Projet</th>{cats.map((c) => <th key={c.id} className="nombre">{c.nom}</th>)}<th className="nombre">Total CHF</th></tr>
              </thead>
              <tbody>
                {projets.map((pid) => {
                  const x = d.pieces.filter((p) => p.projetId === pid);
                  return (
                    <tr key={pid ?? 0}>
                      <td>{pid ? d.projets.get(pid)?.nom : '—'}</td>
                      {cats.map((c) => <td key={c.id} className="nombre">{formatMontant(somme(x.filter((p) => p.categorieId === c.id)))}</td>)}
                      <td className="nombre"><strong>{formatMontant(somme(x))}</strong></td>
                    </tr>
                  );
                })}
                <tr className="total">
                  <td>Total</td>
                  {cats.map((c) => <td key={c.id} className="nombre">{formatMontant(somme(d.pieces.filter((p) => p.categorieId === c.id)))}</td>)}
                  <td className="nombre">{formatMontant(total)}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <h3 className="espace">Par membre</h3>
          <div className="tableau-defilant">
            <table className="tableau">
              <thead><tr><th>Membre</th><th className="nombre">Total CHF</th><th className="nombre">Remboursé</th><th className="nombre">Reste dû</th></tr></thead>
              <tbody>
                {membres.map((mid) => {
                  const x = d.pieces.filter((p) => p.membreId === mid);
                  const r = somme(x.filter((p) => p.statut === 'rembourse'));
                  return (
                    <tr key={mid ?? 0}>
                      <td>{mid ? d.membres.get(mid)?.nom : '—'}</td>
                      <td className="nombre">{formatMontant(somme(x))}</td>
                      <td className="nombre">{formatMontant(r)}</td>
                      <td className="nombre">{formatMontant(arrondi2(somme(x) - r))}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}
