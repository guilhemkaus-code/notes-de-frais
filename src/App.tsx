import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from './db';
import { useConfig } from './hooks';
import { BandeauDossier } from './components/BandeauDossier';
import { Boite } from './pages/Boite';
import { Depenses } from './pages/Depenses';
import { Releves } from './pages/Releves';
import { Comptabilite } from './pages/Comptabilite';
import { Parametres } from './pages/Parametres';

const PAGES = [
  ['boite', 'Boîte de réception'],
  ['depenses', 'Dépenses'],
  ['remboursements', 'Remboursements'],
  ['comptabilite', 'Comptabilité'],
  ['reglages', 'Réglages'],
] as const;
type Page = (typeof PAGES)[number][0];

/** Anciennes adresses → nouvelle page (et section à afficher dans les réglages). */
const ALIAS: Record<string, [Page, string?]> = {
  tableau: ['boite'],
  releves: ['remboursements'],
  parametres: ['reglages'],
  membres: ['reglages', 'membres'],
  projets: ['reglages', 'projets'],
};

const lireHash = (): [Page, string?] => {
  const h = location.hash.slice(1);
  if (PAGES.some(([p]) => p === h)) return [h as Page];
  return ALIAS[h] ?? ['boite'];
};

export function App() {
  const [[page, section], setPage] = useState<[Page, string?]>(lireHash);
  const config = useConfig();
  const aVerifier = useLiveQuery(() => db.depenses.where('statut').equals('a_valider').count(), []) ?? 0;
  const [enLigne, setEnLigne] = useState(navigator.onLine);

  useEffect(() => {
    const surHash = () => setPage(lireHash());
    const maj = () => setEnLigne(navigator.onLine);
    window.addEventListener('hashchange', surHash);
    window.addEventListener('online', maj);
    window.addEventListener('offline', maj);
    return () => {
      window.removeEventListener('hashchange', surHash);
      window.removeEventListener('online', maj);
      window.removeEventListener('offline', maj);
    };
  }, []);

  // une ancienne adresse (#membres…) ouvre la bonne section des réglages
  useEffect(() => {
    if (section) setTimeout(() => document.getElementById(section)?.scrollIntoView(), 50);
  }, [page, section]);

  const allerA = (p: string) => {
    location.hash = p;
    window.scrollTo(0, 0);
  };

  return (
    <div className="app">
      <header className="entete">
        <div className="marque">
          <img src={`${import.meta.env.BASE_URL}icon.svg`} alt="" width={32} height={32} />
          <div>
            <strong>Notes de frais</strong>
            <span>{config.nomCompagnie}</span>
          </div>
        </div>
        <nav>
          {PAGES.map(([p, libelle]) => (
            <a key={p} href={`#${p}`} className={page === p ? 'actif' : ''}>
              {libelle}
              {p === 'boite' && aVerifier > 0 && <span className="compteur">{aVerifier}</span>}
            </a>
          ))}
        </nav>
        <span className={`hors-ligne${enLigne ? '' : ' visible'}`} title="Tout fonctionne sans internet">
          {enLigne ? 'données locales' : 'hors ligne ✓'}
        </span>
      </header>
      <BandeauDossier allerParametres={() => allerA('reglages')} />
      <main>
        {page === 'boite' && <Boite allerA={allerA} />}
        {page === 'depenses' && <Depenses />}
        {page === 'remboursements' && <Releves />}
        {page === 'comptabilite' && <Comptabilite />}
        {page === 'reglages' && <Parametres />}
      </main>
    </div>
  );
}
