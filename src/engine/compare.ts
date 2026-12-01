import type { ProductData, ProductKind, Profile, Verdict } from '../types';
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
