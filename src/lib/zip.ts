/**
 * Zip minimal sans compression (méthode « stored »), sans dépendance.
 * Écriture en flux (fichier par fichier) pour les grosses sauvegardes, et lecture pour la restauration.
 */

const TABLE_CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(octets: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < octets.length; i++) c = TABLE_CRC[(c ^ octets[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Destination des octets : mémoire (Blob) ou fichier du dossier (FileSystemWritableFileStream). */
export interface Sortie {
  ecrire(octets: Uint8Array<ArrayBuffer>): Promise<void>;
}

export class SortieMemoire implements Sortie {
  private parts: Uint8Array<ArrayBuffer>[] = [];
  async ecrire(o: Uint8Array<ArrayBuffer>) {
    this.parts.push(o);
  }
  blob(type = 'application/zip'): Blob {
    return new Blob(this.parts, { type });
  }
  octets(): Uint8Array<ArrayBuffer> {
    const total = this.parts.reduce((s, p) => s + p.length, 0);
    const r = new Uint8Array(total);
    let pos = 0;
    for (const p of this.parts) {
      r.set(p, pos);
      pos += p.length;
    }
    return r;
  }
}

const enc = new TextEncoder();

export class EcrivainZip {
  private central: Uint8Array<ArrayBuffer>[] = [];
  private decalage = 0;
  private nombre = 0;
  private readonly heure: number;
  private readonly jour: number;

  constructor(private sortie: Sortie) {
    const m = new Date();
    this.heure = (m.getHours() << 11) | (m.getMinutes() << 5) | (m.getSeconds() >> 1);
    this.jour = ((m.getFullYear() - 1980) << 9) | ((m.getMonth() + 1) << 5) | m.getDate();
  }

  async ajouter(nom: string, contenu: Uint8Array<ArrayBuffer> | string | Blob) {
    const data =
      typeof contenu === 'string' ? enc.encode(contenu) : contenu instanceof Blob ? new Uint8Array(await contenu.arrayBuffer()) : contenu;
    const n = enc.encode(nom);
    const crc = crc32(data);

    const local = new Uint8Array(30 + n.length);
    const vl = new DataView(local.buffer);
    vl.setUint32(0, 0x04034b50, true);
    vl.setUint16(4, 20, true);
    vl.setUint16(6, 0x0800, true); // noms en UTF-8
    vl.setUint16(8, 0, true); // stored
    vl.setUint16(10, this.heure, true);
    vl.setUint16(12, this.jour, true);
    vl.setUint32(14, crc, true);
    vl.setUint32(18, data.length, true);
    vl.setUint32(22, data.length, true);
    vl.setUint16(26, n.length, true);
    local.set(n, 30);
    await this.sortie.ecrire(local);
    await this.sortie.ecrire(data);

    const c = new Uint8Array(46 + n.length);
    const vc = new DataView(c.buffer);
    vc.setUint32(0, 0x02014b50, true);
    vc.setUint16(4, 20, true);
    vc.setUint16(6, 20, true);
    vc.setUint16(8, 0x0800, true);
    vc.setUint16(12, this.heure, true);
    vc.setUint16(14, this.jour, true);
    vc.setUint32(16, crc, true);
    vc.setUint32(20, data.length, true);
    vc.setUint32(24, data.length, true);
    vc.setUint16(28, n.length, true);
    vc.setUint32(42, this.decalage, true);
    c.set(n, 46);
    this.central.push(c);

    this.decalage += local.length + data.length;
    this.nombre++;
  }

  async terminer() {
    let taille = 0;
    for (const c of this.central) {
      await this.sortie.ecrire(c);
      taille += c.length;
    }
    const fin = new Uint8Array(22);
    const vf = new DataView(fin.buffer);
    vf.setUint32(0, 0x06054b50, true);
    vf.setUint16(8, this.nombre, true);
    vf.setUint16(10, this.nombre, true);
    vf.setUint32(12, taille, true);
    vf.setUint32(16, this.decalage, true);
    await this.sortie.ecrire(fin);
  }
}

/** Zip en mémoire à partir d'une liste de fichiers. */
export async function zipEnMemoire(fichiers: [string, Uint8Array<ArrayBuffer> | string | Blob][]): Promise<SortieMemoire> {
  const s = new SortieMemoire();
  const z = new EcrivainZip(s);
  for (const [nom, c] of fichiers) await z.ajouter(nom, c);
  await z.terminer();
  return s;
}

/** Lit un zip « stored » (ceux produits par l'appli). */
export function lireZip(octets: Uint8Array): Map<string, Uint8Array> {
  const v = new DataView(octets.buffer, octets.byteOffset, octets.byteLength);
  let fin = -1;
  for (let i = octets.length - 22; i >= Math.max(0, octets.length - 22 - 65535); i--) {
    if (v.getUint32(i, true) === 0x06054b50) {
      fin = i;
      break;
    }
  }
  if (fin < 0) throw new Error('Fichier zip illisible.');
  const nombre = v.getUint16(fin + 10, true);
  let pos = v.getUint32(fin + 16, true);
  const dec = new TextDecoder();
  const res = new Map<string, Uint8Array>();
  for (let k = 0; k < nombre; k++) {
    if (v.getUint32(pos, true) !== 0x02014b50) throw new Error('Fichier zip abîmé.');
    const methode = v.getUint16(pos + 10, true);
    const taille = v.getUint32(pos + 20, true);
    const ln = v.getUint16(pos + 28, true);
    const lx = v.getUint16(pos + 30, true);
    const lc = v.getUint16(pos + 32, true);
    const local = v.getUint32(pos + 42, true);
    const nom = dec.decode(octets.subarray(pos + 46, pos + 46 + ln));
    if (methode !== 0) throw new Error(`« ${nom} » est compressé : ce zip n'a pas été créé par l'appli.`);
    const debut = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    res.set(nom, octets.subarray(debut, debut + taille));
    pos += 46 + ln + lx + lc;
  }
  return res;
}
