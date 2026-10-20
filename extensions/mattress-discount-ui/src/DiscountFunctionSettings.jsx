import "@shopify/ui-extensions/preact";
import { render } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";

import {
  deleteMetafields,
  ensureDefinitions,
  field,
  fieldId,
  loadAddons,
  loadBeds,
  loadDefinitions,
  loadProducts,
  setMetafields,
  toProduct,
} from "./api";
import { STARTING_DISCOUNTS } from "./startingDiscounts";

export default async () => {
  render(<App />, document.body);
};

const CONFIG_KEY = "function-configuration";
const BED_FIELDS = ["mattress", "mattressQty", "extra", "extraQty"];

/**
 * Bundle dashboard on the "Bed + Mattress" discount page.
 *
 * Two lists, both stored as product fields (see api.js):
 *   - Add-ons: mattresses and other products that get a bundle saving when bought with a bed.
 *   - Beds: which mattress (and optional extra product) each bed is sold with on its product page.
 *
 * Changes are written straight to the products on Save, from our button or the page's save bar.
 * The discount itself only stores one flag, `productFieldsOnly`, set by the one-time import, which
 * tells the function to stop reading its built-in starting list.
 */
function App() {
  const t = (key, vars) => shopify.i18n.translate(key, vars);

  const savedConfig = useMemo(() => {
    const metafield = shopify.data.metafields.find((m) => m.key === CONFIG_KEY);
    try {
      return metafield ? JSON.parse(metafield.value) : {};
    } catch {
      return {};
    }
  }, []);

  const [status, setStatus] = useState("loading");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [definitions, setDefinitions] = useState({});
  const [addons, setAddons] = useState([]);
  const [beds, setBeds] = useState([]);
  const [query, setQuery] = useState("");
  const [importPending, setImportPending] = useState(false);
  const [importedNow, setImportedNow] = useState(false);
  const imported = savedConfig.productFieldsOnly === true || importedNow;
  const addonsEditable = imported || importPending;

  async function load() {
    setStatus("loading");
    setError("");
    try {
      const defs = await loadDefinitions();
      const [savedAddons, savedBeds] = await Promise.all([loadAddons(defs), loadBeds(defs)]);
      const addonRows = savedAddons.map((p) => ({ ...p, value: String(p.saved) }));

      // Until the import has run, the function still charges the starting list for products
      // without a field, so show those too (read-only) to give the real picture.
      if (!imported) {
        const have = new Set(addonRows.map((a) => a.id));
        const missing = Object.keys(STARTING_DISCOUNTS).filter((id) => !have.has(id));
        for (const p of await loadProducts(missing)) {
          addonRows.push({ ...p, saved: null, value: String(STARTING_DISCOUNTS[p.id]), starting: true });
        }
      }

      setDefinitions(defs);
      setAddons(sortByTitle(addonRows));
      setBeds(sortByTitle(savedBeds.map((b) => ({ ...b, edit: { ...b.saved } }))));
      setStatus("ready");
    } catch (e) {
      setError(t("error.load", { message: e.message }));
      setStatus("error");
    }
  }

  useEffect(() => {
    load();
  }, []);

  // ---- Add-ons ------------------------------------------------------------------------------

  const addonById = useMemo(() => new Map(addons.map((a) => [a.id, a])), [addons]);

  /** The saving checkout gives on one item of this product, or null when it gives none. */
  function discountFor(productId) {
    const addon = addonById.get(productId);
    if (addon && !addon.removed) {
      const amount = Number.parseInt(addon.value, 10);
      return Number.isFinite(amount) && amount > 0 ? amount : null;
    }
    if (!imported && STARTING_DISCOUNTS[productId]) return STARTING_DISCOUNTS[productId];
    return null;
  }

  async function pickAddons() {
    const picked = await pickProducts(true);
    if (!picked.length) return;
    setAddons((rows) => {
      const known = new Set(rows.map((r) => r.id));
      const pickedIds = new Set(picked.map((p) => p.id));
      const added = picked
        .filter((p) => !known.has(p.id))
        .map((p) => ({ ...toProduct(p), saved: null, value: "500", isNew: true }));
      return [...added, ...rows.map((r) => (pickedIds.has(r.id) ? { ...r, removed: false } : r))];
    });
  }

  function updateAddon(id, patch) {
    setAddons((rows) => rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  }

  function removeAddon(id) {
    setAddons((rows) =>
      rows
        .filter((r) => !(r.id === id && r.isNew))
        .map((r) => (r.id === id ? { ...r, removed: true } : r))
    );
  }

  const addonChanged = (a) =>
    !a.starting && (a.removed ? a.saved !== null : a.saved === null || String(a.saved) !== a.value);

  // ---- Beds ---------------------------------------------------------------------------------

  async function pickBeds() {
    const picked = await pickProducts(true);
    if (!picked.length) return;
    setBeds((rows) => {
      const known = new Set(rows.map((r) => r.id));
      const added = picked
        .filter((p) => !known.has(p.id))
        .map((p) => ({
          ...toProduct(p),
          saved: null,
          edit: { mattress: null, mattressQty: 1, extra: null, extraQty: 1 },
          isNew: true,
        }));
      return [...added, ...rows];
    });
  }

  function updateBed(id, patch) {
    setBeds((rows) => rows.map((r) => (r.id === id ? { ...r, edit: { ...r.edit, ...patch } } : r)));
  }

  function setBedRemoved(id, removed) {
    setBeds((rows) =>
      rows
        .filter((r) => !(removed && r.id === id && r.isNew))
        .map((r) => (r.id === id ? { ...r, removed } : r))
    );
  }

  async function pickProductFor(bedId, slot) {
    const [picked] = await pickProducts(false);
    if (picked) updateBed(bedId, { [slot]: { id: picked.id, title: picked.title } });
  }

  function copyBundle(bedId, fromId) {
    const from = beds.find((b) => b.id === fromId);
    if (from) updateBed(bedId, { ...from.edit });
  }

  const bedChanged = (b) => {
    if (b.removed) return b.saved !== null;
    if (!b.saved) return true;
    const s = b.saved;
    const e = b.edit;
    return (
      s.mattress?.id !== e.mattress?.id ||
      Number(s.mattressQty) !== Number(e.mattressQty) ||
      s.extra?.id !== e.extra?.id ||
      Boolean(e.extra && Number(s.extraQty) !== Number(e.extraQty))
    );
  };

  // ---- Save ---------------------------------------------------------------------------------

  const changedAddons = addons.filter(addonChanged);
  const changedBeds = beds.filter(bedChanged);
  const changeCount = changedAddons.length + changedBeds.length;

  function validate() {
    for (const a of changedAddons) {
      if (!a.removed && !isWholeNumber(a.value, 0)) return t("error.amount", { title: a.title });
    }
    for (const b of changedBeds) {
      if (b.removed) continue;
      if (!b.edit.mattress) return t("error.noMattress", { title: b.title });
      if (!isWholeNumber(b.edit.mattressQty, 1)) return t("error.qty", { title: b.title });
      if (b.edit.extra && !isWholeNumber(b.edit.extraQty, 1)) return t("error.qty", { title: b.title });
    }
    return "";
  }

  async function save() {
    if (changeCount === 0 || status === "saving") return;
    const problem = validate();
    if (problem) {
      setError(problem);
      throw new Error(problem);
    }
    setStatus("saving");
    setError("");
    setNotice("");
    try {
      const toSet = [];
      const toDelete = [];
      const used = new Set();
      const set = (id, name, value) => {
        toSet.push(field(id, name, value));
        used.add(name);
      };

      for (const a of changedAddons) {
        if (a.removed) toDelete.push(fieldId(a.id, "discount"));
        else set(a.id, "discount", Number.parseInt(a.value, 10));
      }

      for (const b of changedBeds) {
        if (b.removed) {
          toDelete.push(...BED_FIELDS.map((name) => fieldId(b.id, name)));
          continue;
        }
        set(b.id, "mattress", b.edit.mattress.id);
        set(b.id, "mattressQty", Number(b.edit.mattressQty));
        if (b.edit.extra) {
          set(b.id, "extra", b.edit.extra.id);
          set(b.id, "extraQty", Number(b.edit.extraQty));
        } else if (b.saved?.extra) {
          toDelete.push(fieldId(b.id, "extra"), fieldId(b.id, "extraQty"));
        }
      }

      await ensureDefinitions(definitions, [...used]);
      await setMetafields(toSet);
      await deleteMetafields(toDelete);
      await load();
      setNotice(t("notice.saved"));
    } catch (e) {
      setError(t("error.save", { message: e.message }));
      setStatus("ready");
      throw e;
    }
  }

  /**
   * Copies the starting list onto the products as "Pakke – rabatt" fields, then flags the
   * discount so the function reads the fields only. Products that already have a field keep it.
   *
   * On a saved discount the flag is written straight to it, because applyMetafieldChange only
   * stores it when the page's Save is clicked, and that save bar does not reliably appear for a
   * metafield change alone. A discount still being created has no id yet, so it has to go that way.
   */
  async function runImport() {
    setStatus("saving");
    setError("");
    try {
      await ensureDefinitions(definitions, ["discount"]);
      const pending = addons.filter((a) => a.starting);
      await setMetafields(pending.map((a) => field(a.id, "discount", STARTING_DISCOUNTS[a.id])));
      const value = JSON.stringify({ ...savedConfig, productFieldsOnly: true });
      const discountId = discountGid();
      if (discountId) {
        await setMetafields([
          { ownerId: discountId, namespace: "$app", key: CONFIG_KEY, type: "json", value },
        ]);
        setImportedNow(true);
      } else {
        const result = await shopify.applyMetafieldChange({
          type: "updateMetafield",
          namespace: "$app",
          key: CONFIG_KEY,
          value,
          valueType: "json",
        });
        if (result.type === "error") throw new Error(result.message);
        setImportPending(true);
      }
      await load();
    } catch (e) {
      setError(t("error.import", { message: e.message }));
      setStatus("ready");
    }
  }

  function reset() {
    setNotice("");
    load();
  }

  // ---- Render -------------------------------------------------------------------------------

  const copySources = beds.filter((b) => b.saved && !b.removed);
  const q = query.trim().toLowerCase();
  const shownBeds = q ? beds.filter((b) => b.title.toLowerCase().includes(q)) : beds;
  const busy = status === "saving";
  const ready = status === "ready" || status === "saving";

  return (
    <s-function-settings onSubmit={(event) => event.waitUntil(save())} onReset={reset}>
      {error && (
        <s-banner tone="critical" onDismiss={() => setError("")}>
          <s-text>{error}</s-text>
        </s-banner>
      )}
      {notice && (
        <s-banner tone="success" onDismiss={() => setNotice("")}>
          <s-text>{notice}</s-text>
        </s-banner>
      )}

      {status === "loading" && (
        <s-section>
          <s-stack direction="inline" gap="base" alignItems="center">
            <s-spinner accessibilityLabel={t("loading")} />
            <s-text>{t("loading")}</s-text>
          </s-stack>
        </s-section>
      )}

      {ready && (
        <>
          <s-section heading={t("addons.heading")}>
            <s-stack gap="base">
              <s-paragraph>{t("addons.help")}</s-paragraph>

              {!addonsEditable && (
                <s-banner tone="warning" heading={t("import.heading")}>
                  <s-paragraph>{t("import.body")}</s-paragraph>
                  <s-button slot="secondary-actions" onClick={runImport} loading={busy}>
                    {t("import.button")}
                  </s-button>
                </s-banner>
              )}
              {importPending && (
                <s-banner tone="info" heading={t("import.pendingHeading")}>
                  <s-paragraph>{t("import.pendingBody")}</s-paragraph>
                </s-banner>
              )}

              {addons.length === 0 && <s-text color="subdued">{t("addons.empty")}</s-text>}

              {addons.map((a) => (
                <s-box key={a.id} padding="small-100" borderWidth="base" borderRadius="base">
                  <s-stack direction="inline" gap="base" alignItems="center" justifyContent="space-between">
                    <ProductLabel product={a} t={t}>
                      {a.starting && <s-badge>{t("addons.starting")}</s-badge>}
                      {a.isNew && <s-badge tone="info">{t("badge.new")}</s-badge>}
                      {a.removed && <s-badge tone="critical">{t("badge.removed")}</s-badge>}
                    </ProductLabel>
                    {a.removed ? (
                      <s-button variant="tertiary" onClick={() => updateAddon(a.id, { removed: false })}>
                        {t("undo")}
                      </s-button>
                    ) : (
                      <s-stack direction="inline" gap="small" alignItems="center">
                        <s-number-field
                          label={t("addons.amount")}
                          labelAccessibilityVisibility="exclusive"
                          value={a.value}
                          min={0}
                          step={100}
                          suffix="kr"
                          disabled={a.starting}
                          onInput={(e) => updateAddon(a.id, { value: e.currentTarget.value })}
                        />
                        {!a.starting && (
                          <s-button
                            variant="tertiary"
                            tone="critical"
                            icon="delete"
                            accessibilityLabel={t("remove")}
                            onClick={() => removeAddon(a.id)}
                          />
                        )}
                      </s-stack>
                    )}
                  </s-stack>
                </s-box>
              ))}

              <s-stack direction="inline">
                <s-button icon="plus" onClick={pickAddons} disabled={!addonsEditable}>
                  {t("addons.add")}
                </s-button>
              </s-stack>
            </s-stack>
          </s-section>

          <s-section heading={t("beds.heading")}>
            <s-stack gap="base">
              <s-paragraph>{t("beds.help")}</s-paragraph>
              <s-stack direction="inline" gap="base" alignItems="end">
                <s-search-field
                  label={t("beds.search")}
                  labelAccessibilityVisibility="exclusive"
                  placeholder={t("beds.search")}
                  value={query}
                  onInput={(e) => setQuery(e.currentTarget.value)}
                />
                <s-button icon="plus" onClick={pickBeds}>
                  {t("beds.add")}
                </s-button>
              </s-stack>

              {beds.length === 0 && <s-text color="subdued">{t("beds.empty")}</s-text>}

              {shownBeds.map((b) => (
                <BedRow
                  key={b.id}
                  bed={b}
                  t={t}
                  discountFor={discountFor}
                  copySources={copySources.filter((o) => o.id !== b.id)}
                  onPick={(slot) => pickProductFor(b.id, slot)}
                  onChange={(patch) => updateBed(b.id, patch)}
                  onCopy={(fromId) => copyBundle(b.id, fromId)}
                  onRemove={() => setBedRemoved(b.id, true)}
                  onRestore={() => setBedRemoved(b.id, false)}
                />
              ))}
            </s-stack>
          </s-section>

          <s-section>
            <s-stack direction="inline" gap="base" alignItems="center" justifyContent="end">
              {changeCount > 0 && <s-text color="subdued">{t("unsaved", { count: changeCount })}</s-text>}
              <s-button
                variant="primary"
                onClick={() => save().catch(() => {})}
                disabled={changeCount === 0}
                loading={busy}
              >
                {t("save")}
              </s-button>
            </s-stack>
          </s-section>
        </>
      )}
    </s-function-settings>
  );
}

function BedRow({ bed, t, discountFor, copySources, onPick, onChange, onCopy, onRemove, onRestore }) {
  const { edit } = bed;
  const mattressDiscount = edit.mattress ? discountFor(edit.mattress.id) : null;
  const extraDiscount = edit.extra ? discountFor(edit.extra.id) : null;
  const saving =
    (mattressDiscount ?? 0) * (Number(edit.mattressQty) || 0) +
    (edit.extra ? (extraDiscount ?? 0) * (Number(edit.extraQty) || 0) : 0);

  return (
    <s-box padding="base" borderWidth="base" borderRadius="base">
      <s-stack gap="base">
        <s-stack direction="inline" gap="base" alignItems="center" justifyContent="space-between">
          <ProductLabel product={bed} t={t}>
            {bed.isNew && <s-badge tone="info">{t("badge.new")}</s-badge>}
            {bed.removed && <s-badge tone="critical">{t("badge.removed")}</s-badge>}
          </ProductLabel>
          {bed.removed ? (
            <s-button variant="tertiary" onClick={onRestore}>
              {t("undo")}
            </s-button>
          ) : (
            <s-button
              variant="tertiary"
              tone="critical"
              icon="delete"
              accessibilityLabel={t("beds.remove")}
              onClick={onRemove}
            />
          )}
        </s-stack>

        {!bed.removed && (
          <>
            <s-grid gridTemplateColumns="1fr auto" gap="base" alignItems="end">
              <s-stack gap="small-200">
                <s-text type="strong">{t("beds.mattress")}</s-text>
                <s-button onClick={() => onPick("mattress")}>
                  {edit.mattress ? edit.mattress.title : t("beds.chooseMattress")}
                </s-button>
              </s-stack>
              <s-number-field
                label={t("beds.qty")}
                value={String(edit.mattressQty)}
                min={1}
                step={1}
                onInput={(e) => onChange({ mattressQty: e.currentTarget.value })}
              />

              <s-stack gap="small-200">
                <s-text type="strong">{t("beds.extra")}</s-text>
                <s-stack direction="inline" gap="small" alignItems="center">
                  <s-button onClick={() => onPick("extra")}>
                    {edit.extra ? edit.extra.title : t("beds.chooseExtra")}
                  </s-button>
                  {edit.extra && (
                    <s-button variant="tertiary" onClick={() => onChange({ extra: null })}>
                      {t("beds.clearExtra")}
                    </s-button>
                  )}
                </s-stack>
              </s-stack>
              {edit.extra ? (
                <s-number-field
                  label={t("beds.qty")}
                  value={String(edit.extraQty)}
                  min={1}
                  step={1}
                  onInput={(e) => onChange({ extraQty: e.currentTarget.value })}
                />
              ) : (
                <s-box />
              )}
            </s-grid>

            {edit.mattress && mattressDiscount === null && (
              <s-banner tone="warning">
                <s-text>{t("beds.noDiscount", { title: edit.mattress.title })}</s-text>
              </s-banner>
            )}
            {edit.extra && extraDiscount === null && (
              <s-banner tone="warning">
                <s-text>{t("beds.noDiscount", { title: edit.extra.title })}</s-text>
              </s-banner>
            )}

            <s-stack direction="inline" gap="base" alignItems="center" justifyContent="space-between">
              <s-text color="subdued">
                {edit.mattress ? t("beds.saving", { amount: formatKr(saving) }) : t("beds.pickFirst")}
              </s-text>
              {copySources.length > 0 && (
                <s-select
                  label={t("beds.copyFrom")}
                  labelAccessibilityVisibility="exclusive"
                  placeholder={t("beds.copyFrom")}
                  value=""
                  onChange={(e) => e.currentTarget.value && onCopy(e.currentTarget.value)}
                >
                  {copySources.map((o) => (
                    <s-option key={o.id} value={o.id}>
                      {o.title}
                    </s-option>
                  ))}
                </s-select>
              )}
            </s-stack>
          </>
        )}
      </s-stack>
    </s-box>
  );
}

function ProductLabel({ product, t, children }) {
  return (
    <s-stack direction="inline" gap="small" alignItems="center">
      <s-thumbnail src={product.image} alt={product.title} size="small" />
      <s-link href={`shopify:admin/products/${product.id.split("/").pop()}`} target="_blank">
        {product.title}
      </s-link>
      {product.status && product.status !== "ACTIVE" && (
        <s-badge tone="warning">{t(`status.${product.status}`)}</s-badge>
      )}
      {children}
    </s-stack>
  );
}

/** The discount's Admin API id. The admin hands the extension a bare number, e.g. "1787516518685". */
function discountGid() {
  const id = String(shopify.data.id ?? "");
  if (!id) return "";
  if (id.startsWith("gid://")) return id;
  const node = shopify.discounts.discountMethod.value === "code" ? "DiscountCodeNode" : "DiscountAutomaticNode";
  return `gid://shopify/${node}/${id}`;
}

async function pickProducts(multiple) {
  const picked = await shopify.resourcePicker({ type: "product", multiple, filter: { variants: false } });
  return picked ?? [];
}

function isWholeNumber(value, min) {
  const n = Number(value);
  return String(value).trim() !== "" && Number.isInteger(n) && n >= min;
}

function formatKr(amount) {
  return `${amount.toLocaleString("nb-NO")} kr`;
}

function sortByTitle(rows) {
  return [...rows].sort((a, b) => a.title.localeCompare(b.title, "nb"));
}
