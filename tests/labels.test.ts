import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProductData } from '../src/types';

// Like the real thing: stored keys are the object's own properties, the methods are inherited.
const store: Record<string, string> = Object.create({
  getItem(k: string) { return Object.prototype.hasOwnProperty.call(this, k) ? (this as Record<string, string>)[k] : null; },
  setItem(k: string, v: string) { (this as Record<string, string>)[k] = v; },
  removeItem(k: string) { delete (this as Record<string, string>)[k]; },
});
vi.stubGlobal('localStorage', store);

import { addHistory, deleteAllData, forgetLabel, keepHistoryLabels, loadHistory, loadLabel, loadLabels, saveLabel } from '../src/storage';

const photo = (barcode: string, name = 'Granola'): ProductData => ({ barcode, name, allergens: [], traces: [], labels: [], ingredientsText: 'oats, honey', source: 'photo' });
const food = (barcode: string): ProductData => ({ barcode, name: `Food ${barcode}`, allergens: [], traces: [], labels: [], source: 'openfoodfacts' });

beforeEach(() => Object.keys(store).forEach((k) => delete store[k]));

describe('labels photographed for a barcode', () => {
  it('are kept after the product has left the 20-item history', () => {
    const label = photo('4000000000017');
    saveLabel(label);
    addHistory(label);
    for (let i = 0; i < 25; i++) addHistory(food(`50000000000${String(i).padStart(2, '0')}`));
    expect(loadHistory()).toHaveLength(20);
    expect(loadHistory().some((e) => e.product.barcode === '4000000000017')).toBe(false);
    expect(loadLabel('4000000000017')?.ingredientsText).toBe('oats, honey');
  });
  it('have no limit', () => {
    for (let i = 0; i < 300; i++) saveLabel(photo(`6${String(i).padStart(12, '0')}`));
    expect(Object.keys(loadLabels())).toHaveLength(300);
  });
  it('are replaced by a newer photo of the same barcode', () => {
    saveLabel(photo('4000000000017', 'Old'));
    saveLabel(photo('4000000000017', 'New'));
    expect(loadLabel('4000000000017')?.name).toBe('New');
  });
  it('only store real photo reads that have a barcode', () => {
    saveLabel(food('4000000000018'));
    saveLabel({ ...photo(''), barcode: undefined });
    expect(loadLabels()).toEqual({});
  });
  it('can be forgotten, which also takes the photo out of the history', () => {
    const label = photo('4000000000017');
    saveLabel(label);
    addHistory(label);
    addHistory(food('5000000000001'));
    forgetLabel('4000000000017');
    expect(loadLabel('4000000000017')).toBeNull();
    expect(loadHistory().map((e) => e.product.barcode)).toEqual(['5000000000001']);
  });
  it('photographed before this change, and still in the history, are moved to the permanent store', () => {
    addHistory(photo('4000000000019', 'Earlier'));
    expect(loadLabel('4000000000019')).toBeNull();
    keepHistoryLabels();
    expect(loadLabel('4000000000019')?.name).toBe('Earlier');
  });
  it('are removed by "Delete all my data"', () => {
    saveLabel(photo('4000000000017'));
    deleteAllData();
    expect(loadLabels()).toEqual({});
  });
});
