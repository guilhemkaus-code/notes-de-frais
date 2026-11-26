/**
 * Fichier de paiement e-banking « pain.001.001.09 » (Swiss Payment Standards, SIX, IG version 2.3).
 * Virements en CHF depuis le compte de la compagnie vers l'IBAN de chaque membre.
 *
 * Règles appliquées (guide SIX) :
 *  - UTF-8 sans BOM ; caractères latins (Latin-1 + Latin étendu A) ; & < > " ' échappés ;
 *  - références (MsgId, PmtInfId, InstrId, EndToEndId) : A-Z a-z 0-9 espace ' ( ) + , - . / : ? — 35 car. max ;
 *  - Debtor Agent obligatoire : identification de la banque (IID) tirée de l'IBAN de la compagnie ;
 *  - adresse du bénéficiaire facultative ; si elle est donnée : structurée, avec ville et pays ;
 *  - communication non structurée : 140 caractères max.
 */
import { normaliserIban, validerIban } from './iban';

export interface Virement {
  reference: string; // ex. NF-2026-001
  montant: number; // CHF
  nom: string;
  iban: string;
  adresse?: string; // texte libre « Rue des Artistes 3\n1205 Genève »
  communication: string;
}

export interface OrdreDePaiement {
  idMessage: string; // unique (les banques refusent un doublon sur ~90 jours)
  dateExecution: string; // AAAA-MM-JJ
  creeLe: Date;
  compagnie: { nom: string; iban: string };
  virements: Virement[];
}

const echapper = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

/** Garde les caractères admis par les banques suisses (Latin-1, Latin étendu A, €), remplace le reste. */
export function texteAdmis(s: string, max: number): string {
  const propre = [...s.normalize('NFC')]
    .map((c) => {
      const p = c.codePointAt(0)!;
      if ((p >= 0x20 && p <= 0x7e) || (p >= 0xa0 && p <= 0x17f) || [0x218, 0x219, 0x21a, 0x21b, 0x20ac].includes(p)) return c;
      if (c === '\n' || c === '\t') return ' ';
      if (c === '’' || c === '‘') return "'";
      if (c === '“' || c === '”' || c === '«' || c === '»') return '"';
      if (c === '–' || c === '—') return '-';
      return c.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\x20-\x7e]/g, '');
    })
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  return [...propre].slice(0, max).join('');
}

/** Références : jeu de caractères restreint, 35 caractères. */
export const referenceAdmise = (s: string) =>
  s.replace(/[^A-Za-z0-9 '()+,\-./:?]/g, '').slice(0, 35);

/** Identification de la banque (IID, 5 chiffres) contenue dans un IBAN suisse ou liechtensteinois. */
export function iidDepuisIban(iban: string): string | null {
  const s = normaliserIban(iban);
  return /^(CH|LI)\d{2}(\d{5})/.exec(s)?.[2] ?? null;
}

/** QR-IBAN (IID 30000–31999) : réservé aux factures QR, pas un compte pour des virements ordinaires. */
export const estQrIban = (iban: string) => {
  const iid = Number(iidDepuisIban(iban));
  return iid >= 30000 && iid <= 31999;
};

/**
 * Adresse libre → adresse structurée (rue, n°, NPA, ville, pays) si on reconnaît une ligne « NPA Ville ».
 * Sinon rien : l'adresse est facultative pour un virement en Suisse.
 */
export function adresseStructuree(adresse?: string): { rue?: string; numero?: string; npa: string; ville: string; pays: string } | null {
  const lignes = (adresse ?? '').split(/\n|,/).map((l) => l.trim()).filter(Boolean);
  for (let i = 0; i < lignes.length; i++) {
    const m = /^(?:(CH|LI|FR|DE|IT|AT)[-\s])?(\d{4,5})\s+(.+)$/i.exec(lignes[i]);
    if (!m) continue;
    const npa = m[2];
    const pays = (m[1]?.toUpperCase() ?? (npa.length === 4 ? (/^94[89]\d$/.test(npa) ? 'LI' : 'CH') : '')) || null;
    if (!pays) return null;
    const ligneRue = lignes[i - 1];
    const r = ligneRue ? /^(.*?)\s+(\d+\s?[a-zA-Z]?)$/.exec(ligneRue) : null;
    return { rue: r ? r[1] : ligneRue, numero: r?.[2].replace(/\s/g, ''), npa, ville: m[3], pays };
  }
  return null;
}

export interface Verification {
  ok: boolean;
  erreurs: string[];
}

export function verifierOrdre(o: OrdreDePaiement): Verification {
  const erreurs: string[] = [];
  const ibanC = normaliserIban(o.compagnie.iban);
  if (!ibanC) erreurs.push("L'IBAN de la compagnie n'est pas renseigné (Réglages → La compagnie).");
  else if (!validerIban(ibanC).ok) erreurs.push("L'IBAN de la compagnie est invalide (Réglages → La compagnie).");
  else if (!iidDepuisIban(ibanC)) erreurs.push("L'IBAN de la compagnie doit être un compte suisse (CH ou LI).");
  else if (estQrIban(ibanC)) erreurs.push("L'IBAN de la compagnie est un QR-IBAN : indiquez l'IBAN normal du compte.");
  if (!o.virements.length) erreurs.push('Aucun relevé à payer.');
  for (const v of o.virements) {
    const iban = normaliserIban(v.iban);
    if (!iban) erreurs.push(`${v.nom} : IBAN manquant.`);
    else if (!validerIban(iban).ok) erreurs.push(`${v.nom} : IBAN invalide.`);
    else if (!/^(CH|LI)/.test(iban)) erreurs.push(`${v.nom} : IBAN étranger, à payer à la main dans l'e-banking.`);
    if (!(v.montant > 0)) erreurs.push(`${v.reference} : montant nul.`);
  }
  return { ok: !erreurs.length, erreurs };
}

const montant = (n: number) => n.toFixed(2);
const dateHeure = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};

export function genererPain001(o: OrdreDePaiement): string {
  const v = verifierOrdre(o);
  if (!v.ok) throw new Error(v.erreurs.join('\n'));
  const total = o.virements.reduce((s, x) => s + Math.round(x.montant * 100), 0) / 100;
  const t = (s: string, max: number) => echapper(texteAdmis(s, max));
  const id = referenceAdmise(o.idMessage);
  const ibanC = normaliserIban(o.compagnie.iban);

  const transactions = o.virements
    .map((x, i) => {
      const a = adresseStructuree(x.adresse);
      const adresse = a
        ? `<PstlAdr>` +
          (a.rue ? `<StrtNm>${t(a.rue, 70)}</StrtNm>` : '') +
          (a.numero ? `<BldgNb>${t(a.numero, 16)}</BldgNb>` : '') +
          `<PstCd>${t(a.npa, 16)}</PstCd><TwnNm>${t(a.ville, 35)}</TwnNm><Ctry>${a.pays}</Ctry></PstlAdr>`
        : '';
      return (
        `<CdtTrfTxInf>` +
        `<PmtId><InstrId>${referenceAdmise(`${id}-${i + 1}`)}</InstrId><EndToEndId>${referenceAdmise(x.reference)}</EndToEndId></PmtId>` +
        `<Amt><InstdAmt Ccy="CHF">${montant(x.montant)}</InstdAmt></Amt>` +
        `<Cdtr><Nm>${t(x.nom, 140)}</Nm>${adresse}</Cdtr>` +
        `<CdtrAcct><Id><IBAN>${normaliserIban(x.iban)}</IBAN></Id></CdtrAcct>` +
        `<RmtInf><Ustrd>${t(x.communication, 140)}</Ustrd></RmtInf>` +
        `</CdtTrfTxInf>`
      );
    })
    .join('');

  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.09">` +
    `<CstmrCdtTrfInitn>` +
    `<GrpHdr>` +
    `<MsgId>${id}</MsgId>` +
    `<CreDtTm>${dateHeure(o.creeLe)}</CreDtTm>` +
    `<NbOfTxs>${o.virements.length}</NbOfTxs>` +
    `<CtrlSum>${montant(total)}</CtrlSum>` +
    `<InitgPty><Nm>${t(o.compagnie.nom, 140)}</Nm></InitgPty>` +
    `</GrpHdr>` +
    `<PmtInf>` +
    `<PmtInfId>${referenceAdmise(`${id}-1`)}</PmtInfId>` +
    `<PmtMtd>TRF</PmtMtd>` +
    // une écriture par membre sur le relevé bancaire : plus simple à rapprocher des relevés
    `<BtchBookg>false</BtchBookg>` +
    `<NbOfTxs>${o.virements.length}</NbOfTxs>` +
    `<CtrlSum>${montant(total)}</CtrlSum>` +
    `<ReqdExctnDt><Dt>${o.dateExecution}</Dt></ReqdExctnDt>` +
    `<Dbtr><Nm>${t(o.compagnie.nom, 140)}</Nm></Dbtr>` +
    `<DbtrAcct><Id><IBAN>${ibanC}</IBAN></Id></DbtrAcct>` +
    `<DbtrAgt><FinInstnId><ClrSysMmbId><ClrSysId><Cd>CHBCC</Cd></ClrSysId><MmbId>${iidDepuisIban(ibanC)}</MmbId></ClrSysMmbId></FinInstnId></DbtrAgt>` +
    transactions +
    `</PmtInf>` +
    `</CstmrCdtTrfInitn>` +
    `</Document>\n`
  );
}
