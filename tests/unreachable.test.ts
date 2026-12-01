import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/data/usda', () => ({ lookupUsda: vi.fn(async () => null) }));
vi.mock('../src/data/dsld', () => ({ lookupDsld: vi.fn(async () => null), printedUpc: () => null }));

import { LookupError, lookupBarcode } from '../src/data/off';

const ok = (product: object) => new Response(JSON.stringify({ status: 1, product }), { status: 200 });
const notThere = () => new Response('{"status":0}', { status: 404 });
/** Answers per database: 'miss', 'down' (network failure), 'busy' (429) or a product. */
const world = (food: unknown, beauty: unknown, pet: unknown) =>
  vi.fn(async (url: string) => {
    const a = url.includes('openbeautyfacts') ? beauty : url.includes('openpetfoodfacts') ? pet : food;
    if (a === 'down') throw new TypeError('failed');
    if (a === 'busy') return new Response('', { status: 429 });
    return a === 'miss' ? notThere() : ok(a as object);
  });

afterEach(() => vi.unstubAllGlobals());

describe('a database that could not be reached is not reported as "not in the database"', () => {
  it('pet food database down, nothing else knows the product → could not reach', async () => {
    vi.stubGlobal('fetch', world('miss', 'miss', 'down'));
    await expect(lookupBarcode('3000000000011')).rejects.toBeInstanceOf(LookupError);
  });
  it('cosmetics database down → could not reach', async () => {
    vi.stubGlobal('fetch', world('miss', 'down', 'miss'));
    await expect(lookupBarcode('3000000000012')).rejects.toMatchObject({ kind: 'network' });
  });
  it('a busy database is reported as busy', async () => {
    vi.stubGlobal('fetch', world('miss', 'busy', 'miss'));
    await expect(lookupBarcode('3000000000013')).rejects.toMatchObject({ kind: 'busy' });
  });
  it('one database down but the other has the product → found', async () => {
    vi.stubGlobal('fetch', world('miss', 'down', { product_name: 'Dog Dinner' }));
    const r = await lookupBarcode('3000000000014');
    expect(r.status === 'found' && r.product.name).toBe('Dog Dinner');
  });
  it('every database answered and none has it → not found', async () => {
    vi.stubGlobal('fetch', world('miss', 'miss', 'miss'));
    expect(await lookupBarcode('3000000000015')).toEqual({ status: 'not-found' });
  });
  it('a failed lookup is not remembered: the next try asks again and can succeed', async () => {
    vi.stubGlobal('fetch', world('miss', 'down', 'miss'));
    await expect(lookupBarcode('3000000000016')).rejects.toBeInstanceOf(LookupError);
    vi.stubGlobal('fetch', world('miss', { product_name: 'Night Cream' }, 'miss'));
    const r = await lookupBarcode('3000000000016');
    expect(r.status === 'found' && r.product.name).toBe('Night Cream');
  });
});
