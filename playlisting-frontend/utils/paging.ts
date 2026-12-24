/**
 * Reads every row of a query, one page at a time.
 *
 * Supabase silently cuts a response at 1000 rows: no error, just missing data.
 * Any query that can grow past that has to be paged. The query needs an ORDER BY
 * on something unique, or rows could move between pages while we read them.
 */

export const PAGE_SIZE = 1000;

interface Page {
  data: unknown[] | null;
  error: unknown;
}

/** `fetchPage` gets the first and last row number, both included. */
export async function fetchAllRows<Row>(
  fetchPage: (from: number, to: number) => PromiseLike<Page>
): Promise<Row[]> {
  const rows: Row[] = [];
  for (;;) {
    const { data, error } = await fetchPage(rows.length, rows.length + PAGE_SIZE - 1);
    if (error) throw error;
    const page = (data ?? []) as Row[];
    rows.push(...page);
    // A full page means there may be more; a short one is the last.
    if (page.length < PAGE_SIZE) return rows;
  }
}
