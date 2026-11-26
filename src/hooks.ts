import { useEffect, useState, useSyncExternalStore } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { CONFIG_PAR_DEFAUT, db, type Config } from './db';
import { fileAnalyse } from './lib/depenses';

export function useConfig(): Config {
  return useLiveQuery(async () => ({ ...CONFIG_PAR_DEFAUT, ...((await db.parametres.get('config'))?.valeur as Config) }), []) ?? CONFIG_PAR_DEFAUT;
}

export function useReferentiels() {
  const membres = useLiveQuery(() => db.membres.orderBy('nom').toArray(), []) ?? [];
  const projets = useLiveQuery(() => db.projets.orderBy('nom').toArray(), []) ?? [];
  const categories = useLiveQuery(() => db.categories.toArray(), []) ?? [];
  return { membres, projets, categories };
}

export function useUrlObjet(blob?: Blob): string | undefined {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!blob) return setUrl(undefined);
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  return url;
}

export function useFileAnalyse() {
  return useSyncExternalStore(fileAnalyse.abonner, fileAnalyse.lire);
}
