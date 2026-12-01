import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProductData } from '../src/types';

const usda = vi.hoisted(() => ({ lookupUsda: vi.fn() }));
vi.mock('../src/data/usda', () => usda);
vi.mock('../src/data/dsld', () => ({ lookupDsld: vi.fn(async () => null), printedUpc: () => null }));

import { lookupBarcode } from '../src/data/off';
import { computeVerdict } from '../src/engine/verdict';

const ok = (product: object) => new Response(JSON.stringify({ status: 1, product }), { status: 200 });
const usdaFood = (extra: Partial<ProductData> = {}): ProductData => ({
  name: 'USDA NAME', allergens: [], traces: [], labels: [], kind: 'food', source: 'usda',
  ingredientsText: 'ENRICHED WHEAT FLOUR, SUGAR, PEANUT BUTTER (PEANUTS, SALT), SOY LECITHIN.',
  nutriments: { sugars: 30, salt: 1 }, ...extra,
});

beforeEach(() => usda.lookupUsda.mockReset());
afterEach(() => vi.unstubAllGlobals());

describe('an Open Food Facts entry with no ingredient list is filled from USDA', () => {
  it('uses the USDA list and keeps the name, photo, allergen tags and labels', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ok({ product_name: 'Crunchy Cookies', brands: 'Acme', image_small_url: 'https://images.openfoodfacts.org/x.jpg', allergens_tags: ['en:milk'], labels_tags: ['en:kosher'] })));
    usda.lookupUsda.mockResolvedValue(usdaFood());
    const r = await lookupBarcode('2000000000011');
    if (r.status !== 'found') throw new Error('not found');
    const p = r.product;
    expect(p.name).toBe('Crunchy Cookies');
    expect(p.brand).toBe('Acme');
    expect(p.imageUrl).toBe('https://images.openfoodfacts.org/x.jpg');
    expect(p.allergens).toEqual(['milk']);
    expect(p.labels).toEqual(['kosher']);
    expect(p.source).toBe('openfoodfacts');
    expect(p.ingredientsFrom).toBe('usda');
    expect(p.ingredientsText).toContain('PEANUT BUTTER');
    expect(p.ingredientItems?.length).toBeGreaterThan(2);
    // Open Food Facts had no nutrition numbers, so USDA's are used.
    expect(p.nutriments).toEqual({ sugars: 30, salt: 1 });
    // The filled list is really checked: a peanut allergy is flagged from it.
    const v = computeVerdict(p, { allergies: ['peanuts'], rules: [], watch: [], goal: 'none' });
    expect(v.level).toBe('not-safe');
  });

  it('keeps Open Food Facts nutrition numbers when it has them', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ok({ product_name: 'Cola', nutriments: { sugars_100g: 10.6 } })));
    usda.lookupUsda.mockResolvedValue(usdaFood());
    const r = await lookupBarcode('2000000000012');
    if (r.status !== 'found') throw new Error('not found');
    expect(r.product.nutriments?.sugars).toBe(10.6);
    expect(r.product.ingredientsFrom).toBe('usda');
  });

  it('says where the list came from when it clears an allergy', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ok({ product_name: 'Plain Crackers' })));
    usda.lookupUsda.mockResolvedValue(usdaFood({ ingredientsText: 'WHEAT FLOUR, SUNFLOWER OIL, SALT.' }));
    const r = await lookupBarcode('2000000000013');
    if (r.status !== 'found') throw new Error('not found');
    const v = computeVerdict(r.product, { allergies: ['peanuts'], rules: [], watch: [], goal: 'none' });
    expect(v.level).toBe('safe');
    expect(v.warnings.join(' ')).toContain('US government');
    expect(v.warnings.join(' ')).not.toContain('volunteer');
  });

  it('does not ask USDA when Open Food Facts already has a list', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ok({ product_name: 'Oats', ingredients_text: 'Whole grain oats' })));
    const r = await lookupBarcode('2000000000014');
    expect(usda.lookupUsda).not.toHaveBeenCalled();
    if (r.status !== 'found') throw new Error('not found');
    expect(r.product.ingredientsFrom).toBeUndefined();
  });

  it('a USDA failure or a USDA miss leaves the product as it was', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ok({ product_name: 'Mystery A' })));
    usda.lookupUsda.mockRejectedValue(new Error('down'));
    const a = await lookupBarcode('2000000000015');
    expect(a.status === 'found' && a.product.name).toBe('Mystery A');
    expect(a.status === 'found' && a.product.ingredientsText).toBeUndefined();
    usda.lookupUsda.mockResolvedValue(null);
    const b = await lookupBarcode('2000000000016');
    expect(b.status === 'found' && b.product.ingredientsFrom).toBeUndefined();
  });

  it('does not ask USDA for cosmetics or pet food', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (url.includes('openbeautyfacts') ? ok({ product_name: 'Cream' }) : new Response('{"status":0}', { status: 404 }))));
    const r = await lookupBarcode('2000000000017');
    expect(r.status === 'found' && r.product.kind).toBe('beauty');
    expect(usda.lookupUsda).not.toHaveBeenCalled();
  });
});
