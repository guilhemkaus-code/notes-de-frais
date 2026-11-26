import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db';
import { useConfig, useFileAnalyse, useReferentiels } from '../hooks';
import { champsManquants, estDoublon, importerFichiers, validerDepense } from '../lib/depenses';
import { FicheDepense } from '../components/FicheDepense';

export function Boite({ allerA }: { allerA: (p: string) => void }) {
  const config = useConfig();
  const { membres, projets } = useReferentiels();
  const file = useFileAnalyse();
  const [membreId, setMembreId] = useState<number>();
  const [projetId, setProjetId] = useState<number>();
  const [refus, setRefus] = useState<string[]>([]);
  const [survol, setSurvol] = useState(false);
  const [message, setMessage] = useState('');
  const choix = useRef<HTMLInputElement>(null);
  const photo = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (membreId === undefined && config.dernierMembreId) setMembreId(config.dernierMembreId);
    if (projetId === undefined && config.dernierProjetId) setProjetId(config.dernierProjetId);
  }, [config.dernierMembreId, config.dernierProjetId]);

  const aValider = useLiveQuery(() => db.depenses.where('statut').equals('a_valider').sortBy('creeLe'), []) ?? [];
  const toutes = useLiveQuery(() => db.depenses.toArray(), []) ?? [];

  const importer = async (liste: FileList | File[] | null) => {
    if (!liste?.length) return;
    const r = await importerFichiers(Array.from(liste), membreId, projetId);
    setRefus(r.refus);
    setMessage(r.ajoutes ? `${r.ajoutes} justificatif${r.ajoutes > 1 ? 's' : ''} ajouté${r.ajoutes > 1 ? 's' : ''}.` : '');
  };

  const surs = aValider.filter(
    (d) => d.analyse === 'ok' && !d.incertains.some((c) => c !== 'tva' || config.gererTVA) && !champsManquants(d).length && !estDoublon(d, toutes),
  );

  const toutValider = async () => {
    let n = 0;
    for (const d of surs) if ((await validerDepense(d)).ok) n++;
    setMessage(`${n} dépense${n > 1 ? 's' : ''} validée${n > 1 ? 's' : ''} et rangée${n > 1 ? 's' : ''}.`);
  };

  if (!membres.length || !projets.length) {
    return (
      <section className="vide">
        <h2>Avant d'importer des justificatifs</h2>
        <p>Ajoutez au moins un membre (avec son IBAN) et un projet ou spectacle.</p>
        <div className="actions">
          {!membres.length && <button className="bouton" onClick={() => allerA('membres')}>Ajouter un membre</button>}
          {!projets.length && <button className="bouton" onClick={() => allerA('projets')}>Ajouter un projet</button>}
        </div>
      </section>
    );
  }

  return (
    <>
      <section className="panneau">
        <h2>Importer des justificatifs</h2>
        <div className="grille trois">
          <label>
            Payé par
            <select value={membreId ?? ''} onChange={(e) => setMembreId(Number(e.target.value) || undefined)}>
              <option value="">— à préciser —</option>
              {membres.filter((m) => m.actif).map((m) => <option key={m.id} value={m.id}>{m.nom}</option>)}
            </select>
          </label>
          <label>
            Projet / spectacle
            <select value={projetId ?? ''} onChange={(e) => setProjetId(Number(e.target.value) || undefined)}>
              <option value="">— à préciser —</option>
              {projets.filter((p) => p.actif).map((p) => <option key={p.id} value={p.id}>{p.nom}</option>)}
            </select>
          </label>
        </div>
        <div
          className={`depot${survol ? ' survol' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setSurvol(true);
          }}
          onDragLeave={() => setSurvol(false)}
          onDrop={(e) => {
            e.preventDefault();
            setSurvol(false);
            void importer(e.dataTransfer.files);
          }}
          onClick={() => choix.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && choix.current?.click()}
        >
          <strong>Glissez ici vos factures et tickets</strong>
          <span>PDF, JPEG ou PNG — plusieurs à la fois. Ou cliquez pour les choisir.</span>
        </div>
        <div className="actions">
          <button className="bouton secondaire" onClick={() => photo.current?.click()}>Prendre une photo</button>
          {file.restantes > 0 && <span className="discret">Lecture : {file.restantes} justificatif{file.restantes > 1 ? 's' : ''} en file…</span>}
        </div>
        <input ref={choix} type="file" multiple accept="application/pdf,image/jpeg,image/png,image/webp" hidden
          onChange={(e) => { void importer(e.target.files); e.target.value = ''; }} />
        <input ref={photo} type="file" accept="image/*" capture="environment" hidden
          onChange={(e) => { void importer(e.target.files); e.target.value = ''; }} />
        {message && <p className="info">{message}</p>}
        {refus.map((r) => <p key={r} className="alerte">{r}</p>)}
      </section>

      <section>
        <div className="titre-section">
          <h2>À vérifier ({aValider.length})</h2>
          {surs.length > 0 && (
            <button className="bouton" onClick={toutValider}>
              Valider les {surs.length} fiche{surs.length > 1 ? 's' : ''} sans doute
            </button>
          )}
        </div>
        {!aValider.length && <p className="discret">Rien à vérifier. Les justificatifs importés apparaîtront ici.</p>}
        <p className="discret legende"><span className="pastille incertain" /> champ à vérifier (lecture incertaine)</p>
        {aValider.map((d) => (
          <FicheDepense
            key={d.id}
            depense={d}
            doublon={estDoublon(d, toutes)}
            mode="validation"
            enCours={file.enCours === d.id ? file : undefined}
            onEnregistrer={async (x) => {
              const r = await validerDepense(x);
              if (!r.ok) throw new Error(`Champs manquants : ${r.manquants.join(', ')}`);
              setMessage(
                r.rangement === 'range'
                  ? 'Dépense validée et fichier rangé.'
                  : 'Dépense validée. Le fichier sera rangé dès que le dossier sera accessible.',
              );
            }}
          />
        ))}
      </section>
    </>
  );
}
