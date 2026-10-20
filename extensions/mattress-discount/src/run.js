// @ts-check
import { DiscountApplicationStrategy } from "../generated/api";

/**
 * @typedef {import("../generated/api").RunInput} RunInput
 * @typedef {import("../generated/api").FunctionRunResult} FunctionRunResult
 */

/**
 * The amounts as they were hardcoded before the dashboard (NOK off each item, keyed by product
 * GID). FROZEN: do not edit. Amounts now live on each product as the "Pakke – rabatt (kr)" field
 * (custom.bundle_discount), edited from the dashboard on the discount page.
 *
 * This list is only read until the dashboard's one-time import has run. The import copies it onto
 * the products and sets `productFieldsOnly` in the discount's configuration, after which it is
 * ignored. The dashboard keeps its own copy (extensions/mattress-discount-ui/src/startingDiscounts.js)
 * to do that import; the two must match.
 *
 * Owly Madrass 90x200 is still at the temporary 500 kr Jarl set on 2026-08-29 (planned to revert
 * to 1000 kr on 2026-09-12). Change it in the dashboard, not here.
 *
 * HULDA (0) gets no saving but is listed so it never counts as a bed: it is vendor "Drømmerom",
 * so it sits in Bed Collection.
 */
const STARTING_DISCOUNTS = {
  "gid://shopify/Product/9322220618013": 1000, // Madrass Sweet Dream GOLD - 120x200 - 14CM
  "gid://shopify/Product/9322222715165": 1000, // Madrass Sweet Dream GOLD - 90x190 - 14CM
  "gid://shopify/Product/10068829929757": 1000, // Royal 120x200 - 15cm skum-kokos madrass
  "gid://shopify/Product/10068858536221": 1000, // Royal 140x200 - 15cm skum-kokos madrass
  "gid://shopify/Product/10148975378717": 1000, // Madrass Sweet Dream GOLD - 140x200 - 14CM
  "gid://shopify/Product/9167856402717": 500, // Madrass Siesta 90x190x11 cm
  "gid://shopify/Product/9167862235421": 500, // Madrass Sweet Dream 70x160
  "gid://shopify/Product/9322240377117": 500, // Madrass sweet dream - 80x180x11 cm
  "gid://shopify/Product/9322245816605": 500, // Madrass sweet dream - 80x160
  "gid://shopify/Product/9322247946525": 500, // Madrass Sweet Dream 70x140
  "gid://shopify/Product/9614564163869": 500, // Madrass Bacic - 90x190x8 cm
  "gid://shopify/Product/9614564393245": 500, // Madrass Bacic - 80x170x8 cm
  "gid://shopify/Product/9713954816285": 500, // Madrass Bacic - 80x150x8 cm
  "gid://shopify/Product/9872531194141": 500, // Madrass Bacic - 80x180x8 cm
  "gid://shopify/Product/9167742992669": 500, // Owly Babymadrass 60x120
  "gid://shopify/Product/9322245095709": 500, // Owly Madrass 90x200 Sweet Dream GOLD - 14 cm
  "gid://shopify/Product/9167776219421": 500, // Sovesofa til Gamer ULTIMATE loftseng 90x200
  "gid://shopify/Product/9322220028189": 500, // Sovesofa til Gamer ULTIMATE loftseng 120x200
  "gid://shopify/Product/10332628189469": 0, // HULDA Memoryskummadrass 120x200x16
};

/** @type {FunctionRunResult} */
const NO_DISCOUNT = {
  discountApplicationStrategy: DiscountApplicationStrategy.All,
  discounts: [],
};

/**
 * The product's bundle saving in NOK, or null when it is not a bundle add-on.
 *
 * @param {{id: string, bundleDiscount?: {value: string} | null}} product
 * @param {boolean} productFieldsOnly
 * @returns {number | null}
 */
function bundleDiscountOf(product, productFieldsOnly) {
  if (product.bundleDiscount) {
    const amount = Number.parseInt(product.bundleDiscount.value, 10);
    return Number.isFinite(amount) && amount > 0 ? amount : 0;
  }
  if (productFieldsOnly) return null;
  return STARTING_DISCOUNTS[product.id] ?? null;
}

/**
 * Bed + Mattress discount.
 *
 *   Trigger: at least one bed is in the cart: a product in the Bed Collection (smart-collection
 *            rule Vendor != "Madrass") that is not itself a bundle add-on.
 *   Target:  each cart line whose product has a bundle saving above 0, discounted by that amount
 *            per item.
 *
 * Bed Collection holds everything not vendor-tagged "Madrass", so add-ons from other vendors (the
 * Trasman sovesofas, HULDA from Drømmerom) are in it too. Without the add-on check a cart holding
 * only a sovesofa would unlock its own discount.
 *
 * @param {RunInput} input
 * @returns {FunctionRunResult}
 */
export function run(input) {
  const productFieldsOnly =
    input.discountNode.configuration?.jsonValue?.productFieldsOnly === true;

  const products = [];
  for (const line of input.cart.lines) {
    if (line.merchandise.__typename !== "ProductVariant") continue;
    const product = line.merchandise.product;
    products.push({
      lineId: line.id,
      inBedCollection: product.inBedCollection,
      discount: bundleDiscountOf(product, productFieldsOnly),
    });
  }

  const hasBed = products.some((p) => p.inBedCollection && p.discount === null);
  if (!hasBed) {
    return NO_DISCOUNT;
  }

  // One discount per amount, so the checkout message shows the right figure.
  /** @type {Map<number, Array<{cartLine: {id: string}}>>} */
  const targetsByAmount = new Map();
  for (const p of products) {
    if (!p.discount) continue;
    const targets = targetsByAmount.get(p.discount) ?? [];
    targets.push({ cartLine: { id: p.lineId } });
    targetsByAmount.set(p.discount, targets);
  }

  if (targetsByAmount.size === 0) {
    return NO_DISCOUNT;
  }

  const discounts = [...targetsByAmount.entries()].map(([amount, targets]) => ({
    targets,
    message: `Madrassrabatt – ${amount} kr`,
    value: {
      fixedAmount: {
        amount: amount.toFixed(2),
        appliesToEachItem: true,
      },
    },
  }));

  return {
    discountApplicationStrategy: DiscountApplicationStrategy.All,
    discounts,
  };
}
