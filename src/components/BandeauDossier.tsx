import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db';
import { autoriserDossier, choisirDossier, etatDossier, nomDossier, type EtatDossier } from '../lib/filing';
import { travaillerMaintenant } from '../lib/taches';

/** Rappelle d'autoriser l'accès au dossier quand des fichiers attendent d'être rangés. */
export function BandeauDossier({ allerParametres }: { allerParametres: () => void }) {
  const [etat, setEtat] = useState<EtatDossier>();
  const [nom, setNom] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const enAttente = useLiveQuery(() => db.depenses.where('rangement').equals('a_synchroniser').count(), []) ?? 0;
  const relevesEnAttente = useLiveQuery(async () => (await db.releves.toArray()).filter((r) => r.aArchiver).length, []) ?? 0;

  const rafraichir = async () => {
    setEtat(await etatDossier());
    setNom(await nomDossier());
  };
  useEffect(() => {
    void rafraichir();
  }, [enAttente]);

  // Dès que l'accès est donné : ranger ce qui attend, recopier les relevés, registres, sauvegarde.
  const [sauvegardeFaite, setSauvegardeFaite] = useState(false);
  useEffect(() => {
    if (etat !== 'autorise') return;
    if (enAttente > 0 || relevesEnAttente > 0 || !sauvegardeFaite) {
      void travaillerMaintenant(!sauvegardeFaite).then(({ ranges, erreurs }) => {
        setSauvegardeFaite(true);
        if (ranges || erreurs) setMessage(`${ranges} fichier(s) rangé(s)${erreurs ? `, ${erreurs} erreur(s)` : ''}.`);
      });
    }
  }, [etat, enAttente, relevesEnAttente]);

  if (!etat || etat === 'autorise') {
    return message ? <div className="bandeau ok" onClick={() => setMessage('')}>{message}</div> : null;
  }
  if (etat === 'non_supporte') {
    return enAttente > 0 ? (
      <div className="bandeau">
        Ce navigateur ne permet pas de ranger les fichiers dans un dossier du PC. Utilisez Chrome ou Edge sur ordinateur.
      </div>
    ) : null;
  }
  if (etat === 'absent') {
    if (!enAttente) return null;
    return (
      <div className="bandeau">
        <span>
          {enAttente} justificatif{enAttente > 1 ? 's attendent' : ' attend'} d'être rangé{enAttente > 1 ? 's' : ''} : choisissez le dossier du PC.
        </span>
        <button
          className="bouton petit"
          onClick={async () => {
            if (await choisirDossier()) await rafraichir();
          }}
        >
          Choisir le dossier
        </button>
        <button className="lien" onClick={allerParametres}>Réglages</button>
      </div>
    );
  }
  return (
    <div className="bandeau">
      <span>
        L'accès au dossier <strong>{nom}</strong> doit être confirmé
        {enAttente > 0 ? ` (${enAttente} fichier${enAttente > 1 ? 's' : ''} à ranger)` : ''}.
      </span>
      <button
        className="bouton petit"
        onClick={async () => {
          await autoriserDossier();
          await rafraichir();
        }}
      >
        Autoriser l'accès
      </button>
    </div>
  );
}
