/**
 * Decides which product-discussion rows a given viewer is allowed to receive.
 *
 * The rule this enforces: a comment removed by moderation is serialised only for
 * its own author (who gets a short notice in place of the text) and for admins.
 * For every other viewer the row is dropped here, on the server, so the removed
 * text never reaches the browser. Filtering it in the client would still leak
 * the content to anyone who reads the network response.
 *
 * A self-deleted comment carries no `removedByAdmin` flag and disappears for
 * everyone, author included.
 */

const REMOVED_NOTICE = 'این نظر توسط پشتیبانی حذف شد';

function idOf(value) {
  if (!value) return '';
  if (typeof value === 'string') return value;
  return String(value._id || value);
}

function serializeDiscussions(rows = [], context = {}) {
  const {
    actorId = '',
    actorIsAdmin = false,
    displayName = () => 'کاربر چویل',
    isBuyer = () => false
  } = context;
  const viewer = String(actorId || '');

  const canSee = (row) => {
    if (!row.deletedAt) return true;
    if (actorIsAdmin) return true;
    // Only the author of an admin-removed comment learns that it existed.
    return Boolean(row.removedByAdmin) && viewer !== '' && viewer === idOf(row.user);
  };

  const visible = rows.filter(canSee);
  const visibleIds = new Set(visible.map((row) => idOf(row)));

  // Replies whose parent this viewer cannot see would be unreachable from any
  // thread root and would silently disappear. Lift them to the nearest ancestor
  // that is still visible so other people's replies survive the removal.
  const parentById = new Map(rows.map((row) => [idOf(row), row.parent ? idOf(row.parent) : null]));
  const visibleParentOf = (id) => {
    let cursor = parentById.get(id) || null;
    const seen = new Set([id]);
    while (cursor && !visibleIds.has(cursor)) {
      if (seen.has(cursor)) return null;
      seen.add(cursor);
      cursor = parentById.get(cursor) || null;
    }
    return cursor || null;
  };

  return visible.map((row) => {
    const id = idOf(row);
    const userId = idOf(row.user);
    const deleted = Boolean(row.deletedAt);
    const removedByAdmin = deleted && Boolean(row.removedByAdmin);
    const isOwnEntry = viewer !== '' && viewer === userId;
    return {
      _id: id,
      parentId: visibleParentOf(id),
      rootId: row.root ? idOf(row.root) : null,
      message: deleted ? '' : String(row.question || ''),
      isQuestion: Boolean(row.isQuestion || row.answer || ['pending', 'answered'].includes(row.status)),
      author: {
        displayName: displayName(row.user),
        isAdmin: row.user?.role === 'admin',
        isBuyer: Boolean(isBuyer(userId))
      },
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      deleted,
      removedByAdmin,
      removedNotice: removedByAdmin && (isOwnEntry || actorIsAdmin) ? REMOVED_NOTICE : '',
      canDelete: Boolean(viewer && !deleted && (actorIsAdmin || isOwnEntry)),
      canReply: Boolean(viewer && !deleted),
      legacyAnswer: !deleted && row.answer ? {
        message: String(row.answer),
        displayName: row.answeredBy ? displayName(row.answeredBy) : 'مدیریت چویل'
      } : null
    };
  });
}

module.exports = { serializeDiscussions, REMOVED_NOTICE };
