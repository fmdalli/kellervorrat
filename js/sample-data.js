// Beispieldaten für den ersten Start. MHD-Werte sind relativ zu heute,
// damit beim Testen alle Farben (rot, gelb, grün) sichtbar sind.

import { addDays } from './utils.js';
import { createItem } from './items.js';

export function buildSampleItems() {
  return [
    { name: 'Mineralwasser still', brand: '', category: 'Getränke', quantity: 12, unit: 'Flasche', mhd: addDays(240), location: 'Keller', area: 'Getränkekisten', minStock: 6 },
    { name: 'Apfelsaft naturtrüb', category: 'Getränke', quantity: 4, unit: 'Liter', mhd: addDays(95), location: 'Keller', area: 'Getränkekisten', minStock: 2 },
    { name: 'Passierte Tomaten', category: 'Konserven', quantity: 3, unit: 'Packung', mhd: addDays(21), location: 'Keller', area: 'Regal 1', minStock: 4 },
    { name: 'Kidneybohnen', category: 'Konserven', quantity: 5, unit: 'Dose', mhd: addDays(520), location: 'Keller', area: 'Regal 1', minStock: 2 },
    { name: 'Spaghetti', category: 'Trockenwaren', quantity: 6, unit: 'Packung', mhd: addDays(410), location: 'Keller', area: 'Regal 2', minStock: 3 },
    { name: 'Basmati-Reis', category: 'Trockenwaren', quantity: 1, unit: 'kg', mhd: addDays(-3), location: 'Keller', area: 'Regal 2', minStock: 1, notes: 'Prüfen, ob noch gut' },
    { name: 'Haferflocken', category: 'Trockenwaren', quantity: 2, unit: 'Packung', mhd: addDays(160), location: 'Keller', area: 'Regal 2' },
    { name: 'Tiefkühl-Erbsen', category: 'Tiefkühl', quantity: 2, unit: 'Packung', mhd: addDays(5), location: 'Keller', area: 'Gefriertruhe', minStock: 1 },
    { name: 'Spinat (TK)', category: 'Tiefkühl', quantity: 0, unit: 'Packung', mhd: '', location: 'Keller', area: 'Gefriertruhe', minStock: 2 },
    { name: 'Teelichter', category: 'Sonstiges', quantity: 30, unit: 'Stück', mhd: '', location: 'Keller', area: 'Regal 1' },
  ].map((d) => createItem({ ...d, sample: true }));
}
