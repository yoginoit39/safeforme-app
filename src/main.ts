import '@fontsource-variable/fraunces/wght.css';
import './style.css';
import { App as NativeApp } from '@capacitor/app';
import { Haptics, NotificationType } from '@capacitor/haptics';
import { EMPTY_PROFILE, type HistoryEntry, type Member, type ProductData, type ProductKind, type Profile, type StackItem, type Verdict } from './types';
import { LIMITS_SOURCE, computeSupplementVerdict, dailyTotals, doseText, limitKey, supplementNotes, type AgeBand } from './engine/supplements';
import { childConcerns, isInfantFormula, isUnder4, withChildChecks } from './engine/children';
import { recallFor, type Recall } from './data/recalls';
import { countryTag, findAlternatives } from './data/alternatives';
import { pickAlternatives, type Alt } from './engine/alternatives';
import { allergyNeeds, computeVerdict, customAvoidHits, healthConcerns } from './engine/verdict';
import { beautyFlags, computeBeautyVerdict } from './engine/beauty';
import { computePetVerdict, petFoodSpecies, type Species } from './engine/pets';
import { bandFor, computeScore, fmt } from './engine/score';
import { explain, type Explanation } from './engine/explain';
import { burn, inPortion, kcalInPortion, portionOf, teaspoons, type Portion } from './engine/portion';
import { DEMO_EMOJI, DEMO_PRODUCTS, SAMPLE_BARCODES } from './data/demo';
import { LookupError, lookupBarcode, lookupIn, setLookupLang, type OffKind } from './data/off';
import { cutoutFor, type Cutout } from './cutout';
import { eNumberName } from './enumbers';
import { isMicronutrient, parseIngredients, plainNutrient } from './ingredients';
import { langName } from './lang';
import { pinKey, type Alert } from './engine/pinned';
import { alignReasons, allergenReasons, compareKey, factRows, numberRows, type NumberRow, missingList, sameProduct, whyNotComparable } from './engine/compare';
import { recheckPinned, type Checker } from './engine/watch';
import { HISTORY_FILTERS, matchesFilter, type HistoryFilter } from './historyfilter';
import { searchByName, type SearchHit } from './data/search';
import { PhotoError, explainIngredients, readLabelPhoto, testKey, type AiExplanation } from './data/gemini';
import { shareResult } from './share';
import { canReadOnDevice, readLabelOnDevice } from './data/ocr';
import { prewarmScanner, scannerSupported, startScan, type ScanSession } from './scanner';
import {
  FAMILY_LIMIT, addHistory, deleteAllData, loadFamily, loadFlags, loadGeminiKey, isPinned, loadAlerts, loadHistory, loadLabel, loadLang, loadPinned, loadProfile, pinProduct, unpinProduct, loadStack, loadStats,
  recordScan, forgetLabel, keepHistoryLabels, migrateRenamedOptions, saveFamily, saveAlerts, saveGeminiKey, saveLabel, savePinned, saveProfile, saveStack, setFlag,
} from './storage';

// ---------- constants ----------

const DISCLAIMER =
  'Not medical advice. Product data comes from Open Food Facts and can be incomplete or wrong. Always check the physical label.';

const ATTRIBUTION =
  'Product data: <a href="https://world.openfoodfacts.org" target="_blank" rel="noopener noreferrer">Open Food Facts</a> (ODbL)';

/** Where each named authority's statement can be read. Only pages checked to exist are listed. */
const SOURCE_URLS: [string, string][] = [
  ['Health Canada / US National Academies Dietary Reference Intakes', 'https://www.canada.ca/en/health-canada/services/food-nutrition/healthy-eating/dietary-reference-intakes/tables/reference-values-vitamins.html'],
  ['US National Center for Complementary and Integrative Health', 'https://www.nccih.nih.gov/health/st-johns-wort'],
  ['ASPCA Animal Poison Control', 'https://www.aspca.org/pet-care/animal-poison-control/people-foods-avoid-feeding-your-pets'],
  ['EU Cosmetics Regulation 1223/2009', 'https://eur-lex.europa.eu/eli/reg/2009/1223/oj'],
  ['EU Cosmetics Regulation', 'https://eur-lex.europa.eu/eli/reg/2009/1223/oj'],
  ['US Food and Drug Administration', 'https://www.fda.gov/consumers/consumer-updates/spilling-beans-how-much-caffeine-too-much'],
  ['Minamata Convention on Mercury', 'https://minamataconvention.org/en'],
  ['Minamata Convention', 'https://minamataconvention.org/en'],
  ['NOVA classification', 'https://world.openfoodfacts.org/nova'],
  ['Health Canada', 'https://www.canada.ca/en/health-canada/services/food-nutrition/food-safety/food-additives/caffeine-foods.html'],
  ['US CDC', 'https://www.cdc.gov/infant-toddler-nutrition/foods-and-drinks/foods-and-drinks-to-avoid-or-limit.html'],
  ['NHS', 'https://www.nhs.uk/conditions/baby/weaning-and-feeding/foods-to-avoid-giving-babies-and-young-children/'],
];
const SOURCE_RE = new RegExp(`${SOURCE_URLS.map(([name]) => name.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')).join('|')}|EU Regulation (\\d+)/(\\d+)|\\(US FDA\\)`, 'g');

/** Escapes text, then turns each named source into a link to the page that says it. */
function rich(text: string): string {
  return esc(text).replace(SOURCE_RE, (hit, a?: string, b?: string) => {
    if (hit === '(US FDA)') return `(${link('https://www.fda.gov/consumers/consumer-updates/spilling-beans-how-much-caffeine-too-much', 'US FDA')})`;
    if (a && b) {
      // Newer rules are written year/number, older ones number/year.
      const [year, num] = Number(a) > 1900 ? [a, b] : [b, a];
      return link(`https://eur-lex.europa.eu/eli/reg/${year}/${num}/oj`, hit);
    }
    const url = SOURCE_URLS.find(([name]) => name === hit)?.[1];
    return url ? link(url, hit) : hit;
  });
}

/** The databases are edited by volunteers. A wrong entry is fixed at the source, for everyone. */
function fixLink(p: ProductData): string {
  const host = { openfoodfacts: 'world.openfoodfacts.org', openbeautyfacts: 'world.openbeautyfacts.org', openpetfoodfacts: 'world.openpetfoodfacts.org' }[p.source as string];
  if (!host || !p.barcode || !/^\d{6,14}$/.test(p.barcode)) return '';
  return `<p>Doesn’t match the pack? ${link(`https://${host}/product/${p.barcode}`, 'Correct it at the source')} — recipes change and volunteers make mistakes. Until then, trust the printed label.</p>`;
}

const link = (href: string, text: string) => `<a href="${href}" target="_blank" rel="noopener noreferrer">${text}</a>`;
/** Every result names where its data came from. */
const SOURCE_CREDIT: Partial<Record<ProductData['source'], string>> = {
  openbeautyfacts: `Product data: ${link('https://world.openbeautyfacts.org', 'Open Beauty Facts')} (ODbL)`,
  openpetfoodfacts: `Product data: ${link('https://world.openpetfoodfacts.org', 'Open Pet Food Facts')} (ODbL)`,
  usda: `Product data: ${link('https://fdc.nal.usda.gov', 'USDA FoodData Central')} (US government, public domain)`,
  dsld: `Label data: ${link('https://dsld.od.nih.gov', 'NIH Dietary Supplement Label Database')} (US government, public domain)`,
  openfda: `Label data: ${link('https://open.fda.gov/apis/drug/label/', 'openFDA drug labeling')}, from the US Food and Drug Administration (public domain). The FDA does not endorse this app.`,
};
const KIND_DISCLAIMER: Record<ProductKind, string> = {
  food: DISCLAIMER,
  beauty: 'Not medical advice. Ingredient data can be incomplete or wrong, and formulas change. Always check the physical label, and patch-test a new product first.',
  petfood: 'Not veterinary advice. Product data can be incomplete or wrong. Always check the physical label, and ask your vet about your pet’s diet.',
  medicine: 'Not medical advice. Greenlit shows text from the medicine’s FDA label and nothing else. It does not say whether a medicine is right for you, how much to take, or whether it can be taken with other medicines. Label data can be out of date or incomplete: the pack in your hand is the authority. Ask a pharmacist or doctor.',
  supplement: 'Not medical advice. Supplements are not tested by regulators before they are sold, and Greenlit cannot tell whether one works or what a lab would find in it. Label data can be incomplete or wrong. Ask a doctor or pharmacist, especially if you take medicines, are pregnant, or are giving it to a child.',
};
const KIND_LABEL: Record<ProductKind, string> = { food: 'Food', beauty: 'Cosmetics', petfood: 'Pet food', supplement: 'Supplement', medicine: 'Medicine' };
const AGE_OPTS: [string, string][] = [['adult', 'Adult'], ['9-18', 'Age 9–18'], ['4-8', 'Age 4–8'], ['2-3', 'Age 2–3'], ['1', 'Age 1'], ['under1', 'Under 1']];

/**
 * The nine major food allergens under US law (FALCPA and the FASTER Act), in the FDA's order,
 * then others that must be declared elsewhere (EU, UK, Canada) and that some people avoid.
 * The stored ids are older than the US spelling and are kept so saved profiles keep working.
 */
const MAJOR_ALLERGY_OPTS: [string, string][] = [
  ['milk', 'Milk'], ['egg', 'Eggs'], ['fish', 'Fish'], ['shellfish', 'Shellfish'], ['tree-nuts', 'Tree nuts'],
  ['peanuts', 'Peanuts'], ['gluten', 'Wheat / gluten'], ['soy', 'Soy'], ['sesame', 'Sesame'],
];
const OTHER_ALLERGY_OPTS: [string, string][] = [['celery', 'Celery'], ['mustard', 'Mustard'], ['lupin', 'Lupin'], ['sulphites', 'Sulfites']];
const ALLERGY_OPTS: [string, string][] = [...MAJOR_ALLERGY_OPTS, ...OTHER_ALLERGY_OPTS];
const RULE_OPTS: [string, string, string][] = [
  ['halal', 'Halal', 'Flags pork and alcohol. Only certified products show “Fits your profile”.'],
  ['kosher', 'Kosher', 'Flags pork and shellfish. Only certified products show “Fits your profile”.'],
  ['vegan', 'Vegan', 'Flags any animal ingredient.'],
  ['vegetarian', 'Vegetarian', 'Flags meat, fish and gelatin.'],
  ['alcohol-caffeine', 'Avoid alcohol, limit caffeine', 'Flags alcohol and warns on caffeine. Also uses the stricter pregnancy limits for supplements, and flags retinoids in cosmetics.'],
  ['celiac', 'Celiac / gluten-free', 'Flags gluten, traces of gluten, and oats without a gluten-free label.'],
  ['lactose', 'Lactose intolerant', 'Flags milk ingredients unless the product is labeled lactose-free.'],
];
const WATCH_OPTS: [string, string, string][] = [
  ['sugar-strict', 'Watch sugar closely', 'Flags sugar above 5g per 100g, and lowers the score further for it.'],
  ['low-sugar', 'Low sugar', 'Watch sugar in general.'],
  ['low-salt', 'Low salt', 'Watch salt, e.g. for blood pressure.'],
  ['cholesterol', 'Cholesterol', 'Watch saturated fat.'],
  ['low-carb', 'Low carb / keto', 'Watch carbohydrates.'],
];
/** Things people choose to avoid. Stored with the health-watch items; they lower the score and add a warning. */
const AVOID_OPTS: [string, string][] = [
  ['no-palm-oil', 'Palm oil'], ['no-added-sugar', 'Added sugar'], ['no-sweeteners', 'Sweeteners'],
  ['no-additives', 'Additives'], ['no-caffeine', 'Caffeine'],
];
/** Cosmetics preferences. Stored on the profile as `skin`. */
const SKIN_OPTS: [string, string, string][] = [
  ['fragrance', 'Fragrance allergy', 'Flags perfume and the scent allergens the EU requires on labels.'],
  ['sensitive', 'Sensitive skin', 'Warns on fragrance, sulfates and drying alcohol.'],
];
const SKIN_AVOID_OPTS: [string, string][] = [
  ['no-parabens', 'Parabens'], ['no-sulfates', 'Sulfates'], ['no-alcohol', 'Alcohol'], ['no-silicones', 'Silicones'],
];
const GOAL_OPTS: [Profile['goal'], string][] = [
  ['none', 'No goal'], ['lose-weight', 'Lose weight'], ['build-muscle', 'Build muscle'], ['eat-cleaner', 'Eat cleaner'],
];

// The words describe how a product fits the profile. They are not a judgement of the product itself.
const VERDICT_TITLE = { safe: 'Nothing flagged', caution: 'Not ideal for you', 'not-safe': 'Not for you', unknown: 'Check the label' } as const;
const VERDICT_SHORT = { safe: 'Nothing flagged', caution: 'Not ideal', 'not-safe': 'Not suitable', unknown: 'Check label' } as const;
const ICONS = {
  scan: '<path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M7.5 12h9"/>',
  history: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  profile: '<circle cx="12" cy="8.5" r="3.5"/><path d="M5 19.5c1.2-3.2 3.8-4.8 7-4.8s5.8 1.6 7 4.8"/>',
  settings: '<path d="M5 7h8M19 7h0M5 17h0M11 17h8"/><circle cx="16" cy="7" r="2.2"/><circle cx="8" cy="17" r="2.2"/>',
  camera: '<path d="M4 8.5A1.5 1.5 0 0 1 5.5 7h2l1.2-2h6.6l1.2 2h2A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z"/><circle cx="12" cy="13" r="3.2"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  cross: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  question: '<path d="M9 9.2a3 3 0 1 1 4.6 2.5c-.9.6-1.6 1.2-1.6 2.4M12 17.7h0"/>',
  alert: '<path d="M12 6.5v7M12 17.5h0"/>',
  warning: '<path d="M12 4.5l8.5 14.5h-17zM12 10.5v3.5M12 16.6h0"/>',
  compare: '<rect x="3.5" y="5" width="7" height="14" rx="2"/><rect x="13.5" y="5" width="7" height="14" rx="2"/>',
  bookmark: '<path d="M7 4.5h10a1 1 0 0 1 1 1v14l-6-4-6 4v-14a1 1 0 0 1 1-1z"/>',
  share: '<path d="M12 15V4.5M8 8l4-4 4 4M5.5 12.5v5a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2v-5"/>',
  shield: '<path d="M12 3.5l7 2.6v5.4c0 4.2-2.8 7.3-7 9-4.2-1.7-7-4.8-7-9V6.1z"/><path d="M9 12l2.2 2.2L15.2 10"/>',
} as const;

const icon = (name: keyof typeof ICONS) =>
  `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;

const VERDICT_ICON = { safe: 'check', caution: 'alert', 'not-safe': 'cross', unknown: 'question' } as const;
const ALLERGY_SINGULAR: Record<string, string> = { peanuts: 'peanut', 'tree-nuts': 'tree nut', gluten: 'wheat/gluten' };

// ---------- state ----------

type View = 'welcome' | 'scan' | 'result' | 'compare' | 'profile' | 'history' | 'settings' | 'key';
type Notice = { kind: 'error' | 'info' | 'warn' | 'not-found' | 'saved'; text: string };
type InstallEvent = Event & { prompt(): Promise<unknown> };

keepHistoryLabels();
migrateRenamedOptions();
let profile: Profile = loadProfile();
/** Other people and pets the user shops for. */
let family: Member[] = loadFamily();
/** Who the Profile screen has open for editing: 'me', a family member's id, or 'new'. Null shows the list of everyone. */
let editing: string | null = null;
/** A person or pet being added. Not stored until Save is pressed. */
let draft: Member | null = null;
/** Where to go back to after saving, when the profile was opened from a result. */
let returnTo: View | null = null;
/** People and pets switched off for this shop. Kept in memory only, so nobody stays switched off by accident. */
const paused = new Set<string>();
/** Whose details are open under "Scanning for" on the home screen. */
let peek: string | null = null;
/** The profile form as it was when opened, to tell whether anything was changed. */
let formSnapshot = '';
/** Results of the last search by name, shown under the search box. */
let search: { query: string; hits: SearchHit[] } | null = null;
/** Barcode a label photo is being taken for, so the result is remembered under it. */
let photoFor: string | null = null;
/** Supplements taken daily, for adding doses up across bottles. */
let stack: StackItem[] = loadStack();
/** Healthier options found for the open product. */
let alts: { for: string; status: 'loading' | 'done' | 'error'; items: Alt[] } | null = null;
/** FDA recall lookups already done, by barcode. */
const recallDone = new Map<string, Recall | null>();
/** Language for product names and ingredient lists. */
let lang = loadLang();
setLookupLang(lang);
let view: View = loadFlags().onboarded || profileSummary(profile) || loadHistory().length ? 'scan' : 'welcome';
let onboarding = view === 'welcome';
if (onboarding) editing = 'me';
let current: ProductData | null = null;
/** The first product of a comparison, while the second one is still to be scanned, searched or photographed. */
let compareFirst: ProductData | null = null;
/** The two products on the compare screen. */
let comparing: { a: ProductData; b: ProductData } | null = null;
/** History screen: the products ticked for a comparison, or null when not picking. */
let picking: string[] | null = null;
/** Result screen: which fold-out sections are open, so a redraw does not snap them shut. */
const openFolds = new Set<string>();
let notice: Notice | null = null;
let busy: string | null = null;
let scanning = false;
let scanSession: ScanSession | null = null;
/** Counts scans, so a late answer from an old camera session is ignored. */
let scanRun = 0;
let scanProblem: 'slow' | 'stalled' | null = null;
let deleteArmed = false;
let historyFilter: HistoryFilter = 'all';
/** The History screen shows either the last 20 scans or the products the user pinned. */
let historyTab: 'recent' | 'mine' = 'recent';
let installEvent: InstallEvent | null = null;
let animateScore = false;
let keyDraft = '';
/** AI explanation for the product currently open. Kept in memory only. */
let ai: { product: ProductData; status: 'busy' | 'done' | 'error'; data?: AiExplanation; error?: string } | null = null;

const app = document.getElementById('app')!;

/** True inside the Android / iOS store build (the app shell provides window.Capacitor). */
const isNativeApp = () =>
  !!(window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.();

const isStandalone = () =>
  isNativeApp() ||
  window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as unknown as { standalone?: boolean }).standalone === true;
const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent);

// ---------- helpers ----------

const esc = (s: unknown): string =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function labelOf(opts: readonly (readonly string[])[], id: string): string {
  return opts.find((o) => o[0] === id)?.[1] ?? id;
}

function profileParts(p: Profile): string[] {
  return [
    ...p.allergies.map((a) => `${ALLERGY_SINGULAR[a] ?? labelOf(ALLERGY_OPTS, a).toLowerCase()} allergy`),
    ...p.rules.map((r) => labelOf(RULE_OPTS, r).toLowerCase()),
    ...p.watch.map((w) => (w.startsWith('no-') ? `no ${labelOf(AVOID_OPTS, w).toLowerCase()}` : labelOf(WATCH_OPTS, w).toLowerCase())),
    ...(p.goal !== 'none' ? [labelOf(GOAL_OPTS, p.goal).toLowerCase()] : []),
  ];
}

function profileSummary(p: Profile): string {
  return profileParts(p).join(' · ');
}

/** Everything set for a person, including cosmetics choices and their own avoid list. */
function fullParts(p: Profile): string[] {
  return [
    ...profileParts(p),
    ...(p.skin ?? []).map((k) => (k.startsWith('no-') ? `no ${labelOf(SKIN_AVOID_OPTS, k).toLowerCase()} in cosmetics` : labelOf(SKIN_OPTS, k).toLowerCase())),
    ...(p.avoidCustom ?? []).map((t) => `no ${t}`),
  ];
}

const kindOf = (p: ProductData): ProductKind => p.kind ?? 'food';
const pets = () => family.filter((m) => m.kind !== 'person');
const people = () => family.filter((m) => m.kind === 'person');
/** Everyone a scan is checked for right now: people and pets that are not paused. */
const activePeople = () => people().filter((m) => !paused.has(m.id));
const activePets = () => pets().filter((m) => !paused.has(m.id));
const ageNote = (m: Member) => (m.kind === 'person' && m.age && m.age !== 'adult' ? labelOf(AGE_OPTS, m.age) : '');
/** One line saying what is set for a person or pet. */
function memberSummary(m: Member): string {
  if (m.kind !== 'person') return m.kind === 'cat' ? 'Cat' : 'Dog';
  return [ageNote(m), ...fullParts(m.profile)].filter(Boolean).join(' · ');
}
/** The person or pet open in the editor: a stored one, or the one being added. Undefined means the user. */
const editingMember = () => (editing === 'new' ? draft ?? undefined : family.find((m) => m.id === editing));
const editorOpen = () => view === 'profile' && !onboarding && editing !== null;
const WORST = { safe: 0, caution: 1, unknown: 2, 'not-safe': 3 } as const;

/** The check for one person, for whatever kind of product this is. */
function verdictForPerson(p: ProductData, who: Profile, age: AgeBand = 'adult'): Verdict {
  const kind = kindOf(p);
  if (kind === 'supplement') return computeSupplementVerdict(p, who, age);
  if (kind === 'beauty') return computeBeautyVerdict(p, who);
  // A child is not a small adult: caffeine, added sugar, honey and the rest are checked by age.
  return withChildChecks(computeVerdict(p, who), p, age);
}

/** Pet food is judged for the user's pets (or for dogs and cats in general when none are set up). */
function petFoodVerdict(p: ProductData): Verdict {
  const madeFor = petFoodSpecies(p);
  const mine = activePets();
  const matching = madeFor ? mine.filter((m) => m.kind === madeFor) : mine;
  const targets: { label: string; species: Species }[] = (matching.length ? matching : mine).map((m) => ({ label: m.name, species: m.kind as Species }));
  if (!targets.length) {
    if (madeFor) targets.push({ label: '', species: madeFor });
    else targets.push({ label: 'Dogs', species: 'dog' }, { label: 'Cats', species: 'cat' });
  }
  const results = targets.map((t) => ({ t, v: computePetVerdict(p, t.species) }));
  const level = results.reduce<Verdict['level']>((worst, r) => (WORST[r.v.level] > WORST[worst] ? r.v.level : worst), 'safe');
  const named = targets.length > 1;
  const reasons = results
    .filter((r) => r.v.level === level)
    .flatMap((r) => r.v.reasons.map((x) => (named && r.t.label ? `${r.t.label}: ${x}` : x)));
  return { level, reasons: [...new Set(reasons)], warnings: [] };
}

/** The headline verdict for a product: the user's own, or their pets' for pet food. */
function mainVerdict(p: ProductData): Verdict {
  // A medicine gets no verdict at all: Greenlit only shows what its label says.
  if (kindOf(p) === 'medicine') return { level: 'unknown', reasons: [], warnings: [] };
  return kindOf(p) === 'petfood' ? petFoodVerdict(p) : verdictForPerson(p, profile);
}

function verdictTitle(level: Verdict['level'], kind: ProductKind, allergy = false): string {
  // With an allergy in the profile the app reports what it checked. It does not promise "safe".
  if (level === 'safe' && allergy && (kind === 'food' || kind === 'supplement')) return 'No allergens found';
  if (level === 'safe' && kind === 'beauty') return 'No red flags';
  if (level === 'safe' && kind === 'petfood') return 'No toxins found';
  if (level === 'not-safe' && kind === 'petfood') return 'Not for your pet';
  if (level === 'safe' && kind === 'food' && profileSummary(profile)) return 'Fits your profile';
  if (level === 'safe' && kind === 'supplement') return 'No concerns found';
  return VERDICT_TITLE[level];
}

function go(next: View, keepNotice = false, fromBackButton = false) {
  stopScanner();
  if (!keepNotice) notice = null;
  deleteArmed = false;
  if (next !== 'history') picking = null;
  view = next;
  // Each screen is a history entry, so the phone's Back button steps back through the app instead of closing it.
  if (!fromBackButton && history.state?.view !== next) history.pushState({ view: next }, '');
  render();
  window.scrollTo(0, 0);
}

function stopScanner() {
  scanRun++;
  scanSession?.stop();
  scanSession = null;
  scanning = false;
  scanProblem = null;
}

function finishOnboarding() {
  onboarding = false;
  setFlag('onboarded');
}

// ---------- actions ----------

function openResult(product: ProductData, fresh: boolean) {
  if (compareFirst && sameProduct(compareFirst, product)) {
    // The second product has to be a different one: stay put and say so.
    busy = null;
    if (view !== 'scan' && view !== 'history') go('scan');
    else render();
    showToast('That’s the product you’re comparing with. Pick a different one.');
    return;
  }
  if (ai?.product !== product) ai = null;
  if (current !== product) openFolds.clear();
  current = product;
  if (fresh) {
    // A medicine has no verdict, so it gets the plain "found it" cue.
    const level = kindOf(product) === 'medicine' ? 'safe' : mainVerdict(product).level;
    addHistory(product);
    recordScan(level === 'not-safe');
    // A physical cue for the verdict: native haptics in the store apps, vibration in browsers that have it.
    if (isNativeApp()) {
      const type = level === 'not-safe' ? NotificationType.Error : level === 'unknown' ? NotificationType.Warning : NotificationType.Success;
      void Haptics.notification({ type }).catch(() => undefined);
    } else {
      navigator.vibrate?.(level === 'not-safe' ? [90, 60, 90] : 30);
    }
  }
  if (compareFirst) {
    // This was the second product of a comparison. It was added to the history like any other scan.
    comparing = { a: compareFirst, b: product };
    compareFirst = null;
    go('compare');
    return;
  }
  animateScore = true;
  go('result');
}

/** Starts a comparison from the product on screen: the next product opened is the second one. */
function startCompare(first: ProductData) {
  compareFirst = first;
  comparing = null;
  go('scan');
  void beginScan();
}

/** A barcode goes straight to lookup; anything else is treated as a product name. */
function submitQuery(raw: string) {
  const text = raw.trim();
  if (/^[\d\s-]*$/.test(text)) void lookup(text);
  else void runSearch(text);
}

async function runSearch(query: string) {
  if (query.length < 2) return;
  stopScanner();
  notice = null;
  search = null;
  busy = `Searching for “${query}”…`;
  render();
  try {
    const hits = await searchByName(query, lang);
    busy = null;
    search = { query, hits };
    if (!hits.length) notice = { kind: 'not-found', text: `Nothing found for “${query}”.` };
  } catch {
    busy = null;
    notice = { kind: 'error', text: 'Search isn’t reachable right now. Check your connection, or scan the barcode instead.' };
  }
  render();
}

/** `kind` is set when the product was picked from a name search, so only that database is asked. */
async function lookup(raw: string, kind?: OffKind) {
  const barcode = raw.replace(/\D/g, '');
  if (barcode.length < 6 || barcode.length > 14) {
    notice = { kind: 'error', text: 'That doesn’t look like a barcode. Type the 8–13 digits printed under the bars, or type a product name.' };
    render();
    return;
  }
  stopScanner();
  // A label the user photographed for this barcode is kept for good and answers at once.
  const label = kind ? null : loadLabel(barcode);
  if (label) {
    busy = null;
    openResult(label, true);
    return;
  }
  // Scanned in the last day? Reuse it: instant, works offline, and spares the free product database.
  const recent = loadHistory().find(
    (e) =>
      e.product.barcode === barcode &&
      e.product.source !== 'demo' &&
      (e.product.source === 'photo' || (e.product.userLang ?? 'en') === lang) &&
      (e.product.source === 'photo' || Date.now() - e.time < 24 * 60 * 60 * 1000),
  );
  if (recent) {
    busy = null;
    openResult(recent.product, true);
    return;
  }
  notice = null;
  busy = 'Looking up the product…';
  if (view !== 'scan') view = 'scan';
  render();
  try {
    const result = await (kind ? lookupIn(barcode, kind) : lookupBarcode(barcode));
    busy = null;
    if (result.status === 'found') {
      openResult(result.product, true);
    } else if (result.prescription) {
      notice = { kind: 'info', text: `Barcode ${barcode} is listed by the FDA as a prescription medicine. Greenlit only shows over-the-counter medicines. Your pharmacist can answer questions about it.` };
      render();
    } else {
      notice = { kind: 'not-found', text: `Product not in the database (barcode ${barcode}).` };
      photoFor = barcode;
      render();
    }
  } catch (e) {
    busy = null;
    notice = {
      kind: 'error',
      text:
        e instanceof LookupError && e.kind === 'busy'
          ? 'The product database is busy right now. Wait a few seconds and try again — or try the offline demo products below.'
          : 'Couldn’t reach the product databases just now, so this product may still be in them. Check your connection and try again — or try the offline demo products below.',
    };
    render();
  }
}

async function beginScan() {
  notice = null;
  if (!scannerSupported()) {
    notice = {
      kind: 'info',
      text: 'This browser can’t open the camera here. Type the barcode digits below instead.',
    };
    render();
    document.getElementById('barcode-input')?.focus();
    return;
  }
  scanning = true;
  scanProblem = null;
  render();
  const video = document.getElementById('scan-video') as HTMLVideoElement | null;
  if (!video) return;
  // A camera left open by an earlier scan would block this one on some phones.
  scanSession?.stop();
  scanSession = null;
  const run = ++scanRun;
  try {
    const session = await startScan(
      video,
      (code) => {
        scanSession = null;
        scanning = false;
        void lookup(code);
      },
      (problem) => {
        if (run !== scanRun) return;
        scanProblem = problem;
        syncScanner();
      },
    );
    if (!scanning || run !== scanRun) {
      session.stop(); // user left the scanner while the camera was opening
      return;
    }
    scanSession = session;
    syncScanner(); // the screen may have been redrawn while the camera was opening
  } catch {
    if (run !== scanRun) return;
    stopScanner();
    notice = {
      kind: 'info',
      text: 'The camera didn’t open. Check that Greenlit is allowed to use the camera and no other app is using it, then tap Scan again — or type the barcode digits below.',
    };
    render();
  }
}

/**
 * Called after every redraw. A redraw replaces the video box, so the live picture is moved into
 * the new one and the help and light buttons are brought back to match the scan in progress.
 */
function syncScanner(): void {
  if (!scanning) return;
  const video = document.getElementById('scan-video') as HTMLVideoElement | null;
  if (video && scanSession) scanSession.attach(video);
  const help = document.getElementById('scan-help');
  const text = document.getElementById('scan-help-text');
  const retry = document.getElementById('scan-retry');
  if (help && text && retry) {
    help.hidden = !scanProblem;
    retry.hidden = scanProblem !== 'stalled';
    text.textContent =
      scanProblem === 'stalled' ? 'The camera stopped responding.'
      : scanProblem === 'slow' ? 'Not reading it? Move a little closer, tilt away from glare, or turn on the light.'
      : '';
  }
  const torch = document.getElementById('scan-torch');
  if (torch) torch.hidden = !scanSession?.hasTorch;
}

/**
 * The photo pickers live outside the app root, so they exist on every screen
 * and survive re-renders. One opens the camera, the other the photo library.
 */
function makePhotoInput(id: string, camera: boolean): HTMLInputElement {
  const input = document.createElement('input');
  input.type = 'file';
  input.id = id;
  input.accept = 'image/*';
  if (camera) input.setAttribute('capture', 'environment');
  input.hidden = true;
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    input.value = '';
    if (file) void handlePhoto(file);
  });
  document.body.appendChild(input);
  return input;
}
const cameraInput = makePhotoInput('photo-input', true);
const libraryInput = makePhotoInput('photo-library-input', false);

function requestPhoto(from: 'camera' | 'library' = 'camera', forBarcode: string | null = null) {
  photoFor = forBarcode;
  if (!loadGeminiKey() && !canReadOnDevice()) {
    // No key, and a browser can't read text itself: walk the user through getting one. No network call is made.
    go('key');
    return;
  }
  (from === 'camera' ? cameraInput : libraryInput).click();
}

async function handlePhoto(file: File) {
  const key = loadGeminiKey();
  if (!key && !canReadOnDevice()) return requestPhoto();
  notice = null;
  busy = key ? 'Reading the label photo…' : 'Reading the label on this phone…';
  if (view !== 'scan' && view !== 'result' && view !== 'key') view = 'scan';
  render();
  try {
    // With a key, Gemini reads the photo exactly as before. Without one, the phone reads it itself.
    const product = key ? await readLabelPhoto(file, key) : await readLabelOnDevice(file);
    busy = null;
    if (photoFor) {
      // Remember this label under the barcode, so the next scan of it answers instantly.
      product.barcode = photoFor;
      if (current?.barcode === photoFor) {
        if (product.name === 'Label photo') product.name = current.name;
        product.brand ??= current.brand;
        product.imageUrl ??= current.imageUrl;
      }
      photoFor = null;
      saveLabel(product);
    }
    openResult(product, true);
  } catch (e) {
    busy = null;
    notice = {
      kind: 'error',
      text: e instanceof PhotoError ? e.message : 'Something went wrong reading that photo. Please try again.',
    };
    render();
  }
}

async function askAi() {
  const product = current;
  if (!product?.ingredientsText) return;
  const key = loadGeminiKey();
  if (!key) {
    go('key');
    return;
  }
  ai = { product, status: 'busy' };
  render();
  try {
    const data = await explainIngredients(product, key);
    if (ai?.product === product) ai = { product, status: 'done', data };
  } catch (e) {
    if (ai?.product === product) {
      ai = { product, status: 'error', error: e instanceof PhotoError ? e.message : 'Something went wrong asking the AI. Please try again.' };
    }
  }
  if (view === 'result' && current === product) render();
}

/** Saves whatever the profile form holds. Returns false, and says why on the form, when it can't. */
function saveProfileFromForm(form: HTMLFormElement): boolean {
  const data = new FormData(form);
  const next: Profile = {
    allergies: data.getAll('allergies').map(String),
    rules: data.getAll('rules').map(String),
    watch: data.getAll('watch').map(String),
    goal: String(data.get('goal') ?? 'none') as Profile['goal'],
    skin: data.getAll('skin').map(String),
    avoidCustom: [...new Set(String(data.get('avoidCustom') ?? '').toLowerCase().split(/[,;\n]/).map((t) => t.trim()).filter((t) => t.length >= 2 && t.length <= 40))].slice(0, 20),
  };
  const member = onboarding ? undefined : editingMember();
  if (member) {
    const name = String(data.get('name') ?? '').trim().slice(0, 24);
    if (!name) {
      const error = document.getElementById('name-error');
      if (error) error.textContent = member.kind === 'person' ? 'Give this person a name, so you can tell results apart.' : 'Give your pet a name, so you can tell results apart.';
      const input = document.getElementById('member-name') as HTMLInputElement | null;
      input?.setAttribute('aria-invalid', 'true');
      input?.focus();
      input?.scrollIntoView({ block: 'center' });
      return false;
    }
    const isNew = member === draft;
    member.name = name;
    if (member.kind === 'person') {
      member.profile = next;
      const age = String(data.get('age') ?? 'adult');
      member.age = age === 'under1' || age === '1' || age === '2-3' || age === '4-8' || age === '9-18' ? age : undefined;
    }
    else member.kind = data.get('species') === 'cat' ? 'cat' : 'dog';
    if (isNew) family = [...family, member];
    saveFamily(family);
    editing = null;
    draft = null;
    showToast(isNew ? `${name} added` : `${name} saved`);
    return true;
  }
  profile = next;
  saveProfile(profile);
  editing = null;
  if (!onboarding) showToast('Your profile saved');
  return true;
}

/** Where the app goes after a successful save. */
function afterProfileSave(wasOnboarding: boolean) {
  if (wasOnboarding) {
    finishOnboarding();
    notice = { kind: 'saved', text: 'You’re set. Scan your first product — or tap a sample below.' };
    go('scan', true);
  } else if (returnTo === 'result' && current) {
    returnTo = null;
    animateScore = true;
    go('result'); // re-checked with the new profile
  } else {
    render(); // the list of everyone, now showing what was saved
    window.scrollTo(0, 0);
  }
}

function addMember(kind: Member['kind']) {
  if (family.length >= FAMILY_LIMIT) return;
  // Nothing is stored yet: the person or pet exists only once Save is pressed.
  draft = { id: `m${Date.now().toString(36)}`, name: '', kind, profile: { allergies: [], rules: [], watch: [], goal: 'none', skin: [] } };
  editing = 'new';
  notice = null;
  render();
  window.scrollTo(0, 0);
  (document.getElementById('member-name') as HTMLInputElement | null)?.focus();
}

/** "You" can't be removed, but everything set for you can be cleared in one go. */
async function clearMine() {
  const before = profile;
  const choice = await ask('Clear your profile?', 'Everything set for you is deleted from this phone: allergies, diet, health choices and your avoid list. Scans become a generic check for you. Family and pets are kept.', [
    { id: 'clear', label: 'Clear my profile', style: 'danger' },
    { id: 'cancel', label: 'Keep', style: 'ghost' },
  ]);
  if (choice !== 'clear') return;
  profile = { ...EMPTY_PROFILE, skin: [], avoidCustom: [] };
  saveProfile(profile);
  editing = null;
  draft = null;
  render();
  window.scrollTo(0, 0);
  showToast('Your profile was cleared', () => {
    profile = before;
    saveProfile(profile);
    if (!editorOpen()) render();
    showToast('Your profile is back');
  });
}

async function removeMember(id: string) {
  const at = family.findIndex((m) => m.id === id);
  const gone = family[at];
  if (!gone) return;
  const choice = await ask(`Remove ${gone.name}?`, `${gone.kind === 'person' ? 'Their profile' : 'This pet'} is deleted from this phone. Scans will no longer be checked for ${gone.name}.`, [
    { id: 'remove', label: `Remove ${gone.name}`, style: 'danger' },
    { id: 'cancel', label: 'Keep', style: 'ghost' },
  ]);
  if (choice !== 'remove') return;
  family = family.filter((m) => m.id !== id);
  saveFamily(family);
  paused.delete(id);
  if (peek === id) peek = null;
  editing = null;
  draft = null;
  render();
  window.scrollTo(0, 0);
  showToast(`${gone.name} removed`, () => {
    if (family.some((m) => m.id === gone.id) || family.length >= FAMILY_LIMIT) return;
    family = [...family.slice(0, at), gone, ...family.slice(at)];
    saveFamily(family);
    if (!editorOpen()) render(); // never redraw a form someone is typing in
    showToast(`${gone.name} is back`);
  });
}

const formState = (form: HTMLFormElement) => JSON.stringify([...new FormData(form).entries()]);
const profileForm = () => app.querySelector<HTMLFormElement>('form[data-form="profile"]');
/** Has the open profile been changed since it was opened? */
function isDirty(): boolean {
  const form = profileForm();
  return editorOpen() && !!form && formState(form) !== formSnapshot;
}

/** Leaves the editor, asking first when there are changes that would be lost. */
async function leaveEditor(then: () => void) {
  const form = profileForm();
  if (!form || !isDirty()) {
    editing = null;
    draft = null;
    then();
    return;
  }
  const member = editingMember();
  const who = member ? (String(new FormData(form).get('name') ?? '').trim() || (member.kind === 'person' ? 'this person' : 'this pet')) : 'your profile';
  const choice = await ask(`Save changes to ${who}?`, 'You changed this profile but haven’t saved it.', [
    { id: 'save', label: 'Save', style: 'primary' },
    { id: 'discard', label: 'Discard changes', style: 'ghost' },
    { id: 'cancel', label: 'Keep editing', style: 'ghost' },
  ]);
  if (choice === 'save') {
    if (saveProfileFromForm(form)) then();
  } else if (choice === 'discard') {
    editing = null;
    draft = null;
    then();
  }
}

/** Switches a person or pet off, or back on, for this shop. */
function togglePause(id: string) {
  const m = family.find((x) => x.id === id);
  if (!m) return;
  if (paused.has(id)) paused.delete(id);
  else paused.add(id);
  redrawKeepingInput();
  showToast(paused.has(id) ? `${m.name} paused: scans are not checked for ${m.kind === 'person' ? 'them' : 'this pet'}` : `${m.name} is being checked again`);
}

/** Redraws the home screen without losing what is typed in the search box. */
function redrawKeepingInput() {
  const typed = (document.getElementById('barcode-input') as HTMLInputElement | null)?.value ?? '';
  render();
  const input = document.getElementById('barcode-input') as HTMLInputElement | null;
  if (input && typed) input.value = typed;
}

// ---------- My products: the re-check on opening the app ----------

/** Everyone a pinned product is checked for. Runs on this phone; nothing about the profile is sent anywhere. */
const watchChecker: Checker = (p) => {
  const kind = kindOf(p);
  if (kind === 'petfood') return [{ who: 'Your pets', verdict: petFoodVerdict(p) }];
  return [
    { who: 'You', verdict: verdictForPerson(p, profile) },
    ...people().map((m) => ({ who: m.name, verdict: verdictForPerson(p, m.profile, m.age ?? 'adult') })),
    ...(kind === 'food' || kind === 'supplement' ? pets().map((m) => ({ who: m.name, verdict: computePetVerdict(p, m.kind as Species) })) : []),
  ];
};

let rechecking = false;
/**
 * Re-checks pinned products for recalls and changed recipes. Slow on purpose: a few products per
 * start, one at a time with a pause, each at most twice a day. The databases are free and shared.
 */
async function recheckMyProducts() {
  if (rechecking || navigator.onLine === false) return;
  const list = loadPinned();
  if (!list.length) return;
  rechecking = true;
  const alerts = loadAlerts();
  const written = new Set(alerts.map((a) => a.id));
  try {
    const raised = await recheckPinned(list, alerts, {
      now: Date.now,
      fetchProduct: async (p) => {
        const kind = kindOf(p);
        const result = kind === 'beauty' || kind === 'petfood' ? await lookupIn(p.barcode!, kind) : await lookupBarcode(p.barcode!);
        return result.status === 'found' ? result.product : null;
      },
      fetchRecall: recallFor,
      check: watchChecker,
      wait: (ms) => new Promise((r) => setTimeout(r, ms)),
      save: (checked, all) => {
        // The user may have pinned, unpinned or dismissed something while this ran: only update what is still there.
        const updated = new Map(checked.map((i) => [pinKey(i.product), i]));
        savePinned(loadPinned().map((i) => updated.get(pinKey(i.product)) ?? i));
        const stillPinned = new Set(loadPinned().map((i) => pinKey(i.product)));
        const fresh = all.filter((a) => !written.has(a.id) && stillPinned.has(a.key));
        if (fresh.length) {
          fresh.forEach((a) => written.add(a.id));
          saveAlerts([...fresh, ...loadAlerts().filter((a) => !fresh.some((f) => f.key === a.key && f.kind === a.kind))]);
        }
      },
    });
    // Show a new alert straight away, unless that would disturb the camera or something being typed.
    const typing = (document.getElementById('barcode-input') as HTMLInputElement | null)?.value;
    if (raised.length && view === 'scan' && !scanning && !busy && !typing) render();
  } finally {
    rechecking = false;
  }
}

// ---------- messages that sit above the screen ----------

const toastEl = document.createElement('div');
toastEl.className = 'toast';
toastEl.setAttribute('role', 'status');
toastEl.setAttribute('aria-live', 'polite');
toastEl.hidden = true;
document.body.append(toastEl);
let toastTimer = 0;
let toastUndo: (() => void) | null = null;

function hideToast() {
  window.clearTimeout(toastTimer);
  toastUndo = null;
  toastEl.hidden = true;
}

/** A short confirmation that stays put whatever screen is drawn underneath. */
function showToast(text: string, undo?: () => void) {
  window.clearTimeout(toastTimer);
  toastUndo = undo ?? null;
  toastEl.innerHTML = `<span class="toast__icon">${icon('check')}</span><span class="toast__text">${esc(text)}</span>${undo ? '<button class="toast__undo" type="button">Undo</button>' : ''}`;
  toastEl.hidden = false;
  toastEl.classList.remove('is-in');
  void toastEl.offsetWidth; // restart the entrance animation
  toastEl.classList.add('is-in');
  toastTimer = window.setTimeout(hideToast, undo ? 8000 : 3500);
}

toastEl.addEventListener('click', (ev) => {
  if (!(ev.target as HTMLElement).closest('.toast__undo')) return;
  const undo = toastUndo;
  hideToast();
  undo?.();
});

type Choice = { id: string; label: string; style: 'primary' | 'danger' | 'ghost' };
/** Asks a question that needs an answer before anything is changed. Resolves to the chosen id, or 'cancel'. */
function ask(title: string, text: string, choices: Choice[]): Promise<string> {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.className = 'sheet';
    dialog.innerHTML = `<div class="sheet__body">
      <h2>${esc(title)}</h2>
      <p>${esc(text)}</p>
      <div class="sheet__btns">${choices.map((c) => `<button type="button" class="btn btn--${c.style} btn--big" data-id="${esc(c.id)}">${esc(c.label)}</button>`).join('')}</div>
    </div>`;
    document.body.append(dialog);
    const done = (id: string) => {
      if (dialog.open) dialog.close();
      dialog.remove();
      resolve(id);
    };
    dialog.addEventListener('click', (ev) => {
      const button = (ev.target as HTMLElement).closest<HTMLElement>('button[data-id]');
      if (button) done(button.dataset.id ?? 'cancel');
      else if (ev.target === dialog) done('cancel'); // a tap outside the box
    });
    dialog.addEventListener('cancel', (ev) => {
      ev.preventDefault();
      done('cancel');
    });
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  });
}

// ---------- views ----------

function noticeHtml(): string {
  if (busy) return `<div class="notice notice--busy" role="status"><span class="spinner"></span>${esc(busy)}</div>`;
  if (!notice) return '';
  if (notice.kind === 'not-found') {
    return `<div class="notice notice--warn" role="alert">
      <strong>${esc(notice.text)}</strong>
      <p>Another pack size of the same product may be listed under a different barcode: search for it by name. Or photograph the ingredients label and get the same answers.${photoFor ? ' It will be remembered for next time.' : ''}</p>
      <div class="row">
        <button class="btn btn--small" data-action="search-name">Search by name</button>
        <button class="btn btn--small" data-action="photo" ${photoFor ? `data-for="${esc(photoFor)}"` : ''}>Photograph the label</button>
        ${photoFor ? link('https://world.openfoodfacts.org/cgi/product.pl', 'Add it to Open Food Facts').replace('<a ', '<a class="link" ') : ''}
      </div>
    </div>`;
  }
  const cls = notice.kind === 'error' ? 'notice--error' : notice.kind === 'saved' ? 'notice--ok' : notice.kind === 'warn' ? 'notice--warn' : 'notice--info';
  return `<div class="notice ${cls}" role="${notice.kind === 'error' ? 'alert' : 'status'}">${esc(notice.text)}</div>`;
}

function welcomeView(): string {
  return `
    <div class="welcome">
      <div class="welcome__mark">${icon('check')}</div>
      <h1>What’s in it, for <em>you</em>?</h1>
      <ul class="welcome__points">
        <li><span>${icon('profile')}</span><div><strong>Tell us what to watch for</strong><small>Allergies, halal, vegan, sugar, alcohol and caffeine, goals. Add family and pets too.</small></div></li>
        <li><span>${icon('scan')}</span><div><strong>Scan any barcode</strong><small>Food, cosmetics and pet food. Or search by name.</small></div></li>
        <li><span>${icon('shield')}</span><div><strong>See it in plain words</strong><small>What’s inside, checked against your needs, with the source for every flag.</small></div></li>
      </ul>
      <button class="btn btn--primary btn--big" data-action="onboard-skip">Start scanning</button>
      <button class="btn btn--secondary btn--big" data-action="onboard-start">Set up my profile first · 30 seconds</button>
      <p class="hint"><strong>Free, for good.</strong> No account, no sign-up, no subscription, no trial, no ads. Your profile never leaves this phone. <a href="./privacy.html">Privacy &amp; terms</a></p>
    </div>`;
}

function histRow(e: HistoryEntry, index: number, action = 'history-open', when = timeAgo(e.time)): string {
  const kind = kindOf(e.product);
  // While two products are being picked for a comparison, a row is a tick box instead of a link.
  const pick = view === 'history' && picking !== null;
  const picked = pick && picking!.includes(compareKey(e.product));
  const attrs = pick
    ? `class="hist ${picked ? 'is-picked' : ''}" data-action="pick-toggle" data-key="${esc(compareKey(e.product))}" aria-pressed="${picked}"`
    : `class="hist" data-action="${action}" data-index="${index}"`;
  if (kind === 'medicine') {
    // No verdict dot and no score for a medicine, and medicines are never compared.
    return `<button ${attrs} ${pick ? 'disabled' : ''}>
      <span class="thumb"><b>${esc(e.product.name.charAt(0).toUpperCase())}</b></span>
      <span class="hist__main">
        <span class="hist__name">${esc(e.product.name)}</span>
        <span class="hist__time">Medicine · label text only · ${pick ? 'not compared' : esc(when)}</span>
      </span>
      <span class="hist__score">—</span>
    </button>`;
  }
  const verdict = mainVerdict(e.product);
  const score = kind === 'food' ? computeScore(e.product, profile) : null;
  const source =
    (kind !== 'food' ? ` · ${KIND_LABEL[kind].toLowerCase()}` : '') +
    (e.product.source === 'photo' ? ' · label photo' : e.product.source === 'demo' ? ' · demo' : '');
  return `<button ${attrs}>
    <span class="thumb">
      ${e.product.imageUrl
        ? `<img src="${esc(e.product.imageUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer" />`
        : `<b>${esc(e.product.name.charAt(0).toUpperCase())}</b>`}
      <span class="dot dot--${verdict.level}" title="${verdictTitle(verdict.level, kind, allergyNeeds(profile).length > 0)}"></span>
    </span>
    <span class="hist__main">
      <span class="hist__name">${esc(e.product.name)}</span>
      <span class="hist__time">${VERDICT_SHORT[verdict.level]} · ${esc(when)}${source}</span>
    </span>
    <span class="hist__score ${score ? `band--${bandFor(score.value).key}` : ''}">${score ? score.value : '—'}</span>
  </button>`;
}

function timeAgo(t: number): string {
  const mins = Math.round((Date.now() - t) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days} day${days > 1 ? 's' : ''} ago`;
  return new Date(t).toLocaleDateString([], { dateStyle: 'medium' });
}

function installCard(): string {
  if (isStandalone() || loadFlags().installDismissed || loadStats().scans < 1) return '';
  if (!installEvent && !isIos()) return '';
  return `<section class="card install">
    <div>
      <strong>Keep Greenlit one tap away</strong>
      <p class="hint">${installEvent
        ? 'Add it to your home screen. Opens like an app, works offline.'
        : 'Tap the Share button, then “Add to Home Screen”. Opens like an app.'}</p>
    </div>
    <div class="row">
      ${installEvent ? '<button class="btn btn--small btn--primary" data-action="install">Add to home screen</button>' : ''}
      <button class="btn btn--small btn--ghost" data-action="install-dismiss">Not now</button>
    </div>
  </section>`;
}

/** A nudge, after the first scan, towards the free extras a Google key unlocks. */
function aiTipCard(): string {
  if (loadGeminiKey() || loadFlags().aiTipDismissed || loadStats().scans < 1) return '';
  return `<section class="card ai-tip">
    <div>
      <strong>Get more from Greenlit — still free</strong>
      <p class="hint">${canReadOnDevice()
        ? 'This phone already reads labels that have no barcode. Add your own free Google key and label photos also get a score and a product name, plus plain-English explanations of ingredients.'
        : 'Add your own free Google key to scan labels that have no barcode and get plain-English explanations of ingredients.'}</p>
    </div>
    <div class="row">
      <button class="btn btn--small btn--primary" data-action="nav" data-view="key">Set it up · 1 minute</button>
      <button class="btn btn--small btn--ghost" data-action="ai-tip-dismiss">Not now</button>
    </div>
  </section>`;
}

function samplesHtml(): string {
  return `
    <p class="samples__label">Real products</p>
    <div class="tiles">
      ${SAMPLE_BARCODES.map((s, i) => `<button class="tile tile--${i % 5}" data-action="sample" data-barcode="${esc(s.barcode)}" data-kind="${s.kind}"><span class="tile__emoji" aria-hidden="true">${s.emoji}</span>${esc(s.label)}</button>`).join('')}
    </div>
    <p class="samples__label">Works offline <span class="tag">demo data</span></p>
    <div class="tiles">
      ${DEMO_PRODUCTS.map((d, i) => `<button class="tile tile--${(i + 2) % 5}" data-action="demo" data-index="${i}"><span class="tile__emoji" aria-hidden="true">${DEMO_EMOJI[i]}</span>${esc(d.name)}</button>`).join('')}
    </div>`;
}

/** Results of a search by name. Tapping one runs the normal check on it. */
function searchHtml(): string {
  if (!search || !search.hits.length) return '';
  return `<section class="recent search">
    <div class="section-head"><h2>Results for “${esc(search.query)}”</h2><button class="link" data-action="search-clear">Clear</button></div>
    <div class="hist-list">${search.hits.map((h) => `<button class="hist" data-action="search-open" data-barcode="${esc(h.barcode)}" data-kind="${h.kind}" ${busy ? 'disabled' : ''}>
      <span class="thumb">${h.imageUrl ? `<img src="${esc(h.imageUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer" />` : `<b>${esc(h.name.charAt(0).toUpperCase())}</b>`}</span>
      <span class="hist__main">
        <span class="hist__name">${esc(h.name)}</span>
        <span class="hist__time">${h.brand ? `${esc(h.brand)} · ` : ''}${KIND_LABEL[h.kind]}</span>
      </span>
    </button>`).join('')}</div>
  </section>`;
}

/** Whose details are showing on the home screen. With nobody else to choose from, the user's own are simply shown. */
function openPeek(): string | null {
  if (peek === 'none') return null;
  if (peek === 'me' || family.some((m) => m.id === peek)) return peek;
  return null; // closed until a pill is tapped, so the Scan button stays near the top
}

/** Recall and recipe alerts for "My products". The only things that put a message at the top of the home screen. */
function alertsHtml(): string {
  const alerts: Alert[] = loadAlerts();
  if (!alerts.length) return '';
  return `<section class="alerts" aria-label="Alerts for My products">${alerts.map((a) => `
    <div class="alert alert--${a.kind}" role="alert">
      <strong>${icon('warning')}<span>${a.kind === 'recall' ? 'Recall notice' : 'Recipe changed'}: ${esc(a.name)}</span></strong>
      <p>${esc(a.text)}</p>
      <p class="alert__when">One of My products · found ${esc(timeAgo(a.time))}</p>
      <div class="row">
        <button class="btn btn--small" data-action="alert-open" data-id="${esc(a.id)}">View product</button>
        <button class="btn btn--small btn--ghost" data-action="alert-dismiss" data-id="${esc(a.id)}">Dismiss</button>
      </div>
    </div>`).join('')}</section>`;
}

/** Who every scan is checked for, by name. Tapping a name shows what is set for them. */
/** Shown while the second product of a comparison is still to be picked. */
function compareBar(): string {
  if (!compareFirst) return '';
  return `<div class="cmpbar" role="status">
    <p>Comparing with <strong>${esc(compareFirst.name)}</strong>. Scan the second product, search for it by name, photograph its label, or pick it from your history.</p>
    <button class="btn btn--small" data-action="compare-cancel">Cancel</button>
  </div>`;
}

function scanningForHtml(): string {
  if (!family.length && !fullParts(profile).length) {
    return `<p class="active-profile">No profile yet, so results aren’t personal. <button class="link" data-action="member-edit" data-id="me">Set yours up</button></p>`;
  }
  // On your own, the pill itself says what is set for you: no tap needed to check.
  const mine = fullParts(profile);
  const myNote = family.length || !mine.length ? '' : `${mine[0]}${mine.length > 1 ? ` +${mine.length - 1}` : ''}`;
  const everyone = [{ id: 'me', name: 'You', note: myNote }, ...family.map((m) => ({ id: m.id, name: m.name, note: m.kind === 'person' ? ageNote(m).replace('Age ', '') : m.kind }))];
  const open = openPeek();
  const pills = everyone.map((e) => {
    const off = paused.has(e.id);
    return `<button type="button" class="pill ${off ? 'is-paused' : ''} ${open === e.id ? 'is-open' : ''}" data-action="peek" data-id="${esc(e.id)}" aria-expanded="${open === e.id}">${esc(e.name)}${e.note ? `<small>${esc(e.note)}</small>` : ''}${off ? '<small>paused</small>' : ''}</button>`;
  }).join('');
  let panel = '';
  if (open) {
    const m = family.find((x) => x.id === open);
    const summary = m ? memberSummary(m) : fullParts(profile).join(' · ');
    const off = !!m && paused.has(m.id);
    panel = `<div class="peek">
      <p><strong>${esc(m ? m.name : 'You')}</strong>${off ? ' · paused, not checked' : ''}</p>
      <p class="peek__what">${summary ? esc(summary) : 'Nothing set yet, so nothing is flagged.'}</p>
      <div class="row">
        <button type="button" class="btn btn--small" data-action="member-edit" data-id="${esc(open)}">${summary ? 'Edit' : 'Set up'}</button>
        ${m ? `<button type="button" class="btn btn--small btn--ghost" data-action="member-pause" data-id="${esc(m.id)}">${off ? 'Resume' : 'Pause for this shop'}</button>` : ''}
      </div>
    </div>`;
  }
  return `<section class="scanfor">
    <div class="pills"><span class="pills__label">Scanning for</span>${pills}</div>
    ${panel}
  </section>`;
}

function scanView(): string {
  const history = loadHistory();
  const stats = loadStats();

  const scanner = scanning
    ? `<div class="scanner">
        <video id="scan-video" playsinline muted autoplay></video>
        <div class="scanner__frame"></div>
        <p class="scanner__hint">Hold the barcode inside the box</p>
        <div class="scanner__help" id="scan-help" hidden>
          <p id="scan-help-text"></p>
          <button class="btn scanner__btn" data-action="scan-type">Type the number instead</button>
          <button class="btn scanner__btn" data-action="scan-retry" id="scan-retry" hidden>Restart camera</button>
        </div>
        <div class="scanner__bar">
          <button class="btn scanner__btn" data-action="scan-torch" id="scan-torch" aria-pressed="false" hidden>Light</button>
          <button class="btn scanner__btn" data-action="scan-stop">Cancel</button>
        </div>
      </div>`
    : `<button class="btn btn--primary btn--scan" data-action="scan-start" ${busy ? 'disabled' : ''}>
        <span class="hero__art" aria-hidden="true"><i></i><i></i><i></i><b></b></span>
        <span class="hero__title">Scan a<br />product</span>
        <small>Food, cosmetics, supplements, pet food or US medicines</small>
        <span class="hero__cta">${icon('scan')}Tap to scan</span>
      </button>`;

  const profileLine = scanningForHtml();

  const statsCard = stats.scans
    ? `<section class="stats">
        <div class="stat"><span class="stat__num">${stats.scans}</span><span class="stat__label">product${stats.scans === 1 ? '' : 's'} checked</span></div>
        <div class="stat stat--caught"><span class="stat__num">${stats.caught}</span><span class="stat__label">problem${stats.caught === 1 ? '' : 's'} caught for you</span></div>
      </section>`
    : '';

  const recent = history.length
    ? `<section class="recent">
        <div class="section-head"><h2>Recent</h2><button class="link" data-action="nav" data-view="history">See all</button></div>
        <div class="hist-list">${history.slice(0, 3).map((e, i) => histRow(e, i)).join('')}</div>
      </section>`
    : '';

  const samples = history.length
    ? `<details class="samples"><summary>Try a sample product</summary>${samplesHtml()}</details>`
    : `<section class="samples samples--open"><h2>Nothing to scan right now? Try one</h2>${samplesHtml()}</section>`;

  return `
    ${compareBar()}
    ${alertsHtml()}
    <h1 class="title">What’s in it, <em>for you?</em></h1>
    ${profileLine}
    ${scanner}
    ${noticeHtml()}
    <form class="manual" data-form="barcode" novalidate>
      <div class="row">
        <input id="barcode-input" name="barcode" type="search" enterkeyhint="search" autocomplete="off" autocapitalize="off" maxlength="80" aria-label="Type a barcode or a product name" placeholder="Barcode or product name" />
        <button class="btn" type="submit" ${busy ? 'disabled' : ''}>Look up</button>
      </div>
    </form>
    ${searchHtml()}
    <button class="btn btn--secondary" data-action="photo" ${busy ? 'disabled' : ''}>${icon('camera')}No barcode? Photograph the label</button>
    <button class="link photo-alt" data-action="photo-library" ${busy ? 'disabled' : ''}>or choose a photo you already took</button>
    ${recent}
    ${statsCard}
    ${aiTipCard()}
    ${installCard()}
    ${samples}`;
}

/** Turns "−25 — high sugar…" into a row with a coloured points chip. */
function reasonRow(reason: string): string {
  const m = /^(Base \d+|[+−]\d+) — (.*)$/s.exec(reason);
  if (!m) return `<li>${esc(reason)}</li>`;
  const base = m[1].startsWith('Base');
  const kind = base ? 'base' : m[1].startsWith('+') ? 'up' : 'down';
  const text = base ? `Starting point — ${m[2]}` : m[2].charAt(0).toUpperCase() + m[2].slice(1);
  return `<li class="adj adj--${kind}"><span class="adj__pts">${esc(m[1].replace('Base ', ''))}</span><span>${esc(text)}</span></li>`;
}

/** Chunky progress bar under the score. Its width is set from script (see fillMeter). */
function scaleSvg(value: number): string {
  return `<div class="meter band--${bandFor(value).key}" aria-hidden="true"><div id="score-meter" class="meter__fill" data-value="${value}"></div></div>`;
}

/** Fills the score bar, and when a result has just opened, counts the number up with it. */
function fillMeter(animate: boolean) {
  const num = document.getElementById('score-num');
  const meter = document.getElementById('score-meter');
  if (!num || !meter) return;
  const target = Number(num.dataset.value);
  const width = `${Math.max(target, 3)}%`;
  if (!animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    meter.style.transition = 'none';
    meter.style.width = width;
    return;
  }
  const start = performance.now();
  const duration = 900;
  const frame = (now: number) => {
    if (!num.isConnected) return;
    const t = Math.min(1, (now - start) / duration);
    num.textContent = String(Math.round(target * (1 - Math.pow(1 - t, 3))));
    if (t < 1) requestAnimationFrame(frame);
  };
  num.textContent = '0';
  requestAnimationFrame((now) => {
    meter.style.width = width; // CSS transition animates the fill
    frame(now);
  });
}

/** The "why" behind the result: summary, what stands out, how processed it is, ingredients to know about. */
function whyHtml(why: Explanation, p: ProductData): string {
  const insights = why.insights.length
    ? `<ul class="insights">${why.insights.map((i) => `<li class="insight insight--${i.tone}"><span class="insight__dot" aria-hidden="true"></span><div><strong>${esc(i.title)}</strong>${i.detail ? `<small>${esc(i.detail)}</small>` : ''}</div></li>`).join('')}</ul>`
    : '';
  const proc = why.processing;
  const processing = proc
    ? foldCard('processing', 'How processed is it?', `${esc(proc.title)} · ${proc.group} of 4${proc.estimated ? ' · estimate' : ''}`, `
        <div class="nova" role="img" aria-label="Processing level ${proc.group} of 4">${[1, 2, 3, 4].map((g) => `<span class="nova__step nova__step--${g} ${g === proc.group ? 'is-on' : ''}">${g}</span>`).join('')}</div>
        <div class="nova__title">${esc(proc.title)}${proc.estimated ? ' <span class="tag">estimate</span>' : ''}</div>
        <p>${rich(proc.text)}</p>
        ${proc.source ? `<p class="source">Source: ${rich(proc.source)}</p>` : ''}`)
    : '';
  const notable = why.ingredients.length
    ? `<section class="card">
        <h2>Ingredients to know about</h2>
        <ul class="notable">${why.ingredients.map((f) => `<li><strong>${esc(f.name)}</strong><p>${rich(f.note)}</p>${f.source ? `<p class="source">Source: ${rich(f.source)}</p>` : ''}</li>`).join('')}</ul>
        <p class="hint">These notes report what official bodies have decided. They are information, not a diagnosis or medical advice.</p>
      </section>`
    : '';
  const full = p.ingredientsText
    ? `<div class="fulling"><h3 class="ing__title">Ingredients</h3>${ingredientsBody(p)}</div>`
    : '';
  const mine = ai?.product === p ? ai : null;
  const hasKey = !!loadGeminiKey();
  const aiBlock = !p.ingredientsText
    ? ''
    : mine?.status === 'busy'
      ? `<div class="notice notice--busy" role="status"><span class="spinner"></span>Asking Google’s AI about these ingredients…</div>`
      : mine?.status === 'done' && mine.data
        ? `<div class="ai">
            <span class="tag tag--photo">AI explanation</span>
            <p>${esc(mine.data.overview)}</p>
            ${mine.data.ingredients.length ? `<ul class="notable">${mine.data.ingredients.map((i) => `<li><strong>${esc(i.name)}</strong><p>${esc(i.what)}</p>${i.note ? `<p class="ai__note">${esc(i.note)}</p>` : ''}</li>`).join('')}</ul>` : ''}
            <p class="hint">Written by AI from the ingredient list, so it can be wrong. It is not medical advice, and your safety verdict above never uses AI.</p>
          </div>`
        : `<div class="ai-ask">
            ${mine?.status === 'error' ? `<div class="notice notice--error" role="alert">${esc(mine.error)}</div>` : ''}
            <button class="btn" data-action="ai-explain">${icon('question')}${mine?.status === 'error' ? 'Try again' : 'Explain these ingredients with AI'}</button>
            <p class="hint">${hasKey
              ? 'Uses your own Google key. Only this product’s ingredients are sent — never your profile.'
              : 'A free extra. Add your own free Google key (1 minute) to turn it on.'}</p>
          </div>`;
  return `
    <section class="card why">
      <h2>Why</h2>
      <p class="why__headline">${esc(why.headline)}</p>
      <p class="why__summary">${esc(why.summary)}</p>
      ${insights}
      ${aiBlock}
      ${full}
    </section>
    ${processing}
    ${notable}`;
}

function numberCell(label: string, value: number | undefined, unit = 'g', portion: Portion | null = null): string {
  // Per serving when the pack names one, with the per-100g figure kept underneath for comparing.
  const main = value === undefined ? '—' : `${esc(fmt(portion ? (unit === ' kcal' ? kcalInPortion(value, portion) : inPortion(value, portion)) : value))}${unit}`;
  const per100 = portion && value !== undefined ? `<span class="num__base">${esc(fmt(value))}${unit} /100g</span>` : '';
  return `<div class="num"><span class="num__value">${main}</span><span class="num__label">${label}</span>${per100}</div>`;
}

/** Says plainly who was left out of this check, so a paused person is never mistaken for a clean result. */
function pausedNote(list: Member[]): string {
  const off = list.filter((m) => paused.has(m.id));
  if (!off.length) return '';
  return `<p class="active-profile paused-note">Paused, not checked: <strong>${esc(off.map((m) => m.name).join(', '))}</strong>. <button class="link" data-action="resume-all">Resume</button></p>`;
}

/** The check for one family member, and the few words that sum it up. */
function memberCheck(p: ProductData, m: Member): { v: Verdict; status: string } {
  const kind = kindOf(p);
  const v = verdictForPerson(p, m.profile, m.age ?? 'adult');
  const clean = v.level === 'safe' && kind !== 'beauty' && allergyNeeds(m.profile).length > 0;
  // "Not safe" is the wrong word for a biscuit: when age is the only reason, say that.
  const ageOnly = v.level === 'not-safe' && kind === 'food' && childConcerns(p, m.age ?? 'adult').notForAge.length > 0 && computeVerdict(p, m.profile).level !== 'not-safe';
  return { v, status: ageOnly ? 'Not for this age' : clean ? 'No allergens found' : VERDICT_SHORT[v.level] };
}

/** The check of a human food or supplement for one pet. */
function petCheck(p: ProductData, m: Member): { v: Verdict; status: string } {
  const v = computePetVerdict(p, m.kind as Species);
  return { v, status: v.level === 'not-safe' ? 'Not suitable' : p.ingredientsText ? 'No toxins found' : 'Check label' };
}

/** One line per family member and pet: the same product, checked for each of them. */
function familyHtml(p: ProductData): string {
  const kind = kindOf(p);
  if (kind === 'petfood') {
    return pets().length ? pausedNote(pets()) : `<p class="active-profile">Checked for dogs and cats in general. <button class="link" data-action="nav" data-view="profile">Add your pet</button></p>`;
  }
  const withPets = kind === 'food' || kind === 'supplement';
  const rows: string[] = [];
  for (const m of activePeople()) {
    const { v, status } = memberCheck(p, m);
    const young = isUnder4(m.age ?? 'adult') && kind === 'food' && v.level === 'safe' && !isInfantFormula(p);
    // For the youngest, a clean result still can't see texture: say so rather than show a bare green dot.
    rows.push(famRow(m.name, v.level, status, young ? `${v.reasons[0]} Not checked for choking risk: whole nuts and hard pieces are not for under-fives (NHS).` : v.reasons[0]));
  }
  if (withPets) {
    for (const m of activePets()) {
      const { v, status } = petCheck(p, m);
      rows.push(famRow(`${m.name} (${m.kind})`, v.level, status, v.reasons[0]));
    }
  }
  const note = pausedNote(withPets ? family : people());
  if (!rows.length) {
    return family.length ? note : `<p class="active-profile fam-hint">Shopping for others too? <button class="link" data-action="nav" data-view="profile">Add family or pets</button></p>`;
  }
  return `<section class="card fam">
    <h2>${activePets().length && withPets ? 'Family &amp; pets' : 'Family'}</h2>
    <ul class="fam__list">${rows.join('')}</ul>
  </section>
  ${note}`;
}

function famRow(name: string, level: Verdict['level'], status: string, reason: string): string {
  return `<li class="fam__row fam__row--${level}">
    <span class="dot dot--${level}" aria-hidden="true"></span>
    <div><strong>${esc(name)} · ${esc(status)}</strong><small>${rich(reason)}</small></div>
  </li>`;
}

/** Finished cut-outs by photo address; null means "tried, keep the framed photo". */
const cutDone = new Map<string, Cutout | null>();

/** The product photo on the result: cut out from its backdrop when that is cleanly possible, neatly framed otherwise. */
function heroImage(p: ProductData): string {
  const src = p.imageFullUrl ?? p.imageUrl;
  if (!src) return '';
  const cut = src.startsWith('https://') ? cutDone.get(src) : undefined;
  if (cut) return `<img class="verdict__img verdict__img--cut" src="${esc(cut.url)}" alt="" />`;
  const remote = src.startsWith('https://');
  return `<img class="verdict__img" src="${esc(src)}" alt="" referrerpolicy="no-referrer" ${remote ? `crossorigin="anonymous" data-cut="${esc(src)}"` : ''} />`;
}

/** After a render: ask the FDA once whether this exact barcode is under recall (US food and supplements). */
function checkRecall(): void {
  const p = view === 'result' ? current : null;
  if (!p?.barcode || recallDone.has(p.barcode)) return;
  const kind = kindOf(p);
  if ((kind !== 'food' && kind !== 'supplement') || p.source === 'demo') return;
  const code = p.barcode;
  recallDone.set(code, null);
  void recallFor(code).then((r) => {
    if (!r) return;
    recallDone.set(code, r);
    if (view === 'result' && current?.barcode === code) render();
  });
}

/** After a render: try to cut out any product photo that hasn't been tried yet, and swap it in place. */
function enhanceImages(): void {
  app.querySelectorAll<HTMLImageElement>('img[data-cut]').forEach((img) => {
    const src = img.dataset.cut ?? '';
    if (!src || cutDone.has(src)) return;
    void cutoutFor(src).then((cut) => {
      cutDone.set(src, cut);
      if (!cut || !img.isConnected) return;
      img.removeAttribute('data-cut');
      img.removeAttribute('crossorigin');
      img.classList.add('verdict__img--cut');
      img.src = cut.url;
    });
  });
}

/** Does this one ingredient trip a check for the people or pets being shopped for? */
function chipTone(p: ProductData, name: string): '' | 'warn' | 'danger' {
  const one: ProductData = { name: '', allergens: [], traces: [], labels: [], ingredientsText: name, kind: p.kind, source: p.source };
  const kind = kindOf(p);
  if (kind === 'petfood') {
    const species: Species[] = activePets().length ? [...new Set(activePets().map((m) => m.kind as Species))] : ['dog', 'cat'];
    return species.some((sp) => computePetVerdict(one, sp).level === 'not-safe') ? 'danger' : '';
  }
  if (kind === 'beauty' && beautyFlags(one).some((f) => f.severity === 'danger')) return 'danger';
  const levels = [profile, ...activePeople().map((m) => m.profile)].map((who) => verdictForPerson(one, who).level);
  if (levels.includes('not-safe')) return 'danger';
  if (kind === 'food' && activePets().some((m) => computePetVerdict({ ...one, kind: 'food' }, m.kind as Species).level === 'not-safe')) return 'danger';
  return levels.includes('caution') ? 'warn' : '';
}

/**
 * Vitamins and minerals under their everyday names, grouped, with the name printed on the pack
 * kept small beside each: "Vitamin B6 (pyridoxine hydrochloride)".
 */
function nutrientGroups(names: string[], langAttr: string): string {
  const groups: Record<'vitamin' | 'mineral' | 'other', string[]> = { vitamin: [], mineral: [], other: [] };
  for (const name of names) {
    const n = plainNutrient(name);
    if (!n) continue;
    const same = n.plain.toLowerCase().startsWith(name.toLowerCase());
    groups[n.group].push(`<li class="ing__chip ing__chip--nutrient">${esc(n.plain)}${same ? '' : `<small> (${esc(name.toLowerCase())})</small>`}</li>`);
  }
  const block = (title: string, chips: string[]) => (chips.length ? `<p class="ing__label">${title}</p><ul class="ing ing--nutrients"${langAttr}>${chips.join('')}</ul>` : '');
  return block('Vitamins', groups.vitamin) + block('Minerals', groups.mineral) + block('Other nutrients', groups.other);
}

/** One ingredient as a chip: the name stands out, bracketed detail sits quietly after it. */
function chipHtml(raw: string, tone: string, minor = false): string {
  // A bare code means nothing to most people: "E290" is carbon dioxide.
  const name = /^(e|ins)\s?-?\d{3,4}[a-z]{0,3}$/i.test(raw.trim()) ? eNumberName(raw.trim().replace(/^ins\s?/i, 'e')) ?? raw : raw;
  const cut = name.search(/\s[([]/);
  const main = cut > 0 ? name.slice(0, cut) : name;
  const rest = cut > 0 ? name.slice(cut) : '';
  return `<li class="ing__chip${tone && !minor ? ` ing__chip--${tone}` : ''}">${esc(main)}${rest ? `<small>${esc(rest)}</small>` : ''}</li>`;
}

const MAIN_COUNT = 5;

/**
 * Most people don't want forty chemical names. Show what the product is mostly made of and
 * anything flagged for them; the full list is one tap away.
 */
function chipsHtml(p: ProductData, list: { items: string[]; notes: string[]; additives: string[] }, langCode?: string): string {
  const langAttr = langCode ? ` lang="${esc(langCode)}"` : '';
  const all = list.items.map((name) => ({ name, tone: chipTone(p, name) }));
  const chip = (c: { name: string; tone: string }) => chipHtml(c.name, c.tone);
  // Fortified foods and formula list a long tail of vitamins and minerals: group them, don't drown the list in them.
  const microAll = all.filter((c) => !c.tone && isMicronutrient(c.name));
  const micro = microAll.length >= 5 ? microAll : [];
  const toned = micro.length ? all.filter((c) => !micro.includes(c)) : all;
  const short = toned.length <= MAIN_COUNT + 3;
  const main = short ? toned : toned.slice(0, MAIN_COUNT);
  const flagged = short ? [] : toned.slice(MAIN_COUNT).filter((c) => c.tone);
  const hidden = toned.length - main.length - flagged.length;
  const anyTone = toned.some((c) => c.tone);
  const minorList = (title: string, names: string[]) => `<p class="ing__label">${title}</p><ul class="ing ing--minor"${langAttr}>${names.map((i) => chipHtml(i, '', true)).join('')}</ul>`;
  return `
    <p class="ing__meta">${short ? `${toned.length} ingredient${toned.length === 1 ? '' : 's'} · most first` : 'Mostly made of'}</p>
    <ol class="ing ing--main"${langAttr}>${main.map(chip).join('')}</ol>
    ${flagged.length ? `<p class="ing__meta">Also contains</p><ul class="ing"${langAttr}>${flagged.map(chip).join('')}</ul>` : ''}
    ${anyTone ? `<p class="ing__legend"><i class="ing__dot ing__dot--danger"></i>flagged for you<i class="ing__dot ing__dot--warn"></i>worth knowing</p>` : ''}
    ${!short && !anyTone ? `<p class="ing__clear">Nothing in the rest of the list is flagged for you.</p>` : ''}
    ${micro.length ? `<p class="ing__clear">Plus ${micro.length} added vitamins, minerals and nutrients, listed by their everyday names below.</p>` : ''}
    ${list.notes.map((n) => `<p class="ing__note"${langAttr}>${esc(n)}</p>`).join('')}
    ${hidden > 0 || list.additives.length || micro.length
      ? `<details class="ing__all"><summary>See all ${all.length} ingredients</summary>
          <ol class="ing"${langAttr}>${toned.map(chip).join('')}</ol>
          ${micro.length ? nutrientGroups(micro.map((c) => c.name), langAttr) : ''}
          ${list.additives.length ? minorList('Added vitamins &amp; additives', list.additives) : ''}
        </details>`
      : ''}`;
}

/**
 * The ingredient list as chips, in the user's language when there is one; otherwise the original,
 * clearly labelled. The untouched database text is always one tap away.
 */
function ingredientsBody(p: ProductData): string {
  const raw = p.ingredientsShown ?? p.ingredientsText ?? '';
  const stored = p.ingredientItems?.length ? { items: p.ingredientItems, notes: p.ingredientNotes ?? [], additives: p.ingredientAdditives ?? [] } : null;
  const list = stored ?? parseIngredients(raw);
  if (!list.items.length) return `<p>${esc(raw)}</p>`;
  const foreign = !!p.ingredientsLang && p.ingredientsLang !== lang;
  if (!foreign) return chipsHtml(p, list);
  const from = langName(p.ingredientsLang);
  if (p.ingredientsTranslated) {
    // The database only has this list in another language: show its own English names for each ingredient.
    return `${chipsHtml(p, { ...parseIngredients(p.ingredientsTranslated), additives: [] })}
      <p class="hint">The database lists this product in ${esc(from)}; these are its English names for each ingredient.${p.ingredientsUntranslated ? ` ${p.ingredientsUntranslated} item${p.ingredientsUntranslated === 1 ? '' : 's'} had no English name and ${p.ingredientsUntranslated === 1 ? 'is' : 'are'} not shown.` : ''} Check the pack.</p>`;
  }
  return `<p class="hint">Shown in ${esc(from)}: the database has no ${esc(langName(lang))} version of this list.</p>
    ${chipsHtml(p, list, p.ingredientsLang)}`;
}

const trimNum = (n: number) => (n >= 100 ? String(Math.round(n)) : String(Math.round(n * 100) / 100));

/** One nutrient against its safe upper limit, as a bar. */
function doseRow(d: ReturnType<typeof dailyTotals>[number]): string {
  const pct = Math.round(d.share * 100);
  const tone = d.share > 1 ? 'over' : d.share > 0.75 ? 'near' : 'ok';
  return `<li class="dose dose--${tone}">
    <div class="dose__top"><strong>${esc(d.label)}</strong><span>${pct}% of the upper limit</span></div>
    <div class="dose__bar"><i style="width:${Math.min(100, Math.max(3, pct))}%"></i></div>
    <small>${esc(doseText(d))}${d.note ? ` (${esc(d.note)})` : ''}</small>
  </li>`;
}

/** Candidates are judged against everyone being shopped for, on this phone. */
function goodAlternatives(p: ProductData, candidates: ProductData[]): Alt[] {
  return pickAlternatives(p, candidates, {
    scoreOf: (c) => computeScore(c, profile)?.value,
    passes: (c) => verdictForPerson(c, profile).level === 'safe' && !activePeople().some((m) => verdictForPerson(c, m.profile, m.age ?? 'adult').level === 'not-safe'),
  });
}

async function loadAlternatives(): Promise<void> {
  const p = current;
  if (!p || kindOf(p) !== 'food') return;
  const id = p.barcode ?? p.name;
  alts = { for: id, status: 'loading', items: [] };
  render();
  try {
    const found = await findAlternatives(p, countryTag(navigator.language), (items) => goodAlternatives(p, items).length >= 3);
    alts = { for: id, status: 'done', items: goodAlternatives(p, found) };
  } catch {
    alts = { for: id, status: 'error', items: [] };
  }
  if (current === p) render();
}

/** Offered when a food scores poorly for the user or isn't a good fit. Loaded only on request. */
function alternativesHtml(p: ProductData, verdict: Verdict, score: number | null): string {
  if (kindOf(p) !== 'food' || !p.categories?.length || p.source === 'demo' || isInfantFormula(p)) return '';
  if (verdict.level === 'safe' && (score === null || score >= 60)) return '';
  const mine = alts && alts.for === (p.barcode ?? p.name) ? alts : null;
  const head = '<h2>Others on this shelf</h2>';
  if (!mine) {
    return `<section class="card alts">${head}
      <p class="hint">Well-known products of the same kind that pass every check in your profile, with the numbers that differ.</p>
      <button class="btn btn--secondary" data-action="alts-load">See others on this shelf</button>
    </section>`;
  }
  if (mine.status === 'loading') return `<section class="card alts">${head}<p class="hint" role="status">Looking for similar products…</p></section>`;
  if (mine.status === 'error') {
    return `<section class="card alts">${head}
      <p class="hint">The product database is busy right now. Wait a moment and try again.</p>
      <button class="btn btn--secondary" data-action="alts-load">Try again</button>
    </section>`;
  }
  if (!mine.items.length) return `<section class="card alts">${head}<p>Nothing to show for this shelf.</p><p class="hint">Greenlit only lists a well-known product of the same kind when it can point to a number that differs. It would rather show nothing than something that makes no sense.</p></section>`;
  return `<section class="card alts">${head}
    <p class="hint">Same kind of product, sold in your country, each passing your profile${activePeople().length ? ' and your family’s' : ''}. The line under each name is a fact from its label, not a recommendation.</p>
    <ul class="alts__list">${mine.items.map((a) => `
      <li><button class="alt" data-action="alt-open" data-barcode="${esc(a.product.barcode ?? '')}">
        <span class="thumb">${a.product.imageUrl ? `<img src="${esc(a.product.imageUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer" />` : `<b>${esc(a.product.name.charAt(0).toUpperCase())}</b>`}</span>
        <span class="alt__text"><strong>${esc(a.product.name)}</strong>${a.product.brand ? `<small>${esc(a.product.brand)}</small>` : ''}<small class="alt__why">${esc(a.reasons.join(' · '))}</small></span>
        <span class="alt__score band--${bandFor(a.score).key}">${a.score}</span>
      </button></li>`).join('')}</ul>
    <p class="hint">The number is your personal score, worked out on this phone from the same rules as every other product. Nobody pays to appear here. Check the pack.</p>
  </section>`;
}

/** FDA recall notice for this exact barcode, when one exists. */
function recallHtml(p: ProductData): string {
  const r = p.barcode ? recallDone.get(p.barcode) : null;
  if (!r) return '';
  return `<section class="card recall" role="alert">
    <h2>${icon('warning')}FDA recall notice</h2>
    <p><strong>${esc(r.reason)}</strong></p>
    <p class="hint">${r.date ? `Started ${esc(r.date)}. ` : ''}${r.firm ? `Recalled by ${esc(r.firm)}. ` : ''}${r.status ? `Status: ${esc(r.status)}. ` : ''}This notice names this barcode. A recall can cover only some batches: check the lot number on your pack at ${link('https://www.fda.gov/safety/recalls-market-withdrawals-safety-alerts', 'fda.gov')}.</p>
  </section>`;
}

/** Supplements: no score. Doses against official limits, what the label hides, and the daily total. */
function supplementHtml(p: ProductData): string {
  const s = p.supplement;
  const pregnant = profile.rules.includes('alcohol-caffeine');
  const inStack = stack.some((i) => i.id === stackId(p));
  const doses = s ? dailyTotals([s], 'adult', pregnant) : [];
  const perDay = s?.perDay ?? 1;
  const others = (s?.facts ?? []).filter((f) => !limitKey(f.name));
  const notes = supplementNotes(p, profile);

  const factsCard = s?.facts.length
    ? `<section class="card">
        <h2>What a day adds up to</h2>
        <p class="hint">${s.serving ? `Serving: ${esc(s.serving)}. ` : ''}${perDay > 1 ? `The label directs up to ${perDay} servings a day, so amounts are multiplied by ${perDay}.` : 'Based on one serving a day.'}</p>
        ${doses.length
          ? `<ul class="doses">${doses.map(doseRow).join('')}</ul>
             <p class="hint">Upper limit (the official “Tolerable Upper Intake Level”): the highest daily amount likely to pose no risk${pregnant ? ' in pregnancy (the stricter limits your “Avoid alcohol, limit caffeine” setting uses)' : ' for adults'}. Source: ${rich(LIMITS_SOURCE)}.</p>`
          : '<p>No vitamin or mineral with an official upper limit is listed.</p>'}
        ${others.length
          ? `<details class="ing__all"><summary>Everything else per serving (${others.length})</summary>
              <ul class="facts">${others.map((f) => `<li><span>${esc(f.name)}</span><b>${esc(trimNum(f.amount))} ${esc(f.unit)}</b></li>`).join('')}</ul>
            </details>`
          : ''}
      </section>`
    : `<section class="card">
        <h2>Doses not checked</h2>
        <p>The amounts per serving aren’t in the database for this product.</p>
        <button class="btn btn--secondary" data-action="photo" ${p.barcode ? `data-for="${esc(p.barcode)}"` : ''}>${icon('camera')}Photograph the Supplement Facts panel</button>
      </section>`;

  const notesCard = notes.length
    ? `<section class="card">
        <h2>Worth knowing</h2>
        <ul class="notable">${notes.map((n) => `<li class="flag flag--${n.tone === 'warn' ? 'restricted' : 'info'}"><strong>${esc(n.title)}</strong>${n.text ? `<p>${rich(n.text)}</p>` : ''}${n.source ? `<p class="source">Source: ${rich(n.source)}</p>` : ''}</li>`).join('')}</ul>
      </section>`
    : '';

  const stackCard = s?.facts.length
    ? `<section class="card">
        <h2>My daily supplements</h2>
        ${stackTotalsHtml(inStack ? null : p)}
        <button class="btn ${inStack ? 'btn--ghost' : 'btn--secondary'}" data-action="${inStack ? 'stack-remove' : 'stack-add'}" data-id="${esc(stackId(p))}">${inStack ? 'Remove from my daily supplements' : 'I take this every day'}</button>
      </section>`
    : '';

  const ingredients = p.ingredientsText
    ? `<section class="card"><h2>Other ingredients</h2>${ingredientsBody(p)}</section>`
    : '';
  return factsCard + notesCard + stackCard + ingredients;
}

const stackId = (p: ProductData) => p.barcode ?? p.name;

/** The saved daily supplements added together. `preview` shows what adding this product would do. */
function stackTotalsHtml(preview: ProductData | null): string {
  if (!stack.length) return '<p class="hint">Save what you take every day. Greenlit adds each vitamin and mineral up across all of them and shows when the total passes an official upper limit. Several bottles together can pass a limit that no single one does.</p>';
  const pregnant = profile.rules.includes('alcohol-caffeine');
  const items = [...stack, ...(preview?.supplement ? [preview.supplement] : [])];
  const totals = dailyTotals(items, 'adult', pregnant).filter((d) => d.share > 0.5).slice(0, 6);
  return `
    <ul class="stack">${stack.map((i) => `<li><span>${esc(i.name)}${i.perDay > 1 ? ` · ${i.perDay} a day` : ''}</span><button class="link" data-action="stack-remove" data-id="${esc(i.id)}" aria-label="Remove ${esc(i.name)}">Remove</button></li>`).join('')}</ul>
    <p class="ing__meta">${preview ? 'Your total if you add this one' : 'Your daily total'}</p>
    ${totals.length ? `<ul class="doses">${totals.map(doseRow).join('')}</ul>` : '<p class="hint">Nothing is above half of its upper limit.</p>'}`;
}

/** Cosmetics: no score, just the ingredients worth knowing about. */
function beautyHtml(p: ProductData): string {
  if (!p.ingredientsText) return '';
  const flags = beautyFlags(p);
  return `<section class="card">
    <h2>What’s in it</h2>
    ${flags.length
      ? `<ul class="notable">${flags.map((f) => `<li class="flag flag--${f.severity}"><strong>${esc(f.name)}</strong><p>${rich(f.note)}</p>${f.source ? `<p class="source">Source: ${rich(f.source)}</p>` : ''}</li>`).join('')}</ul>
         <p class="hint">These notes report what regulators have decided. Cosmetics have no official health score, so Greenlit doesn’t invent one.</p>`
      : `<p>No ingredients that regulators have banned, restricted or flagged were found in this list.</p>
         <p class="hint">Cosmetics have no official health score, so Greenlit doesn’t invent one.</p>`}
    <div class="fulling"><h3 class="ing__title">Ingredients</h3>${ingredientsBody(p)}</div>
  </section>`;
}

/**
 * A US over-the-counter medicine: what its FDA label says, and nothing more.
 * No score, no verdict, no dose, no "right for you", no check against other medicines or the profile.
 */
function medicineView(p: ProductData): string {
  const m = p.medicine;
  const quote = (text: string) => `<blockquote class="labelquote">${esc(text)}</blockquote><p class="source">Quoted from the product’s FDA label${m?.labelDate ? `, version of ${esc(m.labelDate)}` : ''}.</p>`;
  const actives = m?.actives.length
    ? `<ul class="actives">${m.actives.map((a) => `<li><strong>${esc(a.name)}</strong>${a.strength ? `<span>${esc(a.strength)}</span>` : ''}</li>`).join('')}</ul>`
    : '<p>The label record does not list the active ingredients separately. Read them on the pack.</p>';
  const others = m?.others?.length
    ? `<section class="card">
        <h2>Same active ingredients, same strengths</h2>
        <ul class="samemeds">${m.others.map((o) => `<li><strong>${esc(o.name)}</strong><small>${esc([o.maker, o.form + (o.sameForm ? '' : ' (a different form)')].filter(Boolean).join(' · '))}</small></li>`).join('')}</ul>
        <p class="hint">Other over-the-counter products the FDA lists with exactly these active ingredients at exactly these strengths. This is a list, not a recommendation: the form, the inactive ingredients, the directions and the warnings can all differ. Ask a pharmacist before switching.</p>
      </section>`
    : '';
  return `
    <section class="medhead">
      <span class="tag">Medicine · label text only</span>
      <h1 class="medhead__name">${esc(p.name)}</h1>
      ${p.brand ? `<p class="medhead__maker">${esc(p.brand)}</p>` : ''}
      ${m?.form ? `<p class="medhead__maker">${esc(m.form)}</p>` : ''}
    </section>
    <div class="notice notice--warn mednote" role="note">
      <strong>This screen shows label text only.</strong>
      <span>Greenlit does not check a medicine against your profile, and does not say whether to take it, how much, or whether it goes with other medicines. Read the whole label on the pack and ask a pharmacist.</span>
    </div>
    <section class="card">
      <h2>Active ingredients</h2>
      ${actives}
      ${m?.purpose ? `<h3 class="ing__title">What the label calls them</h3>${quote(m.purpose)}` : ''}
    </section>
    ${m?.uses ? `<section class="card"><h2>What the label says it is for</h2>${quote(m.uses)}</section>` : ''}
    ${others}
    <section class="card product">
      <div>
        <div class="product__name">${esc(p.name)}</div>
        ${p.brand ? `<div class="product__brand">${esc(p.brand)}</div>` : ''}
        ${p.barcode ? `<div class="product__code">Barcode ${esc(p.barcode)}</div>` : ''}
        <span class="tag">Medicine</span>
      </div>
    </section>
    <footer class="legal">
      <p>${SOURCE_CREDIT.openfda}</p>
      <p>Directions, doses and warnings are on the pack and are not repeated here on purpose: they must be read in full, from the pack you have. The full label is at ${link('https://dailymed.nlm.nih.gov/dailymed/', 'DailyMed')} (US National Library of Medicine).</p>
      <p>${KIND_DISCLAIMER.medicine}</p>
    </footer>
    <div class="actionbar"><button class="btn btn--primary btn--big" data-action="scan-next">Scan next product</button></div>`;
}

/**
 * The reasons under the verdict. One clear reason is read; nine are skimmed past. So the first one
 * is shown, every allergen is always shown, and the rest are one tap away.
 */
function reasonsHtml(verdict: Verdict, allergens: string[]): string {
  const item = (r: string) => `<li>${rich(r)}</li>`;
  const top = allergens.length ? verdict.reasons.filter((r) => allergens.includes(r)) : verdict.reasons.slice(0, 1);
  const rest = verdict.reasons.filter((r) => !top.includes(r));
  if (rest.length < 2) return `<ul class="verdict__reasons">${verdict.reasons.map(item).join('')}</ul>`;
  return `<ul class="verdict__reasons">${top.map(item).join('')}</ul>
    <details class="verdict__more" data-fold="reasons" ${openFolds.has('reasons') ? 'open' : ''}>
      <summary>${rest.length} more reasons</summary>
      <ul class="verdict__reasons">${rest.map(item).join('')}</ul>
    </details>`;
}

/** A card that shows its answer in one line and opens for the detail. */
function foldCard(id: string, title: string, glance: string, body: string): string {
  return `<details class="card fold" data-fold="${id}" ${openFolds.has(id) ? 'open' : ''}>
    <summary><span class="fold__text"><span class="fold__title">${title}</span><span class="fold__glance">${glance}</span></span></summary>
    <div class="fold__body">${body}</div>
  </details>`;
}

function resultView(): string {
  const p = current;
  if (!p) return `<p class="empty">No result open.</p><button class="btn btn--primary" data-action="nav" data-view="scan">Scan a product</button>`;

  const kind = kindOf(p);
  if (kind === 'medicine') return medicineView(p);
  const verdict = mainVerdict(p);
  const allergy = kind !== 'petfood' && kind !== 'beauty' && allergyNeeds(profile).length > 0;
  const score = kind === 'food' ? computeScore(p, profile) : null;
  const summary = profileSummary(profile);
  const n = p.nutriments ?? {};

  const scoreHtml = score
    ? `<div class="score__top band--${bandFor(score.value).key}">
        <div class="score__figure"><span id="score-num" data-value="${score.value}">${score.value}</span><small>/100</small></div>
        <div class="score__meta">
          <div class="score__band">${esc(score.band)}</div>
          <div class="score__generic">${p.nutriscoreGrade
            ? `Generic score: ${esc(p.nutriscoreGrade.toUpperCase())} — yours is personal`
            : 'No generic Nutri-Score for this product'}</div>
        </div>
      </div>
      ${scaleSvg(score.value)}
      <ul class="reasons">${score.reasons.map(reasonRow).join('')}</ul>`
    : `<p class="score__none">Not enough data to score this for you.</p>`;

  const sourceBadge =
    (kind !== 'food' ? `<span class="tag">${KIND_LABEL[kind]}</span>` : '') +
    (p.source === 'photo' ? '<span class="tag tag--photo">From your label photo</span>'
    : p.source === 'demo' ? '<span class="tag">Demo data</span>'
    : '');

  const checkedFor =
    kind === 'petfood' ? ''
    : `<p class="active-profile">${summary ? `Checked for: <strong>${esc(summary)}</strong>` : 'No profile set — this is a generic check. <button class="link" data-action="member-edit" data-id="me">Set up your profile</button>'}</p>`;

  // The closed card still says the three numbers people look for first.
  const portion = kind === 'food' ? portionOf(p) : null;
  const per = (v: number) => fmt(portion ? inPortion(v, portion) : v);
  const glance = [n.sugars !== undefined ? `sugar ${per(n.sugars)}g` : '', n.salt !== undefined ? `salt ${per(n.salt)}g` : '', n.kcal !== undefined ? `${fmt(portion ? kcalInPortion(n.kcal, portion) : n.kcal)} kcal` : ''].filter(Boolean).join(' · ');
  const servingKcal = portion && n.kcal !== undefined ? kcalInPortion(n.kcal, portion) : undefined;
  const servingBurn = servingKcal === undefined ? null : burn(servingKcal);
  const servingSugar = portion && n.sugars !== undefined ? inPortion(n.sugars, portion) : 0;
  const servingNote = portion
    ? `<p class="nums__note">One serving is <strong>${esc(portion.label)}</strong>.${servingBurn ? ` Its ${esc(fmt(servingKcal!))} kcal is about what ${esc(servingBurn.walk)} or doing ${servingBurn.pushUps} push-ups uses.` : ''}${servingSugar >= 2 ? ` The sugar in it is ${esc(teaspoons(servingSugar))}.` : ''}</p>
       <p class="hint">${servingBurn ? 'Walking and push-ups are a rough picture for a 70 kg adult, not a target. ' : ''}The small figures are per 100g, for comparing products.</p>`
    : '';
  const pinned = p.source !== 'demo' && isPinned(p);
  const formula = kind === 'food' && isInfantFormula(p);
  const formulaCards = !formula ? '' : `
    <section class="card formula">
      <h2>Infant formula</h2>
      <p>Greenlit does not score infant formula or suggest a different one.</p>
      <p>Formula is a baby’s whole diet and its recipe is set by law: the long ingredient list is mostly the vitamins and minerals it is required to contain. Labels such as “processed” or “added sugar” that make sense for ordinary food do not apply to it.</p>
      <p><strong>Don’t change, dilute or stop a formula because of an app.</strong> Talk to your pediatrician first.</p>
      <p class="hint">What Greenlit does check: the allergens in your profile, and whether this exact barcode is under a US recall.</p>
    </section>
    ${p.ingredientsText ? `<section class="card"><h2>Ingredients</h2>${ingredientsBody(p)}</section>` : ''}`;

  const foodCards = kind !== 'food' || formula ? '' : `
    <section class="card">
      <h2>Your personal score</h2>
      ${scoreHtml}
    </section>

    ${whyHtml(explain(p, profile, verdict, score), p)}`;

  const petCard = kind === 'petfood' && p.ingredientsText
    ? `<section class="card"><h2>Ingredients</h2>${ingredientsBody(p)}</section>`
    : '';

  return `
    <section class="verdict verdict--${verdict.level}" aria-live="polite">
      <span class="verdict__art" aria-hidden="true"><i></i><i></i></span>
      ${heroImage(p)}
      <div class="verdict__icon">${icon(VERDICT_ICON[verdict.level])}</div>
      <h1 class="verdict__title">${formula && verdict.level === 'safe' && !allergy ? 'Nothing flagged' : verdictTitle(verdict.level, kind, allergy)}</h1>
      ${reasonsHtml(verdict, kind === 'petfood' ? [] : allergenReasons(verdict, profile))}
      ${verdict.warnings.map((w) => `<p class="verdict__warning">${icon('warning')}<span>${rich(w)}</span></p>`).join('')}
      ${p.badIngredients ? '<p class="verdict__note">The database entry for this product has advertising text where the ingredients should be, so Greenlit ignored it.</p>' : ''}
      ${(!p.ingredientsText || (allergy && verdict.level !== 'not-safe')) && p.source !== 'photo' && p.source !== 'demo' ? `<button class="btn verdict__action" data-action="photo" ${p.barcode ? `data-for="${esc(p.barcode)}"` : ''}>${icon('camera')}${p.ingredientsText ? 'Check against my pack' : 'Photograph the label'}</button>` : ''}
    </section>
    ${recallHtml(p)}
    <div class="quick" role="group" aria-label="What to do with this product">
      <button class="quick__btn" data-action="compare-start">${icon('compare')}<span>Compare</span></button>
      ${p.source === 'demo' ? '' : `<button class="quick__btn ${pinned ? 'is-on' : ''}" data-action="pin-toggle" aria-pressed="${pinned}" aria-label="${pinned ? 'Saved in My products. Tap to remove' : 'Save to My products'}">${icon('bookmark')}<span>${pinned ? 'Saved' : 'Save'}</span></button>`}
      <button class="quick__btn" data-action="share">${icon('share')}<span>Share</span></button>
    </div>
    ${checkedFor}
    ${familyHtml(p)}
    ${formulaCards}
    ${foodCards}
    ${kind === 'beauty' ? beautyHtml(p) : ''}
    ${kind === 'supplement' ? supplementHtml(p) : ''}
    ${alternativesHtml(p, verdict, score?.value ?? null)}
    ${petCard}

    <section class="card product">
      <div>
        <div class="product__name">${esc(p.name)}</div>
        ${p.brand ? `<div class="product__brand">${esc(p.brand)}</div>` : ''}
        ${p.barcode ? `<div class="product__code">Barcode ${esc(p.barcode)}</div>` : ''}
        ${sourceBadge}
      </div>
      ${pinned ? `<p class="pin pin--on">${icon('check')}<span>In My products. Re-checked for recalls and recipe changes when you open Greenlit.</span></p>` : ''}
      <p class="hint">Sharing sends a picture with the product, a general check and the top reasons. Nothing from your profile is on it.</p>
    </section>

    ${kind !== 'food' || formula ? '' : foldCard('numbers', portion ? 'Nutrition per serving' : 'Nutrition per 100g', glance || 'Not listed for this product', `
      ${servingNote}
      <div class="nums ${portion ? 'nums--serving' : ''}">
        ${numberCell('Sugar', n.sugars, 'g', portion)}${numberCell('Salt', n.salt, 'g', portion)}${numberCell('Fat', n.fat, 'g', portion)}${numberCell('Protein', n.protein, 'g', portion)}
        ${numberCell('Sat. fat', n.saturatedFat, 'g', portion)}${numberCell('Carbs', n.carbs, 'g', portion)}${numberCell('Fiber', n.fiber, 'g', portion)}${numberCell('Energy', n.kcal, ' kcal', portion)}
      </div>`)}

    <footer class="legal">
      <p>${SOURCE_CREDIT[p.source] ?? ATTRIBUTION}</p>
      ${p.ingredientsFrom === 'usda' ? `<p>Ingredient list: ${link('https://fdc.nal.usda.gov', 'USDA FoodData Central')} (US government, public domain). Open Food Facts had no list for this product.</p>` : ''}
      ${p.source === 'photo' ? `<p>${p.readBy === 'device' ? 'This result was read from your photo by this phone’s own text reader. Nothing was sent anywhere. It reads the printed words only, so there is no score, and it can misread small print.' : 'This result was read from your photo by Google Gemini and may contain reading mistakes.'}</p>` : ''}
      ${p.source === 'photo' && p.barcode && loadLabel(p.barcode) ? `<p>Your photo of this label is kept on this phone and used each time you scan barcode ${esc(p.barcode)}. <button class="link" data-action="label-forget" data-barcode="${esc(p.barcode)}">Forget the photo and look it up again</button></p>` : ''}
      ${p.source === 'demo' ? '<p>This is made-up demo data, not a real product.</p>' : ''}
      ${fixLink(p)}
      <p>These words describe how the listed ingredients fit your profile. They are not a judgment of the product or its maker. <a href="./how.html">How Greenlit decides</a>.</p>
      <p>${KIND_DISCLAIMER[kind]}</p>
    </footer>

    <div class="actionbar"><button class="btn btn--primary btn--big" data-action="scan-next">Scan next product</button></div>`;
}

// ---------- compare ----------

/** The top of one column: the product's photo, name and brand. Tapping it opens that product's full result. */
function compareHead(p: ProductData, side: number): string {
  const kind = kindOf(p);
  const src = p.imageUrl ?? p.imageFullUrl;
  const from = p.source === 'photo' ? 'From your label photo' : p.source === 'demo' ? 'Demo data' : kind !== 'food' ? KIND_LABEL[kind] : '';
  return `<button class="cmp__head" data-action="compare-open" data-side="${side}" aria-label="${esc(p.name)}: open the full result">
    <span class="cmp__photo">${src
      ? `<img src="${esc(src)}" alt="" loading="lazy" referrerpolicy="no-referrer" />`
      : `<b>${esc(p.name.charAt(0).toUpperCase())}</b>`}</span>
    <strong class="cmp__name">${esc(p.name)}</strong>
    ${p.brand ? `<span class="cmp__brand">${esc(p.brand)}</span>` : ''}
    ${from ? `<span class="tag">${from}</span>` : ''}
    <span class="cmp__more">Full result ›</span>
  </button>`;
}

/** One product checked for one person or pet, as the compare screen needs it. */
type Checked = { level: Verdict['level']; status: string; reasons: string[]; allergens: string[] };
type CompareWho = { name: string; check: (p: ProductData) => Checked };

/** Everyone both products are checked for: the user, then family, then pets. The same engine as a single scan. */
function compareWho(kind: ProductKind): CompareWho[] {
  const flagged = (v: Verdict) => (v.level === 'safe' ? [] : v.reasons);
  // A single scan stops at the worst finding: a product with an allergen is not also told it is sugary.
  // Side by side that would make it look less sugary than the other one, so here everything is listed.
  const everything = (p: ProductData, v: Verdict, whose: Profile) => {
    if (kindOf(p) !== 'food') return flagged(v);
    return [...new Set([...flagged(v), ...healthConcerns(p, whose), ...customAvoidHits(p, whose), ...v.warnings.filter((w) => w.endsWith('on your avoid list.'))])];
  };
  if (kind === 'petfood') {
    const mine = activePets();
    if (!mine.length) {
      return [{ name: 'Dogs and cats in general', check: (p) => { const v = petFoodVerdict(p); return { level: v.level, status: verdictTitle(v.level, kind), reasons: flagged(v), allergens: [] }; } }];
    }
    return mine.map((m) => ({
      name: `${m.name} (${m.kind})`,
      check: (p) => { const v = computePetVerdict(p, m.kind as Species); return { level: v.level, status: v.level === 'not-safe' ? 'Not suitable' : p.ingredientsText ? 'No toxins found' : 'Check label', reasons: flagged(v), allergens: [] }; },
    }));
  }
  const who: CompareWho[] = [{
    name: 'You',
    check: (p) => {
      const v = verdictForPerson(p, profile);
      const allergy = kind !== 'beauty' && allergyNeeds(profile).length > 0;
      return { level: v.level, status: verdictTitle(v.level, kind, allergy), reasons: everything(p, v, profile), allergens: allergenReasons(v, profile) };
    },
  }];
  for (const m of activePeople()) {
    who.push({ name: m.name, check: (p) => { const { v, status } = memberCheck(p, m); return { level: v.level, status, reasons: everything(p, v, m.profile), allergens: allergenReasons(v, m.profile) }; } });
  }
  if (kind === 'food' || kind === 'supplement') {
    for (const m of activePets()) {
      // For a pet, human food is only "flagged" when something toxic was found: the general caution is not a finding.
      who.push({ name: `${m.name} (${m.kind})`, check: (p) => { const { v, status } = petCheck(p, m); return { level: v.level, status, reasons: v.level === 'not-safe' ? v.reasons : [], allergens: [] }; } });
    }
  }
  return who;
}

function compareView(): string {
  const c = comparing;
  if (!c) return `<p class="empty">Nothing to compare yet.</p><button class="btn btn--primary" data-action="nav" data-view="scan">Scan a product</button>`;
  const why = whyNotComparable(c.a, c.b);
  const heads = `<div class="cmp__row cmp__heads">${[c.a, c.b].map(compareHead).join('')}</div>`;
  const again = `<div class="cmp__after">
      <button class="btn btn--secondary" data-action="compare-again">Compare ${esc(c.a.name)} with something else</button>
      <button class="btn btn--primary" data-action="scan-next">Scan next product</button>
    </div>`;
  if (why) {
    return `<h1 class="title">Can’t compare these two</h1>
      <div class="cmp">${heads}</div>
      <div class="notice notice--info" role="status">${esc(why)}</div>
      ${again}`;
  }
  const kind = kindOf(c.a);
  const sides = [c.a, c.b];
  const who = compareWho(kind);
  // checks[person][side]
  const checks = who.map((w) => sides.map((p) => w.check(p)));
  const pair = (cells: string[], cls = '') => `<div class="cmp__row ${cls}">${cells.join('')}</div>`;
  const blank = '<div class="cmp__blank" aria-hidden="true"></div>';

  // An allergen from a profile goes above everything else, in the column of the product that has it.
  const allergenCells = sides.map((_, side) => {
    const hits = who.flatMap((w, i) => checks[i][side].allergens.map((r) => (who.length > 1 ? `<li><strong>${esc(w.name)}:</strong> ${rich(r)}</li>` : `<li>${rich(r)}</li>`)));
    return hits.length ? `<div class="cmp__allergen" role="alert"><strong>${icon('warning')}Allergen</strong><ul>${hits.join('')}</ul></div>` : blank;
  });
  const allergenRow = allergenCells.some((x) => x !== blank) ? pair(allergenCells, 'cmp__alerts') : '';

  const missingCells = sides.map((p) => (missingList(p)
    ? `<div class="cmp__missing">${icon('question')}<span>No ingredient list for this product, so it could not be fully checked. An empty box here does not mean nothing is in it.</span></div>`
    : blank));
  const missingRow = missingCells.some((x) => x !== blank) ? pair(missingCells) : '';

  const verdictRows = who.map((w, i) => `
    <h3 class="cmp__who">${esc(w.name)}</h3>
    ${pair(checks[i].map((ch) => `<div class="cmp__cell cmp__verdict cmp__verdict--${ch.level}"><span class="dot dot--${ch.level}" aria-hidden="true"></span><strong>${esc(ch.status)}</strong></div>`))}`).join('');
  // Why each was flagged, with the same subject on the same row so a difference stands out.
  const empty = (side: number) => `<div class="cmp__cell cmp__cell--none">${missingList(sides[side]) ? 'Could not be checked: no ingredient list' : 'Not flagged for this'}</div>`;
  const reasonBlocks = who.map((w, i) => {
    const rows = alignReasons(checks[i][0].reasons, checks[i][1].reasons);
    if (!rows.length) return '';
    return `${who.length > 1 ? `<h3 class="cmp__who">${esc(w.name)}</h3>` : ''}
      ${rows.map((r) => pair([r.a, r.b].map((text, side) => (text ? `<div class="cmp__cell cmp__reason ${r.same ? 'cmp__reason--same' : ''}">${rich(text)}</div>` : empty(side))))).join('')}`;
  }).join('');
  const reasonsSec = `<section class="cmp__sec">
      <h2>Why they were flagged</h2>
      ${reasonBlocks || '<p class="cmp__none">Nothing was flagged for either product.</p>'}
    </section>`;

  // The numbers, per 100 g so the two are comparable, with a serving beside it when the pack gives one.
  const persons = [{ name: 'You', profile }, ...activePeople().map((m) => ({ name: m.name, profile: m.profile }))];
  const numberCell = (row: NumberRow, side: 'a' | 'b', p: ProductData) => {
    const value = row[side];
    if (value === undefined) return `<div class="cmp__cell cmp__cell--none">Not listed</div>`;
    const serving = row[`${side}Serving`];
    const marked = row.mark === side;
    return `<div class="cmp__cell cmp__num ${marked ? 'cmp__num--marked' : ''}">
      <strong>${esc(fmt(value))} ${row.unit}</strong>
      ${marked ? `<span class="cmp__mark">${row.wants === 'higher' ? 'Higher' : 'Lower'}</span>` : ''}
      ${serving !== undefined ? `<small>${esc(fmt(serving))} ${row.unit} per serving (${esc(p.servingText ?? `${fmt(p.servingGrams!)} g`)})</small>` : ''}
    </div>`;
  };
  const numberRow = (row: NumberRow) => `
    <h3 class="cmp__who">${row.label}${row.wants ? ` <small>· ${row.wants} is marked, for ${esc(row.for.join(', '))}</small>` : ''}</h3>
    ${pair([numberCell(row, 'a', c.a), numberCell(row, 'b', c.b)])}`;
  let numbersSec = '';
  if (kind === 'food') {
    const { matter, other } = numberRows(c.a, c.b, persons);
    const anyServing = sides.some((p) => p.servingGrams);
    const noMark = sides.some(missingList) ? '<p class="cmp__note">A product with no ingredient list is never the marked one.</p>' : '';
    numbersSec = `<section class="cmp__sec">
      <h2>The numbers</h2>
      ${matter.length + other.length === 0 ? '<p class="cmp__none">Neither product lists nutrition numbers.</p>' : `
        <p class="cmp__note">Per 100 g, or per 100 ml for a drink, so the two can be compared.${anyServing ? ' One serving is shown underneath where the pack gives a serving size.' : ''}</p>
        ${matter.length
          ? `${matter.map(numberRow).join('')}
             <p class="cmp__note">“Lower” and “Higher” only say which number is which. They are shown only where a profile makes that direction matter.</p>
             ${noMark}`
          : '<p class="cmp__note">Nothing in the profile makes a higher or lower number matter, so nothing is marked.</p>'}
        ${other.length ? `${matter.length ? '<h3 class="cmp__sub">Other numbers</h3>' : ''}${other.map(numberRow).join('')}` : ''}`}
    </section>`;
  } else if (kind === 'supplement') {
    const facts = factRows(c.a, c.b);
    const servingOf = (p: ProductData) => `<div class="cmp__cell cmp__num"><strong>${esc(p.supplement?.serving ?? 'Not listed')}</strong>${p.supplement?.perDay ? `<small>up to ${p.supplement.perDay} a day on the label</small>` : ''}</div>`;
    numbersSec = `<section class="cmp__sec">
      <h2>Supplement facts</h2>
      ${facts.length === 0 ? '<p class="cmp__none">Neither product lists its amounts.</p>' : `
        <p class="cmp__note">Per serving, as printed on each label. Servings differ, so check them first. More of something is not better, so nothing is marked.</p>
        <h3 class="cmp__who">One serving</h3>
        ${pair(sides.map(servingOf))}
        ${facts.map((r) => `<h3 class="cmp__who">${esc(r.label)}</h3>${pair([r.a, r.b].map((v) => (v ? `<div class="cmp__cell cmp__num"><strong>${esc(v)}</strong></div>` : '<div class="cmp__cell cmp__cell--none">Not listed</div>')))}`).join('')}`}
    </section>`;
  }

  const summary = profileSummary(profile);
  const checkedFor = kind === 'petfood' ? ''
    : `<p class="active-profile">${summary ? `You: <strong>${esc(summary)}</strong>` : 'No profile set, so “You” is a generic check. <button class="link" data-action="member-edit" data-id="me">Set up your profile</button>'}</p>`;

  return `<h1 class="title">Side by side</h1>
    <p class="sub">The same checks for both. Greenlit does not pick one for you.</p>
    <div class="cmp">
      ${allergenRow}
      ${heads}
      ${missingRow}
      <section class="cmp__sec">
        <h2>Verdict</h2>
        ${verdictRows}
      </section>
      ${reasonsSec}
      ${numbersSec}
    </div>
    ${checkedFor}
    ${pausedNote(kind === 'petfood' ? pets() : kind === 'beauty' ? people() : family)}
    <footer class="legal">
      <p>These words describe how the listed ingredients fit each profile. They are not a judgment of either product or its maker. <a href="./how.html">How Greenlit decides</a>.</p>
      <p>${KIND_DISCLAIMER[kind]}</p>
    </footer>
    ${again}`;
}

function check(name: string, value: string, label: string, hint: string | undefined, checked: boolean, type = 'checkbox'): string {
  return `<label class="opt">
    <input type="${type}" name="${name}" value="${esc(value)}" ${checked ? 'checked' : ''} />
    <span class="opt__text"><span>${esc(label)}</span>${hint ? `<small>${esc(hint)}</small>` : ''}</span>
  </label>`;
}

/** One card per person or pet: who they are and what is set, so a saved profile can be seen at a glance. */
function whoCard(id: string, name: string, summary: string, empty: string): string {
  const off = paused.has(id);
  // Removing is offered right on the list, not only at the bottom of the edit form. "You" can't be removed.
  const remove = id === 'me' ? '' : `<button type="button" class="who__remove" data-action="member-remove" data-id="${esc(id)}" aria-label="Remove ${esc(name)}">Remove</button>`;
  return `<div class="who-row"><button type="button" class="who ${off ? 'is-paused' : ''}" data-action="member-select" data-id="${esc(id)}">
    <span class="who__avatar" aria-hidden="true">${esc(name.trim().charAt(0).toUpperCase() || '?')}</span>
    <span class="who__text">
      <strong>${esc(name)}${off ? ' <span class="tag">Paused</span>' : ''}</strong>
      <small class="${summary ? '' : 'who__empty'}">${esc(summary || empty)}</small>
    </span>
    <span class="who__go">Edit</span>
  </button>${remove}</div>`;
}

/** The Profile screen: everyone scans are checked for. */
function profileListView(): string {
  const full = family.length >= FAMILY_LIMIT;
  return `
    <h1 class="title">Profiles</h1>
    <p class="sub">Every scan is checked for everyone here. Stored only on this phone.</p>
    ${noticeHtml()}
    <section class="members">
      <div class="members__group">
        <span class="members__label">People</span>
        ${whoCard('me', 'You', fullParts(profile).join(' · '), 'Nothing set yet. Tap to set up.')}
        ${people().map((m) => whoCard(m.id, m.name, memberSummary(m), 'Nothing set yet. Tap to set up.')).join('')}
        ${full ? '' : '<button type="button" class="btn btn--secondary" data-action="member-add" data-kind="person">+ Add a person</button>'}
      </div>
      <div class="members__group">
        <span class="members__label">Pets</span>
        ${pets().map((m) => whoCard(m.id, m.name, memberSummary(m), '')).join('')}
        ${full ? '' : '<button type="button" class="btn btn--secondary" data-action="member-add" data-kind="dog">+ Add a pet</button>'}
      </div>
      ${full ? `<p class="hint">You can keep up to ${FAMILY_LIMIT} family members and pets.</p>` : ''}
    </section>`;
}

function profileView(): string {
  if (!onboarding && editing === null) return profileListView();
  const member = onboarding ? undefined : editingMember();
  const isNew = !!member && member === draft;
  const who = member?.profile ?? profile;
  const skin = who.skin ?? [];
  const back = onboarding ? '' : '<button type="button" class="link back" data-action="profile-back">‹ All profiles</button>';
  const nameField = member
    ? `<fieldset><legend>Name</legend>
        <input id="member-name" name="name" type="text" maxlength="24" autocomplete="off" aria-label="Name" aria-describedby="name-error" placeholder="${member.kind === 'person' ? 'e.g. Dad' : 'e.g. Rex'}" value="${esc(member.name)}" />
        <p class="field-error" id="name-error" role="alert"></p>
      </fieldset>
      ${member.kind === 'person'
        ? `<fieldset><legend>Age</legend>
            <div class="opts opts--grid">${AGE_OPTS.map(([v, l]) => check('age', v, l, undefined, (member.age ?? 'adult') === v, 'radio')).join('')}</div>
            <p class="hint">Children are checked differently: caffeine, added sugar, honey and salt for the youngest, and lower upper limits for supplements.</p>
          </fieldset>`
        : ''}`
    : '';
  const removeButton = member && !isNew
    ? `<button class="btn btn--remove" type="button" data-action="member-remove" data-id="${esc(member.id)}">Remove ${esc(member.name)}</button>`
    : !member && !onboarding && profileSummary(profile)
      ? `<button class="btn btn--remove" type="button" data-action="me-clear">Clear my profile</button>`
      : '';
  const saveLabel = (noun: string) => (isNew ? `Add ${noun}` : `Save ${esc(member?.name ?? '')}`);

  if (member && member.kind !== 'person') {
    return `
      ${back}
      <h1 class="title">${isNew ? 'Add a pet' : `Edit ${esc(member.name)}`}</h1>
      <p class="sub">Every food you scan is checked for ingredients that are toxic to your pet. Stored only on this device.</p>
      <form data-form="profile" novalidate>
        ${nameField}
        <fieldset><legend>Animal</legend>
          <div class="opts opts--grid">${check('species', 'dog', 'Dog', undefined, member.kind === 'dog', 'radio')}${check('species', 'cat', 'Cat', undefined, member.kind === 'cat', 'radio')}</div>
        </fieldset>
        <p class="hint">Checks for chocolate, xylitol, grapes and raisins, onion, garlic, alcohol, caffeine and more, using the ASPCA Animal Poison Control list. Not veterinary advice.</p>
        ${noticeHtml()}
        ${removeButton}
        <div class="actionbar"><button class="btn btn--primary btn--big" type="submit" id="save-btn" data-noun="pet" data-new="${isNew}">${saveLabel('pet')}</button></div>
      </form>`;
  }

  return `
    ${back}
    <h1 class="title">${onboarding ? 'What should we watch for?' : !member ? 'Your profile' : isNew ? 'Add a person' : `Edit ${esc(member.name)}`}</h1>
    <p class="sub">${onboarding ? 'Tick anything that applies. You can change it any time.' : member ? 'Every scan is also checked for this person. Stored only on this device.' : 'Set once. Stored only on this device.'}</p>
    <form data-form="profile" novalidate>
      ${nameField}
      <fieldset><legend>Allergies</legend>
        <p class="opts__label opts__label--first">Major food allergens (US)</p>
        <div class="opts opts--grid" id="allergies-major">${MAJOR_ALLERGY_OPTS.map(([v, l]) => check('allergies', v, l, undefined, who.allergies.includes(v))).join('')}</div>
        <p class="opts__label">Others</p>
        <div class="opts opts--grid" id="allergies-other">${OTHER_ALLERGY_OPTS.map(([v, l]) => check('allergies', v, l, undefined, who.allergies.includes(v))).join('')}</div>
      </fieldset>
      <fieldset><legend>Diet &amp; intolerances</legend>
        <div class="opts">${RULE_OPTS.map(([v, l, h]) => check('rules', v, l, h, who.rules.includes(v))).join('')}</div>
      </fieldset>
      <fieldset><legend>Health watch</legend>
        <div class="opts">${WATCH_OPTS.map(([v, l, h]) => check('watch', v, l, h, who.watch.includes(v))).join('')}</div>
      </fieldset>
      <fieldset><legend>Prefer to avoid</legend>
        <div class="opts opts--grid">${AVOID_OPTS.map(([v, l]) => check('watch', v, l, undefined, who.watch.includes(v))).join('')}</div>
        <label class="field field--gap" for="avoid-custom">Anything else to avoid?</label>
        <input id="avoid-custom" name="avoidCustom" type="text" autocomplete="off" autocapitalize="off" maxlength="300" placeholder="e.g. sucralose, canola oil, MSG" value="${esc((who.avoidCustom ?? []).join(', '))}" />
        <p class="hint">Separate with commas. A product that lists one is marked “Not ideal”.</p>
      </fieldset>
      <fieldset><legend>Goal</legend>
        <div class="opts opts--grid">${GOAL_OPTS.map(([v, l]) => check('goal', v, l, undefined, who.goal === v, 'radio')).join('')}</div>
      </fieldset>
      <fieldset><legend>Skin &amp; cosmetics</legend>
        <div class="opts">${SKIN_OPTS.map(([v, l, h]) => check('skin', v, l, h, skin.includes(v))).join('')}</div>
        <p class="opts__label">Avoid in cosmetics</p>
        <div class="opts opts--grid">${SKIN_AVOID_OPTS.map(([v, l]) => check('skin', v, l, undefined, skin.includes(v))).join('')}</div>
      </fieldset>
      ${noticeHtml()}
      ${removeButton}
      <div class="actionbar ${onboarding ? 'actionbar--bottom' : ''}"><button class="btn btn--primary btn--big" type="submit" id="save-btn" data-noun="person" data-new="${isNew}">${onboarding ? 'Save and start scanning' : member ? saveLabel('person') : 'Save profile'}</button></div>
    </form>`;
}

function historyView(): string {
  const entries = loadHistory();
  const mine = loadPinned();
  const tabs = `<div class="tabs" role="tablist">
    <button class="tab ${historyTab === 'recent' ? 'is-on' : ''}" role="tab" aria-selected="${historyTab === 'recent'}" data-action="history-tab" data-tab="recent">Recent scans</button>
    <button class="tab ${historyTab === 'mine' ? 'is-on' : ''}" role="tab" aria-selected="${historyTab === 'mine'}" data-action="history-tab" data-tab="mine">My products${mine.length ? ` · ${mine.length}` : ''}</button>
  </div>`;

  // Two products from either list can be ticked and compared.
  const total = new Set([...entries.map((e) => compareKey(e.product)), ...mine.map((i) => compareKey(i.product))]).size;
  const pickBar = compareFirst ? compareBar()
    : picking !== null
      ? `<div class="cmpbar cmpbar--pick" role="status">
          <p>Tap two products to compare. <strong>${picking.length} of 2 picked.</strong></p>
          <div class="cmpbar__btns">
            <button class="btn btn--small" data-action="pick-compare" ${picking.length === 2 ? '' : 'disabled'}>Compare</button>
            <button class="btn btn--small btn--quiet" data-action="pick-cancel">Cancel</button>
          </div>
        </div>`
      : total >= 2 ? `<button class="btn btn--secondary" data-action="pick-start">Compare two products</button>` : '';

  if (historyTab === 'mine') {
    return `<h1 class="title">My products</h1>
      ${tabs}
      ${mine.length ? pickBar : ''}
      ${mine.length
        ? `<p class="sub">Kept until you remove them. Each time you open Greenlit they are re-checked for recalls and for a changed ingredient list.</p>
           <div class="hist-list">${mine.map((i, n) => histRow({ time: i.pinnedAt, product: i.product }, n, 'pinned-open', `saved ${timeAgo(i.pinnedAt)}`)).join('')}</div>`
        : `<p class="empty">Nothing saved yet. Open a product you buy often and tap “Add to My products”. Greenlit keeps it here and re-checks it for recalls and recipe changes.</p>
           <button class="btn btn--primary" data-action="nav" data-view="scan">Scan a product</button>`}`;
  }

  if (!entries.length) {
    return `<h1 class="title">History</h1>
      ${tabs}
      <p class="empty">No scans yet. Your last 20 scans will appear here.</p>
      <button class="btn btn--primary" data-action="nav" data-view="scan">Scan a product</button>`;
  }
  // Medicines have no verdict, so they appear under "All" only.
  const levels = entries.map((e) => (kindOf(e.product) === 'medicine' ? null : mainVerdict(e.product).level));
  const count = (f: HistoryFilter) => levels.filter((l) => matchesFilter(l, f)).length;
  const filters = HISTORY_FILTERS;
  const rows = entries
    .map((e, i) => (matchesFilter(levels[i], historyFilter) ? histRow(e, i) : ''))
    .join('');
  return `<h1 class="title">History</h1>
    ${tabs}
    <p class="sub">Your last ${entries.length} scan${entries.length > 1 ? 's' : ''}, re-checked against your current profile.</p>
    ${pickBar}
    <div class="chips">${filters.map(([f, l]) => `<button class="chip ${historyFilter === f ? 'is-on' : ''}" data-action="history-filter" data-filter="${f}">${l} ${count(f)}</button>`).join('')}</div>
    <div class="hist-list">${rows || '<p class="empty">Nothing here yet.</p>'}</div>`;
}

function settingsView(): string {
  const hasKey = !!loadGeminiKey();
  const install = isStandalone()
    ? ''
    : `<section class="card">
        <h2>Home screen</h2>
        <p class="hint">${installEvent
          ? 'Add Greenlit to your home screen. It opens like an app and works offline.'
          : isIos()
            ? 'In Safari, tap the Share button, then “Add to Home Screen”. It opens like an app.'
            : 'Use your browser menu → “Add to Home screen” / “Install app” to open Greenlit like an app.'}</p>
        ${installEvent ? '<button class="btn" data-action="install">Add to home screen</button>' : ''}
      </section>`;
  return `
    <h1 class="title">Settings</h1>
    <section class="card">
      <h2>AI extras</h2>
      <p>${hasKey
        ? 'On. Your Gemini key is saved on this device.'
        : canReadOnDevice()
          ? 'Off. Label photos are read on this phone, words only. With your own free Google key they also get a score and a product name, and you can ask for AI ingredient explanations — about a minute to set up, no card.'
          : 'Off. Label photos and AI ingredient explanations need your own free Google key — about a minute to set up, no card.'}</p>
      <div class="row">
        <button class="btn btn--primary" data-action="nav" data-view="key">${hasKey ? 'Change key' : 'Set up AI extras'}</button>
        ${hasKey ? '<button class="btn btn--ghost" type="button" data-action="key-remove">Remove key</button>' : ''}
      </div>
      <p class="hint">The key is stored only in this browser and is sent only to Google’s API when you photograph a label or ask for an AI explanation. Barcode scanning never needs it.</p>
    </section>
    ${noticeHtml()}
    ${install}
    <section class="card">
      <h2>About</h2>
      <p>${ATTRIBUTION}</p>
      <p>Cosmetics: ${link('https://world.openbeautyfacts.org', 'Open Beauty Facts')} (ODbL). Pet food: ${link('https://world.openpetfoodfacts.org', 'Open Pet Food Facts')} (ODbL). Extra US foods: ${link('https://fdc.nal.usda.gov', 'USDA FoodData Central')}.</p>
      <p>${DISCLAIMER}</p>
      <p class="hint">No account, no tracking. Your profile, history and key never leave this browser.</p>
      <p><a href="./how.html">How Greenlit decides</a> · <a href="./privacy.html">Privacy &amp; terms</a> · <a href="./support.html">Help &amp; support</a></p>
    </section>
    <section class="card">
      <h2>Your data</h2>
      <p class="hint">Removes your profile, family and pets, scan history, counters and Gemini key from this device.</p>
      <button class="btn btn--danger" data-action="delete-all">${deleteArmed ? 'Tap again to delete everything' : 'Delete all my data'}</button>
    </section>`;
}

function keyView(): string {
  const hasKey = !!loadGeminiKey();
  return `
    <h1 class="title">Turn on <em>AI extras</em></h1>
    <p class="sub">Two free extras run on Google’s AI with your own key: photographing a label when there is no barcode, and plain-English explanations of ingredients. About a minute, no card. Everything else in Greenlit works without it.</p>
    ${hasKey ? `<div class="notice notice--ok"><strong>AI extras are on.</strong><div class="row"><button class="btn btn--small btn--primary" data-action="photo">Photograph a label</button><button class="btn btn--small" data-action="photo-library">Choose a photo</button><button class="btn btn--small btn--ghost" data-action="key-remove">Remove key</button></div></div>` : ''}
    <ol class="steps">
      <li>
        <span class="steps__n">1</span>
        <div>
          <strong>Open Google AI Studio</strong>
          <small>Sign in with any Google account. It opens in a new tab — come back here after.</small>
          <a class="btn btn--small btn--primary" href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer">Open Google AI Studio</a>
        </div>
      </li>
      <li>
        <span class="steps__n">2</span>
        <div>
          <strong>Accept Google’s terms</strong>
          <small>Google then makes a key for you. If you don’t see one, tap “Create API key”.</small>
        </div>
      </li>
      <li>
        <span class="steps__n">3</span>
        <div>
          <strong>Copy the key</strong>
          <small>It’s one long line of letters and numbers. Copy all of it.</small>
        </div>
      </li>
      <li>
        <span class="steps__n">4</span>
        <div>
          <strong>Paste it here</strong>
          <form data-form="key">
            <div class="row">
              <input id="key-input" name="key" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Your Gemini API key" placeholder="${hasKey ? 'Paste a new key to replace it' : 'Your key'}" value="${esc(keyDraft)}" />
              <button class="btn btn--small" type="button" data-action="key-paste">Paste</button>
            </div>
            <button class="btn btn--primary btn--big" type="submit" ${busy ? 'disabled' : ''}>Save and test key</button>
          </form>
        </div>
      </li>
    </ol>
    ${noticeHtml()}
    <p class="hint">Private: the key stays on this phone and is sent only to Google, only when you photograph a label or ask for an AI explanation. Your profile is never sent. Treat the key like a password. Google’s free allowance has daily limits — plenty for personal use.</p>`;
}

async function saveAndTestKey(raw: string) {
  const key = raw.trim();
  keyDraft = key;
  if (!key) {
    notice = { kind: 'info', text: 'Paste your key first.' };
    render();
    return;
  }
  notice = null;
  busy = 'Checking your key with Google…';
  render();
  try {
    await testKey(key);
    saveGeminiKey(key);
    keyDraft = '';
    notice = { kind: 'saved', text: 'Your key works. AI extras are on.' };
  } catch (e) {
    const err = e instanceof PhotoError ? e : new PhotoError('Something went wrong checking the key. Please try again.');
    if (err.kind === 'key' || err.kind === 'model') {
      notice = { kind: 'error', text: err.message }; // not saved: it would only fail later
    } else {
      saveGeminiKey(key);
      keyDraft = '';
      notice = { kind: 'warn', text: `Key saved, but it couldn’t be checked just now. ${err.message}` };
    }
  }
  busy = null;
  render();
}

const NAV: [View, string, keyof typeof ICONS][] = [
  ['scan', 'Scan', 'scan'], ['history', 'History', 'history'], ['profile', 'Profile', 'profile'], ['settings', 'Settings', 'settings'],
];

function render() {
  const body =
    view === 'welcome' ? welcomeView()
    : view === 'scan' ? scanView()
    : view === 'result' ? resultView()
    : view === 'compare' ? compareView()
    : view === 'profile' ? profileView()
    : view === 'history' ? historyView()
    : view === 'key' ? keyView()
    : settingsView();
  const activeTab = view === 'result' || view === 'compare' ? 'scan' : view === 'key' ? 'settings' : view;
  const chrome = !onboarding;
  app.innerHTML = `
    ${view === 'welcome' ? '' : `<header class="top"><span class="logo-mark">${icon('check')}</span><span class="logo">Greenlit</span></header>`}
    <main class="view view--${view} ${chrome ? '' : 'view--bare'}">${body}</main>
    ${chrome
      ? `<nav class="nav" aria-label="Main">
          ${NAV.map(([v, l, ic]) => `<button class="nav__item ${activeTab === v ? 'is-active' : ''}" data-action="nav" data-view="${v}">${icon(ic)}${l}</button>`).join('')}
        </nav>`
      : ''}`;
  if (view === 'result') fillMeter(animateScore);
  animateScore = false;
  const form = profileForm();
  formSnapshot = form ? formState(form) : '';
  enhanceImages();
  checkRecall();
  syncScanner();
}

// ---------- events ----------

app.addEventListener('click', (ev) => {
  const el = (ev.target as HTMLElement).closest<HTMLElement>('[data-action]');
  if (!el) {
    // Compare screen: tapping anywhere in a column opens that product's full result.
    const target = ev.target as HTMLElement;
    const cell = view === 'compare' && comparing ? target.closest<HTMLElement>('.cmp__row > :not(.cmp__blank)') : null;
    if (cell && !target.closest('a')) openResult(cell.previousElementSibling ? comparing!.b : comparing!.a, false);
    return;
  }
  const action = el.dataset.action;
  if (action !== 'delete-all' && deleteArmed) deleteArmed = false;

  switch (action) {
    case 'nav': {
      const next = el.dataset.view as View;
      const from = view;
      const open = () => {
        if (next === 'profile') {
          editing = null;
          draft = null;
          returnTo = from === 'result' ? 'result' : null;
        }
        go(next);
      };
      if (editorOpen()) void leaveEditor(open);
      else open();
      break;
    }
    case 'member-edit':
      // Straight to one person's profile, from the home screen or a result.
      editing = el.dataset.id ?? 'me';
      draft = null;
      returnTo = view === 'result' ? 'result' : null;
      go('profile');
      break;
    case 'profile-back':
      void leaveEditor(() => {
        render();
        window.scrollTo(0, 0);
      });
      break;
    case 'peek':
      peek = openPeek() === el.dataset.id ? 'none' : el.dataset.id ?? null;
      redrawKeepingInput();
      break;
    case 'member-pause':
      togglePause(el.dataset.id ?? '');
      break;
    case 'resume-all':
      paused.clear();
      render();
      showToast('Everyone is being checked again');
      break;
    case 'onboard-start':
      go('profile');
      break;
    case 'onboard-skip':
      finishOnboarding();
      go('scan');
      break;
    case 'scan-start':
      void beginScan();
      break;
    case 'scan-next':
      go('scan');
      void beginScan();
      break;
    case 'compare-start':
      if (current && kindOf(current) !== 'medicine') startCompare(current);
      break;
    case 'compare-open': {
      const p = comparing && (el.dataset.side === '1' ? comparing.b : comparing.a);
      if (p) openResult(p, false);
      break;
    }
    case 'compare-again':
      if (comparing) startCompare(comparing.a);
      break;
    case 'compare-cancel':
      compareFirst = null;
      redrawKeepingInput();
      break;
    case 'pick-start':
      picking = [];
      render();
      break;
    case 'pick-cancel':
      picking = null;
      render();
      break;
    case 'pick-toggle': {
      const key = el.dataset.key ?? '';
      if (!picking) break;
      if (picking.includes(key)) picking = picking.filter((k) => k !== key);
      else if (picking.length < 2) picking = [...picking, key];
      else {
        showToast('Two at a time. Untap one to change it.');
        break;
      }
      const top = window.scrollY;
      render();
      window.scrollTo(0, top);
      break;
    }
    case 'pick-compare': {
      const all = [...loadHistory().map((e) => e.product), ...loadPinned().map((i) => i.product)];
      const [a, b] = (picking ?? []).map((key) => all.find((p) => compareKey(p) === key));
      if (!a || !b) break;
      comparing = { a, b };
      go('compare');
      break;
    }
    case 'scan-stop':
      stopScanner();
      render();
      break;
    case 'scan-type':
      stopScanner();
      render();
      document.getElementById('barcode-input')?.focus();
      break;
    case 'scan-retry':
      stopScanner();
      void beginScan();
      break;
    case 'scan-torch': {
      const on = el.getAttribute('aria-pressed') !== 'true';
      void scanSession?.torch(on).then((now) => {
        el.setAttribute('aria-pressed', String(now));
        el.textContent = now ? 'Light on' : 'Light';
      });
      break;
    }
    case 'sample':
      void lookup(el.dataset.barcode ?? '', el.dataset.kind as OffKind | undefined);
      break;
    case 'demo':
      openResult(DEMO_PRODUCTS[Number(el.dataset.index)], true);
      break;
    case 'photo':
      requestPhoto('camera', el.dataset.for ?? null);
      break;
    case 'search-open':
      void lookup(el.dataset.barcode ?? '', el.dataset.kind as OffKind);
      break;
    case 'search-name': {
      // A barcode that isn't listed tells us nothing about the product, so the name has to be typed.
      const input = document.getElementById('barcode-input') as HTMLInputElement | null;
      if (input) {
        input.value = '';
        input.placeholder = 'Type the product’s name, e.g. brand and flavor';
        input.scrollIntoView({ block: 'center' });
        input.focus();
      }
      break;
    }
    case 'search-clear':
      search = null;
      notice = null;
      render();
      break;
    case 'member-select':
      editing = el.dataset.id ?? 'me';
      draft = null;
      notice = null;
      render();
      window.scrollTo(0, 0);
      break;
    case 'member-add':
      addMember(el.dataset.kind === 'person' ? 'person' : 'dog');
      break;
    case 'me-clear':
      void clearMine();
      break;
    case 'member-remove':
      void removeMember(el.dataset.id ?? '');
      break;
    case 'label-forget': {
      // The databases may know the product by now, or the recipe may have changed.
      const code = el.dataset.barcode ?? '';
      forgetLabel(code);
      void lookup(code);
      break;
    }
    case 'alts-load':
      void loadAlternatives();
      break;
    case 'alt-open':
      void lookup(el.dataset.barcode ?? '', 'food');
      break;
    case 'stack-add':
      if (current?.supplement && !stack.some((i) => i.id === stackId(current!))) {
        stack = [...stack, { id: stackId(current), name: current.name, perDay: current.supplement.perDay ?? 1, facts: current.supplement.facts }];
        saveStack(stack);
        stack = loadStack();
      }
      render();
      break;
    case 'stack-remove':
      stack = stack.filter((i) => i.id !== el.dataset.id);
      saveStack(stack);
      render();
      break;
    case 'ai-explain':
      void askAi();
      break;
    case 'ai-tip-dismiss':
      setFlag('aiTipDismissed');
      render();
      break;
    case 'photo-library':
      requestPhoto('library');
      break;
    case 'history-open': {
      const entry = loadHistory()[Number(el.dataset.index)];
      if (entry) openResult(entry.product, false);
      break;
    }
    case 'share': {
      const p = current;
      if (!p) break;
      void shareResult(p)
        .then((outcome) => {
          if (outcome === 'saved') showToast('Picture saved to your downloads');
        })
        .catch(() => showToast('Couldn’t make the picture. Please try again.'));
      break;
    }
    case 'pin-toggle': {
      const p = current;
      if (!p || p.source === 'demo') break;
      if (isPinned(p)) {
        unpinProduct(pinKey(p));
        render();
        showToast(`${p.name} removed from My products`, () => {
          pinProduct(p);
          if (view === 'result' || view === 'history') render();
        });
      } else {
        pinProduct(p);
        render();
        showToast(`${p.name} added to My products`);
      }
      break;
    }
    case 'alert-open': {
      const alert = loadAlerts().find((a) => a.id === el.dataset.id);
      const item = alert && loadPinned().find((i) => pinKey(i.product) === alert.key);
      if (item) openResult(item.product, false);
      break;
    }
    case 'alert-dismiss':
      saveAlerts(loadAlerts().filter((a) => a.id !== el.dataset.id));
      redrawKeepingInput();
      break;
    case 'history-tab':
      historyTab = el.dataset.tab === 'mine' ? 'mine' : 'recent';
      render();
      break;
    case 'pinned-open': {
      const item = loadPinned()[Number(el.dataset.index)];
      if (item) openResult(item.product, false);
      break;
    }
    case 'history-filter':
      historyFilter = el.dataset.filter as HistoryFilter;
      render();
      break;
    case 'install':
      void installEvent?.prompt().finally(() => {
        installEvent = null;
        render();
      });
      break;
    case 'install-dismiss':
      setFlag('installDismissed');
      render();
      break;
    case 'key-paste':
      navigator.clipboard
        ?.readText()
        .then((text) => {
          const input = document.getElementById('key-input') as HTMLInputElement | null;
          if (input) input.value = text.trim();
        })
        .catch(() => {
          notice = { kind: 'info', text: 'Couldn’t read the clipboard. Press and hold the box, then choose Paste.' };
          render();
        });
      break;
    case 'key-remove':
      saveGeminiKey('');
      notice = { kind: 'saved', text: 'Gemini key removed from this device.' };
      render();
      break;
    case 'delete-all':
      if (!deleteArmed) {
        deleteArmed = true;
        notice = null;
      } else {
        deleteAllData();
        profile = loadProfile();
        lang = loadLang();
        setLookupLang(lang);
        family = loadFamily();
        stack = loadStack();
        editing = null;
        draft = null;
        paused.clear();
        peek = null;
        hideToast();
        search = null;
        current = null;
        compareFirst = null;
        comparing = null;
        picking = null;
        deleteArmed = false;
        setFlag('onboarded'); // don't replay the welcome screen right after a wipe
        notice = { kind: 'saved', text: 'All your data was deleted from this device.' };
      }
      render();
      break;
  }
});

app.addEventListener('submit', (ev) => {
  ev.preventDefault();
  const form = ev.target as HTMLFormElement;
  switch (form.dataset.form) {
    case 'barcode':
      submitQuery(String(new FormData(form).get('barcode') ?? ''));
      break;
    case 'profile': {
      const wasOnboarding = onboarding;
      if (saveProfileFromForm(form)) afterProfileSave(wasOnboarding);
      break;
    }
    case 'key':
      void saveAndTestKey(String(new FormData(form).get('key') ?? ''));
      break;
  }
});

// Remember which fold-out sections are open ("toggle" does not bubble, so it is caught on the way down).
app.addEventListener('toggle', (ev) => {
  const d = ev.target as HTMLDetailsElement;
  const id = d.dataset?.fold;
  if (!id) return;
  if (d.open) openFolds.add(id);
  else openFolds.delete(id);
}, true);

// The Save button names who is being saved, as the name is typed.
app.addEventListener('input', (ev) => {
  const input = ev.target as HTMLInputElement;
  if (input.id !== 'member-name') return;
  const button = document.getElementById('save-btn');
  const name = input.value.trim();
  if (button) button.textContent = button.dataset.new === 'true' ? `Add ${name || button.dataset.noun}` : `Save ${name}`.trim();
  if (name) {
    input.removeAttribute('aria-invalid');
    const error = document.getElementById('name-error');
    if (error) error.textContent = '';
  }
});

// Offer "add to home screen" where the browser supports it (Android / desktop Chrome).
window.addEventListener('beforeinstallprompt', (ev) => {
  ev.preventDefault();
  installEvent = ev as InstallEvent;
  const typing = (document.getElementById('barcode-input') as HTMLInputElement | null)?.value;
  if ((view === 'scan' || view === 'settings') && !scanning && !busy && !typing) render();
});

// Camera must not keep running when the app goes to the background.
document.addEventListener('visibilitychange', () => {
  if (document.hidden && scanning) {
    stopScanner();
    render();
  }
  // Coming back to the app counts as opening it: pinned products that are due get re-checked.
  if (!document.hidden) void recheckMyProducts();
});

window.addEventListener('popstate', (ev) => {
  const target = (ev.state as { view?: View } | null)?.view ?? 'scan';
  if (editorOpen()) {
    // Back from one person's profile returns to the list of everyone, and never drops changes silently.
    history.pushState({ view: 'profile' }, '');
    void leaveEditor(() => {
      render();
      window.scrollTo(0, 0);
    });
    return;
  }
  const allowed = (target !== 'welcome' || onboarding) && (target !== 'result' || current !== null) && (target !== 'compare' || comparing !== null);
  go(allowed ? target : 'scan', false, true);
});
history.replaceState({ view }, '');

// Android's Back button in the store build: close the camera, else step back a screen, else leave the app.
if (isNativeApp()) {
  void NativeApp.addListener('backButton', () => {
    if (scanning) {
      stopScanner();
      render();
    } else if (view === 'scan' || view === 'welcome') {
      void NativeApp.exitApp();
    } else if (history.state?.view && history.length > 1) {
      history.back();
    } else {
      go('scan', false, true);
    }
  });
}

// The store build ships its files inside the app, so it needs no offline worker.
if (import.meta.env.PROD && 'serviceWorker' in navigator && !isNativeApp()) {
  void navigator.serviceWorker.register('./sw.js').catch(() => undefined);
}

render();

// Each time the app opens, once the first screen is up: re-check "My products".
setTimeout(() => void recheckMyProducts(), 2500);

// Local development only: http://localhost:<port>/#selftest runs a real label-photo check with the saved key.
if (import.meta.env.DEV && location.hash === '#selftest') void import('./selftest').then((m) => m.runSelfTest());
// Test copies only (VITE_DEVICE_TEST=1): run the on-device checks shortly after start.
if (import.meta.env.VITE_DEVICE_TEST === '1') setTimeout(() => void import('./devicetest').then((m) => m.runDeviceTest()), 2500);

// Get the camera decoder ready in the background once the first screen is up.
setTimeout(prewarmScanner, 1500);
