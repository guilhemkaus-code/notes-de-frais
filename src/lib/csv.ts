/** Export CSV pour Excel (séparateur « ; », BOM UTF-8). */

export function versCSV(entetes: string[], lignes: (string | number | undefined | null)[][]): string {
  const cell = (v: string | number | undefined | null) => {
    if (v === undefined || v === null) return '';
    const s = typeof v === 'number' ? String(v) : v;
    return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const corps = [entetes, ...lignes].map((l) => l.map(cell).join(';')).join('\r\n');
  return '﻿' + corps + '\r\n';
}
