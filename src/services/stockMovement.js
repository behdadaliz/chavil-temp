/**
 * Stock movements for one order line.
 *
 * Every take and give-back of inventory goes through here so that the filter
 * which *tests* the stock and the update which *changes* it can never disagree
 * about which variant they mean.
 *
 * Why this is not written with the positional `$` operator:
 *
 *   The obvious form is a filter of {'variants.sku': X, 'variants.stock': {$gte: n}}
 *   updated with {$inc: {'variants.$.stock': -n}}. Those are two independent
 *   conditions over the same array, so they can be satisfied by two different
 *   elements -- a product whose variant A is sold out and whose variant B has
 *   stock matches an order for A -- and MongoDB documents the result as
 *   ambiguous: "the positional $ update operator might not update the correct
 *   position in the array". In an inventory system that is an oversell of the
 *   sold-out variant plus a silent corruption of the other one.
 *
 *   So the filter correlates its conditions with $elemMatch, and the update
 *   names its target through arrayFilters. The element tested is provably the
 *   element changed.
 */

const TAKE = -1;
const GIVE_BACK = 1;

/** The arrayFilters identifier. Named distinctly so it cannot collide. */
const VARIANT_ID = 'chavillVariant';

/**
 * @param {{product: any, variantSku?: string, quantity: number}} item
 * @param {-1|1} direction  -1 takes stock, +1 returns it
 * @returns {{filter: object, update: object, options: object}}
 */
function stockMovement(item, direction) {
  const quantity = Math.abs(Number(item.quantity || 0));
  const delta = quantity * (direction < 0 ? TAKE : GIVE_BACK);
  const taking = direction < 0;

  if (item.variantSku) {
    // Taking is guarded by the variant's own count, so it can never go negative.
    // Giving back is unguarded: those units are already ours to return.
    const guard = taking
      ? { $elemMatch: { sku: item.variantSku, stock: { $gte: quantity } } }
      : { $elemMatch: { sku: item.variantSku } };
    return {
      filter: { _id: item.product, variants: guard },
      update: { $inc: { [`variants.$[${VARIANT_ID}].stock`]: delta, stock: delta } },
      options: { arrayFilters: [{ [`${VARIANT_ID}.sku`]: item.variantSku }] }
    };
  }

  return {
    filter: taking ? { _id: item.product, stock: { $gte: quantity } } : { _id: item.product },
    update: { $inc: { stock: delta } },
    options: {}
  };
}

module.exports = { stockMovement, VARIANT_ID };
