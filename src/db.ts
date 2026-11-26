import Dexie, { type Table } from 'dexie';

export type Devise = 'CHF' | 'EUR' | 'GBP' | 'USD';
export const DEVISES: Devise[] = ['CHF', 'EUR', 'GBP', 'USD'];

export type Langue = 'fr' | 'de' | 'en';

export interface Membre {
  id?: number;
  nom: string;
  email?: string;
  iban: string;
  adresse?: string;
  actif: boolean;
}

export interface Projet {
  id?: number;
  nom: string;
  saison?: string;
  actif: boolean;
}

export interface Categorie {
  id?: number;
  nom: string;
  motsCles: string[];
}

/** Mémoire apprise : fournisseur → catégorie, et ses numéros (TVA, IBAN…) pour le reconnaître à coup sûr. */
export interface Fournisseur {
  cle: string; // nom normalisé
  nom: string;
  categorieId: number;
  /** ex. "TVA:CHE-123.456.789", "IBAN:CH9300762011623852957", "SIRET:12345678900012" */
  identifiants?: string[];
}

export interface Fichier {
  blob: Blob;
  nom: string;
  type: string;
}

export type StatutDepense = 'a_valider' | 'a_rembourser' | 'rembourse';
export type EtatAnalyse = 'en_attente' | 'en_cours' | 'ok' | 'erreur';
export type EtatRangement = 'non' | 'a_synchroniser' | 'range';

export type ChampIncertain = 'date' | 'montant' | 'fournisseur' | 'tva' | 'categorie' | 'devise';

export interface Depense {
  id?: number;
  /** Numéro de pièce comptable « 2026-014 », attribué à la validation, jamais réutilisé. */
  piece?: string;
  membreId?: number;
  projetId?: number;
  categorieId?: number;
  fournisseur: string;
  date: string; // AAAA-MM-JJ
  description: string;
  devise: Devise;
  montantOrigine: number; // dans la devise du justificatif
  tauxChange: number; // 1 pour CHF
  /** Provenance du taux : "BCE du 13.03.2026", "défaut", "manuel". */
  sourceTaux?: string;
  montantTTC: number; // CHF remboursé
  tauxTVA?: number;
  montantTVA?: number; // CHF
  langue?: Langue;
  fichier?: Fichier;
  apercu?: Blob;
  texteOCR?: string;
  analyse: EtatAnalyse;
  erreurAnalyse?: string;
  incertains: ChampIncertain[];
  statut: StatutDepense;
  rangement: EtatRangement;
  cheminRange?: string[]; // segments relatifs au dossier choisi
  releveId?: number;
  creeLe: number;
}

export interface Releve {
  id?: number;
  numero: string;
  membreId: number;
  date: string;
  depenseIds: number[];
  total: number;
  dateRemboursement?: string;
  refPaiement?: string;
  /** Le PDF doit être (re)copié dans le dossier du PC. */
  aArchiver?: boolean;
  /** Identifiant du dernier fichier de paiement e-banking qui contient ce relevé. */
  fichierPaiement?: string;
}

export interface Config {
  nomCompagnie: string;
  adresseCompagnie: string;
  emailCompagnie: string;
  prochainNumero: number;
  anneeNumero: number;
  derniersTaux: Partial<Record<Devise, number>>;
  /** La compagnie récupère-t-elle la TVA ? Sinon, la TVA est masquée partout. */
  gererTVA: boolean;
  /** Dernière mise à jour des taux par internet (ISO). */
  tauxMisAJourLe?: string;
  /** Télécharger les taux BCE (seule connexion internet de l'appli). false = jamais d'internet. */
  tauxParInternet?: boolean;
  /** Marge ajoutée au taux BCE, en % (0 = taux BCE exact). */
  margeChange?: number;
  /** IBAN du compte de la compagnie (débité par le fichier de paiement). */
  ibanCompagnie?: string;
  /** Dernier numéro de pièce attribué, par année. */
  compteursPieces?: Record<string, number>;
  /** Numéros (TVA, IBAN…) vus chez plusieurs fournisseurs différents : ne servent pas à reconnaître. */
  identifiantsIgnores?: string[];
  /** Version des données (mises à jour automatiques au démarrage). */
  versionDonnees?: number;
  /** Anciennes versions (avant versionDonnees). */
  versionRangement?: number;
  versionCategories?: number;
  /** Dernière sauvegarde automatique dans le dossier. */
  derniereSauvegarde?: string;
  empreinteSauvegarde?: string;
  dernierMembreId?: number;
  dernierProjetId?: number;
}

export interface Parametre {
  cle: string;
  valeur: unknown;
}

export const FRAIS_PRODUCTION = 'Frais de production';
export const AUTRES_FRAIS = 'Autres frais';

/** Anciennes catégories détaillées → nouvelle catégorie (sert aussi aux enseignes connues). */
export const GROUPE_CATEGORIE: Record<string, string> = {
  Décor: FRAIS_PRODUCTION,
  Costumes: FRAIS_PRODUCTION,
  Technique: FRAIS_PRODUCTION,
  Communication: FRAIS_PRODUCTION,
  Transport: AUTRES_FRAIS,
  Hébergement: AUTRES_FRAIS,
  Repas: AUTRES_FRAIS,
  Divers: AUTRES_FRAIS,
};

export const CATEGORIES_PAR_DEFAUT: Omit<Categorie, 'id'>[] = [
  {
    nom: FRAIS_PRODUCTION,
    motsCles: [
      // décor
      'bois', 'peinture', 'vis', 'colle', 'quincaillerie', 'contreplaqué', 'tissu', 'velours', 'textile', 'toile', 'satin', 'coton', 'stoff', 'holz', 'farbe', 'schrauben', 'leim', 'timber', 'paint', 'screws', 'bricolage', 'baumarkt', 'scotch', 'gaffer',
      // costumes, maquillage
      'costume', 'vêtement', 'perruque', 'maquillage', 'chaussures', 'kostüm', 'kleidung', 'schminke', 'clothing', 'wig', 'makeup', 'mercerie', 'couture',
      // technique
      'câble', 'lampe', 'ampoule', 'projecteur', 'micro', 'piles', 'batterie', 'kabel', 'cable', 'battery', 'speaker', 'led', 'dmx', 'adaptateur',
      // impression, communication
      'impression', 'affiche', 'flyer', 'programme', 'druck', 'plakat', 'printing', 'poster', 'imprimerie',
    ],
  },
  {
    nom: AUTRES_FRAIS,
    motsCles: [
      // transport
      'billet', 'train', 'bus', 'taxi', 'parking', 'essence', 'carburant', 'péage', 'vignette', 'fahrkarte', 'zug', 'benzin', 'tankstelle', 'fare', 'fuel', 'flight', 'vol', 'flug', 'trajet', 'abonnement',
      // hébergement
      'hôtel', 'hotel', 'nuitée', 'chambre', 'übernachtung', 'zimmer', 'room', 'night', 'auberge', 'hostel', 'airbnb', 'booking',
      // repas
      'restaurant', 'repas', 'menu', 'café', 'boisson', 'pizza', 'sandwich', 'gasthaus', 'mittagessen', 'getränk', 'meal', 'lunch', 'dinner', 'food', 'brasserie', 'boulangerie', 'bäckerei',
      // divers
      'timbres', 'porto', 'postage',
    ],
  },
];

export const CONFIG_PAR_DEFAUT: Config = {
  nomCompagnie: 'Ma compagnie',
  adresseCompagnie: '',
  emailCompagnie: '',
  prochainNumero: 1,
  anneeNumero: new Date().getFullYear(),
  derniersTaux: {},
  gererTVA: false,
  margeChange: 0,
};

class BaseNotesDeFrais extends Dexie {
  membres!: Table<Membre, number>;
  projets!: Table<Projet, number>;
  categories!: Table<Categorie, number>;
  fournisseurs!: Table<Fournisseur, string>;
  depenses!: Table<Depense, number>;
  releves!: Table<Releve, number>;
  parametres!: Table<Parametre, string>;

  constructor() {
    super('notes-de-frais');
    this.version(1).stores({
      membres: '++id, nom',
      projets: '++id, nom',
      categories: '++id, nom',
      fournisseurs: 'cle',
      depenses: '++id, membreId, projetId, categorieId, statut, analyse, rangement, date, releveId',
      releves: '++id, numero, membreId',
      parametres: 'cle',
    });
    this.on('populate', (tx) => {
      tx.table('categories').bulkAdd(CATEGORIES_PAR_DEFAUT);
      tx.table('parametres').put({ cle: 'config', valeur: CONFIG_PAR_DEFAUT });
    });
  }
}

export const db = new BaseNotesDeFrais();

export async function lireConfig(): Promise<Config> {
  const p = await db.parametres.get('config');
  return { ...CONFIG_PAR_DEFAUT, ...((p?.valeur as Config) ?? {}) };
}

export async function ecrireConfig(modif: Partial<Config>): Promise<Config> {
  const cfg = { ...(await lireConfig()), ...modif };
  await db.parametres.put({ cle: 'config', valeur: cfg });
  return cfg;
}

export function depenseVide(): Depense {
  return {
    fournisseur: '',
    date: '',
    description: '',
    devise: 'CHF',
    montantOrigine: 0,
    tauxChange: 1,
    montantTTC: 0,
    analyse: 'en_attente',
    incertains: [],
    statut: 'a_valider',
    rangement: 'non',
    creeLe: Date.now(),
  };
}
