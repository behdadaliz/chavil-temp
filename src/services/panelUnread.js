/**
 * The unread dots on the panel sidebars.
 *
 * A section shows a dot when something happened in it that this account has not
 * looked at yet. That is one comparison: the newest relevant event in the
 * section against when this account last opened it.
 *
 * The hard part is not the comparison, it is deciding what counts as an event.
 * A dot is a claim that there is something worth looking at, and a dot that is
 * always on teaches people to ignore all of them. So sections whose content is
 * only ever written by staff -- categories, shipping methods, campaigns,
 * discount codes, broadcasts, site settings -- deliberately have no signal:
 * another admin editing a shipping cost is not news the rest of the team needs
 * a badge about. Nor does the dashboard, which is the landing view and would
 * simply mirror whatever is already flagged beside it.
 *
 * Each section below names what it watches and why.
 */

/** Sections that can raise a dot in the customer's panel. */
const USER_SECTIONS = Object.freeze([
  // An order of theirs moved -- placed, paid, shipped, delivered, refunded.
  'orders',
  // A notification addressed to them that they have not read.
  'notifications',
  // Money moved: a top-up landed, a purchase was taken, a refund arrived.
  'wallet',
  // Something they saved came back into stock or changed price. The signal is
  // the notification the shop already writes for exactly those two events, so
  // browsing the wishlist does not light it up.
  'wishlist'
]);

/** Sections that can raise a dot in the admin panel. */
const ADMIN_SECTIONS = Object.freeze([
  // A customer placed an order. This is the one an operator opens the panel for.
  'orders',
  // A notification for staff that this admin has not read.
  'notifications',
  // Stock that has run out or is running low and needs restocking.
  'products',
  // Someone registered.
  'users'
]);

/**
 * Which notification categories belong to which customer section.
 *
 * The wishlist dot rides on the two notifications the shop already writes about
 * saved products, rather than inventing a second source of truth.
 */
const USER_SECTION_CATEGORIES = Object.freeze({
  wishlist: ['products', 'inventory']
});

function sectionsFor(panel) {
  return panel === 'admin' ? ADMIN_SECTIONS : USER_SECTIONS;
}

/** viewedAt per section for one account, as a plain map. */
function viewMap(rows = []) {
  const map = new Map();
  for (const row of rows) map.set(String(row.section), new Date(row.viewedAt || 0));
  return map;
}

/**
 * Turn "newest event at" and "last viewed at" into the dots.
 *
 * A section with no event at all is never unread. A section that has never been
 * opened is unread as soon as it has any event, which is what a first-time
 * visitor should see.
 */
function resolveUnread(latestBySection = {}, views = new Map()) {
  const unread = {};
  for (const [section, latest] of Object.entries(latestBySection)) {
    if (!latest) { unread[section] = false; continue; }
    const seenAt = views.get(section);
    unread[section] = !seenAt || new Date(latest) > seenAt;
  }
  return unread;
}

module.exports = {
  USER_SECTIONS,
  ADMIN_SECTIONS,
  USER_SECTION_CATEGORIES,
  sectionsFor,
  viewMap,
  resolveUnread
};
