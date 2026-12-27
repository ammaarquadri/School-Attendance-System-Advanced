export function paginationMeta(page, pageSize, total) {
  return { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
}

export function offsetFor(page, pageSize) {
  return (page - 1) * pageSize;
}

/** Escapes LIKE wildcards so user search text is matched literally. */
export const likePattern = (text) => `%${String(text).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
