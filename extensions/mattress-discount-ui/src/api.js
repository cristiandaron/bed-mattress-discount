/**
 * Admin API access for the bundle dashboard. Everything it edits is a product metafield in the
 * "custom" namespace, so the theme (product page price) and the discount function (checkout
 * price) read the same values.
 *
 *   On a bed:     bundle_mattress, bundle_mattress_qty, bundle_extra, bundle_extra_qty
 *                 (the theme's "Pakke" fields, see snippets/bundle-map.liquid in drommerom-no)
 *   On an add-on: bundle_discount (NOK off each item when bought with a bed)
 */

export const NAMESPACE = "custom";

export const FIELDS = {
  mattress: { key: "bundle_mattress", type: "product_reference", name: "Pakke – madrass" },
  mattressQty: { key: "bundle_mattress_qty", type: "number_integer", name: "Pakke – antall madrasser" },
  extra: { key: "bundle_extra", type: "product_reference", name: "Pakke – ekstra produkt" },
  extraQty: { key: "bundle_extra_qty", type: "number_integer", name: "Pakke – antall ekstra" },
  discount: { key: "bundle_discount", type: "number_integer", name: "Pakke – rabatt (kr)" },
};

const BATCH = 25;

async function gql(query, variables) {
  const { data, errors } = await shopify.query(query, { variables });
  if (errors?.length) throw new Error(errors.map((e) => e.message).join("; "));
  return data;
}

function throwUserErrors(userErrors) {
  if (userErrors?.length) throw new Error(userErrors.map((e) => e.message).join("; "));
}

const PRODUCT_FIELDS = `
  id
  title
  status
  featuredMedia { preview { image { url } } }
`;

/** @returns {Promise<Record<string, string>>} definition id by key, for the keys in FIELDS */
export async function loadDefinitions() {
  const data = await gql(
    `query Definitions {
      metafieldDefinitions(first: 100, ownerType: PRODUCT, namespace: "${NAMESPACE}") {
        nodes { id key }
      }
    }`
  );
  const keys = new Set(Object.values(FIELDS).map((f) => f.key));
  return Object.fromEntries(
    data.metafieldDefinitions.nodes.filter((d) => keys.has(d.key)).map((d) => [d.key, d.id])
  );
}

/** Creates the definitions that are missing, so the fields show up in the product admin. */
export async function ensureDefinitions(definitions, fieldNames) {
  for (const name of fieldNames) {
    const field = FIELDS[name];
    if (definitions[field.key]) continue;
    const definition = {
      name: field.name,
      namespace: NAMESPACE,
      key: field.key,
      type: field.type,
      ownerType: "PRODUCT",
      pin: true,
    };
    if (field.type === "number_integer") definition.validations = [{ name: "min", value: "0" }];
    const data = await gql(
      `mutation CreateDefinition($definition: MetafieldDefinitionInput!) {
        metafieldDefinitionCreate(definition: $definition) {
          createdDefinition { id }
          userErrors { message code }
        }
      }`,
      { definition }
    );
    const result = data.metafieldDefinitionCreate;
    const errors = result.userErrors.filter((e) => e.code !== "TAKEN");
    throwUserErrors(errors);
    if (result.createdDefinition) definitions[field.key] = result.createdDefinition.id;
  }
}

async function allMetafieldsOf(definitionId, nodeFields) {
  const nodes = [];
  let after = null;
  do {
    const data = await gql(
      `query DefinitionMetafields($id: ID!, $after: String) {
        metafieldDefinition(id: $id) {
          metafields(first: 100, after: $after) {
            pageInfo { hasNextPage endCursor }
            nodes { ${nodeFields} }
          }
        }
      }`,
      { id: definitionId, after }
    );
    const page = data.metafieldDefinition?.metafields;
    if (!page) break;
    nodes.push(...page.nodes);
    after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
  } while (after);
  return nodes;
}

export function toProduct(node) {
  return {
    id: node.id,
    title: node.title,
    status: node.status,
    image: node.featuredMedia?.preview?.image?.url ?? node.images?.[0]?.originalSrc ?? "",
  };
}

/** Every product that has a "Pakke – rabatt" value, with that value. */
export async function loadAddons(definitions) {
  const id = definitions[FIELDS.discount.key];
  if (!id) return [];
  const nodes = await allMetafieldsOf(
    id,
    `value owner { ... on Product { ${PRODUCT_FIELDS} } }`
  );
  return nodes
    .filter((n) => n.owner?.id)
    .map((n) => ({ ...toProduct(n.owner), saved: Number.parseInt(n.value, 10) || 0 }));
}

/** Every bed that has a "Pakke – madrass", with its four Pakke fields. */
export async function loadBeds(definitions) {
  const id = definitions[FIELDS.mattress.key];
  if (!id) return [];
  const ref = `reference { ... on Product { id title } }`;
  const nodes = await allMetafieldsOf(
    id,
    `${ref}
    owner {
      ... on Product {
        ${PRODUCT_FIELDS}
        mattressQty: metafield(namespace: "${NAMESPACE}", key: "${FIELDS.mattressQty.key}") { value }
        extra: metafield(namespace: "${NAMESPACE}", key: "${FIELDS.extra.key}") { ${ref} }
        extraQty: metafield(namespace: "${NAMESPACE}", key: "${FIELDS.extraQty.key}") { value }
      }
    }`
  );
  return nodes
    .filter((n) => n.owner?.id)
    .map((n) => ({
      ...toProduct(n.owner),
      saved: {
        mattress: n.reference ? { id: n.reference.id, title: n.reference.title } : null,
        mattressQty: Number.parseInt(n.owner.mattressQty?.value, 10) || 1,
        extra: n.owner.extra?.reference
          ? { id: n.owner.extra.reference.id, title: n.owner.extra.reference.title }
          : null,
        extraQty: Number.parseInt(n.owner.extraQty?.value, 10) || 1,
      },
    }));
}

/** The products among `ids` that still exist. */
export async function loadProducts(ids) {
  if (!ids.length) return [];
  const data = await gql(
    `query Products($ids: [ID!]!) { nodes(ids: $ids) { ... on Product { ${PRODUCT_FIELDS} } } }`,
    { ids }
  );
  return data.nodes.filter((n) => n?.id).map(toProduct);
}

export async function setMetafields(metafields) {
  for (let i = 0; i < metafields.length; i += BATCH) {
    const data = await gql(
      `mutation SetMetafields($metafields: [MetafieldsSetInput!]!) {
        metafieldsSet(metafields: $metafields) { userErrors { field message } }
      }`,
      { metafields: metafields.slice(i, i + BATCH) }
    );
    throwUserErrors(data.metafieldsSet.userErrors);
  }
}

export async function deleteMetafields(metafields) {
  for (let i = 0; i < metafields.length; i += BATCH) {
    const data = await gql(
      `mutation DeleteMetafields($metafields: [MetafieldIdentifierInput!]!) {
        metafieldsDelete(metafields: $metafields) { userErrors { field message } }
      }`,
      { metafields: metafields.slice(i, i + BATCH) }
    );
    throwUserErrors(data.metafieldsDelete.userErrors);
  }
}

export function field(ownerId, name, value) {
  const { key, type } = FIELDS[name];
  return { ownerId, namespace: NAMESPACE, key, type, value: String(value) };
}

export function fieldId(ownerId, name) {
  return { ownerId, namespace: NAMESPACE, key: FIELDS[name].key };
}
