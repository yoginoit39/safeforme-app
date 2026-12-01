import type { Nutriments, ProductData, ProductKind, Profile, Verdict } from '../types';
import { pinKey } from './pinned';
import { allergyNeeds } from './verdict';

/**
 * Comparing two products side by side. Pure and deterministic: no network, no AI.
 * It lines facts up; it never picks one product over the other.
 */

const kindOf = (p: ProductData): ProductKind => p.kind ?? 'food';

const KIND_NOUN: Record<ProductKind, string> = { food: 'a food', beauty: 'a cosmetic', petfood: 'a pet food', supplement: 'a supplement', medicine: 'a medicine' };

/**
 * What tells two products apart on the compare screen. A barcode does; a label photo without one
 * has only a name such as "Label photo", so what was read from it counts too.
 */
export const compareKey = (p: ProductData): string => (p.barcode ? pinKey(p) : `${pinKey(p)}:${(p.ingredientsText ?? '').toLowerCase().replace(/\s+/g, ' ').trim()}`);

/** True when both are the same product (same barcode, or the same label photo). */
export const sameProduct = (a: ProductData, b: ProductData): boolean => compareKey(a) === compareKey(b);

/**
 * Only like is compared with like. Returns null when the two can be compared,
 * otherwise a sentence saying why not.
 */
export function whyNotComparable(a: ProductData, b: ProductData): string | null {
  const ka = kindOf(a);
  const kb = kindOf(b);
  if (ka === 'medicine' || kb === 'medicine') {
    return 'Greenlit does not compare medicines. It only shows what a medicine’s label says. A pharmacist can help you choose between two.';
  }
  if (sameProduct(a, b)) return 'These are the same product, so there is nothing to compare.';
  if (ka !== kb) {
    return `${a.name} is ${KIND_NOUN[ka]} and ${b.name} is ${KIND_NOUN[kb]}. They are checked in different ways, so putting them side by side would not tell you anything. Pick two of the same kind.`;
  }
  return null;
}

/**
 * The reasons in a verdict that are about an allergen from the profile (or celiac disease,
 * lactose, or a fragrance allergy). These go above everything else in that product's column.
 */
export function allergenReasons(verdict: Verdict, profile: Profile): string[] {
  if (verdict.level !== 'not-safe') return [];
  const labels = allergyNeeds(profile).map((l) => l.toLowerCase());
  const celiac = profile.rules.includes('celiac');
  const lactose = profile.rules.includes('lactose');
  const fragrance = (profile.skin ?? []).includes('fragrance');
  if (!labels.length && !fragrance) return [];
  return verdict.reasons.filter((reason) => {
    const t = reason.toLowerCase();
    if (/\ballergy\b/.test(t)) return true;
    if (celiac && t.includes('celiac')) return true;
    if (lactose && t.includes('lactose')) return true;
    return labels.some((l) => t.includes(l)) && (/^(contains|may contain)\b/.test(t) || t.includes('points to'));
  });
}

/** A product with no ingredient list could not be fully checked, so it is never marked on anything. */
export const missingList = (p: ProductData): boolean => !(p.ingredientsText ?? '').trim();

/** What a reason is about, so the same subject lands on the same row for both products. Order matters: "shellfish" before "fish". */
const TOPICS: [topic: string, words: string[]][] = [
  ['list', ['ingredient list', "ingredients aren't", "couldn't be read", 'garbled', 'last refreshed', 'only available in']],
  ['peanuts', ['peanut']],
  ['shellfish', ['shellfish', 'crustacean', 'mollusc']],
  ['fish', ['fish']],
  ['milk', ['milk', 'lactose', 'dairy']],
  ['egg', ['egg']],
  ['soy', ['soy']],
  ['gluten', ['gluten', 'celiac', 'wheat']],
  ['sesame', ['sesame']],
  ['celery', ['celery']],
  ['mustard', ['mustard']],
  ['lupin', ['lupin']],
  ['sulfites', ['sulphite', 'sulfite']],
  ['nuts', ['nut']],
  ['sugar', ['sugar']],
  ['salt', ['salt']],
  ['saturated fat', ['saturated fat']],
  ['carbs', ['carb']],
  ['caffeine', ['caffeine']],
  ['alcohol', ['alcohol']],
  ['pork', ['pork']],
  ['gelatin', ['gelatin']],
  ['palm oil', ['palm oil']],
  ['sweeteners', ['sweetener']],
  ['additives', ['additive']],
  ['halal', ['halal']],
  ['kosher', ['kosher']],
  ['vegan', ['vegan']],
  ['vegetarian', ['vegetarian']],
  ['fragrance', ['fragrance', 'parfum']],
  ['parabens', ['paraben']],
  ['sulfates', ['sulfate']],
  ['silicones', ['silicone']],
  ['retinoids', ['retino']],
];

export function reasonTopic(reason: string): string | null {
  const t = reason.toLowerCase();
  return TOPICS.find(([, words]) => words.some((w) => t.includes(w)))?.[0] ?? null;
}

export type ReasonRow = { a?: string; b?: string; same: boolean };

/**
 * Lines two lists of reasons up: reasons about the same subject share a row, and a reason only
 * one product has gets a row with the other side empty. Nothing is dropped and nothing is ranked.
 */
export function alignReasons(a: string[], b: string[]): ReasonRow[] {
  const left = [...new Set(a)];
  const right = [...new Set(b)];
  const used = new Set<number>();
  const rows: ReasonRow[] = [];
  for (const reason of left) {
    const topic = reasonTopic(reason);
    let match = right.findIndex((r, i) => !used.has(i) && r === reason);
    if (match < 0 && topic) match = right.findIndex((r, i) => !used.has(i) && reasonTopic(r) === topic);
    if (match >= 0) used.add(match);
    rows.push({ a: reason, b: match >= 0 ? right[match] : undefined, same: match >= 0 && right[match] === reason });
  }
  right.forEach((reason, i) => {
    if (!used.has(i)) rows.push({ b: reason, same: false });
  });
  // Shared subjects first, then what only one of them has: differences end up together.
  return [...rows.filter((r) => r.a && r.b), ...rows.filter((r) => r.a && !r.b), ...rows.filter((r) => !r.a)];
}

/** Someone the comparison is for: the user or a family member. */
export type Person = { name: string; profile: Profile };

type NumberDef = {
  key: keyof Nutriments;
  label: string;
  unit: string;
  /** Stored values are multiplied by this for display (caffeine is stored in grams, shown in mg). */
  scale?: number;
  /** Which direction a profile makes the better one, if it makes either. */
  wants?: (p: Profile) => 'lower' | 'higher' | null;
};

const has = (list: string[], ...ids: string[]) => ids.some((id) => list.includes(id));

/** The numbers, and the only profile choices that make one direction of a number matter. */
const NUMBERS: NumberDef[] = [
  { key: 'sugars', label: 'Sugar', unit: 'g', wants: (p) => (has(p.watch, 'sugar-strict', 'low-sugar', 'no-added-sugar') ? 'lower' : null) },
  { key: 'salt', label: 'Salt', unit: 'g', wants: (p) => (has(p.watch, 'low-salt') ? 'lower' : null) },
  { key: 'saturatedFat', label: 'Saturated fat', unit: 'g', wants: (p) => (has(p.watch, 'cholesterol') ? 'lower' : null) },
  { key: 'carbs', label: 'Carbs', unit: 'g', wants: (p) => (has(p.watch, 'low-carb') ? 'lower' : null) },
  { key: 'kcal', label: 'Energy', unit: 'kcal', wants: (p) => (p.goal === 'lose-weight' ? 'lower' : null) },
  { key: 'fat', label: 'Fat', unit: 'g', wants: (p) => (p.goal === 'lose-weight' ? 'lower' : null) },
  { key: 'protein', label: 'Protein', unit: 'g', wants: (p) => (p.goal === 'build-muscle' ? 'higher' : null) },
  { key: 'caffeine', label: 'Caffeine', unit: 'mg', scale: 1000, wants: (p) => (has(p.watch, 'no-caffeine') || has(p.rules, 'alcohol-caffeine') ? 'lower' : null) },
  { key: 'fiber', label: 'Fiber', unit: 'g' },
];

export type NumberRow = {
  key: keyof Nutriments;
  label: string;
  unit: string;
  /** Per 100 g (or 100 ml), so the two are comparable. Undefined when the product does not list it. */
  a?: number;
  b?: number;
  /** The same amount in one serving, when the product has a serving size. */
  aServing?: number;
  bServing?: number;
  /** Set only when a profile makes one direction matter. */
  wants?: 'lower' | 'higher';
  /** Whose profile makes it matter. */
  for: string[];
  /** The product marked as the lower (or higher) one. Never set for a product with no ingredient list. */
  mark?: 'a' | 'b';
};

const round = (n: number) => Math.round(n * 100) / 100;

/**
 * The nutrition numbers of two foods, side by side. Rows a profile cares about come first.
 * A mark says which one is lower or higher, never which one to buy, and only where a profile
 * makes that direction the one that matters.
 */
export function numberRows(a: ProductData, b: ProductData, people: Person[]): { matter: NumberRow[]; other: NumberRow[] } {
  const matter: NumberRow[] = [];
  const other: NumberRow[] = [];
  for (const def of NUMBERS) {
    const scale = def.scale ?? 1;
    const read = (p: ProductData) => {
      const v = p.nutriments?.[def.key];
      return v === undefined ? undefined : round(v * scale);
    };
    const perServing = (p: ProductData, v: number | undefined) => (v !== undefined && p.servingGrams ? round((v * p.servingGrams) / 100) : undefined);
    const va = read(a);
    const vb = read(b);
    if (va === undefined && vb === undefined) continue;
    const caring = people.filter((who) => def.wants?.(who.profile));
    const wants = caring.length ? def.wants!(caring[0].profile)! : undefined;
    const row: NumberRow = { key: def.key, label: def.label, unit: def.unit, a: va, b: vb, aServing: perServing(a, va), bServing: perServing(b, vb), wants, for: caring.map((who) => who.name) };
    if (wants && va !== undefined && vb !== undefined && va !== vb) {
      const side = (wants === 'lower') === (va < vb) ? 'a' : 'b';
      if (!missingList(side === 'a' ? a : b)) row.mark = side;
    }
    (wants ? matter : other).push(row);
  }
  return { matter, other };
}

export type FactRow = { label: string; a?: string; b?: string };

/** Supplement Facts of two supplements, per serving as printed. No direction is marked: more is not better. */
export function factRows(a: ProductData, b: ProductData): FactRow[] {
  const key = (name: string) => name.toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  const rows = new Map<string, FactRow>();
  const amount = (n: number, unit: string) => `${round(n)} ${unit}`;
  for (const [side, p] of [['a', a], ['b', b]] as const) {
    for (const fact of p.supplement?.facts ?? []) {
      const k = key(fact.name);
      const row = rows.get(k) ?? { label: fact.name.replace(/\s*\(.*?\)/g, '').trim() || fact.name };
      row[side] ??= amount(fact.amount, fact.unit);
      rows.set(k, row);
    }
  }
  const all = [...rows.values()];
  // What both list comes first, so the amounts can be read across.
  return [...all.filter((r) => r.a && r.b), ...all.filter((r) => !(r.a && r.b))];
}
