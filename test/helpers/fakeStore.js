/**
 * A tiny in-memory stand-in for the two collection operations the stock and
 * label code depends on, faithful to the parts of MongoDB's semantics those
 * operations actually rely on:
 *
 *   - a filter and an update are ONE atomic step, so two callers racing on the
 *     same document cannot both match a condition that only one can satisfy;
 *   - `$elemMatch` correlates its conditions against a single array element;
 *   - `arrayFilters` names which element `$[id]` updates.
 *
 * The suite has no database, and the properties worth testing here are exactly
 * those semantics -- whether the last unit can be sold twice, whether a label
 * can advance two stages at once. Asserting them against a faithful model is
 * worth more than asserting that the source contains the right words.
 */

function getPath(doc, path) {
  return path.split('.').reduce((value, key) => (value == null ? value : value[key]), doc);
}

function setPath(doc, path, value) {
  const keys = path.split('.');
  const last = keys.pop();
  const target = keys.reduce((node, key) => (node[key] = node[key] || {}), doc);
  target[last] = value;
}

/** Does one scalar condition hold? */
function matchCondition(actual, expected) {
  if (expected && typeof expected === 'object' && !Array.isArray(expected) && !(expected instanceof Date)) {
    for (const [op, operand] of Object.entries(expected)) {
      if (op === '$gte' && !(Number(actual) >= Number(operand))) return false;
      if (op === '$gt' && !(Number(actual) > Number(operand))) return false;
      // Dates compare as numbers here, which is what Mongo does with them too.
      if (op === '$lt' && !(actual != null && Number(actual) < Number(operand))) return false;
      if (op === '$lte' && !(actual != null && Number(actual) <= Number(operand))) return false;
      if (op === '$ne' && String(actual) === String(operand)) return false;
      if (op === '$in' && !operand.map(String).includes(String(actual))) return false;
      if (op === '$nin' && operand.map(String).includes(String(actual))) return false;
      if (op === '$exists' && (actual !== undefined && actual !== null) !== operand) return false;
      if (op === '$elemMatch') {
        if (!Array.isArray(actual)) return false;
        // The whole point: every condition must hold on ONE element.
        if (!actual.some((element) => Object.entries(operand)
          .every(([field, condition]) => matchCondition(element[field], condition)))) return false;
      }
    }
    return true;
  }
  if (actual instanceof Date && expected instanceof Date) return actual.getTime() === expected.getTime();
  return String(actual) === String(expected);
}

function matches(doc, filter) {
  return Object.entries(filter).every(([field, condition]) => {
    // `$or` is a list of whole filters, not a condition on one field, so it is
    // resolved here rather than in matchCondition.
    if (field === '$or') return condition.some((branch) => matches(doc, branch));
    if (field === '$and') return condition.every((branch) => matches(doc, branch));
    return matchCondition(getPath(doc, field), condition);
  });
}

function applyUpdate(doc, update, options = {}) {
  const arrayFilters = options.arrayFilters || [];
  for (const [path, delta] of Object.entries(update.$inc || {})) {
    const positional = path.match(/^(\w+)\.\$\[(\w+)\]\.(\w+)$/);
    if (positional) {
      const [, arrayField, identifier, leaf] = positional;
      const rule = arrayFilters.find((entry) => Object.keys(entry)[0].startsWith(`${identifier}.`));
      const ruleField = Object.keys(rule)[0].split('.').slice(1).join('.');
      const ruleValue = Object.values(rule)[0];
      for (const element of doc[arrayField] || []) {
        if (String(element[ruleField]) === String(ruleValue)) element[leaf] = Number(element[leaf] || 0) + delta;
      }
      continue;
    }
    setPath(doc, path, Number(getPath(doc, path) || 0) + delta);
  }
  for (const [path, value] of Object.entries(update.$set || {})) setPath(doc, path, value);
  // `$currentDate` is how every claim-by-timestamp in this codebase is written:
  // the field is stamped by the same atomic step that matched on its absence.
  for (const [path, value] of Object.entries(update.$currentDate || {})) {
    if (value) setPath(doc, path, new Date());
  }
  for (const path of Object.keys(update.$unset || {})) setPath(doc, path, undefined);
  for (const [path, value] of Object.entries(update.$push || {})) {
    const list = getPath(doc, path) || [];
    list.push(value);
    setPath(doc, path, list);
  }
  return doc;
}

function clone(doc) {
  return JSON.parse(JSON.stringify(doc), (key, value) =>
    (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) ? new Date(value) : value));
}

class FakeCollection {
  constructor(docs = []) {
    this.docs = docs.map(clone);
  }

  findOne(filter) {
    const found = this.docs.find((doc) => matches(doc, filter));
    return found ? clone(found) : null;
  }

  /** Atomic: the match and the write happen together, as the database does. */
  updateOne(filter, update, options = {}) {
    const target = this.docs.find((doc) => matches(doc, filter));
    if (!target) return { modifiedCount: 0, matchedCount: 0 };
    applyUpdate(target, update, options);
    return { modifiedCount: 1, matchedCount: 1 };
  }

  findOneAndUpdate(filter, update, options = {}) {
    const target = this.docs.find((doc) => matches(doc, filter));
    if (!target) return null;
    applyUpdate(target, update, options);
    return clone(target);
  }
}

module.exports = { FakeCollection, matches, applyUpdate };
