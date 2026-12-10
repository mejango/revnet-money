import { expect, test } from "@playwright/test";
import { expectBoundaryToStayLocal, installBrowserBoundary } from "./browser-support";

test("a submitted direct payment can be closed and inspected while the receipt is outstanding", async ({
  page,
}) => {
  const boundary = await installBrowserBoundary(page);
  await page.goto("/eth:1/transaction-progress-proof");
  await page.getByRole("button", { name: "Track submitted payment" }).click();
  const dialog = page.getByRole("dialog", { name: "Confirm payment" });
  await expect(dialog.getByText("Transaction submitted, awaiting confirmation…")).toBeVisible();
  await expect(dialog.getByRole("link", { name: "View the transaction" })).toHaveAttribute(
    "href",
    `https://etherscan.io/tx/0x${"ab".repeat(32)}`,
  );
  await dialog.getByRole("button", { name: "Close and track status" }).click();
  await page.getByRole("button", { name: "Inspect activity" }).click();
  await expect(page.getByText("Activity opened")).toBeVisible();
  expectBoundaryToStayLocal(boundary);
});

test("a four-chain launch paints each signing step and stays responsive during the fourth wallet prompt", async ({
  page,
}) => {
  const boundary = await installBrowserBoundary(page);
  await page.goto("/create/transaction-progress-proof");
  await page.getByRole("button", { name: "Connect fixture wallet" }).click();
  await page.getByRole("button", { name: "Sign and get quote" }).click();
  const dialog = page.getByRole("dialog", { name: "Confirm deploy request" });
  const steps = dialog.getByRole("listitem");
  await expect(steps).toHaveCount(4);
  for (let index = 0; index < 4; index++) {
    await expect(steps.nth(index)).toHaveAttribute("aria-current", "step");
    await expect(dialog.locator('[data-state="complete"]')).toHaveCount(index);
    if (index === 3) {
      await expect(steps.nth(index)).toContainText("Arbitrum");
      // Click and focus the actual dialog while the mock wallet still owes its last signature.
      await steps.nth(index).click();
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      );
      await expect(steps.nth(index)).toHaveAttribute("aria-current", "step");
    }
    await page.evaluate(() => window.dispatchEvent(new Event("proof-wallet-signature")));
  }
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: "Inspect activity" }).click();
  await expect(page.getByText("Activity opened")).toBeVisible();
  expectBoundaryToStayLocal(boundary);
});
