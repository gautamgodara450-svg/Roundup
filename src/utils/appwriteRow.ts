/** Accept both legacy flat rows and current TablesDB row envelopes. */
export function normalizeAppwriteRow<T>(row: T): T {
  if (!row || typeof row !== 'object' || !('$tableId' in row) || !('data' in row)) return row;
  const columns = row.data;
  if (!columns || typeof columns !== 'object' || Array.isArray(columns)) return row;
  // Metadata comes from the envelope, never from a user-defined column.
  return { ...columns, ...row };
}
