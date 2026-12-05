// Run from the repository root to regenerate the static homepage share card.
import { ImageResponse } from "next/og.js";
import { readFile, writeFile } from "node:fs/promises";
import { createElement } from "react";
import sharp from "sharp";
import { REVNET_CANVAS } from "../src/lib/brand-colors.mjs";
import { REVNET_HERO_LINES } from "../src/lib/one-liner.ts";
import { REVNET_SOCIAL_IMAGE } from "../src/lib/social-image.ts";

const { width, height, url } = REVNET_SOCIAL_IMAGE;
const ink = "#15281D";
const image = (bytes, mime, style) =>
  createElement("img", { src: `data:image/${mime};base64,${bytes.toString("base64")}`, style });

// Trim the transparent margin while keeping the speed lines in the centered artwork.
const { data: car, info: carSize } = await sharp("public/assets/img/hovercar-cutout.webp")
  .trim()
  .png()
  .toBuffer({ resolveWithObject: true });
const carWidth = 744;
const wordmark = await readFile("public/assets/img/revnet-hero.svg");
const card = new ImageResponse(
  createElement(
    "div",
    {
      style: {
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        width,
        height,
        color: ink,
        background: REVNET_CANVAS,
        fontFamily: "Simplon",
        fontSize: 53,
        letterSpacing: -1,
        lineHeight: 1.13,
      },
    },
    image(car, "png", {
      width: carWidth,
      height: Math.round((carWidth * carSize.height) / carSize.width),
    }),
    image(wordmark, "svg+xml", { width: 857, height: 80, marginTop: 55, marginBottom: 39 }),
    // The final period leaves extra ink-free width in its monospace cell.
    ...REVNET_HERO_LINES.map((line, index) =>
      createElement("div", { key: line, style: { marginLeft: index === 1 ? 6 : 0 } }, line),
    ),
  ),
  {
    width,
    height,
    fonts: [
      {
        name: "Simplon",
        weight: 400,
        style: "normal",
        data: await readFile("public/fonts/SimplonMono-Regular.otf"),
      },
    ],
  },
);
await writeFile(
  `public${url}`,
  await sharp(Buffer.from(await card.arrayBuffer()))
    .png({ palette: true })
    .toBuffer(),
);
