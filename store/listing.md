# Play Store listing — draft

Paste these into Play Console. Name is still the working name.

## App name (max 30)
Greenlit: Label Scanner

## Short description (max 80)
Scan food, cosmetics & supplements. See what's in them, checked for you.

## Full description (max 4000)
What's in it, for YOU?

Most scanners give everyone the same score. Greenlit gives you an answer made for you.

Tell it once what to watch for — allergies, halal, kosher, vegan, vegetarian, watching sugar, avoiding alcohol and caffeine, low salt, or a goal like losing weight. Then scan any barcode, or search by name, and get two answers in a second:

• A clear answer in plain words: Fits your profile, Not ideal, Not for you, or Check the label — with the exact reason and its source.
• For food, a personal score from 0 to 100 showing how it fits your needs, with every point explained.

FOR THE WHOLE FAMILY
• Add family members, each with their own allergies and diet. One scan shows an answer for every person.
• Add your dog or cat. Every food you scan is checked for ingredients that are toxic to pets, such as chocolate, xylitol, grapes and onion (source: ASPCA Animal Poison Control).
• Scan pet food to check it suits your pet.

COSMETICS TOO
• Scan creams, shampoo, make-up and more. See which ingredients regulators have banned or restricted, with the source named. No made-up scores.
• Flags mercury, hydroquinone and strong steroids in skin-lightening creams.
• Set a fragrance allergy, sensitive skin, or avoid parabens, sulfates, alcohol and silicones.

UNDERSTAND WHAT YOU'RE EATING
• A plain-language "Why" for every product: added sugars, palm oil, sweeteners, additives, and what the product is mostly made of.
• How processed is it? From minimally processed to ultra-processed, with what health authorities say.
• Ingredients to know about: additives that regulators such as the FDA and WHO have acted on, with the source named.

MADE FOR MORE NEEDS
Allergies (peanuts, tree nuts, milk, egg, soy, wheat/gluten, fish, shellfish, sesame, celery, mustard, lupin, sulfites), celiac, lactose intolerance, halal, kosher, vegan, vegetarian, watching sugar, avoiding alcohol and caffeine, low salt, cholesterol, low carb — plus an avoid list for palm oil, added sugar, sweeteners, additives and caffeine.

WHY IT'S DIFFERENT
• Personal, not generic. The same product can be fine for one person and wrong for another.
• Honest. If a product's ingredients are missing, the app says "Check the label" — never a guess.
• Halal and kosher handled carefully: only certified products show as fitting your profile.
• Catches "may contain traces" warnings for allergies.

FREE AI EXTRAS (OPTIONAL)
• No barcode? Photograph the ingredients list in any language and get the same verdict.
• Tap for a plain-English AI explanation of the ingredients.
These use Google's AI with your own free key; the app walks you through setting it up in about a minute. Your profile is never sent.

PRIVATE BY DESIGN
• No account. No sign-up. No ads. No tracking.
• Your profile and history stay on your phone.
• Works offline for products you've scanned recently.

FREE, AND STAYING FREE
No subscriptions and no paid features. Barcode scanning is unlimited.

IMPORTANT
Greenlit is an information tool, not a medical device, and does not give medical or veterinary advice. Product data comes from volunteer-run and public databases and can be incomplete or wrong. Always read the physical label before using a product, especially if you have an allergy or a medical condition. For pets, ask your vet.

Product data: Open Food Facts, Open Beauty Facts, Open Pet Food Facts (ODbL) and USDA FoodData Central.

## Category
Food & Drink (alternative: Health & Fitness)

## Graphics (in this folder)
- icon-512.png — app icon
- feature-graphic.png — 1024×500 banner
- screenshots/ — 1200×2400 phone screenshots: 1-home, 2-family, 3-not-ideal, 3b-score, 4-cosmetics, 5-supplement, 6-profile (invented products, no real brands). Remake with: node store/make-screenshots.mjs

## Declarations — suggested answers (confirm each in Play Console)
- Privacy policy URL: https://yoginoit39.github.io/safeforme-app/privacy.html
- Ads: No
- App access: all features available without login
- Data safety (cautious version, recommended): "Does your app collect or share user data?" Yes. Encrypted in transit: Yes. Account creation: none. Data type: Photos and videos > Photos — Collected: yes; Shared: no; Processed ephemerally: yes; Optional: yes (user can choose); Purpose: App functionality. Nothing else: the profile, history and key never leave the phone, and barcode numbers are not personal data. Why not "No data collected": a label photo does leave the device (to Google's AI, with the user's own key), and Google's form counts data sent off the device even when the developer never receives it.
- Health apps declaration: Nutrition and Weight Management; not a medical device
- Target audience: 13+ (not designed for children)
- Content rating questionnaire: no violence, no user-generated content, no sharing of location
- Permissions: Camera — used to read barcodes on the device and to take label photos
