import { splitHookProblem } from "@/lib/split-hook-check";
import { describe, expect, it } from "vitest";

const HOOK = "0x1111111111111111111111111111111111111111";
const clients = (code: Record<number, string | undefined>) => (chainId: number) => ({
  getCode: async () => code[chainId] as `0x${string}` | undefined,
});

describe("split hook code check", () => {
  it("passes when the hook has code on every chain, and with no hooks", async () => {
    expect(
      await splitHookProblem([HOOK], [1, 8453], clients({ 1: "0x60", 8453: "0x60" })),
    ).toBeNull();
    expect(await splitHookProblem([], [1], clients({}))).toBeNull();
  });
  it("names each chain where the hook has no code", async () => {
    const problem = await splitHookProblem([HOOK], [1, 8453], clients({ 1: "0x60", 8453: "0x" }));
    expect(problem).toMatch(/0x1111…1111 on Base/u);
    expect(problem).not.toMatch(/Ethereum/u);
  });
  it("throws when a chain cannot be read, so the caller can refuse", async () => {
    const broken = () => ({
      getCode: async () => {
        throw new Error("rpc");
      },
    });
    await expect(splitHookProblem([HOOK], [1], broken)).rejects.toThrow("rpc");
  });
});
