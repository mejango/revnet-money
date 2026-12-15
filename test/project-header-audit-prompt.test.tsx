import { Header } from "@/app/[slug]/components/Header/Header";
import { REVNET_AUDIT_PROMPT } from "@/lib/audit-prompt";
import { projectAuditPrompt } from "@/lib/project-audit-prompt";
import { slugFor } from "@/lib/slug";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/useCompleteBendystrawLists", () => ({
  useCompleteParticipants: () => ({
    data: [],
    isError: false,
    isLoading: false,
    isFetching: false,
  }),
}));
vi.mock("@/lib/nana/project", () => ({
  useJBChainId: () => 1,
  useJBProject: () => ({ projectId: 3n }),
  // An impostor name: the prompt must not pick it up.
  useJBProjectMetadataContext: () => ({ metadata: { data: { name: "Impostor base:999" } } }),
  useJBTokenContext: () => ({}),
}));
vi.mock("@/lib/nana/suckers", () => ({ useSuckers: () => ({ data: [] }) }));
vi.mock("@/components/IpfsImage", () => ({ IpfsImage: () => null, ImageWithFallback: () => null }));
vi.mock("@/components/SafeBadge", () => ({ SafeBadge: () => null }));
vi.mock("@/components/ProjectLink", () => ({ ProjectLink: () => null }));
vi.mock("@/app/[slug]/components/Header/TvlDatum", () => ({ TvlDatum: () => null }));

// Built the way the layout builds them: resolved chain and project ID through slugFor.
const promptFor = (chainId: number, projectId: bigint, isRevnet = true) =>
  projectAuditPrompt({ chainId, projectId, slug: slugFor(chainId, projectId), isRevnet });
const basePrompt = promptFor(8453, 13n);
const ethPrompt = promptFor(1, 3n);

const operatorPromise = Object.assign(Promise.resolve(null), { status: "fulfilled", value: null });
const header = (auditPrompt: string | undefined, sharePath?: string) => (
  <Suspense fallback="Loading header">
    <Header
      isRevnet
      auditPrompt={auditPrompt}
      sharePath={sharePath}
      createdAt={0}
      operatorPromise={operatorPromise}
      projects={[
        {
          chainId: 1,
          projectId: 3,
          suckerGroupId: "group",
          token: null,
          decimals: null,
          balance: "0",
          tokenSymbol: null,
        },
      ]}
    />
  </Suspense>
);

const writeText = vi.fn<(text: string) => Promise<void>>();
const copyButton = () => screen.getByRole("button", { name: "Copy audit prompt" });
const click = (element: HTMLElement) => act(async () => void fireEvent.click(element));
async function mount(auditPrompt: string | undefined) {
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = render(header(auditPrompt));
  });
  return (next: string) => act(async () => view.rerender(header(next)));
}

beforeEach(() => {
  vi.useFakeTimers();
  writeText.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "clipboard");
});

describe("project audit prompt", () => {
  it("names the resolved chain, project and public page, and keeps the site prompt apart", () => {
    expect(basePrompt).toContain("project ID 13 on chain ID 8453");
    expect(basePrompt).toContain("shown at https://revnet.money/base:13.");
    expect(ethPrompt).toContain("project ID 3 on chain ID 1,");
    expect(ethPrompt).toContain("shown at https://revnet.money/eth:3.");
    for (const source of [
      "https://revnet.money/audit",
      "https://github.com/Bananapus/version-6",
      "https://github.com/rev-net/revnet-core-v6",
      "https://github.com/Bananapus/deploy-all-v6",
    ]) {
      expect(basePrompt).toContain(source);
    }
    expect(basePrompt).toMatch(/Do not connect a wallet, sign, approve, or send anything/u);
    expect(basePrompt).toMatch(/chain ID, block number, contract address/u);
    expect(basePrompt).not.toBe(REVNET_AUDIT_PROMPT);
    expect(promptFor(999_999_999, 1n)).not.toContain("https://revnet.money/undefined");
  });

  it("keeps revnet stages and loans to verified revnets", () => {
    const ordinary = promptFor(8453, 13n, false);
    expect(basePrompt).toContain("Verify the deployed owner");
    expect(basePrompt).toContain("5. Revnet terms.");
    expect(ordinary).toContain("5. Project rules.");
    expect(ordinary).toContain("Only apply Revnet stages or loan terms if");
    expect(ordinary).not.toContain("5. Revnet terms.");
  });
});

describe("project copy audit prompt", () => {
  it("leaves the header without it when the page shows it beside About", async () => {
    await mount(undefined);
    expect(screen.queryByRole("button", { name: "Copy audit prompt" })).toBeNull();
  });

  it("copies the prompt of the project on screen, announces it, then resets", async () => {
    const rerender = await mount(basePrompt);
    await click(copyButton());
    expect(writeText).toHaveBeenLastCalledWith(basePrompt);
    expect(writeText.mock.lastCall?.[0]).not.toContain("Impostor");
    expect(screen.getByRole("button", { name: "Copied" })).toBeInTheDocument();
    expect(screen.getByText("Copied")).toHaveAttribute("aria-live", "polite");

    act(() => void vi.advanceTimersByTime(2000));
    expect(copyButton()).toBeInTheDocument();

    await rerender(ethPrompt);
    await click(copyButton());
    expect(writeText).toHaveBeenLastCalledWith(ethPrompt);
  });

  it("reports clipboard denial in place and can retry", async () => {
    writeText.mockRejectedValueOnce(new Error("denied"));
    await mount(basePrompt);
    await click(copyButton());
    await click(screen.getByRole("button", { name: "Couldn’t copy" }));
    expect(writeText).toHaveBeenLastCalledWith(basePrompt);
    expect(screen.getByRole("button", { name: "Copied" })).toBeInTheDocument();
  });

  it("recovers when the browser has no clipboard", async () => {
    Reflect.deleteProperty(navigator, "clipboard");
    await mount(basePrompt);
    await click(copyButton());
    expect(screen.getByRole("button", { name: "Couldn’t copy" })).toBeInTheDocument();
    act(() => void vi.advanceTimersByTime(2000));
    expect(copyButton()).toBeInTheDocument();
  });

  it("drops Copied and a late clipboard answer when the project changes", async () => {
    const rerender = await mount(basePrompt);
    const idleTimers = vi.getTimerCount();
    await click(copyButton());
    expect(screen.getByRole("button", { name: "Copied" })).toBeInTheDocument();
    expect(vi.getTimerCount()).toBe(idleTimers + 1);
    await rerender(ethPrompt);
    expect(copyButton()).toBeInTheDocument();
    expect(vi.getTimerCount()).toBe(idleTimers);

    let settle!: () => void;
    writeText.mockReturnValue(new Promise<void>((resolve) => (settle = resolve)));
    await click(copyButton());
    await rerender(basePrompt);
    await act(async () => settle());
    expect(copyButton()).toBeInTheDocument();
    expect(vi.getTimerCount()).toBe(idleTimers);
  });
});

describe("project share link", () => {
  const share = () => screen.getByRole("button", { name: "Share" });

  it("copies this page's versioned link, says so, then resets", async () => {
    await act(async () => void render(header(undefined, "/base:13?v=5-abc")));
    await click(share());
    expect(writeText).toHaveBeenLastCalledWith(`${window.location.origin}/base:13?v=5-abc`);
    expect(screen.getByRole("button", { name: "Copied" })).toBeInTheDocument();
    act(() => void vi.advanceTimersByTime(1500));
    expect(share()).toBeInTheDocument();
  });

  it.each(["denied", "missing"])("says the copy failed when the clipboard is %s", async (kind) => {
    if (kind === "missing") Reflect.deleteProperty(navigator, "clipboard");
    else writeText.mockRejectedValueOnce(new Error("denied"));
    await act(async () => void render(header(undefined, "/base:13?v=5-abc")));
    await click(share());
    expect(screen.getByRole("button", { name: "Couldn’t copy" })).toBeInTheDocument();
  });
});
