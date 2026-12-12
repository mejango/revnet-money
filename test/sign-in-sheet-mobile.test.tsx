import { act, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const listeners: ((message: { type: string; data?: unknown }) => void)[] = [];
  return {
    listeners,
    walletConnect: {
      id: "walletConnect",
      name: "WalletConnect",
      type: "walletConnect",
      emitter: {
        on: (_event: string, listener: (message: { type: string; data?: unknown }) => void) =>
          listeners.push(listener),
        off: () => {},
      },
    },
  };
});

vi.mock("wagmi", () => ({
  useConnect: () => ({ connectAsync: vi.fn() }),
  useConnectors: () => [mocks.walletConnect],
}));
vi.mock("@bananapus/nana-sdk-core/review/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@bananapus/nana-sdk-core/review/react")>()),
  useMobileWallet: () => "handoff",
}));
vi.mock("@/components/ViewAsForm", () => ({ ViewAsForm: () => null }));
vi.mock("qrcode", () => ({ toDataURL: async () => "data:image/png;base64,AA==" }));

it("on a phone in an app browser: says so, and lists one link per wallet for the pairing", async () => {
  vi.stubGlobal("navigator", {
    ...navigator,
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Mobile/15E148 Instagram 350.0",
  });
  const { default: SignInSheet } = await import("@/providers/SignInSheet");
  render(<SignInSheet onClose={() => {}} />);
  expect(screen.getByText(/Instagram's browser/)).toBeTruthy();
  expect(screen.getByRole("link", { name: "Open in browser" }).getAttribute("href")).toMatch(
    /^x-safari-/,
  );

  const pairing = "wc:abc@2?relay-protocol=irn&symKey=xyz";
  await act(async () => {
    for (const listener of mocks.listeners) listener({ type: "display_uri", data: pairing });
  });
  const links = screen
    .getAllByRole("link")
    .filter((link) => link.getAttribute("href")?.includes(encodeURIComponent(pairing)));
  expect(links.map((link) => link.textContent)).toEqual([
    "Rainbow",
    "MetaMask",
    "Trust Wallet",
    "Zerion",
    "Uniswap",
    "Rabby",
  ]);
  expect(screen.queryByAltText("WalletConnect pairing QR code")).toBeNull();
});
