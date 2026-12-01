import { beforeEach, describe, expect, it } from 'vitest';
import { clearStore } from './localstorage';
import type { ProductData } from '../src/types';
import { pinKey } from '../src/engine/pinned';
import { addHistory, deleteAllData, isPinned, loadAlerts, loadHistory, loadPinned, pinProduct, saveAlerts, unpinProduct } from '../src/storage';

const food = (barcode: string, name = `Food ${barcode}`): ProductData => ({ barcode, name, allergens: [], traces: [], labels: [], ingredientsText: 'oats', source: 'openfoodfacts' });

beforeEach(clearStore);

describe('My products', () => {
  it('keeps a pinned product after it has left the 20-item history', () => {
    const oats = food('7000000000011', 'Oats');
    addHistory(oats);
    pinProduct(oats);
    for (let i = 0; i < 30; i++) addHistory(food(`71000000000${String(i).padStart(2, '0')}`));
    expect(loadHistory().some((e) => e.product.barcode === '7000000000011')).toBe(false);
    expect(isPinned(oats)).toBe(true);
    expect(loadPinned()[0].product.name).toBe('Oats');
  });
  it('has no item limit', () => {
    for (let i = 0; i < 250; i++) pinProduct(food(`72${String(i).padStart(11, '0')}`));
    expect(loadPinned()).toHaveLength(250);
  });
  it('lists the newest first and never holds the same product twice', () => {
    pinProduct(food('7000000000011', 'A'));
    pinProduct(food('7000000000012', 'B'));
    pinProduct(food('7000000000011', 'A again'));
    expect(loadPinned().map((i) => i.product.name)).toEqual(['A again', 'B']);
  });
  it('is separate from the history: pinning adds no scan, unpinning removes none', () => {
    const p = food('7000000000013');
    pinProduct(p);
    expect(loadHistory()).toEqual([]);
    addHistory(p);
    unpinProduct(pinKey(p));
    expect(isPinned(p)).toBe(false);
    expect(loadHistory()).toHaveLength(1);
  });
  it('tells products apart by barcode, and label photos without one by name', () => {
    expect(pinKey(food('7000000000014', 'X'))).toBe(pinKey(food('7000000000014', 'Renamed')));
    const a: ProductData = { name: 'Granola', allergens: [], traces: [], labels: [], source: 'photo' };
    const b: ProductData = { ...a, name: 'Muesli' };
    pinProduct(a);
    pinProduct(b);
    expect(loadPinned()).toHaveLength(2);
  });
  it('removing a product also clears its alerts', () => {
    const p = food('7000000000015');
    pinProduct(p);
    saveAlerts([{ id: 'x', key: pinKey(p), name: p.name, kind: 'recall', text: 't', time: 1 }, { id: 'y', key: 'b:other', name: 'o', kind: 'recipe', text: 't', time: 1 }]);
    unpinProduct(pinKey(p));
    expect(loadAlerts().map((a) => a.id)).toEqual(['y']);
  });
  it('is removed by "Delete all my data"', () => {
    pinProduct(food('7000000000016'));
    deleteAllData();
    expect(loadPinned()).toEqual([]);
  });
});
