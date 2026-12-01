# Greenlit

Scan food, cosmetics, pet food, supplements or a US over-the-counter medicine, and see what is in it, checked against your own profile. Greenlit says what was and was not flagged and where the data came from; it never says a product is safe.
Static web app: no backend, no accounts, no tracking. Everything stays in the browser.

```
npm install
npm run dev      # local development
npm test         # engine tests (verdict, score, barcode decoder)
npm run test:devices   # full app on 12 phone/tablet profiles, Safari + Chrome engines
npm run build    # static site in dist/ — upload to any free static host
```

Camera access needs HTTPS (or localhost). Product data: Open Food Facts (ODbL).

Device test screenshots land in `e2e-results/screens/<device>/`.
