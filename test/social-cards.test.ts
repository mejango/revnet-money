// @vitest-environment node
import { GET } from "@/app/api/project-og/[chainId]/[projectId]/route";
import { REVNET_CANVAS } from "@/lib/brand-colors.mjs";
import { REVNET_ONE_LINER } from "@/lib/one-liner";
import { clearOgCardCache } from "@/lib/server/ogCardCache";
import { REVNET_SOCIAL_IMAGE } from "@/lib/social-image";
import { NextRequest } from "next/server";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { crc32 } from "node:zlib";
import { createElement, isValidElement } from "react";
import sharp from "sharp";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  project: vi.fn(),
  readContract: vi.fn(),
  group: vi.fn(),
  participants: vi.fn(),
  drawn: [] as unknown[],
  fonts: new Map<number, Buffer>(),
}));
vi.mock("@/lib/wagmiTransports", () => ({
  getViemPublicClient: () => ({ readContract: mocks.readContract }),
}));
vi.mock("@/app/[slug]/getProject", () => ({ getPreviewProject: mocks.project }));
vi.mock("@/app/[slug]/getSuckerGroup", () => ({ getPreviewSuckerGroup: mocks.group }));
// The real renderer still draws every card; this only keeps what it was given.
vi.mock("@/lib/bendystraw/query.server", () => ({
  PREVIEW_READ: { retryDelaysMs: [] },
  queryBendystraw: mocks.participants,
}));
vi.mock("next/og", async (importOriginal) => {
  const { ImageResponse } = await importOriginal<typeof import("next/og")>();
  return {
    ImageResponse: class extends ImageResponse {
      constructor(...args: ConstructorParameters<typeof ImageResponse>) {
        mocks.drawn.push(args[0]);
        mocks.fonts.clear();
        for (const font of args[1]?.fonts ?? []) {
          mocks.fonts.set(
            font.weight ?? 400,
            Buffer.isBuffer(font.data) ? font.data : Buffer.from(font.data),
          );
        }
        super(...args);
      }
    },
  };
});

vi.setConfig({ testTimeout: 60_000 });

const CID = "QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG";
const SITE = "https://revnet.example";
const SAFE_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8"/></svg>';

const project = (overrides: Record<string, unknown> = {}) => ({
  projectId: 45,
  name: "Example",
  logoUri: null,
  metadataUri: null,
  projectTagline: null,
  description: null,
  suckerGroupId: "group",
  ...overrides,
});

/** Width and height from a PNG's header. */
function pngSize(bytes: Buffer): [number, number] {
  expect(bytes.subarray(1, 4).toString("latin1")).toBe("PNG");
  return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
}

/** Non-background rows in a column of a grayscale card, including its red fixture artwork. */
function inkRows(pixels: Buffer, width: number, left: number, end: number) {
  const rows: number[] = [];
  for (let y = 0; y * width < pixels.length; y++) {
    if (pixels.subarray(y * width + left, y * width + end).some((shade) => shade < 160))
      rows.push(y);
  }
  return rows;
}

/** The text and image sources the last card was drawn from. */
function drawn(node: unknown, into = { texts: [] as string[], images: [] as string[] }) {
  if (typeof node === "string" || typeof node === "number") into.texts.push(String(node));
  else if (Array.isArray(node)) node.forEach((child) => drawn(child, into));
  else if (isValidElement<{ children?: unknown; src?: string }>(node)) {
    if (node.props.src) into.images.push(node.props.src);
    drawn(node.props.children, into);
  }
  return into;
}

/** Requests a card from a host the app does not own, and checks a real one came back. */
async function card(tierId?: number) {
  const response = await GET(
    new NextRequest(
      `https://attacker.example/api/project-og/1/45${tierId ? `?item=${tierId}&hook=0x0000000000000000000000000000000000000011` : ""}`,
    ),
    {
      params: Promise.resolve({ chainId: "1", projectId: "45" }),
    },
  );
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("image/png");
  const bytes = Buffer.from(await response.arrayBuffer());
  expect(pngSize(bytes)).toEqual([1200, 630]);
  const corner = await sharp(bytes)
    .extract({ left: 0, top: 0, width: 1, height: 1 })
    .removeAlpha()
    .raw()
    .toBuffer();
  expect(corner.toString("hex")).toBe(REVNET_CANVAS.slice(1).toLowerCase());
  return { ...drawn(mocks.drawn.at(-1)), bytes };
}

const fetched = () => vi.mocked(fetch).mock.calls.map(([input]) => String(input));

let png: Buffer;

// Next initializes its embedded renderer from a data URL on the first draw.
// Let that local read complete before stubbing network artwork responses.
beforeAll(async () => {
  const { ImageResponse } = await import("next/og");
  await new ImageResponse(createElement("div"), { width: 1, height: 1 }).arrayBuffer();
});

beforeEach(async () => {
  clearOgCardCache();
  png ??= await sharp({ create: { width: 8, height: 8, channels: 3, background: "#f00" } })
    .png()
    .toBuffer();
  mocks.project.mockResolvedValue(project());
  mocks.group.mockResolvedValue(null);
  mocks.participants.mockReset();
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", SITE);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(new Uint8Array(png))),
  );
});

describe("homepage poster", () => {
  it.each([1200, 320])(
    "centers the artwork, wordmark and tagline lines on the site canvas at %ipx",
    async (width) => {
      const { data, info } = await sharp(join("public", REVNET_SOCIAL_IMAGE.url))
        .resize({ width })
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      const scale = width / 1200;
      const heights = [0, 305, 414, 499, 630];
      const bands = heights.slice(1).map((end, index) => {
        let left = width,
          right = -1,
          top = info.height,
          bottom = -1;
        for (let y = Math.round(heights[index] * scale); y < Math.round(end * scale); y++) {
          for (let x = 0; x < width; x++) {
            const i = (y * width + x) * info.channels;
            if (data[i] >= 160) continue;
            left = Math.min(left, x);
            right = Math.max(right, x);
            top = Math.min(top, y);
            bottom = Math.max(bottom, y);
          }
        }
        return { left, right, top, bottom };
      });
      for (const band of bands) {
        expect(band.right - band.left).toBeGreaterThan(width / 4);
        expect(Math.abs(band.left - (width - 1 - band.right))).toBeLessThanOrEqual(
          Math.ceil(5 * scale),
        );
      }
      expect(Math.abs(bands[0].top - (info.height - 1 - bands[3].bottom))).toBeLessThanOrEqual(
        Math.ceil(10 * scale),
      );
      for (const pixel of [0, width - 1, width * (info.height - 1), width * info.height - 1]) {
        expect(
          data.subarray(pixel * info.channels, pixel * info.channels + 3).toString("hex"),
        ).toBe(REVNET_CANVAS.slice(1).toLowerCase());
      }
    },
  );

  it("uses the shared homepage tagline in the web manifest", () => {
    expect(JSON.parse(readFileSync("public/manifest.json", "utf8")).description).toBe(
      REVNET_ONE_LINER,
    );
  });

  it("is the 1200 by 630 PNG under 1 MB that the metadata names, beside the old one", () => {
    const bytes = readFileSync(join("public", REVNET_SOCIAL_IMAGE.url));
    expect(pngSize(bytes)).toEqual([REVNET_SOCIAL_IMAGE.width, REVNET_SOCIAL_IMAGE.height]);
    expect(pngSize(bytes)).toEqual([1200, 630]);
    expect(bytes.byteLength).toBeLessThan(1_000_000);
    // Links shared before the redraw still name this file.
    expect(existsSync("public/assets/img/revnet-social.png")).toBe(true);
  });
});

describe("shop item card", () => {
  it("renders the requested tier in the project frame, including an inert SVG fill palette", async () => {
    const palette =
      '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><style>.tone{fill:#97a42b}</style><path class="tone" d="M0 0h8v8H0z"/></svg>';
    const read = vi
      .fn()
      .mockResolvedValue(new Response(palette, { headers: { "content-type": "image/svg+xml" } }));
    vi.stubGlobal("fetch", read);
    mocks.project.mockResolvedValue(project({ name: "Banny Network" }));
    mocks.readContract.mockImplementation(async ({ functionName, args }) => {
      if (functionName === "tiered721HookOf" || functionName === "STORE")
        return "0x0000000000000000000000000000000000000011";
      expect(functionName).toBe("tiersOf");
      expect(args.slice(1)).toEqual([[], true, 5n, 1n]);
      return [
        {
          id: 5,
          initialSupply: 12,
          resolvedUri:
            "data:application/json," +
            encodeURIComponent(JSON.stringify({ name: "Work Station", image: `ipfs://${CID}` })),
          encodedIpfsUri: "0x",
        },
      ];
    });
    const stale = await GET(
      new NextRequest(
        "https://revnet.example/api/project-og/1/45?item=5&hook=0x0000000000000000000000000000000000000012",
      ),
      {
        params: Promise.resolve({ chainId: "1", projectId: "45" }),
      },
    );
    expect(stale.status).toBe(404);
    expect(read).not.toHaveBeenCalled();
    const { texts, images } = await card(5);
    expect(texts).toEqual(["Work Station", "Banny Network"]);
    expect(images[0]).toMatch(/^data:image\/png;base64,/u);
    expect(fetched()).toEqual([`https://juicebox.center/ipfs/${CID}`]);
    // A different stylesheet must still go through the existing placeholder path.
    read.mockResolvedValueOnce(
      new Response(palette.replace("#97a42b", "url(https://example.org/paint)")),
    );
    expect((await card(5)).images[0]).toMatch(/^data:image\/svg\+xml;base64,/u);
    expect(fetched()).toEqual(Array(2).fill(`https://juicebox.center/ipfs/${CID}`));
  });
});

describe("project card", () => {
  it("shows proven volume and owners including zero, without inventing metrics when the group is missing", async () => {
    const group = {
      id: "group",
      volumeUsd: "0",
      projects: { items: [{ chainId: 1, projectId: 45, version: 6 }] },
    };
    mocks.group.mockResolvedValueOnce(group);
    mocks.participants.mockResolvedValueOnce({ participants: { items: [], totalCount: 0 } });
    mocks.project.mockResolvedValueOnce(project({ projectTagline: "Shared gardens" }));
    const { texts } = await card();
    expect(texts).toEqual(["Example", "Shared gardens", "$0", "Payment volume", "0", "Owners"]);
    const frame = mocks.drawn.at(-1);
    if (!isValidElement<{ children: unknown[] }>(frame)) throw new Error("Missing card frame");
    const [artwork, projectDetails] = frame.props.children;
    expect(drawn(artwork).images).toHaveLength(2);
    expect(drawn(projectDetails)).toEqual({ texts, images: [] });
    expect((await card()).texts).toEqual(["Example"]);
  });

  it("centers the painted project details against the artwork without including its wordmark", async () => {
    mocks.project.mockResolvedValueOnce(
      project({
        name: "Banny Network",
        projectTagline: "Look around, look closely. There are Bannys among us.",
      }),
    );
    mocks.group.mockResolvedValueOnce({
      id: "group",
      volumeUsd: "0",
      projects: { items: [{ chainId: 1, projectId: 45, version: 6 }] },
    });
    mocks.participants.mockResolvedValueOnce({ participants: { items: [], totalCount: 0 } });
    const { bytes } = await card();
    for (const [weight, file] of [
      [400, "Light"],
      [500, "Regular"],
      [700, "Bold"],
    ] as const) {
      expect(
        mocks.fonts.get(weight)?.equals(readFileSync(`public/fonts/SimplonMono-${file}.otf`)),
      ).toBe(true);
    }
    for (const width of [1200, 320]) {
      const { data, info } = await sharp(bytes)
        .resize(width)
        .removeAlpha()
        .greyscale()
        .raw()
        .toBuffer({ resolveWithObject: true });
      const split = Math.round(width * 0.42);
      const artwork = inkRows(data, width, 0, split);
      const details = inkRows(data, width, split, width);
      const imageBottom = artwork.find((row, i) => artwork[i + 1] !== row + 1);
      if (imageBottom === undefined) throw new Error("Missing project artwork");
      const imageCenter = (artwork[0] + imageBottom) / 2;
      const detailsCenter = (details[0] + details[details.length - 1]) / 2;
      expect(Math.abs(imageCenter - detailsCenter)).toBeLessThanOrEqual(width === 320 ? 1 : 2);
      expect(
        Math.abs(artwork[0] - (info.height - 1 - artwork[artwork.length - 1])),
      ).toBeLessThanOrEqual(2);
    }
  });

  it.each(["Banny Network", "Defifa Game Network", "Juicebox Protocol V6"])(
    "fits %s on one title line in the site font",
    async (name) => {
      mocks.project.mockResolvedValueOnce(project({ name }));
      const { bytes } = await card();
      const { data, info } = await sharp(bytes)
        .removeAlpha()
        .greyscale()
        .raw()
        .toBuffer({ resolveWithObject: true });
      // With no tagline or facts, the only painted rows in the right column are the title.
      const rows = inkRows(data, info.width, Math.round(info.width * 0.42), info.width);
      expect(rows.length).toBeGreaterThan(30);
      expect(rows[rows.length - 1] - rows[0] + 1).toBe(rows.length);
    },
  );

  it("draws blank, long and unbroken names and taglines", async () => {
    mocks.project.mockResolvedValueOnce(project({ name: "  ", projectTagline: " " }));
    expect((await card()).texts).toContain("Project 45");

    mocks.project.mockResolvedValueOnce(
      project({ name: "W".repeat(300), projectTagline: "x".repeat(400) }),
    );
    await card();

    mocks.project.mockResolvedValueOnce(
      project({ name: "A long name of many words ".repeat(8), description: "word ".repeat(90) }),
    );
    await card();
  });

  it("reads artwork from the gateway or the configured origin, never the request's host", async () => {
    mocks.project.mockResolvedValueOnce(project({ logoUri: `ipfs://${CID}` }));
    expect((await card()).images[0]).toMatch(/^data:image\/png;base64,/u);
    expect(fetched()).toHaveLength(1);
    expect(fetched()[0]).toMatch(new RegExp(`^https://[^/]+/ipfs/${CID}$`, "u"));

    // Artwork only the metadata names comes through this app's own route. A
    // plain web address in the metadata is never fetched.
    vi.mocked(fetch).mockClear();
    mocks.project.mockResolvedValueOnce(project({ logoUri: "https://evil.example/logo.png" }));
    expect((await card()).images[0]).toMatch(/^data:image\/png;base64,/u);
    expect(fetched()).toEqual([`${SITE}/api/project-image/1/45`]);

    // With no configured origin there is nothing safe to ask.
    vi.mocked(fetch).mockClear();
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", undefined);
    const { images } = await card();
    expect(fetched()).toEqual([]);
    expect(images).toHaveLength(2);
    expect(images.every((src) => src.startsWith("data:image/svg+xml;base64,"))).toBe(true);
  });

  it("only follows the project-image redirect to a validated immutable gateway path", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(Response.redirect("https://other.example/art.png", 307));
    expect((await card()).images[0]).toMatch(/^data:image\/svg\+xml;base64,/u);
    expect(fetched()).toEqual([`${SITE}/api/project-image/1/45`]);

    vi.mocked(fetch).mockClear();
    const gateway = `https://juicebox.center/ipfs/${CID}`;
    vi.mocked(fetch).mockResolvedValueOnce(Response.redirect(gateway, 307));
    expect((await card()).images[0]).toMatch(/^data:image\/png;base64,/u);
    expect(fetched()).toEqual([`${SITE}/api/project-image/1/45`, gateway]);
    expect(vi.mocked(fetch).mock.lastCall?.[1]).toMatchObject({
      redirect: "manual",
      cache: "no-store",
    });
  });

  it("cancels an oversized streamed image body before decoding", async () => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(8 * 1024 * 1024 + 1));
      },
      cancel,
    });
    vi.mocked(fetch).mockResolvedValueOnce(new Response(body));
    expect((await card()).images[0]).toMatch(/^data:image\/svg\+xml;base64,/u);
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("renders a PNG with an SVG string in its provenance metadata", async () => {
    // Insert a valid ancillary text chunk after the PNG header, inside the SVG sniff window.
    const chunk = Buffer.from("tEXtDescription\0<svg/>");
    const frame = Buffer.alloc(chunk.length + 8);
    frame.writeUInt32BE(chunk.length - 4, 0);
    chunk.copy(frame, 4);
    frame.writeUInt32BE(crc32(chunk), frame.length - 4);
    const poster = Buffer.concat([png.subarray(0, 33), frame, png.subarray(33)]);
    vi.mocked(fetch).mockImplementation(async () => new Response(new Uint8Array(poster)));
    mocks.project.mockResolvedValueOnce(project({ logoUri: `ipfs://${CID}` }));

    const { bytes } = await card();
    const pixel = await sharp(bytes)
      .extract({ left: 270, top: 270, width: 1, height: 1 })
      .removeAlpha()
      .raw()
      .toBuffer();
    expect(pixel.toString("hex")).toBe("ff0000");
    expect(fetched()).toEqual([`https://juicebox.center/ipfs/${CID}`]);
  });

  it("draws inline artwork without a request, and a filtered SVG as a picture", async () => {
    mocks.project.mockResolvedValueOnce(
      project({ logoUri: `data:image/png;base64,${png.toString("base64")}` }),
    );
    expect((await card()).images[0]).toMatch(/^data:image\/png;base64,/u);
    expect(fetched()).toEqual([]);

    vi.mocked(fetch).mockResolvedValueOnce(new Response(SAFE_SVG));
    mocks.project.mockResolvedValueOnce(project({ logoUri: `ipfs://${CID}` }));
    expect((await card()).images[0]).toMatch(/^data:image\/png;base64,/u);
  });

  it.each([
    [
      "an SVG that carries a script",
      () => new Response(SAFE_SVG.replace("<rect", "<script/><rect")),
    ],
    ["a compressed SVG", () => new Response(new Uint8Array([0x1f, 0x8b, 8, 0, 0, 0, 0, 0]))],
    ["bytes that are not an image", () => new Response("not an image")],
    [
      "an image above the pixel cap",
      () =>
        new Response(
          '<svg xmlns="http://www.w3.org/2000/svg" width="5000" height="5000"><rect width="2" height="2"/></svg>',
        ),
    ],
    ["an empty body", () => new Response(null)],
    ["a failed answer", () => new Response(null, { status: 502 })],
    [
      "project-image's lettered placeholder",
      () => new Response(SAFE_SVG, { headers: { "x-project-image": "fallback" } }),
    ],
    [
      "an unreachable source",
      () => {
        throw new TypeError("fetch failed");
      },
    ],
  ])("draws the local mark for %s, and gives the renderer no address", async (_name, answer) => {
    vi.mocked(fetch).mockImplementation(async () => answer());
    mocks.project.mockResolvedValueOnce(project({ logoUri: `ipfs://${CID}` }));
    const { images } = await card();
    // The gateway, then the app's own route. Nothing else is asked.
    expect(fetched()).toHaveLength(2);
    expect(images).toHaveLength(2);
    expect(images.every((src) => src.startsWith("data:image/svg+xml;base64,"))).toBe(true);
  });
});
