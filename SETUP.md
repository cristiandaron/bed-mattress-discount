# Bed + Mattress discount function — setup

Gives **1000 kr off each mattress** (vendor "Madrass") **only when a bed**
(any product in the Bed Collection, `gid://shopify/Collection/659195199773`,
rule: Vendor != "Madrass") **is in the cart**.

## 1. Create the app (interactive — run yourself)

```bash
shopify app init
# -> "Build an extension-only app"
cd <the-app-folder-it-created>
```

## 2. Generate the product discount function

```bash
shopify app generate extension
# Type:     Function
# Category: Discounts
# Template: Product discount
# Language: JavaScript
# Name:     bed-mattress-discount
```

This creates `extensions/bed-mattress-discount/` with boilerplate.

## 3. Drop in our logic

Replace the two generated files with the ones in this folder:

- `src/run.graphql`  <-  run.graphql   (input query — selects cart lines + Bed Collection membership)
- `src/run.js`       <-  run.js        (the discount logic)

> If the generated function uses `index.js`/`index.graphql` instead of
> `run.js`/`run.graphql`, just keep the generated filenames and paste the
> contents in. Match whatever `input_query` / `export` are set to in
> `shopify.extension.toml`.

## 4. Build (generates the typed `../generated/api` module)

```bash
shopify app function build
# or, from the app root:  npm run build
```

## 5. Deploy

```bash
shopify app deploy
```

## 6. Activate the discount in Admin

After deploy, the function is available but not yet applied. Create the discount:

Admin → Discounts → Create discount → **(your function: "bed-mattress-discount")**
→ set it Automatic, give it a title (e.g. "Madrassrabatt – 1000 kr"), Save & activate.

Then **deactivate the old "Madrassrabatt" Buy X Get Y discounts** so they don't overlap.

## 7. Test in cart

- 1 bed + 2 mattresses  -> both mattresses show -1000 kr   ✅
- mattress only (no bed) -> no discount                     ✅
- 1 bed + 3 mattresses  -> all three show -1000 kr          ✅

## Bundle dashboard (2026-10)

Nothing is hardcoded any more. Admin → Discounts → the Bed + Mattress discount shows a dashboard:

- **Pakkerabatt per produkt**: kr off each item of a mattress/add-on when bought with a bed.
  Stored on the product as `custom.bundle_discount` ("Pakke – rabatt (kr)"). The discount
  function (checkout) and the theme's `snippets/bundle-discount-map.liquid` (product page) both
  read it, so the two can no longer drift apart. Any value, 0 included, also stops that product
  from counting as the bed that unlocks the discount.
- **Senger og pakker**: which mattress (+ optional extra product, with quantities) each bed is
  sold with. Stored as the theme's existing Pakke fields (`custom.bundle_mattress`, `_qty`,
  `custom.bundle_extra`, `_qty`). Beds without these fields still use the list in the theme's
  `snippets/bundle-map.liquid`.

The app needs `write_products` for this, so the store must approve the new scope after deploy.

### First rollout (order matters)

1. `shopify app deploy`, then approve the scope update in the store admin.
2. Open the discount, click **Importer** in the dashboard, then the page's **Save**. This copies
   `STARTING_DISCOUNTS` (run.js) onto the products and flags the discount so the function reads
   only the product fields from then on.
3. Only now publish the theme change to `snippets/bundle-discount-map.liquid`: it reads only the
   product field, so publishing it before step 2 would show no saving on the product page.

Until step 2 the function charges exactly what it did before, so there is no gap.

