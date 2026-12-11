import { describe, expect, it } from "vitest";

import { aggregateGrants } from "@/app/[slug]/components/v6/operator/PermissionsCard";
import type { PermissionProject } from "@/app/[slug]/components/v6/operator/operatorLib";
import {
  revnetGrantsWhere,
  revnetOwnerAddress,
} from "@/app/[slug]/components/v6/operator/operatorLib";
import type { PermissionHolder } from "@/lib/bendystraw/types";
import type { JBChainId } from "@bananapus/nana-sdk-core";

// The Permissions card has to answer "which accounts hold which permissions, where" honestly. Two
// things the raw indexed rows don't say: whether the grantor still owns the revnet, and that a
// wildcard (projectId 0) grant is a different grant with a wider blast radius than a scoped one.
const BASE = 8453 as JBChainId;
const OP = "0x3333333333333333333333333333333333333333";
const FORMER = "0x9999999999999999999999999999999999999999";
const REV_OWNER = revnetOwnerAddress(BASE)!;
const ROWS: PermissionProject[] = [{ chainId: BASE, projectId: 5, owner: REV_OWNER }];

const holder = (
  account: string,
  permissions: number[],
  overrides: Partial<PermissionHolder> = {},
): PermissionHolder =>
  ({
    version: 6,
    chainId: BASE,
    projectId: 5,
    account,
    operator: OP,
    permissions,
    isRevnetOperator: false,
    ...overrides,
  }) as PermissionHolder;

describe("aggregateGrants", () => {
  it("has a REVOwner address to check grants against", () => {
    expect(REV_OWNER).toMatch(/^0x[0-9a-fA-F]{40}$/);
  });

  it("treats a grant from the current REVOwner as live", () => {
    const [grant] = aggregateGrants([holder(REV_OWNER, [24, 26])], ROWS);
    expect(grant.account).toBe(REV_OWNER);
    expect(grant.union).toEqual([24, 26]);
    expect(grant.wildcard).toBe(false);
  });

  it("drops grants whose grantor no longer owns the revnet", () => {
    expect(aggregateGrants([holder(FORMER, [24])], ROWS)).toEqual([]);
  });

  it("never combines a stale owner's role or permissions with the current owner's row", () => {
    const current = holder(REV_OWNER, [24]);
    const stale = holder(FORMER, [1], { isRevnetOperator: true });
    for (const items of [
      [current, stale],
      [stale, current],
    ]) {
      const [grant] = aggregateGrants(items, ROWS);
      expect(grant).toMatchObject({ union: [24], isRevnetOperator: false, rows: [current] });
    }
  });

  it("keeps only a verified chain and scope, including the current wildcard and role", () => {
    const validRole = holder(REV_OWNER, [24], { isRevnetOperator: true });
    const grants = aggregateGrants(
      [
        validRole,
        holder(REV_OWNER, [1], { projectId: 0 }),
        holder(FORMER, [2], { projectId: 0 }),
        holder(REV_OWNER, [3], { chainId: 1, projectId: 0 }),
        holder(REV_OWNER, [4], { projectId: 7 }),
        holder(REV_OWNER, [5], { version: 5 }),
      ],
      ROWS,
    );
    expect(grants.map((g) => [g.union, g.wildcard, g.isRevnetOperator])).toEqual([
      [[24], false, true],
      [[1], true, false],
    ]);
  });

  it("scopes both index lookups to each project's current owner on its chain", () => {
    expect(revnetGrantsWhere(ROWS)).toEqual({
      OR: [
        {
          AND: [
            { chainId: BASE },
            { version: 6 },
            { account: REV_OWNER.toLowerCase() },
            { projectId_in: [5, 0] },
          ],
        },
      ],
    });
  });

  // A wildcard grant reaches every project REVOwner holds, so it can't be folded into the project row.
  it("keeps wildcard grants separate from project-scoped ones for the same operator", () => {
    const grants = aggregateGrants(
      [holder(REV_OWNER, [24]), holder(REV_OWNER, [1], { projectId: 0 })],
      ROWS,
    );
    expect(grants).toHaveLength(2);
    expect(grants.find((grant) => grant.wildcard)?.union).toEqual([1]);
    expect(grants.find((grant) => !grant.wildcard)?.union).toEqual([24]);
  });

  // Wildcard rows carry projectId 0, so per-project coverage would always look incomplete for them.
  it("does not call a fully covered wildcard grant chain-divergent", () => {
    const [grant] = aggregateGrants([holder(REV_OWNER, [1], { projectId: 0 })], ROWS);
    expect(grant.differs).toBe(false);
  });
});
