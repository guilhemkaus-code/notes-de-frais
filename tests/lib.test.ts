import { describe, expect, it } from 'vitest';
import { formatMontant, parseMontant, tvaIncluse } from '../src/lib/money';
import { formatIban, validerIban } from '../src/lib/iban';
import { extraire, fournisseurDouteux } from '../src/lib/extract';
import { proposerCategorie } from '../src/lib/categorize';
import { nettoyerSegment, nomFichier, variante } from '../src/lib/naming';
import { lireQrFacture } from '../src/lib/qrbill';
import { versCSV } from '../src/lib/csv';
import { serieExcel, versXlsx } from '../src/lib/xlsx';
import { CATEGORIES_PAR_DEFAUT, type Categorie } from '../src/db';

const maintenant = new Date('2026-11-25T12:00:00Z');

describe('montants', () => {
  it('formate en CHF suisse', () => {
    expect(formatMontant(1234.5)).toBe("1'234.50");
    expect(formatMontant(0)).toBe('0.00');
    expect(formatMontant(1234567.891)).toBe("1'234'567.89");
  });
  it('lit les formats courants', () => {
    expect(parseMontant("1'234.50")).toBe(1234.5);
    expect(parseMontant('1’234.50')).toBe(1234.5);
    expect(parseMontant('1.234,50')).toBe(1234.5);
    expect(parseMontant('1,234.50')).toBe(1234.5);
    expect(parseMontant('42,50')).toBe(42.5);
    expect(parseMontant('12.-')).toBe(12);
    expect(parseMontant('12.–')).toBe(12);
    expect(parseMontant('CHF 9.90')).toBe(9.9);
  });
  it('calcule la TVA incluse', () => {
    expect(tvaIncluse(108.1, 8.1)).toBe(8.1);
    expect(tvaIncluse(50, 0)).toBe(0);
  });
});

describe('IBAN', () => {
  it('valide un IBAN suisse', () => {
    expect(validerIban('CH93 0076 2011 6238 5295 7').ok).toBe(true);
    expect(formatIban('ch9300762011623852957')).toBe('CH93 0076 2011 6238 5295 7');
  });
  it('refuse une faute de frappe', () => {
    expect(validerIban('CH93 0076 2011 6238 5295 8').ok).toBe(false);
    expect(validerIban('CH93 0076 2011').message).toMatch(/21/);
  });
  it('accepte un IBAN français', () => {
    expect(validerIban('FR14 2004 1010 0505 0001 3M02 606').ok).toBe(true);
  });
});

describe('extraction FR', () => {
  it('ticket Coop', () => {
    const t = `Coop Pronto
Rue du Marché 12
1204 Genève
Tél. 022 123 45 67
14.03.2026 18:42
Sandwich jambon        5.90
Eau minérale 1.5L      1.95
Chips                  3.50
Total CHF             11.35
Espèces               20.00
Rendu                  8.65
TVA 2.6%   11.35   0.29
Merci de votre visite`;
    const e = extraire(t, maintenant);
    expect(e.fournisseur).toBe('Coop');
    expect(e.date).toBe('2026-03-14');
    expect(e.montant).toBe(11.35);
    expect(e.devise).toBe('CHF');
    expect(e.tauxTVA).toBe(2.6);
    expect(e.montantTVA).toBe(0.29);
    expect(e.langue).toBe('fr');
    expect(e.categorieSuggeree).toBe('Repas');
    expect(e.incertains).toEqual([]);
  });

  it('facture avec date en toutes lettres et échéance', () => {
    const t = `Atelier Bois & Lumière Sàrl
Chemin des Ateliers 4, 1020 Renens
Facture n° 2026-118
Renens, le 2 mars 2026
Contreplaqué 18 mm, 4 plaques     232.00
Vis et colle                       48.90
Total TTC (TVA incluse)        CHF 280.90
TVA 8.1 %                           21.05
Échéance : 01.04.2026`;
    const e = extraire(t, maintenant);
    expect(e.fournisseur).toBe('Atelier Bois & Lumière Sàrl');
    expect(e.date).toBe('2026-03-02');
    expect(e.montant).toBe(280.9);
    expect(e.tauxTVA).toBe(8.1);
    expect(e.montantTVA).toBe(21.05);
  });

  it('notation suisse 25.- et TVA absente', () => {
    const e = extraire('Café du Théâtre\n05.10.2026\n2 cafés 9.-\nA payer Fr. 25.-', maintenant);
    expect(e.montant).toBe(25);
    expect(e.devise).toBe('CHF');
    expect(e.incertains).toContain('tva');
  });
});

describe('extraction DE', () => {
  it('Kassenbon Migros', () => {
    const t = `MIGROS
Genossenschaft Migros Zürich
Datum: 07.06.2026  Zeit: 11:02
Holzleim 250g        7.95
Klebeband            4.50
Summe CHF           12.45
Bar                 20.00
Rückgeld             7.55
MWST 8.1%   12.45   0.93
Vielen Dank für Ihren Einkauf`;
    const e = extraire(t, maintenant);
    expect(e.fournisseur).toBe('Migros');
    expect(e.date).toBe('2026-06-07');
    expect(e.montant).toBe(12.45);
    expect(e.tauxTVA).toBe(8.1);
    expect(e.montantTVA).toBe(0.93);
    expect(e.langue).toBe('de');
  });

  it('Rechnung mit Monatsname und Euro', () => {
    const t = `Theaterbedarf Müller GmbH
Hauptstraße 5, 10115 Berlin
Rechnung Nr. 4471
Berlin, 14. März 2026
Schminke Set           1.250,00 €
Zwischensumme          1.250,00 €
USt 19%                  237,50 €
Gesamtbetrag           1.487,50 €`;
    const e = extraire(t, maintenant);
    expect(e.fournisseur).toBe('Theaterbedarf Müller GmbH');
    expect(e.date).toBe('2026-03-14');
    expect(e.montant).toBe(1487.5);
    expect(e.devise).toBe('EUR');
    expect(e.tauxTVA).toBe(19);
    expect(e.montantTVA).toBe(237.5);
    expect(e.langue).toBe('de');
  });
});

describe('fournisseur', () => {
  it('repère les faux fournisseurs déjà enregistrés', () => {
    expect(fournisseurDouteux('Adresse Numéro de TVA IBAN Contact')).toBe(true);
    expect(fournisseurDouteux('SNCF')).toBe(false);
    expect(fournisseurDouteux('Atelier Bois & Lumière Sàrl')).toBe(false);
  });
  it("ignore une ligne d'en-tête de facture (Adresse, TVA, IBAN…)", () => {
    const e = extraire('Adresse Numéro de TVA IBAN Contact\nAutoroutes du Sud\n04.05.2025\nTotal 10,90 EUR', maintenant);
    expect(e.fournisseur).toBe('Autoroutes du Sud');
  });
});

describe('export Excel', () => {
  it('écrit les dates en numéro de série Excel', () => {
    expect(serieExcel('2025-02-04')).toBe(45692);
    expect(serieExcel('1900-03-01')).toBe(61);
  });
  it('produit un zip lisible', async () => {
    const blob = await versXlsx('Dépenses', [{ titre: 'Date', largeur: 11, format: 'date' }, { titre: 'Montant', largeur: 10, format: 'montant' }], [['2025-02-04', 19]]);
    const o = new Uint8Array(await blob.arrayBuffer());
    expect([o[0], o[1], o[2], o[3]]).toEqual([0x50, 0x4b, 0x03, 0x04]);
    const texte = new TextDecoder().decode(o);
    expect(texte).toContain('<c r="A2" s="2"><v>45692</v></c>');
    expect(texte).toContain('<c r="B2" s="3"><v>19</v></c>');
  });
});

describe('devise', () => {
  it('EUR collé au montant (sortie OCR)', () => {
    expect(extraire('Boulangerie Paul\n12.03.2026\nTotal 12,50EUR', maintenant).devise).toBe('EUR');
    expect(extraire('Boulangerie Paul\n12.03.2026\nTotal EUR12,50', maintenant).devise).toBe('EUR');
  });
  it('EUR sur la ligne après le libellé du total', () => {
    const e = extraire('Hôtel du Lac\nle 3 mars 2026\nNet à payer\n145,00 EUR', maintenant);
    expect(e.devise).toBe('EUR');
    expect(e.incertains).not.toContain('devise');
  });
  it('EUR en minuscules ou "Euros"', () => {
    expect(extraire('Péage A40\n03.03.2026\nMontant : 8,40 eur', maintenant).devise).toBe('EUR');
    expect(extraire('Garage\n03.03.2026\nTotal 80,00 Euros', maintenant).devise).toBe('EUR');
  });
  it('"Fr." (Freitag) ne l\'emporte pas sur EUR', () => {
    const e = extraire('Restaurant Adler\nFr. 13.03.2026\nSumme 34,00\nBezahlt EUR', maintenant);
    expect(e.devise).toBe('EUR');
  });
  it('ne confond pas "fleur" avec EUR', () => {
    expect(extraire('Fleuriste\n03.03.2026\nBouquet de fleurs\nTotal CHF 30.00', maintenant).devise).toBe('CHF');
  });
});

describe('extraction EN', () => {
  it('invoice in GBP', () => {
    const t = `Stage Lighting Supplies Ltd
Invoice INV-2209
Invoice date: March 9, 2026
Due date: April 8, 2026
LED par can x2      £240.00
Subtotal            £240.00
VAT 20%              £48.00
Amount due          £288.00
Thank you for your order`;
    const e = extraire(t, maintenant);
    expect(e.fournisseur).toBe('Stage Lighting Supplies Ltd');
    expect(e.date).toBe('2026-03-09');
    expect(e.montant).toBe(288);
    expect(e.devise).toBe('GBP');
    expect(e.tauxTVA).toBe(20);
    expect(e.montantTVA).toBe(48);
    expect(e.langue).toBe('en');
  });

  it('billet de train CFF en anglais', () => {
    const e = extraire('SBB CFF FFS\nTicket\nGeneva → Bern\nValid: 21.09.2026\nTotal CHF 51.00\nincl. VAT 8.1% CHF 3.82', maintenant);
    expect(e.fournisseur).toBe('CFF');
    expect(e.montant).toBe(51);
    expect(e.categorieSuggeree).toBe('Transport');
  });
});

describe('catégorie', () => {
  const cats: Categorie[] = CATEGORIES_PAR_DEFAUT.map((c, i) => ({ ...c, id: i + 1 }));
  // 1 = Frais de production, 2 = Autres frais
  it('utilise la mémoire apprise en priorité', () => {
    const r = proposerCategorie('Coop', 'Coop', cats, [{ cle: 'coop', nom: 'Coop', categorieId: 1 }], 'Repas');
    expect(r).toEqual({ categorieId: 1, sur: true });
  });
  it("sinon l'enseigne (regroupée), sinon les mots-clés, sinon Autres frais", () => {
    expect(proposerCategorie('', 'Hornbach', cats, [], 'Décor').categorieId).toBe(1);
    expect(proposerCategorie('', 'Coop', cats, [], 'Repas').categorieId).toBe(2);
    expect(proposerCategorie('Hôtel du Lac, 2 nuitées', 'Hôtel du Lac', cats, []).categorieId).toBe(2);
    expect(proposerCategorie('Perruque blonde', 'X', cats, []).categorieId).toBe(1);
    expect(proposerCategorie('Facture 12', 'X', cats, []).categorieId).toBe(2);
    expect(proposerCategorie('Tissus Mondial SA\nVelours rouge, 6 m', 'Tissus Mondial SA', cats, []).categorieId).toBe(1);
  });
});

describe('nommage', () => {
  it('construit le nom de fichier', () => {
    expect(
      nomFichier({ date: '2026-03-14', fournisseur: 'CFF', categorie: 'Autres frais', montant: 42.5, devise: 'CHF' }, 'pdf'),
    ).toBe('2026-03-14_Autres-frais_CFF_42.50CHF.pdf');
  });
  it('nettoie les caractères interdits par Windows', () => {
    expect(nettoyerSegment('Tournée: "2026"/A?')).toBe('Tournée 2026A');
    expect(nettoyerSegment('CON')).toBe('Sans-nom');
    expect(nettoyerSegment('Décor...')).toBe('Décor');
    expect(variante('a_b.pdf', 2)).toBe('a_b-2.pdf');
  });
});

describe('QR-facture', () => {
  it('lit les champs utiles', () => {
    const qr = ['SPC', '0200', '1', 'CH4431999123000889012', 'S', 'Théâtre Services SA', 'Rue 1', '', '1000', 'Lausanne', 'CH',
      '', '', '', '', '', '', '', '199.95', 'CHF', 'S', 'Cie X', '', '', '', '', '', 'QRR', '210000000003139471430009017', 'Location projecteurs'].join('\n');
    expect(lireQrFacture(qr)).toEqual({
      iban: 'CH4431999123000889012', creancier: 'Théâtre Services SA', montant: 199.95, devise: 'CHF',
      reference: '210000000003139471430009017', message: 'Location projecteurs',
    });
    expect(lireQrFacture('https://example.com')).toBeNull();
  });
});

describe('CSV', () => {
  it('échappe et ajoute le BOM', () => {
    expect(versCSV(['a', 'b'], [['x;y', 1.5], ['dit "ok"', undefined]])).toBe('﻿a;b\r\n"x;y";1.5\r\n"dit ""ok""";\r\n');
  });
});
