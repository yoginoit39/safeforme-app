import { describe, expect, it, vi } from 'vitest';
import type { ProductData, Profile, Verdict } from '../src/types';
import type { Recall } from '../src/data/recalls';
import { computeVerdict } from '../src/engine/verdict';
import { RECHECK_BATCH, RECHECK_EVERY_MS, RECHECK_GAP_MS, dueForRecheck, ingredientsChanged, recheckPinned, recipeAlert, type Alert, type Checker, type Pinned, type RecheckDeps } from '../src/engine/watch';

const food = (barcode: string, ingredientsText: string | undefined, extra: Partial<ProductData> = {}): ProductData =>
  ({ barcode, name: `Product ${barcode}`, allergens: [], traces: [], labels: [], ingredientsText, ingredientLangs: ['en'], kind: 'food', source: 'openfoodfacts', ...extra });
const who = (extra: Partial<Profile>): Profile => ({ allergies: [], rules: [], watch: [], goal: 'none', ...extra });
const checkFor = (...people: [string, Profile][]): Checker => (p) => people.map(([name, profile]) => ({ who: name, verdict: computeVerdict(p, profile) }));
const DAY = 24 * 60 * 60 * 1000;
const T0 = 1_800_000_000_000;

function deps(over: Partial<RecheckDeps> = {}): RecheckDeps & { saves: number } {
  const d = {
    saves: 0,
    now: () => T0,
    fetchProduct: vi.fn(async (p: ProductData): Promise<ProductData | null> => p),
    fetchRecall: vi.fn(async (): Promise<Recall | null> => null),
    check: checkFor(['You', who({ allergies: ['soy'] })]),
    wait: vi.fn(async () => undefined),
    save: () => void d.saves++,
    ...over,
  };
  return d;
}
const pinned = (product: ProductData, checkedAt?: number): Pinned => ({ product, pinnedAt: T0 - 30 * DAY, checkedAt });

describe('has the recipe changed?', () => {
  it('ignores capitals, spacing and punctuation', () => {
    expect(ingredientsChanged(food('1', 'Oats, Sugar; salt.'), food('1', 'OATS,  sugar, salt'))).toBe(false);
  });
  it('sees an added or removed ingredient', () => {
    expect(ingredientsChanged(food('1', 'oats, sugar'), food('1', 'oats, sugar, soy lecithin'))).toBe(true);
    expect(ingredientsChanged(food('1', 'oats, sugar, salt'), food('1', 'oats, sugar'))).toBe(true);
  });
  it('does not treat a list that went missing from the database as a new recipe', () => {
    expect(ingredientsChanged(food('1', 'oats, sugar'), food('1', undefined))).toBe(false);
  });
});

describe('a recipe change alerts only when it hits someone’s profile', () => {
  const old = food('1', 'oats, sugar, sunflower oil');
  const withSoy = food('1', 'oats, sugar, sunflower oil, soy lecithin');
  it('now lists soy, and someone has a soy allergy → alert naming who and why', () => {
    const text = recipeAlert(old, withSoy, checkFor(['You', who({})], ['Aisha', who({ allergies: ['soy'] })]));
    expect(text).toContain('Aisha:');
    expect(text?.toLowerCase()).toContain('soy');
    expect(text).not.toContain('You:');
  });
  it('now lists soy, but nobody avoids soy → no alert', () => {
    expect(recipeAlert(old, withSoy, checkFor(['You', who({ allergies: ['milk'] })]))).toBeNull();
  });
  it('was already flagged for the same reason → no alert', () => {
    const a = food('1', 'oats, soy lecithin');
    const b = food('1', 'oats, soy lecithin, salt');
    expect(recipeAlert(a, b, checkFor(['You', who({ allergies: ['soy'] })]))).toBeNull();
  });
  it('already flagged for one thing, now also another → alert names only the new one', () => {
    const a = food('1', 'wheat flour, soy lecithin');
    const b = food('1', 'wheat flour, soy lecithin, milk powder');
    const text = recipeAlert(a, b, checkFor(['You', who({ allergies: ['soy', 'milk'] })]));
    expect(text?.toLowerCase()).toContain('milk');
  });
  it('a diet rule counts too: gelatin added for a vegetarian', () => {
    expect(recipeAlert(food('1', 'sugar, pectin'), food('1', 'sugar, gelatin'), checkFor(['You', who({ rules: ['vegetarian'] })]))).toContain('You:');
  });
  it('an unchanged recipe never alerts, whatever the profile', () => {
    expect(recipeAlert(withSoy, withSoy, checkFor(['You', who({ allergies: ['soy'] })]))).toBeNull();
  });
});

describe('re-checking pinned products is rate-limited', () => {
  it('checks a product at most once in the waiting period', () => {
    const list = [pinned(food('1', 'a'), T0 - RECHECK_EVERY_MS + 1000), pinned(food('2', 'a'), T0 - RECHECK_EVERY_MS - 1000), pinned(food('3', 'a'))];
    expect(dueForRecheck(list, T0).map((p) => p.product.barcode)).toEqual(['3', '2']);
  });
  it('checks at most a batch per start, longest-unchecked first, and picks up the rest next time', async () => {
    const list = Array.from({ length: RECHECK_BATCH + 10 }, (_, i) => pinned(food(String(100 + i), 'a'), i * 1000));
    const d = deps();
    await recheckPinned(list, [], d);
    expect(d.fetchProduct).toHaveBeenCalledTimes(RECHECK_BATCH);
    expect(list.filter((p) => p.checkedAt === T0)).toHaveLength(RECHECK_BATCH);
    expect(list[0].checkedAt).toBe(T0);
    expect(list[RECHECK_BATCH + 9].checkedAt).not.toBe(T0);
    const again = deps({ now: () => T0 + 1000 });
    await recheckPinned(list, [], again);
    expect(again.fetchProduct).toHaveBeenCalledTimes(10);
  });
  it('pauses between products and saves after each one', async () => {
    const list = [pinned(food('1', 'a')), pinned(food('2', 'a')), pinned(food('3', 'a'))];
    const d = deps();
    await recheckPinned(list, [], d);
    expect(d.wait).toHaveBeenCalledTimes(2);
    expect(d.wait).toHaveBeenCalledWith(RECHECK_GAP_MS);
    expect(d.saves).toBe(3);
  });
  it('a database that cannot be reached is not counted as checked, so it is tried again', async () => {
    const list = [pinned(food('1', 'a'))];
    await recheckPinned(list, [], deps({ fetchProduct: async () => { throw new Error('offline'); } }));
    expect(list[0].checkedAt).toBeUndefined();
  });
  it('skips demo products and products without a barcode', () => {
    const list = [pinned(food('1', 'a', { source: 'demo' })), pinned({ ...food('', 'a'), barcode: undefined })];
    expect(dueForRecheck(list, T0)).toEqual([]);
  });
});

describe('what a re-check raises', () => {
  const recall: Recall = { date: '2026-11-02', firm: 'Acme', reason: 'Undeclared peanuts.', status: 'Ongoing' };
  it('a recall naming the barcode → one alert, and not again for the same notice', async () => {
    const list = [pinned(food('1', 'oats'))];
    const alerts: Alert[] = [];
    const raised = await recheckPinned(list, alerts, deps({ fetchRecall: async () => recall }));
    expect(raised).toHaveLength(1);
    expect(raised[0].kind).toBe('recall');
    expect(raised[0].text).toContain('Undeclared peanuts.');
    expect(raised[0].text).toContain('lot number');
    const later = await recheckPinned(list, alerts, deps({ fetchRecall: async () => recall, now: () => T0 + 2 * RECHECK_EVERY_MS }));
    expect(later).toEqual([]);
    expect(alerts).toHaveLength(1);
  });
  it('recalls are looked up for food and supplements only', async () => {
    const d = deps();
    await recheckPinned([pinned(food('1', 'aqua', { kind: 'beauty' })), pinned(food('2', 'chicken', { kind: 'petfood' })), pinned(food('3', 'gelatin', { kind: 'supplement' }))], [], d);
    expect(d.fetchRecall).toHaveBeenCalledTimes(1);
    expect(d.fetchRecall).toHaveBeenCalledWith('3');
  });
  it('a recipe change that hits the profile → alert, and the new recipe becomes the one compared against', async () => {
    const list = [pinned(food('1', 'oats, sugar'))];
    const alerts: Alert[] = [];
    const fresh = food('1', 'oats, sugar, soy lecithin');
    const raised = await recheckPinned(list, alerts, deps({ fetchProduct: async () => fresh }));
    expect(raised.map((a) => a.kind)).toEqual(['recipe']);
    expect(raised[0].text.toLowerCase()).toContain('soy');
    expect(list[0].product.ingredientsText).toBe('oats, sugar, soy lecithin');
    const later = await recheckPinned(list, alerts, deps({ fetchProduct: async () => fresh, now: () => T0 + 2 * RECHECK_EVERY_MS }));
    expect(later).toEqual([]);
  });
  it('a recipe change that hits nobody → no alert, but the stored recipe is updated', async () => {
    const list = [pinned(food('1', 'oats, sugar'))];
    const raised = await recheckPinned(list, [], deps({ fetchProduct: async () => food('1', 'oats, sugar, salt') }));
    expect(raised).toEqual([]);
    expect(list[0].product.ingredientsText).toBe('oats, sugar, salt');
  });
  it('nothing changed and no recall → no alert at all', async () => {
    expect(await recheckPinned([pinned(food('1', 'oats, soy'))], [], deps())).toEqual([]);
  });
  it('a label the user photographed is checked for recalls but has no database recipe to compare', async () => {
    const d = deps({ fetchRecall: async () => recall });
    const raised = await recheckPinned([pinned(food('1', 'oats', { source: 'photo' }))], [], d);
    expect(d.fetchProduct).not.toHaveBeenCalled();
    expect(raised.map((a) => a.kind)).toEqual(['recall']);
  });
  it('no alert ever says a product is safe', async () => {
    const texts: string[] = [];
    texts.push(...(await recheckPinned([pinned(food('1', 'oats'))], [], deps({ fetchRecall: async () => recall, fetchProduct: async () => food('1', 'oats, soy') }))).map((a) => a.text));
    expect(texts).toHaveLength(2);
    expect(texts.join(' ').toLowerCase()).not.toContain('safe');
  });
});
// Kept so the unused import is exercised: a verdict type is what the checker returns.
export type _V = Verdict;
