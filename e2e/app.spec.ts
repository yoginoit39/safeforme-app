import { expect, test } from '@playwright/test';
import { audit, FULL_PROFILE, lookup, mockNetwork, open, seed } from './helpers';

test.beforeEach(async ({ page }) => {
  await mockNetwork(page);
});

test('first run: welcome → profile → home', async ({ page }, info) => {
  await open(page, info);
  await expect(page.locator('.welcome h1')).toBeVisible();
  await audit(page, info, '01-welcome');

  await page.locator('[data-action="onboard-start"]').click();
  await expect(page.locator('.title')).toHaveText('What should we watch for?');
  await audit(page, info, '02-onboarding-profile');

  await page.locator('.opt', { hasText: 'Peanuts' }).click();
  await page.locator('.opt', { hasText: 'Halal' }).click();
  await page.locator('.opt', { hasText: 'Watch sugar closely' }).click();
  await page.locator('form[data-form="profile"] button[type=submit]').click();

  // The home screen names who is being scanned for, and shows what is set for them.
  // The pill says it at a glance; the details stay closed so the Scan button is near the top.
  await expect(page.locator('.pill')).toHaveText([/^You\s*peanut allergy \+2$/]);
  await expect(page.locator('.peek')).toHaveCount(0);
  await page.locator('.pill').click();
  await expect(page.locator('.peek')).toContainText('peanut allergy · halal · watch sugar closely');
  await page.locator('.pill').click();
  await expect(page.locator('.nav')).toBeVisible();
  await audit(page, info, '03-home-first-time');

  // The profile really was saved.
  await page.reload();
  await page.locator('.pill').click();
  await expect(page.locator('.peek')).toContainText('peanut allergy · halal · watch sugar closely');
});

test('barcode → verdict → score, for each kind of answer', async ({ page }, info) => {
  await seed(page, { allergies: ['tree-nuts'], rules: [], watch: ['diabetes'], goal: 'none' });
  await open(page, info);

  await lookup(page, '3017620422003');
  await expect(page.locator('.verdict__title')).toHaveText('Not for you');
  await expect(page.locator('.verdict__reasons')).toContainText('tree nuts');
  await expect(page.locator('#score-num')).toHaveText('0');
  await expect(page.locator('.reasons')).toContainText('High sugar for your sugar watch');
  await expect(page.locator('.legal')).toContainText('Open Food Facts');
  await expect(page.locator('.legal')).toContainText('Not medical advice');
  await audit(page, info, '04-result-not-safe');

  await lookup(page, '8076800195057');
  // An allergy is in the profile: the app reports what it checked and never promises "safe".
  await expect(page.locator('.verdict__title')).toHaveText('No allergens found');
  await expect(page.locator('.verdict__reasons')).toContainText('Tree nuts are not in the ingredient list');
  await expect(page.locator('.verdict__warning').first()).toContainText('read the pack every time');
  await expect(page.locator('.verdict__action')).toContainText('Check against my pack');
  await expect(page.locator('#score-num')).toHaveText('90');
  await audit(page, info, '05-result-safe');

  await lookup(page, '2222222222222');
  await expect(page.locator('.verdict__title')).toHaveText('Check the label');
  await expect(page.locator('.verdict__action')).toBeVisible();
  await expect(page.locator('.score__none')).toBeVisible();
  await audit(page, info, '06-result-no-data');

  // One tap to the next scan.
  await page.locator('[data-action="scan-next"]').click();
  await expect(page.locator('#barcode-input')).toBeVisible();
});

test('worst case: every profile option on, longest product', async ({ page }, info) => {
  await seed(page, FULL_PROFILE);
  await open(page, info);
  await audit(page, info, '07-home-full-profile');

  await lookup(page, '1111111111111');
  await expect(page.locator('.verdict__title')).toHaveText('Not for you');
  expect(await page.locator('.verdict__reasons li').count()).toBeGreaterThan(8);
  await audit(page, info, '08-result-worst-case');

  await page.locator('.nav__item[data-view="profile"]').click();
  await page.locator('.who', { hasText: 'You' }).click();
  // The nine major US allergens come first, in the FDA's order; the others stay available below.
  await expect(page.locator('#allergies-major .opt')).toHaveText(['Milk', 'Eggs', 'Fish', 'Shellfish', 'Tree nuts', 'Peanuts', 'Wheat / gluten', 'Soy', 'Sesame']);
  await expect(page.locator('#allergies-other .opt')).toHaveText(['Celery', 'Mustard', 'Lupin', 'Sulfites']);
  await expect(page.locator('form[data-form="profile"]')).toContainText('Celiac / gluten-free');
  await expect(page.locator('form[data-form="profile"]')).not.toContainText(/Coeliac|Sulphites/);
  // Every saved choice is still ticked.
  await expect(page.locator('input[name="allergies"]:checked')).toHaveCount(13);
  await audit(page, info, '09-profile-full');
});

test('home with history, history filters, settings, key guide', async ({ page }, info) => {
  await seed(page, { allergies: ['milk'], rules: ['halal'], watch: [], goal: 'build-muscle' });
  await open(page, info);
  for (const code of ['3017620422003', '5449000000996', '8076800195057', '1111111111111']) {
    await lookup(page, code);
    await expect(page.locator('.verdict__title')).toBeVisible();
  }
  await page.locator('.nav__item[data-view="scan"]').click();
  await expect(page.locator('.stat__num').first()).toHaveText('4');
  await expect(page.locator('.recent .hist')).toHaveCount(3);
  await audit(page, info, '10-home-with-history');

  await page.locator('.nav__item[data-view="history"]').click();
  await expect(page.locator('.hist')).toHaveCount(4);
  await audit(page, info, '11-history');
  // The filters say what was found, never "safe".
  await expect(page.locator('[data-action="history-filter"]')).toHaveText([/^All 4$/, /^Nothing flagged 1$/, /^Flagged \d$/, /^Check label \d$/]);
  await page.locator('[data-action="history-filter"][data-filter="clear"]').click();
  await expect(page.locator('.hist')).toHaveCount(1);
  await page.locator('.hist').first().click();
  await expect(page.locator('.verdict__title')).toHaveText('No allergens found');

  await page.locator('.nav__item[data-view="settings"]').click();
  await audit(page, info, '12-settings');

  await page.locator('[data-action="nav"][data-view="key"]').click();
  await expect(page.locator('.steps li')).toHaveCount(4);
  await audit(page, info, '13-key-guide');

  // Deleting data really clears it.
  await page.locator('.nav__item[data-view="settings"]').click();
  await page.locator('[data-action="delete-all"]').click();
  await page.locator('[data-action="delete-all"]').click();
  expect(await page.evaluate(() => [localStorage.getItem('safescan.profile.v1'), localStorage.getItem('safescan.history.v1')])).toEqual([null, null]);
});

test('messages: not found, offline, bad input, no key', async ({ page }, info) => {
  await seed(page);
  await open(page, info);

  await lookup(page, '9999999999999');
  await expect(page.locator('.notice')).toContainText('Product not in the database');
  await audit(page, info, '14-not-found');
  // A miss offers a search by name in one tap: another pack size may be listed under another barcode.
  await page.locator('.notice [data-action="search-name"]').click();
  await expect(page.locator('#barcode-input')).toBeFocused();
  await expect(page.locator('#barcode-input')).toHaveAttribute('placeholder', /product’s name/);
  await page.locator('#barcode-input').fill('cream');
  await page.locator('form[data-form="barcode"] button[type=submit]').click();
  await expect(page.locator('.search .hist')).toHaveCount(3);

  await lookup(page, '4040404040404');
  await expect(page.locator('.notice')).toContainText('Couldn’t reach the product databases');
  await audit(page, info, '15-offline-error');

  await lookup(page, '12');
  await expect(page.locator('.notice')).toContainText('doesn’t look like a barcode');

  // Demo products need no network at all.
  await page.locator('details.samples summary, .samples--open').first().click();
  await page.locator('[data-action="demo"]').first().click();
  await expect(page.locator('.verdict__title')).toBeVisible();
  await expect(page.locator('.legal')).toContainText('demo data');

  // No key → guide, and nothing is sent to Google.
  let googleCalls = 0;
  await page.route('https://generativelanguage.googleapis.com/**', (route) => { googleCalls++; return route.abort(); });
  await page.locator('.nav__item[data-view="scan"]').click();
  await page.locator('[data-action="photo"]').click();
  await expect(page.locator('.title')).toContainText('AI extras');
  expect(googleCalls).toBe(0);
});

test('camera scan reads a barcode (on-device decoder)', async ({ page }, info) => {
  await seed(page);
  // A fake camera: a canvas showing a real EAN-13 barcode, handed to the app as the camera feed.
  await page.addInitScript(() => {
    const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
    const G = L.map((c) => [...c].reverse().map((b) => (b === '1' ? '0' : '1')).join(''));
    const R = L.map((c) => [...c].map((b) => (b === '1' ? '0' : '1')).join(''));
    const P = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];
    const code = '5449000000996';
    const d = [...code].map(Number);
    let bits = '101';
    for (let i = 1; i <= 6; i++) bits += (P[d[0]][i - 1] === 'L' ? L : G)[d[i]];
    bits += '01010';
    for (let i = 7; i <= 12; i++) bits += R[d[i]];
    bits += '101';
    const fake = async () => {
      const c = document.createElement('canvas');
      c.width = 1280; c.height = 720;
      const ctx = c.getContext('2d')!;
      const draw = () => {
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.fillStyle = '#000';
        const m = 6, x0 = (c.width - bits.length * m) / 2;
        [...bits].forEach((b, i) => { if (b === '1') ctx.fillRect(x0 + i * m, 240, m, 240); });
      };
      draw(); setInterval(draw, 100);
      return c.captureStream(10);
    };
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: fake }, configurable: true });
    // Force the path iPhones use: no built-in barcode detector.
    Object.defineProperty(window, 'BarcodeDetector', { value: undefined, configurable: true });
  });
  await open(page, info);
  await page.locator('[data-action="scan-start"]').click();
  await expect(page.locator('.scanner')).toBeVisible();
  await audit(page, info, '16-scanner');
  await expect(page.locator('.product__name')).toHaveText('Coca-Cola Original', { timeout: 20_000 });
});

test('label photo with a key → verdict; key only goes to Google', async ({ page }, info) => {
  await seed(page, { allergies: [], rules: ['halal'], watch: ['diabetes'], goal: 'none' }, 'TEST-KEY-123');
  const seen: { host: string; key: string | undefined }[] = [];
  page.on('request', (r) => { const k = r.headers()['x-goog-api-key']; if (k || r.url().includes('TEST-KEY-123')) seen.push({ host: new URL(r.url()).host, key: k }); });
  const aiRequests: string[] = [];
  await page.route('https://generativelanguage.googleapis.com/**', (route) => {
    const sent = route.request().postData() ?? '';
    if (!sent.includes('inline_data')) {
      aiRequests.push(sent);
      return route.fulfill({ json: { candidates: [{ content: { parts: [{ text: JSON.stringify({
        overview: 'Mostly sugar and glucose syrup set with gelatine. Very sweet, with little else nutritionally.',
        ingredients: [
          { name: 'Glucose syrup', what: 'A liquid sugar made from starch, used for sweetness and chewiness.', note: 'Counts as added sugar.' },
          { name: 'Citric acid', what: 'A common acid that adds sharpness and helps preserve.', note: null },
        ],
      }) }] } }] } });
    }
    return route.fulfill({ json: { candidates: [{ content: { parts: [{ text: JSON.stringify({
      product_name: 'Gummy Sweets', ingredients_text: 'Glucose syrup, sugar, pork gelatine, citric acid',
      allergens: [], nutriments: { sugars: 52, salt: 0.05, saturated_fat: 0, fat: 0.2, protein: 6, fiber: null, kcal: 340 },
      contains_pork: true, contains_alcohol: false, contains_gelatin: true, halal_certified: null, kosher_certified: null,
    }) }] } }] } });
  });
  await open(page, info);
  // a real (tiny) PNG, as if taken by the camera
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC', 'base64');
  const label = { name: 'label.png', mimeType: 'image/png', buffer: png };
  // Press the real button on the home screen and answer the file chooser it opens.
  let chooser = page.waitForEvent('filechooser');
  await page.locator('.view--scan [data-action="photo"]').click();
  await (await chooser).setFiles(label);
  await expect(page.locator('.verdict__title')).toHaveText('Not for you', { timeout: 20_000 });

  // AI explanation: one tap, clearly labelled, and the user's profile is NOT sent to Google.
  await page.locator('[data-action="ai-explain"]').click();
  await expect(page.locator('.ai')).toContainText('Glucose syrup', { timeout: 20_000 });
  await expect(page.locator('.ai')).toContainText('it can be wrong');
  expect(aiRequests).toHaveLength(1);
  expect(aiRequests[0]).toContain('Glucose syrup, sugar, pork gelatine');
  expect(aiRequests[0]).not.toMatch(/halal|diabetes|sugar-strict|watch sugar|allerg/i);
  await audit(page, info, '18-result-with-ai-explanation');

  // The same button on the "label photos are on" screen must work too (it once did nothing).
  await page.locator('.nav__item[data-view="settings"]').click();
  await page.locator('[data-action="nav"][data-view="key"]').click();
  chooser = page.waitForEvent('filechooser');
  await page.locator('.view--key [data-action="photo"]').click();
  await (await chooser).setFiles(label);
  await expect(page.locator('.tag--photo')).toBeVisible({ timeout: 20_000 });

  // And the "choose a photo" alternative.
  await page.locator('.nav__item[data-view="scan"]').click();
  chooser = page.waitForEvent('filechooser');
  await page.locator('.view--scan [data-action="photo-library"]').click();
  await (await chooser).setFiles(label);
  await expect(page.locator('.verdict__title')).toHaveText('Not for you', { timeout: 20_000 });
  await expect(page.locator('.verdict__reasons')).toContainText('pork');
  await expect(page.locator('.tag--photo')).toHaveText('From your label photo');
  await audit(page, info, '17-result-from-photo');
  expect(seen.length).toBeGreaterThan(0);
  expect(seen.every((s) => s.host === 'generativelanguage.googleapis.com')).toBe(true);
});

test('family, pets, cosmetics, pet food and search by name', async ({ page }, info) => {
  await seed(page, { allergies: ['peanuts'], rules: [], watch: [], goal: 'none', skin: ['fragrance'] });
  await open(page, info);

  // Add a person with their own allergy.
  await page.locator('.nav__item[data-view="profile"]').click();
  await page.locator('[data-action="member-add"][data-kind="person"]').click();
  await page.locator('#member-name').fill('Aisha');
  await page.locator('.opt', { hasText: /^\s*Milk\s*$/ }).click();
  await page.locator('form[data-form="profile"] button[type=submit]').click();
  // Saving returns to the list, where the new person and what was set for them can be seen.
  await expect(page.locator('.toast')).toContainText('Aisha added');
  await expect(page.locator('.who', { hasText: 'Aisha' })).toContainText('milk allergy');
  await audit(page, info, '20-family-person');

  // Add a pet: its own group, its own short form.
  await page.locator('[data-action="member-add"][data-kind="dog"]').click();
  await page.locator('#member-name').fill('Rex');
  await page.locator('form[data-form="profile"] button[type=submit]').click();
  await expect(page.locator('.members__group').nth(1).locator('.who')).toContainText('Rex');
  await audit(page, info, '21-family-pet');

  // It survives a reload.
  await page.reload();
  await page.locator('.nav__item[data-view="profile"]').click();
  await expect(page.locator('.who', { hasText: 'Aisha' })).toBeVisible();

  // One food scan, checked for everyone. Nutella has milk (Aisha) and cocoa (Rex), but no peanuts.
  await lookup(page, '3017620422003');
  await expect(page.locator('.fam__row', { hasText: 'Aisha' })).toContainText('Not suitable');
  await expect(page.locator('.fam__row', { hasText: 'Rex (dog)' })).toContainText('Not suitable');
  await expect(page.locator('.fam__row', { hasText: 'Rex (dog)' })).toContainText('chocolate');
  await audit(page, info, '22-result-family');

  // Cosmetics: found in the beauty database, no score, flagged ingredients with sources.
  await lookup(page, '3600000000017');
  await expect(page.locator('.verdict__title')).toHaveText('Not for you');
  await expect(page.locator('.verdict__reasons')).toContainText('fragrance allergy');
  await expect(page.locator('#score-num')).toHaveCount(0);
  await expect(page.locator('.notable')).toContainText('Lilial');
  await expect(page.locator('.notable')).toContainText('EU Regulation 2021/1902');
  // The source is a link to the rule itself, not just a name.
  await expect(page.locator('.notable a[href="https://eur-lex.europa.eu/eli/reg/2021/1902/oj"]').first()).toBeVisible();
  await expect(page.locator('.legal a[href="./how.html"]')).toBeVisible();
  await expect(page.locator('.legal')).toContainText('not a judgment of the product or its maker');
  await expect(page.locator('.legal')).toContainText('Open Beauty Facts');
  await audit(page, info, '23-result-cosmetics');

  // Pet food: judged for the pet, not the person.
  await lookup(page, '7600000000012');
  await expect(page.locator('.verdict__title')).toHaveText('No toxins found');
  await expect(page.locator('.legal')).toContainText('Not veterinary advice');
  await expect(page.locator('.legal')).toContainText('Open Pet Food Facts');
  await audit(page, info, '24-result-petfood');

  // Search by name: one list across food, cosmetics and pet food; tapping a hit runs the normal check.
  await lookup(page, 'cream');
  await expect(page.locator('.search .hist')).toHaveCount(3);
  await audit(page, info, '25-search-results');
  await page.locator('.search .hist', { hasText: 'Radiance Night Cream' }).click();
  await expect(page.locator('.product__name')).toHaveText('Radiance Night Cream');

  await lookup(page, 'zzzz');
  await expect(page.locator('.notice')).toContainText('Nothing found');

  // Removing a member works.
  await page.locator('.nav__item[data-view="profile"]').click();
  await page.locator('.who', { hasText: 'Rex' }).click();
  await page.locator('[data-action="member-remove"]').click();
  await page.locator('.sheet button[data-id="remove"]').click();
  await expect(page.locator('.who', { hasText: 'Rex' })).toHaveCount(0);
});

/**
 * Profiles must never leave the user guessing: was it saved, who is on the list, who is being scanned for.
 * Every path is walked: add, cancel, a missing name, edit, leaving with changes, pause, remove and undo.
 */
test('profiles: add, cancel, edit, pause, remove and undo, for people and pets', async ({ page }, info) => {
  await seed(page, { allergies: ['peanuts'], rules: [], watch: [], goal: 'none', skin: [] });
  await open(page, info);
  const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('safescan.family.v1') ?? '[]') as { name: string; kind: string }[]);
  const nav = (v: string) => page.locator(`.nav__item[data-view="${v}"]`).click();
  const save = () => page.locator('form[data-form="profile"] button[type=submit]').click();

  // The Profile screen opens as a list of everyone, with what is set for each.
  await nav('profile');
  await expect(page.locator('.title')).toHaveText('Profiles');
  await expect(page.locator('.who')).toHaveCount(1);
  await expect(page.locator('.who').first()).toContainText('You');
  await expect(page.locator('.who').first()).toContainText('peanut allergy');
  await audit(page, info, '40-profiles-list');

  // Starting to add someone stores nothing. Going back with nothing typed asks nothing.
  await page.locator('[data-action="member-add"][data-kind="person"]').click();
  await expect(page.locator('.title')).toHaveText('Add a person');
  await expect(page.locator('#save-btn')).toHaveText('Add person');
  expect(await stored()).toEqual([]);
  await audit(page, info, '41-profile-new-person');
  await page.locator('[data-action="profile-back"]').click();
  await expect(page.locator('.sheet')).toHaveCount(0);
  await expect(page.locator('.title')).toHaveText('Profiles');
  expect(await stored()).toEqual([]);

  // Saving without a name says what is missing and stores nothing.
  await page.locator('[data-action="member-add"][data-kind="person"]').click();
  await save();
  await expect(page.locator('#name-error')).toContainText('Give this person a name');
  expect(await stored()).toEqual([]);

  // With something typed, going back asks first. "Keep editing" keeps it, "Discard" drops it.
  await page.locator('#member-name').fill('Dad');
  await expect(page.locator('#save-btn')).toHaveText('Add Dad');
  await expect(page.locator('#name-error')).toHaveText('');
  await page.locator('[data-action="profile-back"]').click();
  await expect(page.locator('.sheet h2')).toHaveText('Save changes to Dad?');
  await page.locator('.sheet button[data-id="cancel"]').click();
  await expect(page.locator('#member-name')).toHaveValue('Dad');
  await page.locator('[data-action="profile-back"]').click();
  await page.locator('.sheet button[data-id="discard"]').click();
  await expect(page.locator('.title')).toHaveText('Profiles');
  await expect(page.locator('.who')).toHaveCount(1);
  expect(await stored()).toEqual([]);

  // Adding for real: a confirmation, and the person is on the list with what was set.
  await page.locator('[data-action="member-add"][data-kind="person"]').click();
  await page.locator('#member-name').fill('Dad');
  await page.locator('.opt', { hasText: 'Watch sugar closely' }).click();
  await save();
  await expect(page.locator('.toast')).toContainText('Dad added');
  await expect(page.locator('.title')).toHaveText('Profiles');
  await expect(page.locator('.who', { hasText: 'Dad' })).toContainText('watch sugar closely');
  expect((await stored()).map((m) => m.name)).toEqual(['Dad']);

  // A child shows their age on the list.
  await page.locator('[data-action="member-add"][data-kind="person"]').click();
  await page.locator('#member-name').fill('Mia');
  await page.locator('.opt', { hasText: 'Age 2–3' }).click();
  await save();
  await expect(page.locator('.who', { hasText: 'Mia' })).toContainText('Age 2–3');

  // A pet: its own group, and its animal on the card.
  await page.locator('[data-action="member-add"][data-kind="dog"]').click();
  await expect(page.locator('.title')).toHaveText('Add a pet');
  await page.locator('#member-name').fill('Tom');
  await page.locator('.opt', { hasText: 'Cat' }).click();
  await save();
  await expect(page.locator('.toast')).toContainText('Tom added');
  await expect(page.locator('.members__group').nth(1).locator('.who')).toContainText('Cat');
  await audit(page, info, '42-profiles-list-family');

  // Editing: leaving with changes offers to save them, and saving confirms.
  await page.locator('.who', { hasText: 'Dad' }).click();
  await expect(page.locator('.title')).toHaveText('Edit Dad');
  await page.locator('#member-name').fill('Papa');
  await page.locator('[data-action="profile-back"]').click();
  await audit(page, info, '43-profile-unsaved-question');
  await page.locator('.sheet button[data-id="save"]').click();
  await expect(page.locator('.toast')).toContainText('Papa saved');
  await expect(page.locator('.who', { hasText: 'Papa' })).toContainText('watch sugar closely');
  expect((await stored()).map((m) => m.name)).toEqual(['Papa', 'Mia', 'Tom']);

  // Opening and closing without a change asks nothing. The phone's Back button returns to the list.
  await page.locator('.who', { hasText: 'Papa' }).click();
  await page.goBack();
  await expect(page.locator('.sheet')).toHaveCount(0);
  await expect(page.locator('.title')).toHaveText('Profiles');

  // Leaving through the tab bar with unsaved changes also asks; discarding leaves the profile as it was.
  await page.locator('.who', { hasText: 'Papa' }).click();
  await page.locator('.opt', { hasText: 'Halal' }).click();
  await nav('scan');
  await expect(page.locator('.sheet h2')).toHaveText('Save changes to Papa?');
  await page.locator('.sheet button[data-id="discard"]').click();

  // Home: "Scanning for" names everyone.
  await expect(page.locator('.pill')).toHaveText([/^You$/, /^Papa$/, /^Mia\s*2–3$/, /^Tom\s*cat$/]);
  await page.locator('.pill', { hasText: 'Papa' }).click();
  await expect(page.locator('.peek')).toContainText('watch sugar closely');
  await expect(page.locator('.peek')).not.toContainText('halal');
  await audit(page, info, '44-home-scanning-for');

  // Everyone is checked: Coca-Cola is flagged for Papa's sugar watch.
  await lookup(page, '5449000000996');
  await expect(page.locator('.fam__row', { hasText: 'Papa' })).toContainText('Not ideal');
  await expect(page.locator('.paused-note')).toHaveCount(0);

  // Pausing Papa: the name stays on the home screen marked paused, and results say he was left out.
  // Papa's details are still open from before; a second tap on the name would close them.
  await nav('scan');
  await expect(page.locator('.peek')).toContainText('Papa');
  await page.locator('[data-action="member-pause"]').click();
  await expect(page.locator('.toast')).toContainText('Papa paused');
  await expect(page.locator('.pill.is-paused')).toContainText('Papa');
  await audit(page, info, '45-home-paused');
  await lookup(page, '5449000000996');
  await expect(page.locator('.fam__row', { hasText: 'Papa' })).toHaveCount(0);
  await expect(page.locator('.paused-note')).toContainText('Papa');
  await audit(page, info, '46-result-paused');
  await page.locator('[data-action="resume-all"]').click();
  await expect(page.locator('.fam__row', { hasText: 'Papa' })).toContainText('Not ideal');

  // "Edit" from the home screen opens that person directly.
  await nav('scan');
  await page.locator('.pill', { hasText: 'Mia' }).click();
  await page.locator('.peek [data-action="member-edit"]').click();
  await expect(page.locator('.title')).toHaveText('Edit Mia');
  await page.locator('[data-action="profile-back"]').click();

  // Removing asks first. "Keep" keeps.
  await page.locator('.who', { hasText: 'Tom' }).click();
  await page.locator('[data-action="member-remove"]').click();
  await expect(page.locator('.sheet h2')).toHaveText('Remove Tom?');
  await audit(page, info, '47-profile-remove-question');
  await page.locator('.sheet button[data-id="cancel"]').click();
  await expect(page.locator('.title')).toHaveText('Edit Tom');
  expect((await stored()).map((m) => m.name)).toEqual(['Papa', 'Mia', 'Tom']);

  // Removing confirms, and Undo brings them back in the same place.
  await page.locator('[data-action="profile-back"]').click();
  await page.locator('.who', { hasText: 'Mia' }).click();
  await page.locator('[data-action="member-remove"]').click();
  await page.locator('.sheet button[data-id="remove"]').click();
  await expect(page.locator('.toast')).toContainText('Mia removed');
  await expect(page.locator('.who', { hasText: 'Mia' })).toHaveCount(0);
  expect((await stored()).map((m) => m.name)).toEqual(['Papa', 'Tom']);
  await page.locator('.toast__undo').click();
  await expect(page.locator('.who', { hasText: 'Mia' })).toContainText('Age 2–3');
  expect((await stored()).map((m) => m.name)).toEqual(['Papa', 'Mia', 'Tom']);

  // Removed for good, and it stays that way after a restart.
  await page.locator('.who', { hasText: 'Mia' }).click();
  await page.locator('[data-action="member-remove"]').click();
  await page.locator('.sheet button[data-id="remove"]').click();
  await page.reload();
  await nav('profile');
  await expect(page.locator('.who')).toHaveCount(3);
  await expect(page.locator('.who', { hasText: 'Mia' })).toHaveCount(0);

  // The user's own profile: saving confirms and the list shows the change.
  await page.locator('.who', { hasText: 'You' }).click();
  await expect(page.locator('.title')).toHaveText('Your profile');
  await page.locator('.opt', { hasText: 'Vegetarian' }).click();
  await save();
  await expect(page.locator('.toast')).toContainText('Your profile saved');
  await expect(page.locator('.who', { hasText: 'You' })).toContainText('peanut allergy · vegetarian');
});


/**
 * The complaint that fills other scanner apps' reviews: "scans one item, then I have to close the
 * app to scan the next". These tests scan product after product without ever reloading.
 */
const fakeCamera = () => {
  const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
  const G = L.map((c) => [...c].reverse().map((b) => (b === '1' ? '0' : '1')).join(''));
  const R = L.map((c) => [...c].map((b) => (b === '1' ? '0' : '1')).join(''));
  const P = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];
  const w = window as any;
  w.__bits = '';
  w.__streams = [];
  w.__hang = false;
  w.__setCode = (code: string) => {
    if (!code) { w.__bits = ''; return; }
    const d = [...code].map(Number);
    let bits = '101';
    for (let i = 1; i <= 6; i++) bits += (P[d[0]][i - 1] === 'L' ? L : G)[d[i]];
    bits += '01010';
    for (let i = 7; i <= 12; i++) bits += R[d[i]];
    w.__bits = bits + '101';
  };
  const fake = () => {
    if (w.__hang) return new Promise(() => undefined); // a camera that never answers
    const c = document.createElement('canvas');
    c.width = 1280; c.height = 720;
    const ctx = c.getContext('2d')!;
    let n = 0;
    const draw = () => {
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, 4, 4 + (n++ % 2)); // keeps the picture changing, like a real camera
      const bits: string = w.__bits;
      const m = 6, x0 = (c.width - bits.length * m) / 2;
      [...bits].forEach((b, i) => { if (b === '1') ctx.fillRect(x0 + i * m, 240, m, 240); });
    };
    draw(); setInterval(draw, 100);
    const stream = c.captureStream(10);
    w.__streams.push(stream);
    return Promise.resolve(stream);
  };
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: fake }, configurable: true });
  Object.defineProperty(window, 'BarcodeDetector', { value: undefined, configurable: true });
};
const camerasStillOn = (page: import('@playwright/test').Page) =>
  page.evaluate(() => (window as any).__streams.filter((s: MediaStream) => s.getTracks().some((t) => t.readyState === 'live')).length);

test('scanner: four products in a row, no restart needed, camera released every time', async ({ page }, info) => {
  await seed(page);
  await page.addInitScript(fakeCamera);
  await open(page, info);

  const scan = async (code: string, name: string, how: 'scan-start' | 'scan-next') => {
    await page.evaluate((c) => (window as any).__setCode(c), code);
    await page.locator(`[data-action="${how}"]`).click();
    await expect(page.locator('.product__name')).toHaveText(name, { timeout: 20_000 });
    expect(await camerasStillOn(page), 'camera must be released after a scan').toBe(0);
  };
  await scan('5449000000996', 'Coca-Cola Original', 'scan-start');
  await scan('3017620422003', 'Nutella', 'scan-next');
  await scan('8076800195057', 'Spaghetti Nº5', 'scan-next');
  await scan('5449000000996', 'Coca-Cola Original', 'scan-next'); // the same product again
  expect(await page.evaluate(() => (window as any).__streams.length)).toBe(4); // a fresh camera each time
});

test('scanner: survives the screen being redrawn mid-scan, and cancel then scan again works', async ({ page }, info) => {
  await seed(page);
  await page.addInitScript(fakeCamera);
  await open(page, info);

  // A slow answer that lands mid-scan: ask for others on the shelf, then tap "Scan next" before it arrives.
  await page.route('https://world.openfoodfacts.org/api/v2/search**', async (route) => {
    await new Promise((r) => setTimeout(r, 2500));
    await route.fulfill({ json: { products: [] } });
  });
  await lookup(page, '3017620422003');
  await page.locator('[data-action="alts-load"]').click();
  await page.locator('[data-action="scan-next"]').click();
  await expect(page.locator('.scanner')).toBeVisible();
  const firstBox = await page.locator('#scan-video').elementHandle();
  // The answer arrives and the app redraws: the video box on screen is now a different one.
  await expect.poll(() => page.evaluate((old) => document.getElementById('scan-video') !== old, firstBox), { timeout: 15_000 }).toBe(true);
  await expect(page.locator('.scanner')).toBeVisible();
  // The live picture must have moved into the NEW box, or the scan can never finish.
  // Checked straight away: a viewfinder that goes black for seconds is a broken scanner to the person holding it.
  await expect.poll(() => page.evaluate(() => !!(document.getElementById('scan-video') as HTMLVideoElement)?.srcObject), { timeout: 1500 }).toBe(true);
  await page.evaluate(() => (window as any).__setCode('5449000000996'));
  await expect(page.locator('.product__name')).toHaveText('Coca-Cola Original', { timeout: 20_000 });
  expect(await camerasStillOn(page)).toBe(0);

  // Cancel half-way, then scan again straight away.
  await page.evaluate(() => (window as any).__setCode(''));
  await page.locator('[data-action="scan-next"]').click();
  await expect(page.locator('.scanner')).toBeVisible();
  await page.locator('[data-action="scan-stop"]').click();
  await expect(page.locator('.scanner')).toHaveCount(0);
  expect(await camerasStillOn(page)).toBe(0);
  await page.evaluate(() => (window as any).__setCode('8076800195057'));
  await page.locator('[data-action="scan-start"]').click();
  await expect(page.locator('.product__name')).toHaveText('Spaghetti Nº5', { timeout: 20_000 });
});

test('scanner: a slow read offers help, and a camera that never answers does not hang the app', async ({ page }, info) => {
  await seed(page);
  await page.addInitScript(fakeCamera);
  await open(page, info);

  // Nothing readable in view: after a few seconds the app offers a way out instead of sitting there.
  await page.locator('[data-action="scan-start"]').click();
  await expect(page.locator('#scan-help')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('#scan-help-text')).toContainText('Not reading it?');
  await audit(page, info, '23-scanner-help');
  await page.locator('[data-action="scan-type"]').click();
  await expect(page.locator('.scanner')).toHaveCount(0);
  await expect(page.locator('#barcode-input')).toBeFocused();
  expect(await camerasStillOn(page)).toBe(0);

  // The camera never answers at all.
  await page.evaluate(() => { (window as any).__hang = true; });
  await page.locator('[data-action="scan-start"]').click();
  await expect(page.locator('.notice')).toContainText('The camera didn’t open', { timeout: 15_000 });
  await expect(page.locator('.scanner')).toHaveCount(0);

  // And the very next scan works.
  await page.evaluate(() => { (window as any).__hang = false; (window as any).__setCode('8076800195057'); });
  await page.locator('[data-action="scan-start"]').click();
  await expect(page.locator('.product__name')).toHaveText('Spaghetti Nº5', { timeout: 20_000 });
});

/**
 * My products: pinned from a result, kept apart from history, re-checked when the app opens.
 * Only two things may put an alert on the home screen: a recall, and a recipe change that hits the profile.
 */
test('my products: pin, list, and alerts for a recall and a recipe change', async ({ page }, info) => {
  await seed(page, { allergies: [], rules: [], watch: ['no-caffeine'], goal: 'none' });
  const product = (barcode: string, name: string, ingredientsText: string) => ({ barcode, name, allergens: [], traces: [], labels: [], ingredientsText, ingredientLangs: ['en'], kind: 'food', source: 'openfoodfacts' });
  const old = Date.now() - 3 * 24 * 60 * 60 * 1000;
  await page.addInitScript(
    ([list]) => {
      if (!localStorage.getItem('safescan.pinned.v1')) localStorage.setItem('safescan.pinned.v1', list);
    },
    [JSON.stringify([
      // Pinned when the recipe had no caffeine; the database now lists caffeine, which this profile avoids.
      { product: product('5449000000996', 'Coca-Cola Original', 'Carbonated water, sugar, colour (caramel E150d), phosphoric acid'), pinnedAt: old, checkedAt: old },
      // Pinned and since recalled.
      { product: product('012345678905', 'Crunchy Peanut Bites', 'Peanuts, sugar, salt'), pinnedAt: old, checkedAt: old },
      // Pinned, recipe changed (water added), but nothing this profile cares about: must stay silent.
      { product: product('8076800195057', 'Spaghetti Nº5', 'Durum wheat semolina'), pinnedAt: old, checkedAt: old },
    ])] as const,
  );
  await page.route('https://api.fda.gov/**', (route) =>
    route.request().url().includes('0%2012345%2067890%205') || route.request().url().includes('0 12345 67890 5')
      ? route.fulfill({ json: { results: [{ product_description: 'Crunchy Peanut Bites, UPC 0 12345 67890 5', code_info: 'Lot 7781', recall_initiation_date: '20261102', recalling_firm: 'Acme Snacks', reason_for_recall: 'Product may contain undeclared milk.', status: 'Ongoing' }] } })
      : route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND' } } }),
  );
  await open(page, info);

  // The re-check runs by itself shortly after opening. Two alerts, at the top of the home screen.
  await expect(page.locator('.alert')).toHaveCount(2, { timeout: 15_000 });
  await expect(page.locator('.alert--recall')).toContainText('Recall notice: Crunchy Peanut Bites');
  await expect(page.locator('.alert--recall')).toContainText('undeclared milk');
  await expect(page.locator('.alert--recall')).toContainText('lot number');
  await expect(page.locator('.alert--recipe')).toContainText('Recipe changed: Coca-Cola Original');
  await expect(page.locator('.alert--recipe')).toContainText(/caffeine/i);
  await expect(page.locator('.alerts')).not.toContainText('Spaghetti');
  expect(await page.locator('.alerts').evaluate((el) => el.compareDocumentPosition(document.querySelector('.title')!) & Node.DOCUMENT_POSITION_FOLLOWING)).toBeTruthy();
  await audit(page, info, '50-home-alerts');

  // An alert opens the product, now with the new recipe.
  await page.locator('.alert--recipe [data-action="alert-open"]').click();
  await expect(page.locator('.product__name')).toHaveText('Coca-Cola Original');
  await expect(page.locator('.pin--on')).toBeVisible();

  // Dismissing removes it, and it does not come back on the next start.
  await page.locator('.nav__item[data-view="scan"]').click();
  await page.locator('.alert--recipe [data-action="alert-dismiss"]').click();
  await expect(page.locator('.alert')).toHaveCount(1);
  await page.reload();
  await page.waitForTimeout(4000);
  await expect(page.locator('.alert')).toHaveCount(1);
  await expect(page.locator('.alert--recall')).toBeVisible();

  // Pinning from a result: confirmed, shown on its own tab, apart from the scan history.
  await lookup(page, '3017620422003');
  await page.locator('[data-action="pin-toggle"]').click();
  await expect(page.locator('.toast')).toContainText('Nutella added to My products');
  await expect(page.locator('.pin--on')).toBeVisible();
  await audit(page, info, '51-result-pinned');
  await page.locator('.nav__item[data-view="history"]').click();
  await expect(page.locator('.hist')).toHaveCount(1); // one scan in the history
  await page.locator('[data-action="history-tab"][data-tab="mine"]').click();
  await expect(page.locator('.title')).toHaveText('My products');
  await expect(page.locator('.hist')).toHaveCount(4);
  await expect(page.locator('.hist').first()).toContainText('Nutella');
  await audit(page, info, '52-my-products');

  // Removing: confirmed, can be undone, and takes the product's alert with it.
  await page.locator('.hist', { hasText: 'Crunchy Peanut Bites' }).click();
  await page.locator('[data-action="pin-toggle"]').click();
  await expect(page.locator('.toast')).toContainText('removed from My products');
  await page.locator('.nav__item[data-view="scan"]').click();
  await expect(page.locator('.alert')).toHaveCount(0);
});

/** Sharing makes a picture of the result. It must carry nothing from the profile. */
test('share: a result becomes a picture with nothing from the profile on it', async ({ page }, info) => {
  await seed(page, { allergies: ['tree-nuts', 'milk'], rules: ['halal'], watch: ['diabetes'], goal: 'lose-weight' });
  // No share sheet in a test browser: the picture is saved instead, which lets the test look at it.
  await page.addInitScript(() => Object.defineProperty(navigator, 'canShare', { value: undefined, configurable: true }));
  await open(page, info);
  await lookup(page, '3017620422003');
  await expect(page.locator('.verdict__title')).toHaveText('Not for you');
  await expect(page.locator('[data-action="share"]')).toBeVisible();
  await audit(page, info, '60-result-share-button');

  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('[data-action="share"]').click()]);
  expect(download.suggestedFilename()).toBe('greenlit-result.png');
  const path = info.outputPath('card.png');
  await download.saveAs(path);
  const { statSync, copyFileSync, mkdirSync } = await import('node:fs');
  expect(statSync(path).size).toBeGreaterThan(20_000);
  mkdirSync(`e2e-results/screens/${info.project.name}`, { recursive: true });
  copyFileSync(path, `e2e-results/screens/${info.project.name}/61-share-card.png`);
  await expect(page.locator('.toast')).toContainText('Picture saved');

  // The wording of the card, and that no profile can reach it, is covered by tests/share.test.ts.
});

/**
 * Medicines: label text only. The hard limits are checked on the screen itself:
 * no verdict, no score, no directions or doses, nothing from the profile, and "ask a pharmacist".
 */
test('medicine: an over-the-counter medicine shows label text only', async ({ page }, info) => {
  await seed(page, { allergies: ['milk'], rules: ['pregnancy'], watch: ['diabetes'], goal: 'none' });
  const label = (type: string, upc: string) => ({
    effective_time: '20240130',
    active_ingredient: ['Active ingredient (in each caplet) Acetaminophen 650 mg'],
    purpose: ['Purpose Pain reliever/fever reducer'],
    indications_and_usage: ['Uses temporarily relieves minor aches and pains due to: muscular aches backache temporarily reduces fever'],
    dosage_and_administration: ['Directions adults: take 2 caplets every 8 hours with water'],
    warnings: ['Liver warning: severe liver damage may occur'],
    pregnancy_or_breast_feeding: ['If pregnant or breast-feeding, ask a health professional before use.'],
    openfda: { brand_name: ['TYLENOL 8 HR MUSCLE ACHES AND PAIN'], manufacturer_name: ['Kenvue Brands LLC'], product_ndc: ['50580-576'], product_type: [type], substance_name: ['ACETAMINOPHEN'], upc: [upc] },
  });
  const ndc = (brand: string, maker: string, form: string, code: string) => ({ product_ndc: code, brand_name: brand, labeler_name: maker, product_type: 'HUMAN OTC DRUG', dosage_form: form, active_ingredients: [{ name: 'ACETAMINOPHEN', strength: '650 mg/1' }] });
  await page.route('https://api.fda.gov/**', (route) => {
    const url = decodeURIComponent(route.request().url());
    if (url.includes('/drug/label.json') && url.includes('0300450297211')) return route.fulfill({ json: { results: [label('HUMAN OTC DRUG', '0300450297211')] } });
    if (url.includes('/drug/label.json') && url.includes('0300450297228')) return route.fulfill({ json: { results: [label('HUMAN PRESCRIPTION DRUG', '0300450297228')] } });
    if (url.includes('/drug/ndc.json') && url.includes('product_ndc:')) return route.fulfill({ json: { results: [ndc('TYLENOL 8 HR MUSCLE ACHES AND PAIN', 'Kenvue Brands LLC', 'TABLET, FILM COATED, EXTENDED RELEASE', '50580-576')] } });
    if (url.includes('/drug/ndc.json')) return route.fulfill({ json: { results: [ndc('8 HR Muscle Aches and Pain', 'CVS Pharmacy', 'TABLET, EXTENDED RELEASE', '1-1'), ndc('Arthritis Pain Relief', 'Topco Associates LLC', 'TABLET, FILM COATED, EXTENDED RELEASE', '2-2')] } });
    return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND' } } });
  });
  await open(page, info);

  await lookup(page, '300450297211');
  await expect(page.locator('.medhead__name')).toHaveText('Tylenol 8 Hr Muscle Aches And Pain');
  await expect(page.locator('.medhead')).toContainText('label text only');
  // Active ingredients in plain words, and the label's own words for what it is and is for.
  await expect(page.locator('.actives')).toContainText('Acetaminophen');
  await expect(page.locator('.actives')).toContainText('650 mg in each caplet');
  await expect(page.locator('.labelquote').first()).toHaveText('Pain reliever/fever reducer');
  await expect(page.locator('.labelquote').nth(1)).toContainText('temporarily relieves minor aches and pains');
  await expect(page.locator('.view')).toContainText('Quoted from the product’s FDA label');
  // Same active ingredients and strengths, as a list and not a recommendation.
  await expect(page.locator('.samemeds li')).toHaveCount(2);
  await expect(page.locator('.samemeds li').first()).toContainText('Arthritis Pain Relief');
  await expect(page.locator('.samemeds li').nth(1)).toContainText('a different form');
  await expect(page.locator('.view')).toContainText('not a recommendation');
  // Every medicine screen says it is label text only and to ask a pharmacist.
  await expect(page.locator('.mednote')).toContainText('label text only');
  await expect(page.locator('.mednote')).toContainText('ask a pharmacist');
  await expect(page.locator('.legal')).toContainText('Ask a pharmacist');
  // The hard limits: no verdict, no score, no family check, no sharing of a "result", no alternatives.
  for (const gone of ['.verdict', '#score-num', '.score__top', '.fam', '.active-profile', '[data-action="share"]', '[data-action="alts-load"]', '.recall']) await expect(page.locator(gone), gone).toHaveCount(0);
  // No directions, doses, warnings or interaction text, and nothing about the user's profile.
  const text = (await page.locator('.view').innerText()).toLowerCase();
  for (const word of ['every 8 hours', 'take 2 caplets', 'liver', 'pregnan', 'diabet', 'milk', 'fits your profile', 'not for you', 'not ideal', 'nothing flagged', 'safe', 'recommended', 'healthier', '/100']) expect(text, word).not.toContain(word);
  await audit(page, info, '70-medicine');

  // In the history it has no verdict dot or score, and sits under "All" only.
  await page.locator('.nav__item[data-view="history"]').click();
  await expect(page.locator('.hist')).toContainText('Medicine · label text only');
  await expect(page.locator('.hist .dot')).toHaveCount(0);
  await expect(page.locator('[data-action="history-filter"]')).toHaveText([/^All 1$/, /^Nothing flagged 0$/, /^Flagged 0$/, /^Check label 0$/]);
  await audit(page, info, '71-history-medicine');

  // A prescription medicine is refused: nothing about it is shown.
  await lookup(page, '300450297228');
  await expect(page.locator('.notice')).toContainText('prescription medicine');
  await expect(page.locator('.notice')).toContainText('only shows over-the-counter medicines');
  await expect(page.locator('.medhead')).toHaveCount(0);
});

test('compare: start from a result, and the next product is the second one', async ({ page }, info) => {
  await seed(page, { allergies: ['milk'], rules: [], watch: ['low-sugar'], goal: 'none' });
  await open(page, info);
  await lookup(page, '3017620422003');
  await expect(page.locator('.verdict__title')).toBeVisible();
  await page.locator('[data-action="compare-start"]').click();

  // Back on the scan screen, with a clear note of what is going on and a way out.
  await expect(page.locator('.cmpbar')).toContainText('Comparing with Nutella');
  await audit(page, info, '60-compare-waiting');

  // The same product again is not a comparison.
  await lookup(page, '3017620422003');
  await expect(page.locator('.toast')).toContainText('Pick a different one');
  await expect(page.locator('.cmpbar')).toBeVisible();

  // A second product opens the compare screen, not its own result.
  await lookup(page, '5449000000996');
  await expect(page.locator('.view--compare .title')).toHaveText('Side by side');
  await expect(page.locator('.cmp__name')).toHaveText(['Nutella', 'Coca-Cola Original']);
  await expect(page.locator('.cmpbar')).toHaveCount(0);
  // Two columns, one per product: photo, name, brand.
  await expect(page.locator('.cmp__head')).toHaveCount(2);
  await expect(page.locator('.cmp__brand')).toHaveText(['Ferrero', 'Coca-Cola']);
  await expect(page.locator('.cmp__head img')).toHaveCount(2);
  const [left, right] = await Promise.all([page.locator('.cmp__head').nth(0).boundingBox(), page.locator('.cmp__head').nth(1).boundingBox()]);
  expect(left!.x + left!.width).toBeLessThanOrEqual(right!.x); // side by side, never stacked
  expect(Math.abs(left!.width - right!.width)).toBeLessThan(2);
  // Reasons about the same subject share a row; a reason only one product has leaves the other side empty.
  const reasons = page.locator('.cmp__sec', { hasText: 'Why they were flagged' }).locator('.cmp__row');
  await expect(reasons.nth(0).locator('.cmp__cell')).toHaveText([/Very high in sugar .* 56\.3g/, /High in sugar .*10\.9g per 100g/]);
  await expect(reasons.nth(1).locator('.cmp__cell')).toHaveText([/Contains milk/, 'Not flagged for this']);
  // The numbers: sugar matters for this profile, so it comes first and the lower one is marked. Nothing else is.
  const numbers = page.locator('.cmp__sec', { hasText: 'The numbers' });
  await expect(numbers.locator('.cmp__who').first()).toContainText('Sugar · lower is marked, for You');
  await expect(numbers.locator('.cmp__row').first().locator('.cmp__cell')).toHaveText([/^\s*56\.3 g\s*$/, /10\.9 g\s+Lower\s+36 g per serving \(1 can \(330 ml\)\)/]);
  await expect(numbers.locator('.cmp__mark')).toHaveCount(1);
  await expect(numbers).toContainText('Other numbers');
  // Nothing on the screen names a winner or promises safety.
  const words = (await page.locator('.view--compare').innerText()).toLowerCase();
  for (const banned of ['winner', 'better', 'best', 'safer', 'is safe', 'healthier', 'recommend']) expect(words).not.toContain(banned);
  await audit(page, info, '61-compare');

  // Tapping a column opens that product's full result; Back returns to the comparison.
  await page.locator('.cmp__head').nth(1).click();
  await expect(page.locator('.product__name')).toHaveText('Coca-Cola Original');
  await expect(page.locator('.verdict__title')).toBeVisible();
  await page.goBack();
  await expect(page.locator('.cmp__name')).toHaveText(['Nutella', 'Coca-Cola Original']);
  // Anywhere in the column works, not just the photo.
  await page.locator('.cmp__sec').first().locator('.cmp__verdict').nth(0).click();
  await expect(page.locator('.product__name')).toHaveText('Nutella');
  await page.goBack();
  await expect(page.locator('.view--compare .title')).toHaveText('Side by side');

  // Both are in the history as ordinary scans.
  const names = await page.evaluate(() => JSON.parse(localStorage.getItem('safescan.history.v1') ?? '[]').map((e: { product: { name: string } }) => e.product.name));
  expect(names).toEqual(['Coca-Cola Original', 'Nutella']);

  // A food and a cosmetic are not compared: the screen says why.
  await page.locator('[data-action="compare-again"]').click();
  await lookup(page, '3600000000017');
  await expect(page.locator('.view--compare .title')).toHaveText('Can’t compare these two');
  await expect(page.locator('.view--compare .notice')).toContainText('Nutella is a food and Radiance Night Cream is a cosmetic');
  await audit(page, info, '62-compare-refused');

  // Cancelling leaves an ordinary scan screen.
  await page.locator('[data-action="compare-again"]').click();
  await page.locator('[data-action="compare-cancel"]').click();
  await expect(page.locator('.cmpbar')).toHaveCount(0);
  await lookup(page, '8076800195057');
  await expect(page.locator('.verdict__title')).toBeVisible();
});

test('compare: pick two products in the history', async ({ page }, info) => {
  await seed(page, { allergies: ['milk'], rules: [], watch: [], goal: 'none' });
  await open(page, info);
  for (const code of ['3017620422003', '5449000000996', '8076800195057']) {
    await lookup(page, code);
    await expect(page.locator('.verdict__title')).toBeVisible();
  }
  await page.locator('.nav__item[data-view="history"]').click();
  await page.locator('[data-action="pick-start"]').click();
  await expect(page.locator('.cmpbar')).toContainText('0 of 2 picked');
  await expect(page.locator('[data-action="pick-compare"]')).toBeDisabled();

  // Rows tick and untick instead of opening.
  await page.locator('.hist', { hasText: 'Nutella' }).click();
  await expect(page.locator('.cmpbar')).toContainText('1 of 2 picked');
  await page.locator('.hist', { hasText: 'Nutella' }).click();
  await expect(page.locator('.cmpbar')).toContainText('0 of 2 picked');
  await page.locator('.hist', { hasText: 'Nutella' }).click();
  await page.locator('.hist', { hasText: 'Spaghetti' }).click();
  await expect(page.locator('.hist.is-picked')).toHaveCount(2);
  await audit(page, info, '63-compare-picking');

  // A third is refused rather than silently swapped.
  await page.locator('.hist', { hasText: 'Coca-Cola' }).click();
  await expect(page.locator('.toast')).toContainText('Two at a time');
  await expect(page.locator('.hist.is-picked')).toHaveCount(2);

  await page.locator('[data-action="pick-compare"]').click();
  await expect(page.locator('.cmp__name')).toHaveText(['Nutella', 'Spaghetti Nº5']);
  // The history is unchanged: nothing was scanned.
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('safescan.history.v1') ?? '[]').length)).toBe(3);

  // Cancelling returns the list to normal: a row opens its result again.
  await page.locator('.nav__item[data-view="history"]').click();
  await expect(page.locator('.cmpbar')).toHaveCount(0);
  await page.locator('[data-action="pick-start"]').click();
  await page.locator('[data-action="pick-cancel"]').click();
  await page.locator('.hist', { hasText: 'Coca-Cola' }).click();
  await expect(page.locator('.verdict__title')).toBeVisible();

  // With a comparison already started from a result, tapping a history row makes it the second product.
  await page.locator('[data-action="compare-start"]').click();
  await page.locator('.nav__item[data-view="history"]').click();
  await expect(page.locator('.cmpbar')).toContainText('Comparing with Coca-Cola Original');
  await page.locator('.hist', { hasText: 'Spaghetti' }).click();
  await expect(page.locator('.cmp__name')).toHaveText(['Coca-Cola Original', 'Spaghetti Nº5']);
});

test('compare: a label photo and a name-search hit can be either side', async ({ page }, info) => {
  await seed(page, { allergies: [], rules: ['halal'], watch: [], goal: 'none' }, 'TEST-KEY-123');
  let photos = 0;
  await page.route('https://generativelanguage.googleapis.com/**', (route) => {
    photos++;
    return route.fulfill({ json: { candidates: [{ content: { parts: [{ text: JSON.stringify(photos === 1
      ? { product_name: 'Gummy Sweets', ingredients_text: 'Glucose syrup, sugar, pork gelatine, citric acid', allergens: [], traces: [], nutriments: { sugars: 52, salt: 0.05, saturated_fat: 0, fat: 0.2, protein: 6, fiber: null, kcal: 340 }, contains_pork: true, contains_alcohol: false, contains_gelatin: true }
      : { product_name: null, ingredients_text: 'Rice, sunflower oil, salt', allergens: [], traces: [], nutriments: null, contains_pork: false, contains_alcohol: false, contains_gelatin: false },
    ) }] } }] } });
  });
  await open(page, info);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC', 'base64');
  const label = { name: 'label.png', mimeType: 'image/png', buffer: png };
  const snap = async () => {
    const chooser = page.waitForEvent('filechooser');
    await page.locator('.view--scan [data-action="photo"]').click();
    await (await chooser).setFiles(label);
  };

  // First side: a label photo. Second side: found by name.
  await snap();
  await expect(page.locator('.tag--photo')).toBeVisible({ timeout: 20_000 });
  await page.locator('[data-action="compare-start"]').click();
  await lookup(page, 'cream');
  await page.locator('.search .hist', { hasText: 'Spaghetti' }).click();
  await expect(page.locator('.cmp__name')).toHaveText(['Gummy Sweets', 'Spaghetti Nº5']);

  // First side: found by name. Second side: a label photo.
  await page.locator('.nav__item[data-view="history"]').click();
  await page.locator('.hist', { hasText: 'Spaghetti' }).click();
  await page.locator('[data-action="compare-start"]').click();
  await snap();
  await expect(page.locator('.cmp__name')).toHaveText(['Spaghetti Nº5', 'Label photo'], { timeout: 20_000 });
  // A product with no picture and no brand still gets a full column.
  await expect(page.locator('.cmp__head').nth(1).locator('.cmp__photo b')).toHaveText('L');
  await expect(page.locator('.cmp__head').nth(1).locator('.tag')).toHaveText('From your label photo');
  await audit(page, info, '64-compare-photo-and-search');
  // Both went into the history as ordinary scans.
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('safescan.history.v1') ?? '[]').length)).toBe(3);
});

test('compare: a verdict row for everyone, allergens on top, missing lists said out loud', async ({ page }, info) => {
  await seed(page, { allergies: ['milk'], rules: [], watch: ['low-sugar'], goal: 'none' });
  await open(page, info);
  await page.evaluate(() => localStorage.setItem('safescan.family.v1', JSON.stringify([
    { id: 'a', name: 'Aisha', kind: 'person', profile: { allergies: ['gluten'], rules: [], watch: [], goal: 'none' } },
    { id: 'r', name: 'Rex', kind: 'dog', profile: { allergies: [], rules: [], watch: [], goal: 'none' } },
  ])));
  await page.reload();

  // Nutella (milk, cocoa) against spaghetti (gluten).
  await lookup(page, '3017620422003');
  await page.locator('[data-action="compare-start"]').click();
  await lookup(page, '8076800195057');
  await expect(page.locator('.cmp__sec').first().locator('.cmp__who')).toHaveText(['You', 'Aisha', 'Rex (dog)']);
  const row = (n: number) => page.locator('.cmp__sec').first().locator('.cmp__row').nth(n).locator('.cmp__verdict');
  await expect(row(0)).toHaveText(['Not for you', 'No allergens found']);
  await expect(row(1)).toHaveText(['No allergens found', 'Not suitable']);
  await expect(row(2)).toHaveText(['Not suitable', 'No toxins found']);

  // Each allergen sits in the column of the product that has it, above the photo and name.
  const alerts = page.locator('.cmp__alerts > *');
  await expect(alerts.nth(0)).toContainText('You: Contains milk');
  await expect(alerts.nth(1)).toContainText('Aisha: Contains wheat/gluten');
  const alertBox = await alerts.nth(0).boundingBox();
  const headBox = await page.locator('.cmp__head').nth(0).boundingBox();
  expect(alertBox!.y + alertBox!.height).toBeLessThanOrEqual(headBox!.y);
  await audit(page, info, '65-compare-family');

  // Pausing someone takes them off the comparison too, and the screen says so.
  await page.locator('.nav__item[data-view="scan"]').click();
  await page.locator('.pill', { hasText: 'Aisha' }).click();
  await page.locator('[data-action="member-pause"]').click();
  await page.goBack();
  await expect(page.locator('.cmp__sec').first().locator('.cmp__who')).toHaveText(['You', 'Rex (dog)']);
  await expect(page.locator('.paused-note')).toContainText('Aisha');

  // A product with no ingredient list says so in its own column only.
  await page.locator('[data-action="compare-again"]').click();
  await lookup(page, '2222222222222');
  await expect(page.locator('.cmp__missing')).toHaveCount(1);
  const missing = await page.locator('.cmp__missing').boundingBox();
  const second = await page.locator('.cmp__head').nth(1).boundingBox();
  expect(Math.abs(missing!.x - second!.x)).toBeLessThan(2);
  await expect(row(0).nth(1)).toHaveText('Check the label');
  // It has no numbers either, and nothing is marked against it.
  await expect(page.locator('.cmp__sec', { hasText: 'The numbers' }).locator('.cmp__row').first().locator('.cmp__cell').nth(1)).toHaveText('Not listed');
  await expect(page.locator('.cmp__mark')).toHaveCount(0);
  // Its empty reason boxes say it could not be checked, not that it is clear.
  await expect(page.locator('.cmp__sec', { hasText: 'Why they were flagged' }).locator('.cmp__cell--none').first()).toHaveText('Could not be checked: no ingredient list');
  await audit(page, info, '66-compare-missing-list');
});

test('profiles: remove is offered on the list, and your own profile can be cleared', async ({ page }, info) => {
  await seed(page, { allergies: ['peanuts'], rules: ['halal'], watch: [], goal: 'none' });
  await open(page, info);
  await page.evaluate(() => localStorage.setItem('safescan.family.v1', JSON.stringify([
    { id: 'a', name: 'Aisha', kind: 'person', profile: { allergies: ['milk'], rules: [], watch: [], goal: 'none' } },
    { id: 'r', name: 'Rex', kind: 'dog', profile: { allergies: [], rules: [], watch: [], goal: 'none' } },
  ])));
  await page.reload();
  await page.locator('.nav__item[data-view="profile"]').click();

  // Every person and pet has a Remove button on the list. "You" does not.
  await expect(page.locator('.who__remove')).toHaveCount(2);
  await expect(page.locator('.who-row', { hasText: 'You' }).locator('.who__remove')).toHaveCount(0);
  // It is a red button, so it reads as "delete" at a glance.
  expect(await page.locator('.who__remove').first().evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgb(200, 50, 31)');
  await audit(page, info, '70-profiles-remove-on-list');

  // It asks first, and Keep changes nothing.
  await page.locator('.who-row', { hasText: 'Aisha' }).locator('.who__remove').click();
  await expect(page.locator('.sheet')).toContainText('Remove Aisha?');
  await page.locator('.sheet button[data-id="cancel"]').click();
  await expect(page.locator('.who', { hasText: 'Aisha' })).toBeVisible();

  await page.locator('.who-row', { hasText: 'Aisha' }).locator('.who__remove').click();
  await page.locator('.sheet button[data-id="remove"]').click();
  await expect(page.locator('.who', { hasText: 'Aisha' })).toHaveCount(0);
  await expect(page.locator('.toast')).toContainText('Aisha removed');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('safescan.family.v1') ?? '[]').map((m: { name: string }) => m.name))).toEqual(['Rex']);

  // Your own profile: cleared from its edit screen, with Undo.
  await page.locator('.who', { hasText: 'You' }).click();
  expect(await page.locator('[data-action="me-clear"]').evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgb(200, 50, 31)');
  await page.locator('[data-action="me-clear"]').click();
  await page.locator('.sheet button[data-id="clear"]').click();
  await expect(page.locator('.who', { hasText: 'You' })).toContainText('Nothing set yet');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('safescan.profile.v1') ?? '{}').allergies)).toEqual([]);
  await page.locator('.toast button').click();
  await expect(page.locator('.who', { hasText: 'You' })).toContainText('peanut');
  // Rex was untouched throughout.
  await expect(page.locator('.who', { hasText: 'Rex' })).toBeVisible();
});

test('result: compare, save and share sit right under the verdict', async ({ page }, info) => {
  await seed(page, { allergies: ['milk'], rules: [], watch: [], goal: 'none' });
  await open(page, info);
  await lookup(page, '3017620422003');
  await expect(page.locator('.quick__btn')).toHaveText(['Compare', 'Save', 'Share']);
  // Reachable without hunting: directly after the verdict, before the long explanation cards.
  const verdict = await page.locator('.verdict').boundingBox();
  const quick = await page.locator('.quick').boundingBox();
  const firstCard = await page.locator('.view--result .card').first().boundingBox();
  expect(quick!.y).toBeGreaterThanOrEqual(verdict!.y + verdict!.height);
  expect(quick!.y).toBeLessThan(firstCard!.y);
  // Big enough to hit with a thumb.
  for (const box of await page.locator('.quick__btn').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))) expect(box).toBeGreaterThanOrEqual(44);
  await audit(page, info, '80-result-quick-actions');

  // Saving shows its state on the button itself, and says so.
  await page.locator('.quick [data-action="pin-toggle"]').click();
  await expect(page.locator('.quick [data-action="pin-toggle"]')).toHaveText('Saved');
  await expect(page.locator('.quick [data-action="pin-toggle"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.toast')).toContainText('added to My products');
  await page.locator('.quick [data-action="pin-toggle"]').click();
  await expect(page.locator('.quick [data-action="pin-toggle"]')).toHaveText('Save');

  // Home: what you scanned comes before the counters.
  await page.locator('.nav__item[data-view="scan"]').click();
  const recent = await page.locator('.recent').boundingBox();
  const stats = await page.locator('.stats').boundingBox();
  expect(recent!.y).toBeLessThan(stats!.y);
});

test('result: one clear reason first, every allergen always shown, detail one tap away', async ({ page }, info) => {
  // Two allergies and two other rules, against the product that breaks all of them.
  await seed(page, { allergies: ['peanuts', 'milk'], rules: ['halal', 'kosher', 'vegetarian'], watch: [], goal: 'none' });
  await open(page, info);
  await lookup(page, '1111111111111');
  await expect(page.locator('.verdict__title')).toHaveText('Not for you');

  // Both allergens are in plain sight. Nothing about an allergy is ever behind a tap.
  const shown = page.locator('.verdict > .verdict__reasons li');
  const visible = await shown.allInnerTexts();
  expect(visible.some((t) => /Contains peanuts/.test(t))).toBe(true);
  expect(visible.some((t) => /Contains milk/.test(t))).toBe(true);
  // Only reasons that name one of the allergens are up here (a rule that names milk counts too).
  expect(visible.every((t) => /peanut|milk/i.test(t))).toBe(true);
  // The other reasons are counted on the button, and open in place.
  const more = page.locator('.verdict__more');
  await expect(more.locator('summary')).toHaveText(/^\d+ more reasons$/);
  await expect(more.locator('li').first()).toBeHidden();
  await more.locator('summary').click();
  await expect(more.locator('li').first()).toBeVisible();
  await audit(page, info, '81-result-reasons-open');

  // Reference sections are closed, but each still gives its answer in one line.
  const processing = page.locator('.fold[data-fold="processing"]');
  await expect(processing.locator('.fold__glance')).toContainText('4 of 4');
  await expect(processing.locator('.nova')).toBeHidden();
  const numbers = page.locator('.fold[data-fold="numbers"]');
  await expect(numbers.locator('.fold__glance')).toHaveText('sugar 38.3g · salt 2.8g · 1540 kcal');
  await expect(numbers.locator('.nums')).toBeHidden();
  await numbers.locator('summary').click();
  await expect(numbers.locator('.nums')).toBeVisible();

  // What was opened stays open when the screen redraws (here: saving the product).
  await page.locator('.quick [data-action="pin-toggle"]').click();
  await expect(numbers.locator('.nums')).toBeVisible();
  await expect(more.locator('li').first()).toBeVisible();

  // A product with a single reason shows it plainly, with no button.
  await lookup(page, '8076800195057');
  await expect(page.locator('.verdict__more')).toHaveCount(0);
  await expect(page.locator('.fold[data-fold="numbers"] .nums')).toBeHidden(); // a new product starts closed
});
