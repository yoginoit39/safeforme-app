import type { ProductData, Verdict } from '../types';
import type { Recall } from '../data/recalls';
import { pinKey, type Alert, type Pinned } from './pinned';

/**
 * "My products": things the user buys again and again, pinned so the app can keep an eye on them.
 * On each start they are re-checked, slowly, for two things only: a recall naming the barcode,
 * and a recipe that changed in a way that now touches someone's profile. Nothing else alerts.
 */

export { pinKey, type Alert, type Pinned } from './pinned';

const flat = (text: string | undefined) => (text ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Has the ingredient list changed? Spacing, capitals and punctuation do not count. */
export function ingredientsChanged(old: ProductData, fresh: ProductData): boolean {
  const now = flat(fresh.ingredientsText);
  if (!now) return false; // a list that went missing is not a new recipe; the pinned copy is kept
  return flat(old.ingredientsText) !== now;
}

/** Everyone a product is checked for, with the check itself. Supplied by the app, which holds the profiles. */
export type Checker = (p: ProductData) => { who: string; verdict: Verdict }[];

const FLAGGED: Verdict['level'][] = ['not-safe', 'caution'];

/**
 * Compares the pinned recipe with the new one for each person. Returns what is newly flagged,
 * or null when the change touches nobody's profile: a new recipe alone is not worth an alert.
 */
export function recipeAlert(old: ProductData, fresh: ProductData, check: Checker): string | null {
  if (!ingredientsChanged(old, fresh)) return null;
  const before = new Map(check(old).map((c) => [c.who, c.verdict]));
  const lines: string[] = [];
  for (const { who, verdict } of check(fresh)) {
    if (!FLAGGED.includes(verdict.level)) continue;
    const was = before.get(who);
    const had = new Set(was && FLAGGED.includes(was.level) ? was.reasons : []);
    const added = verdict.reasons.filter((r) => !had.has(r));
    if (added.length) lines.push(`${who}: ${added.slice(0, 2).join(' ')}`);
  }
  return lines.length ? lines.join(' ') : null;
}

export const RECHECK_EVERY_MS = 12 * 60 * 60 * 1000; // a product is re-checked at most twice a day
export const RECHECK_BATCH = 15; // and at most this many on one start
export const RECHECK_GAP_MS = 1500; // with a pause between them: the databases are free and shared

const recallId = (r: Recall) => `${r.date}|${r.reason.slice(0, 60)}`;

export type RecheckDeps = {
  now: () => number;
  /** The product as the database has it today. Null when it isn't there. Throws when it can't be reached. */
  fetchProduct: (p: ProductData) => Promise<ProductData | null>;
  fetchRecall: (barcode: string) => Promise<Recall | null>;
  check: Checker;
  wait: (ms: number) => Promise<void>;
  /** Called after each product, so progress is saved even if the app is closed mid-way. */
  save: (pinned: Pinned[], alerts: Alert[]) => void;
};

/** Which pinned products are due, longest-unchecked first. */
export function dueForRecheck(pinned: Pinned[], now: number): Pinned[] {
  return pinned
    .filter((p) => !!p.product.barcode && p.product.source !== 'demo' && now - (p.checkedAt ?? 0) >= RECHECK_EVERY_MS)
    .sort((a, b) => (a.checkedAt ?? 0) - (b.checkedAt ?? 0))
    .slice(0, RECHECK_BATCH);
}

/** Re-checks the due products one at a time. Returns the alerts raised by this run. */
export async function recheckPinned(pinned: Pinned[], alerts: Alert[], deps: RecheckDeps): Promise<Alert[]> {
  const raised: Alert[] = [];
  const due = dueForRecheck(pinned, deps.now());
  for (let i = 0; i < due.length; i++) {
    const item = due[i];
    const p = item.product;
    const kind = p.kind ?? 'food';
    if (i > 0) await deps.wait(RECHECK_GAP_MS);
    const raise = (alertKind: Alert['kind'], text: string) => {
      const alert: Alert = { id: `${alertKind}:${pinKey(p)}:${deps.now()}`, key: pinKey(p), name: p.name, kind: alertKind, text, time: deps.now() };
      // One open alert of each kind per product: a newer one replaces the older.
      const at = alerts.findIndex((a) => a.key === alert.key && a.kind === alertKind);
      if (at >= 0) alerts.splice(at, 1);
      alerts.unshift(alert);
      raised.push(alert);
    };

    // a) A recall notice naming this exact barcode. Recalls cover food and supplements.
    if (kind === 'food' || kind === 'supplement') {
      const recall = await deps.fetchRecall(p.barcode!).catch(() => null);
      if (recall && item.recallSeen !== recallId(recall)) {
        item.recallSeen = recallId(recall);
        raise('recall', `The FDA has a recall notice naming this barcode${recall.date ? `, started ${recall.date}` : ''}: ${recall.reason} A recall can cover only some batches: check the lot number on your pack.`);
      }
    }

    // b) A changed ingredient list. A label the user photographed has no database copy to compare with.
    if (p.source !== 'photo') {
      let fresh: ProductData | null;
      try {
        fresh = await deps.fetchProduct(p);
      } catch {
        deps.save(pinned, alerts);
        continue; // couldn't be reached: not marked as checked, so it is tried again next time
      }
      if (fresh && ingredientsChanged(p, fresh)) {
        const hit = recipeAlert(p, fresh, deps.check);
        if (hit) raise('recipe', `The ingredient list changed since you saved this, and the new list is flagged. ${hit} Check the pack you have: old stock may still have the old recipe.`);
        item.product = fresh; // compare against the new recipe from now on
      }
    }
    item.checkedAt = deps.now();
    deps.save(pinned, alerts);
  }
  return raised;
}
