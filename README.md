# Impact scoring

A static JavaScript application using sample data. No backend or build step is required.

## Run locally

Serve the repository over HTTP (JavaScript modules cannot be loaded directly from a `file:` URL):

```sh
node tests/server.cjs
```

Open http://127.0.0.1:4173.

## Customize formulas

Expand a pillar, open **Edit formula**, and change the included inputs and their percentage weights. **Apply formula** requires positive included weights totaling 100%; it does not automatically rebalance them. Uncheck a metric to exclude it from scoring. Its cards, sub-metrics, sample data, and dictionary entries remain available as context. Existing context metrics can also be included.

Changes apply to all products and are saved in this browser's local storage, not shared with other users. **Reset to default** restores that pillar's configured weights. Invalid edits or storage failures leave the active formula unchanged. Drafts are preserved when switching products, but are not saved across reloads.

Parent metrics (such as Adoption and Time Saved) still average their applicable normalized sub-scores equally. This editor changes pillar-level inputs and weights, not the underlying normalization rules or individual child weights.

For developer changes:

- [js/config.js](js/config.js): definitions, metric metadata, product sample data, and default pillar weights (`0.30` means 30%). Displayed metrics and formula inputs are intentionally separate.
- [js/scoring.js](js/scoring.js): isolated scoring model, validation, formula snapshots, and active dictionary explanations.
- [js/app.js](js/app.js): browser state, rendering, editor, and persistence.
- [data/definitions.csv](data/definitions.csv): default dictionary descriptions; browser-local customizations do not rewrite this file.

Keep metric IDs stable. When changing the configuration schema or removing available metric IDs, bump the browser storage key in the application to avoid loading incompatible saved formulas.

## Test

Use a current Node.js LTS release.

```sh
npm ci
npm test
npx playwright install chromium
npm run test:browser
```

Unit tests use Node's built-in runner. Browser tests start a temporary local server and cover default scores, editing, removal, validation, persistence, dictionary navigation, and product switching. They use isolated browser storage and do not change your own saved formulas.
