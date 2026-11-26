import { describe, expect, it } from 'vitest';
import { extraire, trouverIdentifiants } from '../src/lib/extract';
import { proposerCategorie } from '../src/lib/categorize';
import { nomFichier } from '../src/lib/naming';
import { adresseStructuree, estQrIban, genererPain001, iidDepuisIban, texteAdmis, verifierOrdre, type OrdreDePaiement } from '../src/lib/pain001';
import { lireZip, zipEnMemoire } from '../src/lib/zip';
import { classeurXlsx } from '../src/lib/xlsx';
import { avecMarge, tauxDansSerie } from '../src/lib/change';
import { CATEGORIES_PAR_DEFAUT, type Categorie } from '../src/db';

const maintenant = new Date('2026-11-25T12:00:00Z');
const dec = new TextDecoder();

describe('identifiants du fournisseur', () => {
  it('lit IDE suisse, TVA européenne, IBAN et SIRET', () => {
    const ids = trouverIdentifiants(
      'Hornbach AG\nCHE-105.919.282 MWST\nTVA intracom. FR 40 303 265 045\nIBAN CH93 0076 2011 6238 5295 7\nSIRET 732 829 320 00074',
    );
    expect(ids).toContain('TVA:CHE-105.919.282');
    expect(ids).toContain('TVA:FR40303265045');
    expect(ids).toContain('IBAN:CH9300762011623852957');
    expect(ids).toContain('SIRET:73282932000074');
    expect(ids).toContain('SIREN:732829320');
  });
  it('ignore un IBAN dont la clé est fausse et les numéros quelconques', () => {
    const ids = trouverIdentifiants('IBAN CH93 0076 2011 6238 5295 8\nTicket 123456789\nTotal 42.50');
    expect(ids).toEqual([]);
  });
  it("sont renvoyés par l'extraction", () => {
    expect(extraire('Garage Martin\nCHE-123.456.789 TVA\n01.03.2026\nTotal CHF 50.00', maintenant).identifiants).toEqual(['TVA:CHE-123.456.789']);
  });
});

describe('moins de champs à vérifier', () => {
  it('un nom avec sa forme juridique (SA, GmbH…) est un fournisseur sûr', () => {
    expect(extraire('Tissus Mondial SA\n22.04.2026\nTotal à payer CHF 138.00', maintenant).incertains).not.toContain('fournisseur');
    expect(extraire('Brasserie du Port\n22.04.2026\nTotal CHF 38.00', maintenant).incertains).toContain('fournisseur');
  });
  const cats: Categorie[] = CATEGORIES_PAR_DEFAUT.map((c, i) => ({ ...c, id: i + 1 })); // 1 production, 2 autres
  it('catégorie sûre quand les mots-clés sont clairs', () => {
    expect(proposerCategorie('Péage de Chambéry classe 1', 'AREA', cats, [])).toEqual({ categorieId: 2, sur: true });
    expect(proposerCategorie('Velours rouge 6 m', 'Tissus Mondial SA', cats, [])).toEqual({ categorieId: 1, sur: true });
  });
  it("pas sûre quand les mots-clés se contredisent ou qu'il n'y en a pas", () => {
    expect(proposerCategorie('Sandwich et tissu', 'X', cats, []).sur).toBe(false);
    expect(proposerCategorie('Facture 12', 'X', cats, [])).toEqual({ categorieId: 2, sur: false });
  });
  it("l'enseigne connue est sûre, sauf si le ticket dit autre chose", () => {
    expect(proposerCategorie('Coop sandwich', 'Coop', cats, [], 'Repas')).toEqual({ categorieId: 2, sur: true });
    expect(proposerCategorie('Coop velours 3 m', 'Coop', cats, [], 'Repas')).toEqual({ categorieId: 2, sur: false });
  });
});

describe('numéro de pièce et change', () => {
  it('le nom du fichier commence par le numéro de pièce', () => {
    expect(nomFichier({ piece: '2026-014', date: '2026-05-04', fournisseur: 'AREA', categorie: 'Autres frais', montant: 10.9, devise: 'EUR' }, 'pdf'))
      .toBe('2026-014_2026-05-04_Autres-frais_AREA_10.90EUR.pdf');
  });
  it('taux BCE exact par défaut, marge en option', () => {
    expect(avecMarge({ taux: 0.9173, date: '2026-05-04' })).toEqual({ taux: 0.9173, source: 'BCE du 04.05.2026' });
    expect(avecMarge({ taux: 0.9173, date: '2026-05-04' }, 1.5)).toEqual({ taux: 0.931059, source: 'BCE du 04.05.2026 + 1.5 %' });
  });
});

describe('taux cherchés sur l’ordinateur', () => {
  const jours = { '2026-04-30': 0.919, '2026-05-04': 0.9173, '2026-05-05': 0.918 };
  it('jour ouvrable : le taux du jour', () => {
    expect(tauxDansSerie(jours, '2026-05-04')).toEqual({ taux: 0.9173, date: '2026-05-04' });
  });
  it('week-end ou férié : le dernier jour ouvrable avant', () => {
    expect(tauxDansSerie(jours, '2026-05-02')).toEqual({ taux: 0.919, date: '2026-04-30' });
  });
  it('pas de taux trop ancien ni dans le futur', () => {
    expect(tauxDansSerie(jours, '2026-06-30')).toBeNull();
    expect(tauxDansSerie(jours, '2026-01-10')).toBeNull();
  });
});

describe('fichier de paiement pain.001', () => {
  const ordre = (): OrdreDePaiement => ({
    idMessage: 'NDF-20261125-221500',
    dateExecution: '2026-11-26',
    creeLe: new Date(2026, 10, 25, 22, 15, 0),
    compagnie: { nom: 'Compagnie Bois & Fer', iban: 'CH93 0076 2011 6238 5295 7' },
    virements: [
      { reference: 'NF-2026-001', montant: 157.51, nom: 'Camille Rossier', iban: 'CH56 0483 5012 3456 7800 9', adresse: 'Rue des Artistes 3\n1205 Genève', communication: 'Remboursement notes de frais NF-2026-001' },
      { reference: 'NF-2026-002', montant: 420.65, nom: 'Noé Favre', iban: 'CH93 0076 2011 6238 5295 7', communication: 'Remboursement NF-2026-002' },
    ],
  });
  it('produit un ordre complet et cohérent', () => {
    const xml = genererPain001(ordre());
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(xml).toContain('<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.09">');
    expect(xml).toContain('<NbOfTxs>2</NbOfTxs><CtrlSum>578.16</CtrlSum>');
    expect(xml).toContain('<MsgId>NDF-20261125-221500</MsgId><CreDtTm>2026-11-25T22:15:00</CreDtTm>');
    expect(xml).toContain('<ReqdExctnDt><Dt>2026-11-26</Dt></ReqdExctnDt>');
    expect(xml).toContain('<DbtrAcct><Id><IBAN>CH9300762011623852957</IBAN></Id></DbtrAcct>');
    expect(xml).toContain('<ClrSysId><Cd>CHBCC</Cd></ClrSysId><MmbId>00762</MmbId>');
    expect(xml).toContain('<EndToEndId>NF-2026-001</EndToEndId>');
    expect(xml).toContain('<InstdAmt Ccy="CHF">157.51</InstdAmt>');
    expect(xml).toContain('<Nm>Compagnie Bois &amp; Fer</Nm>');
    expect(xml).toContain('<PstlAdr><StrtNm>Rue des Artistes</StrtNm><BldgNb>3</BldgNb><PstCd>1205</PstCd><TwnNm>Genève</TwnNm><Ctry>CH</Ctry></PstlAdr>');
    // pas d'adresse partielle pour Noé (adresse facultative)
    expect(xml).toContain('<Cdtr><Nm>Noé Favre</Nm></Cdtr>');
  });
  it('refuse un ordre incomplet avec des messages clairs', () => {
    const o = ordre();
    o.compagnie.iban = '';
    o.virements[1].iban = 'FR14 2004 1010 0505 0001 3M02 606';
    const v = verifierOrdre(o);
    expect(v.ok).toBe(false);
    expect(v.erreurs.join(' ')).toMatch(/IBAN de la compagnie/);
    expect(v.erreurs.join(' ')).toMatch(/Noé Favre : IBAN étranger/);
    expect(() => genererPain001(o)).toThrow();
  });
  it('IID, QR-IBAN, adresses et caractères admis', () => {
    expect(iidDepuisIban('CH9300762011623852957')).toBe('00762');
    expect(estQrIban('CH44 3199 9123 0008 8901 2')).toBe(true);
    expect(adresseStructuree('Chemin des Ateliers 4b, 1020 Renens')).toEqual({ rue: 'Chemin des Ateliers', numero: '4b', npa: '1020', ville: 'Renens', pays: 'CH' });
    expect(adresseStructuree('quelque part')).toBeNull();
    expect(texteAdmis('Žofie — “Ω” ✓', 140)).toBe('Žofie - ""');
  });
});

describe('zip et classeur', () => {
  it('relit ce qu’il écrit', async () => {
    const z = await zipEnMemoire([['a.txt', 'bonjour'], ['dossier/é.bin', new Uint8Array([1, 2, 3])]]);
    const lu = lireZip(z.octets());
    expect(dec.decode(lu.get('a.txt'))).toBe('bonjour');
    expect([...lu.get('dossier/é.bin')!]).toEqual([1, 2, 3]);
  });
  it('classeur à plusieurs feuilles avec formules', async () => {
    const o = await classeurXlsx([
      { nom: 'Pièces', colonnes: [{ titre: 'Montant', largeur: 10, format: 'montant' }], lignes: [[10], [20]] },
      { nom: 'Récapitulatif', colonnes: [{ titre: 'Total', largeur: 10 }], lignes: [[{ valeur: 30, formule: "SUM('Pièces'!A2:A3)", format: 'montant', gras: true }]], tableau: false },
    ]);
    const f = lireZip(o);
    expect(dec.decode(f.get('xl/workbook.xml'))).toContain('<sheet name="Récapitulatif" sheetId="2" r:id="rId2"/>');
    expect(dec.decode(f.get('xl/worksheets/sheet2.xml'))).toContain("<f>SUM(&apos;Pièces&apos;!A2:A3)</f><v>30</v>".replace(/&apos;/g, "'"));
  });
});
