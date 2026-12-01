// @vitest-environment node
import { GET as image } from "@/app/api/project-image/[chainId]/[projectId]/route";
import { GET as card } from "@/app/api/project-og/[chainId]/[projectId]/route";
import { OG_MAX_IN_FLIGHT } from "@/lib/request-limits";
import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ project: vi.fn() }));
vi.mock("@/app/[slug]/getProject", () => ({ getPreviewProject: mocks.project }));
vi.mock("@/app/[slug]/getSuckerGroup", () => ({ getPreviewSuckerGroup: vi.fn() }));

/** A project read that stays pending until the test settles it. */
function pendingRead() {
  const { promise, resolve, reject } = Promise.withResolvers<null>();
  mocks.project.mockReturnValueOnce(promise);
  return { resolve: () => resolve(null), reject: () => reject(new Error("indexer down")) };
}

describe.each([
  ["project card", card, "project-og"],
  ["project image", image, "project-image"],
])("%s gate", (_name, GET, path) => {
  const read = (signal?: AbortSignal) =>
    GET(new NextRequest(`https://revnet.money/api/${path}/1/45`, { signal }), {
      params: Promise.resolve({ chainId: "1", projectId: "45" }),
    });

  it("sheds past the limit and admits again after completion and failure", async () => {
    mocks.project.mockReset();
    const held = Array.from({ length: OG_MAX_IN_FLIGHT }, () => {
      const upstream = pendingRead();
      return { upstream, response: read() };
    });
    await vi.waitFor(() => expect(mocks.project).toHaveBeenCalledTimes(OG_MAX_IN_FLIGHT));

    const shed = await read();
    expect(shed.status).toBe(503);
    expect(shed.headers.get("retry-after")).toBe("5");
    expect(shed.headers.get("access-control-allow-origin")).toBe("*");
    expect(mocks.project).toHaveBeenCalledTimes(OG_MAX_IN_FLIGHT);

    // Completion frees a slot.
    held[0].upstream.resolve();
    expect((await held[0].response).status).toBe(404);
    mocks.project.mockResolvedValueOnce(null);
    expect((await read()).status).toBe(404);

    // So does a failed read: the route's own error, and the slot comes back.
    held[1].upstream.reject();
    await expect(held[1].response).rejects.toThrow("indexer down");
    mocks.project.mockResolvedValueOnce(null);
    expect((await read()).status).toBe(404);

    // A client that has already gone is not started and takes no slot.
    const gone = new AbortController();
    gone.abort();
    const calls = mocks.project.mock.calls.length;
    expect((await read(gone.signal)).status).toBe(503);
    expect(mocks.project.mock.calls.length).toBe(calls);

    // Six are still held, so two more fit and the next is shed.
    const more = [pendingRead(), pendingRead()];
    const moreResponses = more.map(() => read());
    await vi.waitFor(() => expect(mocks.project).toHaveBeenCalledTimes(OG_MAX_IN_FLIGHT + 4));
    expect((await read()).status).toBe(503);

    for (const { upstream } of held.slice(2)) upstream.resolve();
    for (const upstream of more) upstream.resolve();
    await Promise.all([...held.slice(2).map((entry) => entry.response), ...moreResponses]);
  });
});
