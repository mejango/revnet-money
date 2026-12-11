import { PermissionsCard } from "@/app/[slug]/components/v6/operator/PermissionsCard";
import { revnetOwnerAddress } from "@/app/[slug]/components/v6/operator/operatorLib";
import { render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

const { read, holders } = vi.hoisted(() => ({ read: vi.fn(), holders: vi.fn() }));
vi.mock("wagmi", async (original) => ({
  ...(await original<typeof import("wagmi")>()),
  useReadContracts: read,
}));
vi.mock("@/hooks/useCompleteBendystrawLists", () => ({ useCompleteProjectPermissions: holders }));
vi.mock("@/components/EthereumAddress", () => ({
  EthereumAddress: ({ address }: { address: string }) => <span>{address}</span>,
}));
vi.mock("@/components/ChainLogo", () => ({
  ChainLogo: ({ chainId }: { chainId: number }) => <span>{chainId}</span>,
}));

const base = { chainId: 8453, projectId: 5 } as const;
const eth = { chainId: 1, projectId: 7 } as const;
const former = "0x9999999999999999999999999999999999999999";

beforeEach(() => {
  holders.mockReset().mockReturnValue({ data: [], isLoading: false, isError: false });
  read.mockReset();
});

it("does not announce an empty list until ownership and grants resolve", () => {
  read.mockReturnValue({ isPending: true });
  const view = render(<PermissionsCard rows={[base]} />);
  expect(screen.queryByText(/No active grants/)).not.toBeInTheDocument();
  expect(holders).toHaveBeenLastCalledWith({ OR: [] }, false);
  read.mockReturnValue({ data: [{ status: "success", result: revnetOwnerAddress(base.chainId) }] });
  holders.mockReturnValue({ isLoading: true });
  view.rerender(<PermissionsCard rows={[base]} />);
  expect(screen.queryByText(/No active grants/)).not.toBeInTheDocument();
  holders.mockReturnValue({ data: [] });
  view.rerender(<PermissionsCard rows={[base]} />);
  expect(screen.getByText(/No active grants/)).toBeVisible();
});

it("shows verified permissions alongside a partial ownership notice", () => {
  const owner = revnetOwnerAddress(eth.chainId)!;
  read.mockReturnValue({ data: [{ status: "failure" }, { status: "success", result: owner }] });
  holders.mockReturnValue({
    data: [
      {
        ...eth,
        version: 6,
        account: owner,
        operator: former,
        permissions: [24],
        isRevnetOperator: true,
      },
      {
        ...base,
        version: 6,
        account: revnetOwnerAddress(base.chainId),
        operator: former,
        permissions: [1],
        isRevnetOperator: true,
      },
    ],
  });
  render(<PermissionsCard rows={[base, eth]} />);
  expect(screen.getByText("Revnet operator")).toBeVisible();
  expect(screen.getByText("#24")).toBeVisible();
  expect(screen.queryByText("#1")).not.toBeInTheDocument();
  expect(screen.getByText(/Could not verify project ownership/)).toBeVisible();
  expect(holders).toHaveBeenLastCalledWith(
    {
      OR: [
        {
          AND: [
            { chainId: 1 },
            { version: 6 },
            { account: owner.toLowerCase() },
            { projectId_in: [7, 0] },
          ],
        },
      ],
    },
    true,
  );
});

it("omits the canonical contract and its grants when that contract is not the current owner", () => {
  read.mockReturnValue({ data: [{ status: "success", result: former }] });
  render(<PermissionsCard rows={[base]} />);
  expect(screen.queryByText("Project owner (REVOwner)")).not.toBeInTheDocument();
  expect(screen.getByText("REVOwner does not own these projects.")).toBeVisible();
  expect(holders).toHaveBeenLastCalledWith({ OR: [] }, false);
});
