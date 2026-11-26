/**
 * Taux de change officiels de la Banque centrale européenne (via frankfurter.dev, gratuit, sans compte).
 *
 * CONFIDENTIALITÉ : c'est la SEULE connexion de l'appli à internet, et elle ne révèle rien sur la compagnie.
 * On télécharge en une fois tous les taux d'une devise depuis le 1er janvier d'une année
 * (« EUR→CHF depuis le 01.01.2025 »), puis le taux de chaque facture est cherché SUR L'ORDINATEUR.
 * Le service ne reçoit donc ni montant, ni fournisseur, ni nom, ni même la date d'une dépense.
 * On peut couper complètement cette connexion dans Réglages (taux saisis à la main).
 */
import { db, DEVISES, ecrireConfig, lireConfig, type Depense, type Devise } from '../db';
import { arrondi2, aujourdhui, formatDate, tvaIncluse } from './money';

const API = 'https://api.frankfurter.dev/v1';
const CLE_SERIES = 'taux-bce';

export interface TauxOfficiel {
  taux: number;
  date: string; // jour de cotation (jour ouvrable précédent si week-end ou férié)
}

/** Taux BCE quotidiens d'une devise, gardés sur l'ordinateur. */
interface Serie {
  depuis: string; // 1er janvier de la première année téléchargée
  majLe: string; // jour du dernier téléchargement
  jours: Record<string, number>; // « 2026-05-04 » → 0.9173
}
type Series = Partial<Record<Devise, Serie>>;

/** Taux du jour demandé, ou du dernier jour ouvrable avant (week-end, jour férié : au plus 7 jours avant). */
export function tauxDansSerie(jours: Record<string, number>, date: string): TauxOfficiel | null {
  let meilleur: string | null = null;
  for (const j in jours) if (j <= date && (!meilleur || j > meilleur)) meilleur = j;
  if (!meilleur) return null;
  const ecart = (Date.parse(date) - Date.parse(meilleur)) / 86_400_000;
  return ecart <= 7 ? { taux: jours[meilleur], date: meilleur } : null;
}

async function lireSeries(): Promise<Series> {
  return ((await db.parametres.get(CLE_SERIES))?.valeur as Series) ?? {};
}

export async function internetAutorise(): Promise<boolean> {
  return (await lireConfig()).tauxParInternet !== false;
}

const telechargements = new Map<string, Promise<boolean>>();

/** Télécharge tous les taux d'une devise depuis le 1er janvier d'une année. Renvoie false si impossible. */
function telechargerSerie(devise: Devise, annee: number): Promise<boolean> {
  const cle = `${devise}:${annee}`;
  let p = telechargements.get(cle);
  if (!p) {
    p = (async () => {
      if (!(await internetAutorise())) return false;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
      const ctrl = new AbortController();
      const minuteur = setTimeout(() => ctrl.abort(), 15_000);
      try {
        const r = await fetch(`${API}/${annee}-01-01..?from=${devise}&to=CHF`, { signal: ctrl.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
        if (!r.ok) return false;
        const j = await r.json();
        const jours: Record<string, number> = {};
        for (const [d, v] of Object.entries((j?.rates ?? {}) as Record<string, { CHF?: number }>)) {
          if (typeof v?.CHF === 'number' && v.CHF > 0) jours[d] = Math.round(v.CHF * 1e6) / 1e6;
        }
        if (!Object.keys(jours).length) return false;
        const series = await lireSeries();
        const avant = series[devise];
        const depuis = `${annee}-01-01`;
        series[devise] = {
          depuis: avant && avant.depuis < depuis ? avant.depuis : depuis,
          majLe: aujourdhui(),
          jours: { ...avant?.jours, ...jours },
        };
        await db.parametres.put({ cle: CLE_SERIES, valeur: series });
        return true;
      } catch {
        return false;
      } finally {
        clearTimeout(minuteur);
        telechargements.delete(cle);
      }
    })();
    telechargements.set(cle, p);
  }
  return p;
}

/**
 * Taux 1 devise = ? CHF au jour donné (ou le plus récent), cherché dans les taux gardés sur l'ordinateur.
 * Si l'année manque ou n'est pas à jour, elle est téléchargée (si internet est autorisé). null sinon.
 */
export async function tauxOfficiel(devise: Devise, date?: string): Promise<TauxOfficiel | null> {
  const auj = aujourdhui();
  if (devise === 'CHF') return { taux: 1, date: date ?? auj };
  const jour = date && /^\d{4}-\d{2}-\d{2}$/.test(date) && date < auj ? date : auj;
  let serie = (await lireSeries())[devise];
  const couvert = !!serie && serie.depuis <= jour && (serie.majLe >= jour || serie.majLe === auj);
  if (!couvert) {
    // depuis le 1er janvier de l'année de la facture (ou de celle déjà gardée, si plus ancienne)
    const annee = Math.min(Number(jour.slice(0, 4)), serie ? Number(serie.depuis.slice(0, 4)) : 9999);
    if (await telechargerSerie(devise, annee)) serie = (await lireSeries())[devise];
  }
  return serie ? tauxDansSerie(serie.jours, jour) : null;
}

/**
 * Taux à appliquer : le taux BCE, éventuellement majoré de la marge réglée dans Réglages
 * (pour couvrir les frais de change de la banque du membre). Libellé : « BCE du 04.05.2026 + 1.5 % ».
 */
export function avecMarge(t: TauxOfficiel, marge = 0): { taux: number; source: string } {
  const m = marge > 0 ? marge : 0;
  return {
    taux: Math.round(t.taux * (1 + m / 100) * 1e6) / 1e6,
    source: `BCE du ${formatDate(t.date)}${m ? ` + ${m} %` : ''}`,
  };
}
export const libelleSource = (t: TauxOfficiel, marge = 0) => avecMarge(t, marge).source;

let enCours: Promise<void> | null = null;

/**
 * Met à jour les taux par défaut (Paramètres) et le taux des fiches en attente,
 * au taux officiel du jour de chaque facture. Appelé au démarrage et au retour d'internet.
 */
export function actualiserTaux(): Promise<void> {
  if (!enCours) {
    enCours = (async () => {
      if (!(await internetAutorise())) return; // connexion coupée dans Réglages
      const derniers = await Promise.all(
        DEVISES.filter((d) => d !== 'CHF').map(async (d) => [d, await tauxOfficiel(d)] as const),
      );
      const trouves = derniers.filter(([, t]) => t);
      if (trouves.length) {
        const cfg = await lireConfig();
        const derniersTaux = { ...cfg.derniersTaux };
        for (const [d, t] of trouves) derniersTaux[d] = t!.taux;
        await ecrireConfig({ derniersTaux, tauxMisAJourLe: new Date().toISOString() });
      }
      const marge = (await lireConfig()).margeChange ?? 0;
      const enAttente = await db.depenses
        .where('statut').equals('a_valider')
        .filter((d) => d.devise !== 'CHF' && d.analyse === 'ok' && !d.sourceTaux?.startsWith('BCE') && d.sourceTaux !== 'manuel')
        .toArray();
      for (const d of enAttente) {
        const t = await tauxOfficiel(d.devise, d.date);
        if (t) await db.depenses.put(appliquerTaux(d, t, marge));
      }
    })().finally(() => (enCours = null));
  }
  return enCours;
}

/** Applique un taux officiel à une dépense (recalcul du montant CHF et de la TVA). */
export function appliquerTaux(d: Depense, t: TauxOfficiel, marge = 0): Depense {
  const { taux, source } = avecMarge(t, marge);
  const montantTTC = arrondi2(d.montantOrigine * taux);
  const montantTVA = d.tauxTVA ? tvaIncluse(montantTTC, d.tauxTVA) : 0;
  return {
    ...d,
    tauxChange: taux,
    sourceTaux: source,
    montantTTC,
    montantTVA,
    incertains: d.incertains.filter((c) => c !== 'devise'),
  };
}
