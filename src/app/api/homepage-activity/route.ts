import { getHomepageActivityPage } from "@/app/getHomepageActivity";
import { readActivityRows } from "@/app/homepageActivityRows";
import { countHomepageRows } from "@/app/homepageRows";
import { NextResponse } from "next/server";

function pageParam(value: string | null, fallback: number, min: number, max: number) {
  if (!value) return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < min) return fallback;
  return Math.min(parsed, max);
}

const MAX_OFFSET = 200;
const CACHE_HEADERS = { "Cache-Control": "public, s-maxage=15, stale-while-revalidate=60" };

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const limit = pageParam(searchParams.get("limit"), 8, 1, 24);
  const offset = pageParam(searchParams.get("offset"), 0, 0, MAX_OFFSET);
  // `rows` pages by feed row: a row holds every event of one transaction.
  const rawRows = searchParams.get("rows");
  const rows = rawRows ? pageParam(rawRows, 0, 1, 24) : 0;
  try {
    if (rows >= 1) {
      return NextResponse.json(
        await readActivityRows(getHomepageActivityPage, rows, offset, countHomepageRows),
        {
          headers: CACHE_HEADERS,
        },
      );
    }
    const events = await getHomepageActivityPage(limit + 1, offset);
    return NextResponse.json(
      { events: events.slice(0, limit), hasMore: events.length > limit },
      { headers: CACHE_HEADERS },
    );
  } catch {
    return NextResponse.json({ error: "Activity is temporarily unavailable." }, { status: 503 });
  }
}
