import { payContext } from "@/app/[slug]/components/v6/pay/payContext";
import { describe, expect, it } from "vitest";

const prepared = {
  mode: "pay" as const,
  amount: 1_000_000n,
  token: { symbol: "USDC", decimals: 6 },
  chainId: 8453,
  minimumBasis: "buyback" as const,
  expectedTokens: 6n * 10n ** 18n,
  minReturned: 5n * 10n ** 18n,
  quoteFailed: false,
  cartRows: [],
  memo: "",
  account: "0x1111111111111111111111111111111111111111",
  projectNotice: "No refunds.",
};

describe("payContext", () => {
  it("shows a note's picture instead of the link its memo carries", () => {
    const rows = payContext(
      { ...prepared, memo: "gm ipfs://QmPX5L9UmMFBYBkc2mFXA93gMsNWFQnzJJPxea9usvENcq" },
      "TKN",
    );
    const note = rows.find((row) => row.label === "Note");
    expect(note?.value).toBe("gm");
    expect(note?.image).toMatch(/\/ipfs\/QmPX5L9UmMFBYBkc2mFXA93gMsNWFQnzJJPxea9usvENcq$/);
  });

  it("reads a signal as sending nothing", () => {
    const rows = payContext({ ...prepared, mode: "signal" as const, amount: 0n }, "TKN");
    expect(rows[0]).toMatchObject({ label: "Send", value: "Nothing" });
  });

  it("names who gets the tokens and shows the project's payment notice", () => {
    const rows = payContext(prepared, "TKN");
    expect(rows).toContainEqual({ label: "Beneficiary", value: prepared.account });
    expect(rows.at(-1)).toEqual({ label: "Project notice", value: "No refunds.", notice: true });
  });

  it("lists bought items under what the payer gets, with their artwork and no row of their own", () => {
    const rows = payContext(
      {
        ...prepared,
        cartRows: [
          { quantity: 2, name: "Hat", imageUri: "ipfs://hat" },
          { quantity: 1, name: "Scarf" },
        ],
      },
      "TKN",
    );
    expect(rows.map((row) => row.label)).not.toContain("Items");
    expect(rows.find((row) => row.label === "You get at least")).toMatchObject({
      lines: ["2 Hat", "1 Scarf"],
      lineImages: ["ipfs://hat", null],
    });
  });

  it("never rounds a buyback minimum up in the wallet review, even for sub-token returns", () => {
    const terms = { ...prepared, minReturned: 999_999_999_999_999_999n };
    expect(payContext(terms, "TKN")).toContainEqual({
      label: "You get at least",
      value: "0.999999 TKN",
    });
    expect(
      payContext({ ...terms, minimumBasis: "buyback-fallback", minReturned: 0n }, "TKN"),
    ).toContainEqual({ label: "You get at least", value: "0 TKN" });
    expect(payContext({ ...terms, minReturned: 0n, expectedTokens: 0n }, "TKN")).toContainEqual({
      label: "You get",
      value: "0 TKN",
    });
  });

  it("describes an unreadable router conversion as a minimum even when the protected tokens are issuance", () => {
    const terms = { ...prepared, minimumBasis: "issuance" as const, quoteFailed: true };
    expect(payContext(terms, "TKN")).toContainEqual(
      expect.objectContaining({
        label: "You get at least",
        value: "5 TKN",
      }),
    );
  });

  it("leaves both out when there is no notice and no tokens are issued", () => {
    const labels = payContext(
      { ...prepared, mode: "addbalance" as const, projectNotice: "" },
      "TKN",
    ).map((row) => row.label);
    expect(labels).not.toContain("Beneficiary");
    expect(labels).not.toContain("Project notice");
  });
});
