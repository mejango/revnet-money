/**
 * The Revnet poster every page without a card of its own shares. It is drawn by
 * `scripts/generate-social-card.mjs`. Scrapers cache an image by its URL, so a
 * redrawn poster takes a new file name there and here; `revnet-social.png`,
 * `revnet-social-v2.png` and `revnet-social-v3.png` stay for links that were
 * shared with them.
 */
export const REVNET_SOCIAL_IMAGE = {
  url: "/assets/img/revnet-social-v4.png",
  width: 1200,
  height: 630,
  alt: "The Revnet wordmark and a speeding hovercar.",
  type: "image/png",
};
