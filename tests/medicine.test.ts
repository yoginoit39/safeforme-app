import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/data/usda', () => ({ lookupUsda: vi.fn(async () => null) }));
vi.mock('../src/data/dsld', () => ({ lookupDsld: vi.fn(async () => null), printedUpc: () => null }));

import { formatStrength, isOtc, labelQuote, lookupMedicine, mapMedicine, sameActives } from '../src/data/medicine';
import { lookupBarcode } from '../src/data/off';
import { matchesFilter } from '../src/historyfilter';

// Records shaped like the FDA's own (openFDA drug label and NDC directory), trimmed.
const LABEL = {
  effective_time: '20240130',
  active_ingredient: ['Active ingredient (in each caplet) Acetaminophen 650 mg'],
  purpose: ['Purpose Pain reliever/fever reducer'],
  indications_and_usage: ['Uses temporarily relieves minor aches and pains due to: muscular aches backache temporarily reduces fever'],
  dosage_and_administration: ['Directions adults: take 2 caplets every 8 hours with water. do not take more than 6 caplets in 24 hours'],
  warnings: ['Liver warning: This product contains acetaminophen. Severe liver damage may occur if you take more than 6 caplets in 24 hours'],
  openfda: { brand_name: ['TYLENOL 8 HR MUSCLE ACHES AND PAIN'], generic_name: ['ACETAMINOPHEN'], manufacturer_name: ['Kenvue Brands LLC'], product_ndc: ['50580-576'], product_type: ['HUMAN OTC DRUG'], substance_name: ['ACETAMINOPHEN'], upc: ['0300450297211'] },
};
const NDC = { product_ndc: '50580-576', brand_name: 'TYLENOL 8 HR MUSCLE ACHES AND PAIN', labeler_name: 'Kenvue Brands LLC', product_type: 'HUMAN OTC DRUG', dosage_form: 'TABLET, FILM COATED, EXTENDED RELEASE', active_ingredients: [{ name: 'ACETAMINOPHEN', strength: '650 mg/1' }] };
const listing = (brand: string, maker: string, form: string, actives: [string, string][], type = 'HUMAN OTC DRUG', ndc = `${brand.length}-${maker.length}`) =>
  ({ product_ndc: ndc, brand_name: brand, labeler_name: maker, product_type: type, dosage_form: form, active_ingredients: actives.map(([name, strength]) => ({ name, strength })) });
const OTHERS = [
  NDC, // the product itself
  listing('8 HR Muscle Aches and Pain', 'CVS Pharmacy', 'TABLET, EXTENDED RELEASE', [['ACETAMINOPHEN', '650 mg/1']]),
  listing('Arthritis Pain', 'Topco Associates LLC', 'TABLET, FILM COATED, EXTENDED RELEASE', [['ACETAMINOPHEN', '650 mg/1']]),
  listing('Arthritis Pain', 'Topco Associates LLC', 'TABLET, FILM COATED, EXTENDED RELEASE', [['ACETAMINOPHEN', '650 mg/1']], 'HUMAN OTC DRUG', 'dup'),
  listing('Extra Strength', 'Acme', 'TABLET', [['ACETAMINOPHEN', '500 mg/1']]), // other strength
  listing('Night Pain', 'Acme', 'TABLET', [['ACETAMINOPHEN', '650 mg/1'], ['DIPHENHYDRAMINE HYDROCHLORIDE', '25 mg/1']]), // an extra active
  listing('Rx Pain', 'Acme', 'TABLET', [['ACETAMINOPHEN', '650 mg/1']], 'HUMAN PRESCRIPTION DRUG'),
];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const noMatch = () => json({ error: { code: 'NOT_FOUND' } }, 404);

afterEach(() => vi.unstubAllGlobals());

describe('a medicine is shown as its label describes it', () => {
  const p = mapMedicine('300450297211', LABEL, NDC);
  const m = p.medicine!;
  it('names the product and the active ingredient with its strength in plain words', () => {
    expect(p.kind).toBe('medicine');
    expect(p.source).toBe('openfda');
    expect(p.name).toBe('Tylenol 8 Hr Muscle Aches And Pain');
    expect(p.brand).toBe('Kenvue Brands LLC');
    expect(m.actives).toEqual([{ name: 'Acetaminophen', strength: '650 mg in each caplet' }]);
    expect(m.form).toBe('tablet, film coated, extended release');
    expect(m.labelDate).toBe('2024-01-30');
  });
  it('quotes the label for what it is and what it is for, without the section headings', () => {
    expect(m.purpose).toBe('Pain reliever/fever reducer');
    expect(m.uses).toBe('temporarily relieves minor aches and pains due to: muscular aches backache temporarily reduces fever');
  });
  it('carries no directions, doses or warnings: those are read on the pack', () => {
    const all = JSON.stringify(p).toLowerCase();
    for (const word of ['every 8 hours', 'take 2 caplets', 'do not take more', 'liver', '24 hours', 'directions']) expect(all, word).not.toContain(word);
  });
  it('carries nothing a verdict or a score could be made from', () => {
    expect(p.ingredientsText).toBeUndefined();
    expect(p.nutriments).toBeUndefined();
    expect(p.nutriscoreGrade).toBeUndefined();
    expect(p.allergens).toEqual([]);
  });
  it('writes strengths the way a person would say them', () => {
    expect(formatStrength('650 mg/1')).toBe('650 mg');
    expect(formatStrength('160 mg/5mL')).toBe('160 mg in 5 mL');
    expect(formatStrength('10 mg/g')).toBe('10 mg per g');
    expect(formatStrength('1 mg/mL')).toBe('1 mg per mL');
  });
  it('falls back to the ingredient names when the FDA listing with strengths is missing', () => {
    const q = mapMedicine('300450297211', LABEL, null).medicine!;
    expect(q.actives).toEqual([{ name: 'Acetaminophen', strength: '' }]);
    expect(q.signature).toBeUndefined(); // and then no "same strengths" list can be claimed
  });
  it('shortens a very long label section instead of dropping it', () => {
    expect(labelQuote(`Uses ${'relieves pain '.repeat(200)}`, /^uses?\s*/i).length).toBeLessThanOrEqual(701);
  });
});

describe('other products with the same active ingredients and strengths', () => {
  const m = mapMedicine('300450297211', LABEL, NDC).medicine!;
  const others = sameActives(m, OTHERS);
  it('lists only exact matches: same ingredients, same strengths, nothing extra', () => {
    expect(others.map((o) => `${o.name} / ${o.maker}`)).toEqual(['Arthritis Pain / Topco Associates LLC', '8 Hr Muscle Aches And Pain / CVS Pharmacy']);
  });
  it('leaves out the product itself, other strengths, combinations, duplicates and prescription medicines', () => {
    const names = others.map((o) => o.name).join(' ');
    for (const no of ['Tylenol', 'Extra Strength', 'Night Pain', 'Rx Pain']) expect(names).not.toContain(no);
    expect(others).toHaveLength(2);
  });
  it('puts the same form first and marks a different form', () => {
    expect(others[0].sameForm).toBe(true);
    expect(others[1].sameForm).toBe(false);
  });
  it('matches a combination only against the same combination', () => {
    const combo = mapMedicine('1', { openfda: { product_type: ['HUMAN OTC DRUG'], product_ndc: ['x'] } }, { product_ndc: 'x', dosage_form: 'TABLET', active_ingredients: [{ name: 'IBUPROFEN', strength: '200 mg/1' }, { name: 'DIPHENHYDRAMINE CITRATE', strength: '38 mg/1' }] }).medicine!;
    const found = sameActives(combo, [
      listing('Ibuprofen PM', 'A', 'TABLET', [['DIPHENHYDRAMINE CITRATE', '38 mg/1'], ['IBUPROFEN', '200 mg/1']]), // same, listed in another order
      listing('Ibuprofen', 'B', 'TABLET', [['IBUPROFEN', '200 mg/1']]),
    ]);
    expect(found.map((o) => o.name)).toEqual(['Ibuprofen Pm']);
  });
});

describe('prescription medicines are never shown', () => {
  it('only "HUMAN OTC DRUG" counts as over-the-counter', () => {
    expect(isOtc(LABEL)).toBe(true);
    for (const type of ['HUMAN PRESCRIPTION DRUG', 'OTC ANIMAL DRUG', '', undefined]) expect(isOtc({ openfda: { product_type: type === undefined ? undefined : [type] } })).toBe(false);
  });
  it('a prescription barcode is refused, not displayed', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ results: [{ ...LABEL, openfda: { ...LABEL.openfda, product_type: ['HUMAN PRESCRIPTION DRUG'] } }] })));
    expect(await lookupMedicine('300450297211')).toEqual({ status: 'prescription' });
  });
  it('an OTC label is used even when the same barcode also has a prescription record', async () => {
    const fetchMock = vi.fn(async (url: string) =>
      url.includes('/label.json') ? json({ results: [{ ...LABEL, openfda: { ...LABEL.openfda, product_type: ['HUMAN PRESCRIPTION DRUG'] } }, LABEL] })
      : url.includes('product_ndc') ? json({ results: [NDC] }) : json({ results: OTHERS }));
    vi.stubGlobal('fetch', fetchMock);
    const r = await lookupMedicine('300450297211');
    expect(r?.status).toBe('found');
  });
});

describe('looking a medicine up', () => {
  const fda = (url: string) =>
    url.includes('/label.json') ? json({ results: [LABEL] }) : url.includes('product_ndc') ? json({ results: [NDC] }) : url.includes('/ndc.json') ? json({ results: OTHERS }) : noMatch();
  it('asks the FDA by barcode, in the 13-digit form the FDA stores, and fills in the same-strength list', async () => {
    const fetchMock = vi.fn(async (url: string) => fda(url));
    vi.stubGlobal('fetch', fetchMock);
    const r = await lookupMedicine('300450297211');
    expect(String(fetchMock.mock.calls[0][0])).toContain('"0300450297211"');
    expect(r?.status === 'found' && r.product.medicine?.others?.length).toBe(2);
  });
  it('an unknown barcode is simply not a medicine', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => noMatch()));
    expect(await lookupMedicine('300450297211')).toBeNull();
  });
  it('ignores a record whose barcode is not the one asked for', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ results: [{ ...LABEL, openfda: { ...LABEL.openfda, upc: ['0999999999999'] } }] })));
    expect(await lookupMedicine('300450297211')).toBeNull();
  });
  it('is the last source asked: only after the food, cosmetics and pet food databases have no such product', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push(new URL(url).host);
      return url.includes('api.fda.gov') ? fda(url) : new Response('{"status":0}', { status: 404 });
    }));
    const r = await lookupBarcode('300450297211');
    expect(r.status === 'found' && r.product.kind).toBe('medicine');
    const firstFda = calls.indexOf('api.fda.gov');
    expect(calls.slice(0, firstFda).sort()).toEqual(['world.openbeautyfacts.org', 'world.openfoodfacts.org', 'world.openpetfoodfacts.org']);
  });
  it('a food the databases know keeps being a food: the FDA is not asked', async () => {
    const fetchMock = vi.fn(async (url: string) =>
      url.includes('openfoodfacts.org') ? json({ status: 1, product: { product_name: 'Oats', ingredients_text: 'oats' } }) : fda(url));
    vi.stubGlobal('fetch', fetchMock);
    const r = await lookupBarcode('300450297212');
    expect(r.status === 'found' && r.product.kind).toBe('food');
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('api.fda.gov'))).toBe(false);
  });
  it('a medicine filed in the food database with only a name is shown from its FDA label', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (url.includes('openfoodfacts.org') ? json({ status: 1, product: { product_name: 'Tylenol 8hr' } }) : fda(url))));
    const r = await lookupBarcode('300450297211'.padStart(13, '0'));
    expect(r.status === 'found' && r.product.kind).toBe('medicine');
  });
  it('a prescription barcode found nowhere else is reported as such, with nothing shown', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) =>
      url.includes('api.fda.gov') ? json({ results: [{ ...LABEL, openfda: { ...LABEL.openfda, upc: ['0300450297228'], product_type: ['HUMAN PRESCRIPTION DRUG'] } }] }) : new Response('{"status":0}', { status: 404 })));
    expect(await lookupBarcode('300450297228')).toEqual({ status: 'not-found', prescription: true });
  });
});

describe('a medicine gets no verdict anywhere', () => {
  it('appears in the history under "All" only, never under a verdict filter', () => {
    expect(matchesFilter(null, 'all')).toBe(true);
    for (const f of ['clear', 'flagged', 'unknown'] as const) expect(matchesFilter(null, f)).toBe(false);
  });
});
