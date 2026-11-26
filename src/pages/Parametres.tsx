import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, DEVISES, ecrireConfig, lireConfig, type Categorie, type Config } from '../db';
import { actualiserTaux } from '../lib/change';
import { enregistrerTaux } from '../lib/depenses';
import { useConfig, useReferentiels } from '../hooks';
import { creerSauvegarde, restaurerSauvegarde } from '../lib/backup';
import { telecharger } from '../lib/exports';
import {
  autoriserDossier, choisirDossier, etatDossier, nomDossier, rerangerLiees, toutReranger, type EtatDossier,
} from '../lib/filing';
import { formatIban, normaliserIban, validerIban } from '../lib/iban';
import { migrer } from '../lib/migrations';
import { aujourdhui } from '../lib/money';
import { estQrIban, iidDepuisIban } from '../lib/pain001';
import { travaillerMaintenant } from '../lib/taches';
import { Membres } from './Membres';
import { Projets } from './Projets';

const SECTIONS = [
  ['compagnie', 'La compagnie'],
  ['membres', 'Membres'],
  ['projets', 'Projets'],
  ['categories', 'Catégories'],
  ['change', 'Taux de change'],
  ['dossier', 'Dossier du PC'],
  ['sauvegarde', 'Sauvegardes'],
] as const;

export function Parametres() {
  const config = useConfig();
  const { categories } = useReferentiels();
  const memoire =
    useLiveQuery(async () => (await db.fournisseurs.toArray()).sort((a, b) => a.nom.localeCompare(b.nom, 'fr')), []) ?? [];
  const [cfg, setCfg] = useState<Config>(config);
  const [etat, setEtat] = useState<EtatDossier>();
  const [dossier, setDossier] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [erreur, setErreur] = useState('');
  const [persistant, setPersistant] = useState<boolean>();
  const [quota, setQuota] = useState('');
  const fichierRestauration = useRef<HTMLInputElement>(null);

  useEffect(() => setCfg(config), [config.nomCompagnie, config.adresseCompagnie, config.emailCompagnie, config.ibanCompagnie]);
  const [tva, setTva] = useState(config.gererTVA);
  useEffect(() => setTva(config.gererTVA), [config.gererTVA]);
  const [internet, setInternet] = useState(config.tauxParInternet !== false);
  useEffect(() => setInternet(config.tauxParInternet !== false), [config.tauxParInternet]);
  const [marge, setMarge] = useState(config.margeChange ?? 0);
  useEffect(() => setMarge(config.margeChange ?? 0), [config.margeChange]);

  const rafraichirDossier = async () => {
    setEtat(await etatDossier());
    setDossier(await nomDossier());
  };
  useEffect(() => {
    void rafraichirDossier();
    void navigator.storage?.persisted?.().then(setPersistant);
    void navigator.storage?.estimate?.().then((e) => setQuota(`${((e.usage ?? 0) / 1e6).toFixed(1)} Mo utilisés`));
  }, []);

  const tenter = async (f: () => Promise<string | void>) => {
    setErreur('');
    setMessage('');
    try {
      const m = await f();
      if (m) setMessage(m);
    } catch (e) {
      setErreur(e instanceof Error ? e.message : String(e));
    }
  };

  const ibanSaisi = cfg.ibanCompagnie?.trim() ? normaliserIban(cfg.ibanCompagnie) : '';
  const ibanEtat = ibanSaisi
    ? !validerIban(ibanSaisi).ok
      ? validerIban(ibanSaisi).message
      : !iidDepuisIban(ibanSaisi)
        ? 'Le compte de la compagnie doit être suisse (CH ou LI) pour le fichier de paiement.'
        : estQrIban(ibanSaisi)
          ? 'C’est un QR-IBAN : indiquez l’IBAN normal du compte.'
          : null
    : null;

  const fmtDate = (iso?: string) => (iso ? new Date(iso).toLocaleString('fr-CH', { dateStyle: 'medium', timeStyle: 'short' }) : '');

  return (
    <>
      <nav className="sommaire" aria-label="Sections des réglages">
        {SECTIONS.map(([id, lib]) => (
          <button key={id} className="lien" onClick={() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' })}>{lib}</button>
        ))}
      </nav>
      {message && <p className="info">{message}</p>}
      {erreur && <p className="alerte">{erreur}</p>}

      <section className="panneau" id="compagnie">
        <h2>La compagnie</h2>
        <div className="grille deux">
          <label>Nom<input value={cfg.nomCompagnie} onChange={(e) => setCfg({ ...cfg, nomCompagnie: e.target.value })} /></label>
          <label>E-mail<input value={cfg.emailCompagnie} onChange={(e) => setCfg({ ...cfg, emailCompagnie: e.target.value })} /></label>
          <label className="large">Adresse<textarea rows={2} value={cfg.adresseCompagnie} onChange={(e) => setCfg({ ...cfg, adresseCompagnie: e.target.value })} /></label>
          <label className={ibanEtat ? 'invalide' : ''}>
            IBAN du compte de la compagnie
            <input
              value={cfg.ibanCompagnie ?? ''}
              placeholder="CH93 0076 2011 6238 5295 7"
              onChange={(e) => setCfg({ ...cfg, ibanCompagnie: e.target.value })}
              onBlur={() => setCfg({ ...cfg, ibanCompagnie: formatIban(cfg.ibanCompagnie ?? '') })}
            />
            <small>{ibanEtat ?? (ibanSaisi ? '✓ IBAN valide' : 'Compte qui paie les remboursements : sert au fichier de paiement pour l’e-banking.')}</small>
          </label>
        </div>
        <div className="actions">
          <button className="bouton" disabled={!!ibanEtat} onClick={() => tenter(async () => {
            await ecrireConfig({
              nomCompagnie: cfg.nomCompagnie,
              adresseCompagnie: cfg.adresseCompagnie,
              emailCompagnie: cfg.emailCompagnie,
              ibanCompagnie: ibanSaisi,
            });
            return 'Informations enregistrées.';
          })}>Enregistrer</button>
        </div>
        <label className="case">
          <input type="checkbox" checked={tva} onChange={(e) => { setTva(e.target.checked); void ecrireConfig({ gererTVA: e.target.checked }); }} />
          La compagnie récupère la TVA (affiche les champs TVA sur les fiches, relevés, exports et registres)
        </label>
      </section>

      <section className="panneau" id="membres">
        <Membres />
      </section>

      <section className="panneau" id="projets">
        <Projets />
      </section>

      <section className="panneau" id="categories">
        <h2>Catégories</h2>
        <p className="discret">Les mots-clés (en français, allemand ou anglais) aident à proposer la catégorie quand le fournisseur est inconnu.</p>
        {categories.map((c) => <LigneCategorie key={c.id} categorie={c} />)}
        <div className="actions">
          <button className="bouton secondaire" onClick={() => db.categories.add({ nom: 'Nouvelle catégorie', motsCles: [] })}>Ajouter une catégorie</button>
        </div>
        <details className="replie">
          <summary>Fournisseurs mémorisés ({memoire.length})</summary>
          <p className="discret">
            À chaque validation, l'appli retient la catégorie du fournisseur et ses numéros lus sur la facture (TVA, IBAN, SIRET) :
            elle le reconnaît ensuite à coup sûr, même si son nom est mal lu.
          </p>
          {memoire.length > 0 && (
            <table className="tableau">
              <tbody>
                {memoire.map((f) => (
                  <tr key={f.cle}>
                    <td>{f.nom}{f.identifiants?.length ? <div className="discret mono">{f.identifiants.join(' · ')}</div> : null}</td>
                    <td>
                      <select value={f.categorieId} onChange={(e) => db.fournisseurs.update(f.cle, { categorieId: Number(e.target.value) })}>
                        {categories.map((c) => <option key={c.id} value={c.id}>{c.nom}</option>)}
                      </select>
                    </td>
                    <td><button className="lien danger-texte" onClick={() => db.fournisseurs.delete(f.cle)}>Oublier</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </details>
      </section>

      <section className="panneau" id="change">
        <h2>Taux de change</h2>
        <p className="discret">
          Pour un justificatif en devise étrangère, l'appli prend le taux officiel de la Banque centrale européenne du jour de la facture.
          Les dépenses déjà validées gardent leur taux.
        </p>
        <label className="case">
          <input type="checkbox" checked={internet} onChange={(e) => { setInternet(e.target.checked); void ecrireConfig({ tauxParInternet: e.target.checked }); }} />
          Télécharger les taux officiels par internet
        </label>
        <p className="discret">
          {internet ? (
            <>
              C'est la <strong>seule</strong> connexion de l'appli. Elle télécharge la liste publique des taux de l'année (ex. « EUR → CHF depuis le
              01.01.2026 ») auprès de frankfurter.dev, puis cherche le taux de chaque facture <strong>sur l'ordinateur</strong> :
              aucun montant, nom, fournisseur, IBAN, justificatif ni date de dépense n'est envoyé.
            </>
          ) : (
            <>Aucune connexion à internet : l'appli utilise les taux déjà téléchargés, sinon les taux de secours ci-dessous (à mettre à jour à la main).</>
          )}
        </p>
        <fieldset className="choix-liste">
          <label className="case">
            <input type="radio" name="change" checked={!marge} onChange={() => { setMarge(0); void ecrireConfig({ margeChange: 0 }); }} />
            Taux officiel BCE (recommandé)
          </label>
          <label className="case">
            <input type="radio" name="change" checked={marge > 0} onChange={() => { setMarge(1.5); void ecrireConfig({ margeChange: 1.5 }); }} />
            Taux BCE majoré de
            <input
              type="number" step="0.1" min="0" max="10" className="court" value={marge || ''} disabled={!marge}
              onChange={(e) => setMarge(Number(e.target.value) || 0)}
              onBlur={() => void ecrireConfig({ margeChange: marge > 0 ? marge : 0 })}
              aria-label="Marge en %"
            />
            % pour couvrir les frais de change de la banque du membre
          </label>
        </fieldset>
        <p className="discret">
          Sans internet, ces taux de secours sont utilisés (mis à jour à chaque ouverture).{' '}
          {config.tauxMisAJourLe ? <>Dernière mise à jour : {fmtDate(config.tauxMisAJourLe)}.</> : <>Pas encore mis à jour par internet.</>}{' '}
          <button className="lien" onClick={() => tenter(async () => {
            const avant = config.tauxMisAJourLe;
            await actualiserTaux();
            const apres = (await lireConfig()).tauxMisAJourLe;
            if (apres === avant) throw new Error('Service des taux injoignable : vérifiez la connexion internet.');
            return 'Taux de change mis à jour.';
          })}>Mettre à jour maintenant</button>
        </p>
        <div className="grille trois">
          {DEVISES.filter((x) => x !== 'CHF').map((devise) => (
            <label key={devise}>
              1 {devise} = ? CHF
              <input
                type="number" step="0.0001" min="0" inputMode="decimal"
                defaultValue={config.derniersTaux[devise] || ''}
                key={config.derniersTaux[devise] ?? 0}
                onBlur={(e) => {
                  const t = Number(e.target.value) || 0;
                  if (t !== (config.derniersTaux[devise] ?? 0)) void tenter(async () => {
                    await enregistrerTaux(devise, t);
                    return t ? `Taux ${devise} enregistré : 1 ${devise} = ${t} CHF.` : undefined;
                  });
                }}
              />
            </label>
          ))}
        </div>
      </section>

      <section className="panneau" id="dossier">
        <h2>Dossier du PC</h2>
        {etat === 'non_supporte' ? (
          <p className="alerte">Ce navigateur ne permet pas d'écrire dans un dossier du PC. Ouvrez l'appli dans Chrome ou Edge sur ordinateur.</p>
        ) : (
          <>
            <p>
              {dossier ? <>Dossier : <strong>{dossier}</strong> — {etat === 'autorise' ? 'accès autorisé ✓' : 'accès à confirmer'}</> : 'Aucun dossier choisi.'}
            </p>
            <p className="discret">Rangé par année, comme la comptabilité :</p>
            <pre className="arbre">{`2026/
  À rembourser/Projet/Membre/2026-014_2026-03-14_Autres-frais_CFF_42.50CHF.pdf
  Remboursé/Projet/Membre/…        (déplacés quand le relevé est payé)
  Relevés/NF-2026-001_Marie-Dupont.pdf
  Paiements/Paiement 2026-11-25 ….xml
  Registre 2026.xlsx               (tenu à jour automatiquement)
_Sauvegardes/Sauvegarde 2026-11-25.zip`}</pre>
            <div className="actions">
              <button className="bouton" onClick={() => tenter(async () => {
                const n = await choisirDossier();
                await rafraichirDossier();
                if (n) {
                  await travaillerMaintenant(true);
                  return `Dossier « ${n} » choisi. Les fichiers y ont été rangés.`;
                }
              })}>{dossier ? 'Changer de dossier' : 'Choisir le dossier'}</button>
              {dossier && etat !== 'autorise' && (
                <button className="bouton secondaire" onClick={() => tenter(async () => { await autoriserDossier(); await rafraichirDossier(); })}>Autoriser l'accès</button>
              )}
              {etat === 'autorise' && (
                <button className="bouton secondaire" onClick={() => tenter(async () => {
                  const r = await toutReranger();
                  await travaillerMaintenant();
                  return `${r.ranges} fichier(s) vérifié(s) ou rangé(s)${r.erreurs ? `, ${r.erreurs} erreur(s)` : ''}.`;
                })}>Vérifier / refaire tout le rangement</button>
              )}
            </div>
          </>
        )}
      </section>

      <section className="panneau" id="sauvegarde">
        <h2>Sauvegardes</h2>
        <p>
          {config.derniereSauvegarde
            ? <>Dernière sauvegarde automatique : <strong>{fmtDate(config.derniereSauvegarde)}</strong>, dans <code>_Sauvegardes</code> du dossier.</>
            : <>Aucune sauvegarde automatique pour l'instant (il faut que le dossier du PC soit choisi et autorisé).</>}
        </p>
        <p className="discret">
          L'appli sauvegarde tout (données et justificatifs) dans le dossier à chaque ouverture, puis toutes les 30 minutes s'il y a du nouveau,
          et garde les 5 derniers jours. Pour plus de sûreté, copiez de temps en temps une sauvegarde sur une clé USB ou un disque
          externe gardé à part. Les données sont sensibles (IBAN, adresses) : ne les mettez pas sur un cloud ni en pièce jointe d'un e-mail.
          {persistant !== undefined && <> Stockage protégé contre l'effacement automatique : {persistant ? 'oui' : 'non'}.</>} {quota}
        </p>
        <div className="actions">
          <button className="bouton secondaire" disabled={etat !== 'autorise'} onClick={() => tenter(async () => {
            const b = await travaillerMaintenant(true);
            return b.sauvegarde ? `Sauvegarde écrite : _Sauvegardes/${b.sauvegarde}` : 'Rien de nouveau depuis la dernière sauvegarde.';
          })}>Sauvegarder maintenant</button>
          <button className="bouton secondaire" onClick={() => tenter(async () => {
            telecharger(await creerSauvegarde(), `Sauvegarde notes de frais ${aujourdhui()}.zip`);
            return 'Sauvegarde téléchargée.';
          })}>Télécharger une sauvegarde</button>
          <button className="bouton secondaire" onClick={() => fichierRestauration.current?.click()}>Restaurer une sauvegarde…</button>
        </div>
        <input ref={fichierRestauration} type="file" accept=".zip,.json,application/zip,application/json" hidden onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          if (!confirm('Restaurer cette sauvegarde ? Toutes les données actuelles de l’appli seront remplacées.')) return;
          void tenter(async () => {
            const r = await restaurerSauvegarde(f);
            await migrer(); // une sauvegarde ancienne est mise à jour comme au démarrage
            await travaillerMaintenant();
            return `Sauvegarde restaurée (${r.depenses} dépenses).`;
          });
        }} />
      </section>
    </>
  );
}

function LigneCategorie({ categorie }: { categorie: Categorie }) {
  const [nom, setNom] = useState(categorie.nom);
  const [mots, setMots] = useState(categorie.motsCles.join(', '));
  const modifie = nom !== categorie.nom || mots !== categorie.motsCles.join(', ');
  const enregistrer = async () => {
    const renomme = nom.trim() !== categorie.nom;
    await db.categories.update(categorie.id!, {
      nom: nom.trim() || categorie.nom,
      motsCles: mots.split(',').map((m) => m.trim()).filter(Boolean),
    });
    if (renomme) void rerangerLiees('categorieId', categorie.id!);
  };
  const supprimer = async () => {
    const n = await db.depenses.where('categorieId').equals(categorie.id!).count();
    if (n) return alert(`Impossible : ${n} dépense(s) utilisent cette catégorie.`);
    if (confirm(`Supprimer la catégorie « ${categorie.nom} » ?`)) await db.categories.delete(categorie.id!);
  };
  return (
    <div className="ligne-categorie">
      <input value={nom} onChange={(e) => setNom(e.target.value)} aria-label="Nom de la catégorie" />
      <input value={mots} onChange={(e) => setMots(e.target.value)} placeholder="mots-clés séparés par des virgules" aria-label="Mots-clés" />
      <button className="bouton petit" disabled={!modifie} onClick={enregistrer}>OK</button>
      <button className="lien danger-texte" onClick={supprimer}>Supprimer</button>
    </div>
  );
}
