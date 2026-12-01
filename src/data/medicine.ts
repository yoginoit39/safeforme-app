import type { MedicineInfo, ProductData } from '../types';

/**
 * US over-the-counter medicines, from the Food and Drug Administration's own label data (openFDA).
 * Free, no key. This is label text and nothing more: Greenlit does not score a medicine, say how
 * much to take, check it against other medicines, or say whether it is right for anyone.
 * Prescription medicines are never shown.
 */

const BASE = 'https://api.fda.gov/drug';
const TIMEOUT_MS = 9000;

async function getJson(url: string): Promise<any | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { referrerPolicy: 'no-referrer', signal: controller.signal });
    if (res.status === 404) return null; // openFDA answers "no matches" with 404
    if (!res.ok) throw new Error(String(res.status));
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/** openFDA wants spaces as "+" and quotes kept. */
const query = (parts: string[]) => parts.map((p) => encodeURIComponent(p).replace(/%20/g, '+').replace(/%3A/g, ':').replace(/%22/g, '"')).join('+AND+');

const first = (v: unknown): string => (Array.isArray(v) && typeof v[0] === 'string' ? v[0].trim() : '');
const titleCase = (s: string) => s.toLowerCase().replace(/(^|[\s(/-])\p{L}/gu, (c) => c.toUpperCase());

/** Label sections start with their own heading ("Uses", "Purpose"): drop it, keep the label's words. */
export function labelQuote(text: string, heading: RegExp, max = 700): string {
  let t = text.replace(/\s+/g, ' ').trim().replace(/^drug facts\s*/i, '').replace(heading, '').trim();
  if (t.length > max) t = `${t.slice(0, max).replace(/\s+\S*$/, '')}…`;
  return t;
}

/** "650 mg/1" → "650 mg", "160 mg/5mL" → "160 mg in 5 mL", "10 mg/g" → "10 mg per g". */
export function formatStrength(raw: string): string {
  const [amount, per] = raw.trim().split('/');
  if (!per) return amount.trim();
  const p = per.trim();
  if (p === '1') return amount.trim();
  const m = /^([\d.]+)\s*(.+)$/.exec(p);
  if (!m) return `${amount.trim()} per ${p}`;
  return m[1] === '1' ? `${amount.trim()} per ${m[2]}` : `${amount.trim()} in ${m[1]} ${m[2]}`;
}

type Active = { name: string; strength: string };
const activesOf = (ndc: any): Active[] =>
  (Array.isArray(ndc?.active_ingredients) ? ndc.active_ingredients : [])
    .filter((a: any) => typeof a?.name === 'string' && a.name.trim())
    .map((a: any) => ({ name: String(a.name).trim().toUpperCase(), strength: String(a.strength ?? '').trim().toLowerCase() }));
const signature = (actives: Active[]) => actives.map((a) => `${a.name}=${a.strength.replace(/\s+/g, '')}`).sort().join('|');

/** Only over-the-counter medicines for people. Anything else, prescription medicines above all, is refused. */
export const isOtc = (label: any): boolean => first(label?.openfda?.product_type).toUpperCase() === 'HUMAN OTC DRUG';

/** Builds the product from the FDA's label record and, when found, its listing with exact strengths. */
export function mapMedicine(barcode: string, label: any, ndc: any | null): ProductData {
  const o = label?.openfda ?? {};
  const listed = activesOf(ndc);
  const unitText = /\(\s*in each ([^)]{1,40})\)/i.exec(first(label?.active_ingredient))?.[1]?.trim();
  const actives = listed.length
    ? listed.map((a) => ({ name: titleCase(a.name), strength: a.strength ? `${formatStrength(a.strength)}${unitText && /\/1$/.test(a.strength.replace(/\s+/g, '')) ? ` in each ${unitText}` : ''}` : '' }))
    : (Array.isArray(o.substance_name) ? o.substance_name : []).filter((n: unknown): n is string => typeof n === 'string').map((n: string) => ({ name: titleCase(n), strength: '' }));
  const d = String(label?.effective_time ?? '');
  const medicine: MedicineInfo = {
    actives,
    activeText: labelQuote(first(label?.active_ingredient), /^active ingredients?\s*/i, 400) || undefined,
    purpose: labelQuote(first(label?.purpose), /^purposes?\s*/i, 300) || undefined,
    uses: labelQuote(first(label?.indications_and_usage), /^uses?\s*/i) || undefined,
    form: typeof ndc?.dosage_form === 'string' ? ndc.dosage_form.toLowerCase() : undefined,
    labelDate: /^\d{8}$/.test(d) ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}` : undefined,
    signature: listed.length && listed.every((a) => a.strength) ? signature(listed) : undefined,
    ndc: first(o.product_ndc) || undefined,
  };
  return {
    barcode,
    name: titleCase(first(o.brand_name) || first(o.generic_name) || 'Medicine'),
    brand: first(o.manufacturer_name) || undefined,
    allergens: [],
    traces: [],
    labels: [],
    kind: 'medicine',
    medicine,
    source: 'openfda',
  };
}

/** From a list of FDA listings, those with exactly the same active ingredients at exactly the same strengths. */
export function sameActives(medicine: MedicineInfo, listings: any[], limit = 8): NonNullable<MedicineInfo['others']> {
  if (!medicine.signature) return [];
  const seen = new Set<string>();
  const out: NonNullable<MedicineInfo['others']> = [];
  for (const r of listings) {
    if (String(r?.product_type ?? '').toUpperCase() !== 'HUMAN OTC DRUG') continue;
    if (r?.product_ndc === medicine.ndc) continue;
    const actives = activesOf(r);
    if (!actives.length || signature(actives) !== medicine.signature) continue;
    const name = titleCase(String(r.brand_name ?? r.generic_name ?? '').trim());
    const maker = String(r.labeler_name ?? '').trim();
    const form = String(r.dosage_form ?? '').toLowerCase();
    const key = `${name.toLowerCase()}|${maker.toLowerCase()}|${form}`;
    if (!name || seen.has(key)) continue;
    seen.add(key);
    out.push({ name, maker, form, sameForm: !!medicine.form && form === medicine.form });
  }
  // Same form first: a tablet is closer to a tablet than to a liquid.
  return out.sort((a, b) => Number(b.sameForm) - Number(a.sameForm)).slice(0, limit);
}

export type MedicineResult = { status: 'found'; product: ProductData } | { status: 'prescription' } | null;

/** openFDA stores a 12-digit US barcode with a leading zero, as 13 digits. */
const upcForms = (barcode: string) => {
  const d = barcode.replace(/\D/g, '');
  return [...new Set([d.padStart(13, '0'), d, d.replace(/^0+/, '').padStart(12, '0')])].filter((c) => c.length >= 12 && c.length <= 14);
};

export async function lookupMedicine(barcode: string): Promise<MedicineResult> {
  const forms = upcForms(barcode);
  if (!forms.length) return null;
  const found = await getJson(`${BASE}/label.json?search=openfda.upc:(${forms.map((f) => `"${f}"`).join('+')})&limit=5`);
  const labels: any[] = (Array.isArray(found?.results) ? found.results : []).filter((r: any) =>
    (Array.isArray(r?.openfda?.upc) ? r.openfda.upc : []).some((u: unknown) => forms.includes(String(u))),
  );
  if (!labels.length) return null;
  const otc = labels.filter(isOtc).sort((a, b) => String(b.effective_time ?? '').localeCompare(String(a.effective_time ?? '')));
  if (!otc.length) return { status: 'prescription' };
  const label = otc[0];
  const ndcCode = first(label.openfda?.product_ndc);
  // The listing has each strength as a number; the label only has it in a sentence.
  const listing = ndcCode ? await getJson(`${BASE}/ndc.json?search=${query([`product_ndc:"${ndcCode}"`])}&limit=1`).catch(() => null) : null;
  const ndc = Array.isArray(listing?.results) ? listing.results[0] : null;
  const product = mapMedicine(barcode, label, ndc);
  const m = product.medicine!;
  if (m.signature && ndc) {
    const parts = ['product_type:"HUMAN OTC DRUG"', ...activesOf(ndc).flatMap((a) => [`active_ingredients.name:"${a.name}"`, `active_ingredients.strength:"${a.strength}"`])];
    const others = await getJson(`${BASE}/ndc.json?search=${query(parts)}&limit=100`).catch(() => null);
    m.others = sameActives(m, Array.isArray(others?.results) ? others.results : []);
  }
  return { status: 'found', product };
}
