type RowEvent = { chainId: number; txHash: string; project?: { projectId: number } | null };

/** Events sharing this key are one feed row: the same transaction on the same project. */
export function homepageRowKey(event: RowEvent): string {
  return `${event.chainId}:${event.project?.projectId ?? ""}:${event.txHash}`;
}

// ponytail: four reads of 2*rows+1 events; a page whose rows average over eight events each comes back short.
const MAX_READS = 4;

/**
 * The events of the next `rows` feed rows from event `offset`, read newest first.
 * A row holds every event of one transaction, and a feed may fold more into it,
 * so the event count is not known up front: read until the row after the last
 * one opens, and cut there. `countRows` says how many rows the feed draws.
 */
export async function readActivityRows<T extends RowEvent>(
  read: (limit: number, offset: number) => Promise<T[]>,
  rows: number,
  offset: number,
  countRows: (events: T[]) => number = (events) => new Set(events.map(homepageRowKey)).size,
): Promise<{ events: T[]; hasMore: boolean }> {
  const chunk = rows * 2 + 1;
  const events: T[] = [];
  for (let reads = 0; reads < MAX_READS; reads++) {
    const page = await read(chunk, offset + events.length);
    for (const event of page) {
      // ponytail: recounts per event, at most MAX_READS * chunk events.
      if (countRows([...events, event]) > rows) return { events, hasMore: true };
      events.push(event);
    }
    if (page.length < chunk) return { events, hasMore: false };
  }
  return { events, hasMore: true };
}
