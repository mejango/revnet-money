import { getPreviewProject } from "@/app/[slug]/getProject";
import { getPreviewSuckerGroup } from "@/app/[slug]/getSuckerGroup";
import { REVNET_CANVAS } from "@/lib/brand-colors.mjs";
import { ipfsUriToAppUrl } from "@/lib/ipfs";
import { JBCENTER_IPFS_GATEWAY } from "@/lib/jbcenter-ipfs";
import { projectPreviewSlogan } from "@/lib/project-link-preview";
import {
  createGate,
  OG_MAX_IN_FLIGHT,
  SHED_RETRY_AFTER_SECONDS,
  turnedAway,
} from "@/lib/request-limits";
import { decodeSafeDataImage, safeDataImageUrl } from "@/lib/safe-data-image";
import { getProjectCardMetrics } from "@/lib/server/project-card-metrics";
import { readBoundedBody } from "@/lib/server/readBoundedBody";
import { ImageResponse } from "next/og";
import type { NextRequest } from "next/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";

// One libvips thread and no operation cache: this route runs per request.
sharp.concurrency(1);
sharp.cache(false);

export const runtime = "nodejs";

// The site canvas with the Melon 950 ink of tailwind.config.mjs, which the wordmark and
// the homepage poster (scripts/generate-social-card.mjs) are drawn in. Melon 400
// spring only backs the mark that stands in for missing artwork.
const INK = "#15281D";
const SOFT_INK = "#4B594F";
const PLATE = "#ECE8DA";
const SPRING = "#86D5A5";

/** The artwork plate's side. */
const ART = 414;
/** The card's side margin, which the artwork and wordmark share. */
const MARGIN = 64;
/** From the artwork's bottom edge to the wordmark below it. */
const SIGNATURE_GAP = 52;
/**
 * Box margin above the figures. The 64px value's own line box and the copy's last
 * line add blank rows above the digits, so the painted gap is larger than this.
 */
const METRICS_GAP = 38;
const WORDMARK_HEIGHT = 31;
/** Centers the artwork, gap and wordmark in the 630px card: 67 above, 66 below. */
const STACK_TOP = Math.round((630 - ART - SIGNATURE_GAP - WORDMARK_HEIGHT) / 2);
/**
 * Blank share of the title's font size between its 1.02 line box top and the top of
 * Simplon Bold's capitals. Calibrated against the rendered PNG, so the printed
 * title starts on the artwork's top edge.
 */
const TITLE_TOP_BEARING = 0.11;

const ART_MAX_BYTES = 8 * 1024 * 1024;
const ART_MAX_PIXELS = 16_777_216;
const ART_FETCH_TIMEOUT_MS = 6_000;

// The site's own files, read once. `public/` sits beside the server in every
// runtime: the repository root in development and the staged standalone directory
// in the container.
const asset = (path: string) => readFileSync(join(process.cwd(), "public", path));
const svgUri = (svg: Buffer) => `data:image/svg+xml;base64,${svg.toString("base64")}`;
// The full wordmark as drawn, in its own ink: the file the homepage poster uses.
const WORDMARK = svgUri(asset("assets/img/revnet-hero.svg"));
const MARK = svgUri(
  Buffer.from(asset("assets/img/small-bw.svg").toString("utf8").replaceAll("#000000", INK)),
);
const FONTS = [
  {
    name: "Simplon",
    data: asset("fonts/SimplonNorm-Regular.otf"),
    weight: 400 as const,
    style: "normal" as const,
  },
  {
    name: "Simplon",
    data: asset("fonts/SimplonNorm-Bold.otf"),
    weight: 700 as const,
    style: "normal" as const,
  },
];

/**
 * The artwork as a PNG data URI no larger than the plate. Satori only draws PNG,
 * JPEG, GIF and SVG, and would fetch a URL itself; converting here covers every
 * format sharp reads and leaves the renderer nothing to fetch. An SVG reaches the
 * rasterizer only through the filter inline metadata images already pass.
 */
async function artPng(bytes: Uint8Array): Promise<string | null> {
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) return null; // gzip: a compressed SVG
  const svg = /<svg/iu.test(new TextDecoder("latin1").decode(bytes.subarray(0, 1024)));
  if (svg) {
    if (bytes.length > 256_000) return null;
    const inline = `data:image/svg+xml,${encodeURIComponent(new TextDecoder().decode(bytes))}`;
    if (!safeDataImageUrl(inline)) return null;
  }
  const image = sharp(bytes, { animated: false, limitInputPixels: ART_MAX_PIXELS });
  // The sniff above is wider than libvips's own, and this holds if that ever changes.
  if (!svg && (await image.metadata()).format === "svg") return null;
  const png = await image
    .resize(ART, ART, { fit: "inside", withoutEnlargement: true })
    .png()
    .toBuffer();
  return `data:image/png;base64,${png.toString("base64")}`;
}

/**
 * The project's artwork, or null when there is none to show. Only three sources
 * are read: an inline image that passes the data-image filter, the gateway copy of
 * a content-addressed logo, and this app's own project-image route, which serves
 * artwork that only the project's metadata names. That last address is built from
 * the configured site origin, never from the request, whose host a caller chooses
 * and which behind the platform proxy is the container's bind address.
 */
async function projectArt(
  chainId: number,
  projectId: number,
  logoUri: string | null,
): Promise<string | null> {
  try {
    const inline = decodeSafeDataImage(logoUri);
    if (inline) return await artPng(inline.bytes);
  } catch {
    // Not an image sharp reads. The metadata may still name one.
  }
  const site = process.env.NEXT_PUBLIC_SITE_URL;
  const projectImageUrl =
    site && URL.parse(`/api/project-image/${chainId}/${projectId}`, site)?.href;
  for (const url of [ipfsUriToAppUrl(logoUri), projectImageUrl]) {
    if (!url) continue;
    try {
      const options = {
        signal: AbortSignal.timeout(ART_FETCH_TIMEOUT_MS),
        cache: "no-store" as const,
        redirect: "manual" as const,
      };
      let response = await fetch(url, options);
      // project-image can redirect only to a validated content-addressed gateway path.
      if (url === projectImageUrl && response.status === 307) {
        const location = response.headers.get("location");
        await response.body?.cancel();
        if (!location?.startsWith(JBCENTER_IPFS_GATEWAY)) continue;
        const gatewayUrl = ipfsUriToAppUrl(
          `ipfs://${location.slice(JBCENTER_IPFS_GATEWAY.length)}`,
        );
        if (gatewayUrl !== location) continue;
        response = await fetch(gatewayUrl, options);
      }
      // project-image marks its lettered placeholder; this card draws its own.
      if (!response.ok || response.headers.has("x-project-image")) {
        await response.body?.cancel();
        continue;
      }
      const bytes = await readBoundedBody(response.body, ART_MAX_BYTES);
      const art = bytes?.byteLength ? await artPng(bytes) : null;
      if (art) return art;
    } catch {
      // Unreachable, slow or unreadable: try the next source, then the local mark.
    }
  }
  return null;
}

const gate = createGate(OG_MAX_IN_FLIGHT);

type Context = { params: Promise<{ chainId: string; projectId: string }> };

export async function GET(request: NextRequest, context: Context) {
  const response = await gate(async () => {
    const card = await render(context);
    // ImageResponse draws while its body streams, so the body is read here to
    // keep the render inside the gate.
    return new Response(await card.arrayBuffer(), { status: card.status, headers: card.headers });
  }, request.signal);
  return response ?? turnedAway(503, SHED_RETRY_AFTER_SECONDS);
}

async function render({ params }: Context): Promise<Response> {
  const raw = await params;
  const chainId = Number(raw.chainId);
  const projectId = Number(raw.projectId);
  if (
    !Number.isSafeInteger(chainId) ||
    chainId <= 0 ||
    !Number.isSafeInteger(projectId) ||
    projectId < 0
  ) {
    return new Response(null, { status: 400 });
  }
  const project = await getPreviewProject(projectId, chainId);
  if (!project) return new Response(null, { status: 404 });

  const suckerGroup = project.suckerGroupId
    ? await getPreviewSuckerGroup(project.suckerGroupId, chainId, projectId)
    : null;
  const name = (project.name?.trim() || `Project ${projectId}`).slice(0, 160);
  const tagline = projectPreviewSlogan(project.projectTagline, project.description);
  // The figures and the artwork are read together. A card still names its project
  // when the figures cannot be read.
  const [{ volume, owners }, art] = await Promise.all([
    getProjectCardMetrics(suckerGroup, chainId, projectId).catch(() => ({
      volume: null,
      owners: null,
    })),
    projectArt(chainId, projectId, project.logoUri),
  ]);
  // A figure the indexer did not give is left out; a known zero is stated.
  const metrics = [
    { label: "Payment volume", value: volume },
    { label: "Owners", value: owners },
  ].filter((metric) => metric.value != null);

  const titleSize = name.length > 38 ? 60 : name.length > 21 ? 75 : 90;

  // Both columns hang from the artwork's top edge, so optional text never moves the
  // artwork and wordmark, and the title's printed top meets the artwork's.
  return new ImageResponse(
    <div
      style={{
        alignItems: "flex-start",
        background: REVNET_CANVAS,
        color: INK,
        display: "flex",
        fontFamily: "Simplon",
        height: "100%",
        padding: `${STACK_TOP}px ${MARGIN}px 0`,
        width: "100%",
      }}
    >
      <div
        style={{
          alignItems: "flex-start",
          display: "flex",
          flexDirection: "column",
          flexShrink: 0,
        }}
      >
        <div
          style={{
            alignItems: "center",
            background: art ? PLATE : SPRING,
            display: "flex",
            flexShrink: 0,
            height: ART,
            justifyContent: "center",
            width: ART,
          }}
        >
          {/* The renderer only receives converted local bytes or a bundled brand mark. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={art ?? MARK}
            alt=""
            width={art ? ART : 244}
            height={art ? ART : 119}
            style={{ objectFit: "contain" }}
          />
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          alt="Revnet"
          src={WORDMARK}
          width={331}
          height={WORDMARK_HEIGHT}
          style={{ flexShrink: 0, marginTop: SIGNATURE_GAP }}
        />
      </div>
      <div
        style={{
          alignItems: "flex-start",
          display: "flex",
          flex: 1,
          flexDirection: "column",
          marginLeft: 56,
          minWidth: 0,
        }}
      >
        <div
          style={{
            display: "block",
            fontSize: titleSize,
            fontWeight: 700,
            letterSpacing: -2,
            lineClamp: 2,
            lineHeight: 1.02,
            marginTop: -Math.round(titleSize * TITLE_TOP_BEARING),
            wordBreak: "break-word",
          }}
        >
          {name}
        </div>
        {tagline && (
          <div
            style={{
              color: SOFT_INK,
              display: "block",
              fontSize: 39,
              lineClamp: 3,
              lineHeight: 1.17,
              marginTop: 20,
              wordBreak: "break-word",
            }}
          >
            {tagline}
          </div>
        )}
        {/* The figures hug the copy above: each a large value over its caption,
            the first on the name's left edge, never wrapped or clipped. */}
        {metrics.length > 0 && (
          <div
            style={{
              display: "flex",
              flexShrink: 0,
              lineHeight: 1,
              marginTop: METRICS_GAP,
              whiteSpace: "nowrap",
            }}
          >
            {metrics.map(({ label, value }, index) => (
              <div
                key={label}
                style={{
                  alignItems: "flex-start",
                  display: "flex",
                  flexDirection: "column",
                  marginLeft: index ? 40 : 0,
                }}
              >
                <div style={{ fontSize: 64, fontWeight: 700, letterSpacing: -1 }}>{value}</div>
                <div style={{ color: SOFT_INK, fontSize: 30, marginTop: 2 }}>{label}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>,
    {
      width: 1200,
      height: 630,
      fonts: FONTS,
      headers: {
        "cache-control": "public, max-age=300, s-maxage=300",
      },
    },
  );
}
