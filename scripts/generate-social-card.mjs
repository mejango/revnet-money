// Run from the repository root to regenerate the static homepage share card.
import { ImageResponse } from "next/og.js";
import { readFile, writeFile } from "node:fs/promises";
import { createElement } from "react";
import sharp from "sharp";
import { REVNET_ONE_LINER } from "../src/lib/one-liner.ts";
import { REVNET_SOCIAL_IMAGE } from "../src/lib/social-image.ts";

const { width, height, url } = REVNET_SOCIAL_IMAGE;
const ink = "#15281D";
const mint = "#E1F7EA";
// The wordmark's paint reaches both edges of its 940 unit box to within 0.15 units,
// so centering the box centers the letters.
const wordmarkWidth = 857;
const image = (bytes, mime, style) =>
  createElement("img", { src: `data:image/${mime};base64,${bytes.toString("base64")}`, style });

const car = await sharp("public/assets/img/hovercar-cutout.webp").trim().png().toBuffer();
const wordmark = await readFile("public/assets/img/revnet-hero.svg");
const card = new ImageResponse(
  createElement(
    "div",
    {
      style: {
        display: "flex",
        flexDirection: "column",
        position: "relative",
        width,
        height,
        color: ink,
        background: mint,
        fontFamily: "Simplon",
      },
    },
    image(car, "png", {
      position: "absolute",
      right: 67,
      top: 52,
      width: 744,
      height: 240,
      objectFit: "contain",
    }),
    image(wordmark, "svg+xml", {
      position: "absolute",
      top: 310,
      left: Math.floor((width - wordmarkWidth) / 2),
      width: wordmarkWidth,
      height: 80,
    }),
    createElement(
      "div",
      {
        style: {
          position: "absolute",
          left: 75,
          top: 425,
          width: 970,
          fontSize: 51,
          letterSpacing: -1,
          lineHeight: 1.13,
        },
      },
      REVNET_ONE_LINER,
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
        data: await readFile("public/fonts/SimplonNorm-Regular.otf"),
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
