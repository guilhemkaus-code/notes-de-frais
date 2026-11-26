/** Enseignes fréquentes (Suisse + tournées) et catégorie proposée par défaut. */

export interface EnseigneConnue {
  nom: string;
  motifs: string[]; // en minuscules sans accents, recherchés comme mots entiers
  categorie?: string;
}

export const ENSEIGNES: EnseigneConnue[] = [
  // Transport
  { nom: 'CFF', motifs: ['cff', 'sbb', 'ffs', 'sbb cff ffs'], categorie: 'Transport' },
  { nom: 'PostAuto', motifs: ['postauto', 'carpostal', 'autopostale'], categorie: 'Transport' },
  { nom: 'TPG', motifs: ['tpg', 'transports publics genevois'], categorie: 'Transport' },
  { nom: 'TL', motifs: ['transports lausannois', 'tl lausanne'], categorie: 'Transport' },
  { nom: 'BLS', motifs: ['bls'], categorie: 'Transport' },
  { nom: 'Deutsche Bahn', motifs: ['deutsche bahn', 'db fernverkehr', 'bahn.de'], categorie: 'Transport' },
  { nom: 'SNCF', motifs: ['sncf', 'sncf connect', 'tgv', 'ouigo'], categorie: 'Transport' },
  { nom: 'Trenitalia', motifs: ['trenitalia'], categorie: 'Transport' },
  { nom: 'easyJet', motifs: ['easyjet'], categorie: 'Transport' },
  { nom: 'Swiss', motifs: ['swiss international air lines', 'swiss.com'], categorie: 'Transport' },
  { nom: 'Mobility', motifs: ['mobility carsharing', 'mobility genossenschaft', 'mobility cooperative'], categorie: 'Transport' },
  { nom: 'Uber', motifs: ['uber'], categorie: 'Transport' },
  { nom: 'Migrol', motifs: ['migrol'], categorie: 'Transport' },
  { nom: 'Shell', motifs: ['shell'], categorie: 'Transport' },
  { nom: 'Avia', motifs: ['avia'], categorie: 'Transport' },
  { nom: 'Tamoil', motifs: ['tamoil'], categorie: 'Transport' },
  { nom: 'Agrola', motifs: ['agrola'], categorie: 'Transport' },
  { nom: 'Socar', motifs: ['socar'], categorie: 'Transport' },
  // Hébergement
  { nom: 'Booking.com', motifs: ['booking.com', 'booking com'], categorie: 'Hébergement' },
  { nom: 'Airbnb', motifs: ['airbnb'], categorie: 'Hébergement' },
  { nom: 'ibis', motifs: ['ibis'], categorie: 'Hébergement' },
  { nom: 'Motel One', motifs: ['motel one'], categorie: 'Hébergement' },
  // Alimentation
  { nom: 'Coop', motifs: ['coop', 'coop pronto'], categorie: 'Repas' },
  { nom: 'Migros', motifs: ['migros', 'migrolino'], categorie: 'Repas' },
  { nom: 'Denner', motifs: ['denner'], categorie: 'Repas' },
  { nom: 'Lidl', motifs: ['lidl'], categorie: 'Repas' },
  { nom: 'Aldi', motifs: ['aldi', 'aldi suisse'], categorie: 'Repas' },
  { nom: 'Manor Food', motifs: ['manor food'], categorie: 'Repas' },
  { nom: 'Volg', motifs: ['volg'], categorie: 'Repas' },
  { nom: 'Spar', motifs: ['spar'], categorie: 'Repas' },
  { nom: "McDonald's", motifs: ['mcdonald', 'mcdonalds', "mcdonald's"], categorie: 'Repas' },
  { nom: 'Starbucks', motifs: ['starbucks'], categorie: 'Repas' },
  // Décor / bricolage
  { nom: 'Coop Brico+Loisirs', motifs: ['brico+loisirs', 'bau+hobby', 'brico loisirs', 'bau hobby'], categorie: 'Décor' },
  { nom: 'Hornbach', motifs: ['hornbach'], categorie: 'Décor' },
  { nom: 'Jumbo', motifs: ['jumbo'], categorie: 'Décor' },
  { nom: 'Bauhaus', motifs: ['bauhaus'], categorie: 'Décor' },
  { nom: 'OBI', motifs: ['obi'], categorie: 'Décor' },
  { nom: 'Landi', motifs: ['landi'], categorie: 'Décor' },
  { nom: 'Do it + Garden', motifs: ['do it + garden', 'do it garden'], categorie: 'Décor' },
  { nom: 'IKEA', motifs: ['ikea'], categorie: 'Décor' },
  { nom: 'Leroy Merlin', motifs: ['leroy merlin'], categorie: 'Décor' },
  { nom: 'Castorama', motifs: ['castorama'], categorie: 'Décor' },
  // Costumes
  { nom: 'Manor', motifs: ['manor'], categorie: 'Costumes' },
  { nom: 'H&M', motifs: ['h&m', 'hennes & mauritz', 'hennes mauritz'], categorie: 'Costumes' },
  { nom: 'C&A', motifs: ['c&a'], categorie: 'Costumes' },
  { nom: 'Zara', motifs: ['zara'], categorie: 'Costumes' },
  { nom: 'Emmaüs', motifs: ['emmaus'], categorie: 'Costumes' },
  { nom: 'Caritas', motifs: ['caritas'], categorie: 'Costumes' },
  // Technique
  { nom: 'Digitec', motifs: ['digitec'], categorie: 'Technique' },
  { nom: 'Galaxus', motifs: ['galaxus'], categorie: 'Technique' },
  { nom: 'Interdiscount', motifs: ['interdiscount'], categorie: 'Technique' },
  { nom: 'MediaMarkt', motifs: ['mediamarkt', 'media markt'], categorie: 'Technique' },
  { nom: 'Fust', motifs: ['fust'], categorie: 'Technique' },
  { nom: 'Thomann', motifs: ['thomann'], categorie: 'Technique' },
  { nom: 'Conrad', motifs: ['conrad'], categorie: 'Technique' },
  { nom: 'Amazon', motifs: ['amazon', 'amazon.de', 'amazon.fr', 'amazon eu'] },
  // Communication
  { nom: 'La Poste', motifs: ['la poste', 'die post', 'post ch', 'la posta'], categorie: 'Communication' },
  { nom: 'Office World', motifs: ['office world'], categorie: 'Communication' },
];
