import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db';
import { useReferentiels } from '../hooks';
import { telecharger } from '../lib/exports';
import { formatIban } from '../lib/iban';
import { arrondi2, aujourdhui, formatDate, formatMontant } from '../lib/money';
import {
  annulerRemboursement, archiverReleve, creerFichierPaiement, creerReleve, marquerRembourse, pdfDuReleve, supprimerReleve, verifierPaiement,
} from '../lib/releves';

/** Prochain jour ouvrable (le virement part au plus tôt ce jour-là). */
function prochainJourOuvrable(): string {
  const d = new Date();
  do d.setDate(d.getDate() + 1);
  while (d.getDay() === 0 || d.getDay() === 6);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function Releves() {
  const { membres, projets } = useReferentiels();
  const [membreId, setMembreId] = useState<number>();
  const [coches, setCoches] = useState<Set<number>>(new Set());
  const [message, setMessage] = useState('');
  const [erreur, setErreur] = useState('');
  const [occupe, setOccupe] = useState(false);
  const [paiement, setPaiement] = useState<{ id: number; date: string; ref: string } | null>(null);
  const [aPayer, setAPayer] = useState<Set<number>>(new Set());
  const [dateVirement, setDateVirement] = useState(prochainJourOuvrable());
  const [problemes, setProblemes] = useState<string[]>([]);
  const [fichier, setFichier] = useState<{ id: string; ids: number[]; date: string; total: number; nom: string; archive: boolean } | null>(null);

  const aRembourser = useLiveQuery(() => db.depenses.where('statut').equals('a_rembourser').toArray(), []) ?? [];
  const releves = useLiveQuery(() => db.releves.orderBy('numero').reverse().toArray(), []) ?? [];
  const libres = aRembourser.filter((d) => !d.releveId);
  const duMembre = libres.filter((d) => d.membreId === membreId).sort((a, b) => a.date.localeCompare(b.date));
  const membre = membres.find((m) => m.id === membreId);
  const nomProjet = new Map(projets.map((p) => [p.id, p.nom]));
  const nomMembre = new Map(membres.map((m) => [m.id, m.nom]));

  useEffect(() => setCoches(new Set(duMembre.map((d) => d.id!))), [membreId, duMembre.length]);

  const nonPayes = releves.filter((r) => !r.dateRemboursement);
  useEffect(() => setAPayer(new Set(nonPayes.map((r) => r.id!))), [nonPayes.map((r) => r.id).join()]);
  useEffect(() => {
    void verifierPaiement([...aPayer]).then(setProblemes);
  }, [[...aPayer].join(), membres.map((m) => m.iban).join()]);
  const totalAPayer = arrondi2(nonPayes.filter((r) => aPayer.has(r.id!)).reduce((s, r) => s + r.total, 0));

  const totalSel = arrondi2(duMembre.filter((d) => coches.has(d.id!)).reduce((s, d) => s + d.montantTTC, 0));

  const action = async (f: () => Promise<void>) => {
    setOccupe(true);
    setErreur('');
    setMessage('');
    try {
      await f();
    } catch (e) {
      setErreur(e instanceof Error ? e.message : String(e));
    } finally {
      setOccupe(false);
    }
  };

  const generer = () =>
    action(async () => {
      const r = await creerReleve(membreId!, [...coches]);
      const pdf = await archiverReleve(r.id!);
      telecharger(pdf.blob, pdf.nom);
      setMessage(`Relevé ${r.numero} créé${pdf.archive ? ` et rangé dans ${r.numero.slice(3, 7)}/Relevés` : ''}.`);
    });

  // Membres ayant quelque chose à rembourser
  const enAttente = membres
    .map((m) => ({ m, total: arrondi2(libres.filter((d) => d.membreId === m.id).reduce((s, d) => s + d.montantTTC, 0)) }))
    .filter((x) => x.total > 0);

  return (
    <>
      <section className="panneau">
        <h2>Préparer un relevé</h2>
        {!enAttente.length ? (
          <p className="discret">Aucune dépense en attente de relevé.</p>
        ) : (
          <div className="puces">
            {enAttente.map(({ m, total }) => (
              <button key={m.id} className={`puce${membreId === m.id ? ' active' : ''}`} onClick={() => setMembreId(m.id)}>
                {m.nom} · CHF {formatMontant(total)}
              </button>
            ))}
          </div>
        )}

        {membre && duMembre.length > 0 && (
          <>
            {!membre.iban && <p className="alerte">{membre.nom} n'a pas d'IBAN : ajoutez-le dans Membres avant de rembourser.</p>}
            <table className="tableau">
              <thead>
                <tr><th /><th>Date</th><th>Fournisseur</th><th>Projet</th><th className="nombre">CHF</th></tr>
              </thead>
              <tbody>
                {duMembre.map((d) => (
                  <tr key={d.id}>
                    <td>
                      <input type="checkbox" checked={coches.has(d.id!)} onChange={(e) => {
                        const s = new Set(coches);
                        if (e.target.checked) s.add(d.id!); else s.delete(d.id!);
                        setCoches(s);
                      }} />
                    </td>
                    <td>{formatDate(d.date)}</td>
                    <td>{d.fournisseur}</td>
                    <td>{nomProjet.get(d.projetId) ?? '—'}</td>
                    <td className="nombre">{formatMontant(d.montantTTC)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="actions">
              <span>Total sélectionné : <strong>CHF {formatMontant(totalSel)}</strong>{membre.iban && <> → {formatIban(membre.iban)}</>}</span>
              <button className="bouton" disabled={!coches.size || occupe} onClick={generer}>
                {occupe ? 'Génération…' : 'Générer le relevé PDF'}
              </button>
            </div>
          </>
        )}
        {message && <p className="info">{message}</p>}
        {erreur && <p className="alerte">{erreur}</p>}
      </section>

      {nonPayes.length > 0 && (
        <section className="panneau">
          <h2>Payer les remboursements</h2>
          <p className="discret">
            L'appli prépare un fichier de paiement (format suisse pain.001) à importer dans l'e-banking de la compagnie :
            tous les virements partent en une fois, sans rien retaper.
          </p>
          <table className="tableau">
            <thead><tr><th /><th>Relevé</th><th>Membre</th><th>IBAN</th><th className="nombre">CHF</th></tr></thead>
            <tbody>
              {nonPayes.map((r) => {
                const m = membres.find((x) => x.id === r.membreId);
                return (
                  <tr key={r.id}>
                    <td>
                      <input type="checkbox" aria-label={`Payer ${r.numero}`} checked={aPayer.has(r.id!)} onChange={(e) => {
                        const s = new Set(aPayer);
                        if (e.target.checked) s.add(r.id!); else s.delete(r.id!);
                        setAPayer(s);
                      }} />
                    </td>
                    <td className="mono">{r.numero}</td>
                    <td>{m?.nom}</td>
                    <td className="mono">{m?.iban ? formatIban(m.iban) : <span className="alerte-texte">manquant</span>}</td>
                    <td className="nombre">{formatMontant(r.total)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {problemes.length > 0 && aPayer.size > 0 && (
            <div className="alerte">{problemes.map((p) => <div key={p}>{p}</div>)}</div>
          )}
          <div className="actions">
            <label className="en-ligne">Date du virement <input type="date" value={dateVirement} min={aujourdhui()} onChange={(e) => setDateVirement(e.target.value)} /></label>
            <button className="bouton" disabled={!aPayer.size || problemes.length > 0 || occupe || !dateVirement} onClick={() => action(async () => {
              const f = await creerFichierPaiement([...aPayer], dateVirement);
              telecharger(f.blob, f.nom);
              setFichier({ id: f.id, ids: [...aPayer], date: dateVirement, total: f.total, nom: f.nom, archive: f.archive });
            })}>
              Créer le fichier de paiement ({aPayer.size} virement{aPayer.size > 1 ? 's' : ''}, CHF {formatMontant(totalAPayer)})
            </button>
          </div>
          {fichier && (
            <div className="info">
              <p>
                <strong>{fichier.nom}</strong> téléchargé{fichier.archive ? ` et rangé dans ${fichier.date.slice(0, 4)}/Paiements` : ''}.
                Dans l'e-banking de la compagnie, choisissez « Importer un fichier de paiement », sélectionnez ce fichier et validez.
              </p>
              <div className="actions">
                <button className="bouton" disabled={occupe} onClick={() => action(async () => {
                  for (const id of fichier.ids) await marquerRembourse(id, fichier.date, fichier.id);
                  setMessage(`${fichier.ids.length} relevé${fichier.ids.length > 1 ? 's marqués' : ' marqué'} comme remboursé${fichier.ids.length > 1 ? 's' : ''}.`);
                  setFichier(null);
                })}>
                  Le paiement est validé dans l'e-banking : marquer comme remboursé{fichier.ids.length > 1 ? 's' : ''}
                </button>
                <button className="lien" onClick={() => setFichier(null)}>Plus tard</button>
              </div>
            </div>
          )}
        </section>
      )}

      <section>
        <h2>Relevés émis</h2>
        {!releves.length && <p className="discret">Aucun relevé pour l'instant.</p>}
        {releves.length > 0 && (
          <div className="tableau-defilant">
            <table className="tableau">
              <thead>
                <tr><th>N°</th><th>Membre</th><th>Date</th><th className="nombre">Total CHF</th><th>Statut</th><th /></tr>
              </thead>
              <tbody>
                {releves.map((r) => (
                  <tr key={r.id}>
                    <td className="mono">{r.numero}</td>
                    <td>{nomMembre.get(r.membreId)}</td>
                    <td>{formatDate(r.date)}</td>
                    <td className="nombre">{formatMontant(r.total)}</td>
                    <td>
                      {r.dateRemboursement ? (
                        <span className="etiquette rembourse">Remboursé le {formatDate(r.dateRemboursement)}{r.refPaiement ? ` · ${r.refPaiement}` : ''}</span>
                      ) : (
                        <span className="etiquette a_rembourser">À payer</span>
                      )}
                    </td>
                    <td className="actions-ligne">
                      <button className="lien" onClick={() => action(async () => { const p = await pdfDuReleve(r.id!); telecharger(p.blob, p.nom); })}>PDF</button>
                      {!r.dateRemboursement ? (
                        <>
                          <button className="lien" onClick={() => setPaiement({ id: r.id!, date: aujourdhui(), ref: '' })}>Marquer remboursé</button>
                          <button className="lien danger-texte" onClick={() => confirm(`Supprimer le relevé ${r.numero} ? Les dépenses redeviendront « à rembourser ».`) && action(() => supprimerReleve(r.id!))}>Supprimer</button>
                        </>
                      ) : (
                        <button className="lien" onClick={() => confirm('Annuler le remboursement ?') && action(() => annulerRemboursement(r.id!))}>Annuler le remboursement</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {paiement && (
          <div className="panneau">
            <h3>Remboursement du relevé {releves.find((r) => r.id === paiement.id)?.numero}</h3>
            <div className="grille trois">
              <label>Date du virement<input type="date" value={paiement.date} onChange={(e) => setPaiement({ ...paiement, date: e.target.value })} /></label>
              <label>Référence (facultatif)<input value={paiement.ref} placeholder="ex. e-banking 14.03" onChange={(e) => setPaiement({ ...paiement, ref: e.target.value })} /></label>
            </div>
            <div className="actions">
              <button className="bouton secondaire" onClick={() => setPaiement(null)}>Annuler</button>
              <button className="bouton" disabled={!paiement.date} onClick={() => action(async () => {
                await marquerRembourse(paiement.id, paiement.date, paiement.ref);
                setPaiement(null);
                setMessage('Relevé marqué comme remboursé.');
              })}>Confirmer</button>
            </div>
          </div>
        )}
      </section>
    </>
  );
}
