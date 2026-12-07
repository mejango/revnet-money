import { TxProgress } from "@/components/ui/TxProgress";
import { ReviewOpenContext } from "@/components/ui/reviewOpen";
import { render } from "@testing-library/react";
import type { ComponentProps } from "react";
import { describe, expect, it } from "vitest";
import "./native-dialog-shim";

/** The review comes first: a self-starting write's progress shows only a wait until its review is answered. */
function progress(
  reviewOpen: boolean | null,
  props: Partial<ComponentProps<typeof TxProgress>> = {},
) {
  return (
    <ReviewOpenContext.Provider value={reviewOpen}>
      <TxProgress
        open
        onClose={() => {}}
        title="Confirm"
        rows={[{ label: "Send", value: "1 ETH" }]}
        steps={[{ title: "Execute the payment" }]}
        activeIndex={0}
        start={() => {}}
        busy
        {...props}
      />
    </ReviewOpenContext.Provider>
  );
}
const text = () => document.body.textContent ?? "";

describe("progress waits behind the review", () => {
  it("holds the summary and steps back until the review has been answered", () => {
    const view = render(progress(false));
    expect(text()).not.toContain("1 ETH");
    expect(text()).not.toContain("Execute the payment");
    view.rerender(progress(true));
    expect(text()).not.toContain("1 ETH");
    view.rerender(progress(false));
    expect(text()).toContain("1 ETH");
    expect(text()).toContain("Execute the payment");
  });

  it("shows everything when there is an error to read or no review surface", () => {
    const view = render(progress(false, { error: "Nothing was sent.", busy: false }));
    expect(text()).toContain("1 ETH");
    view.rerender(progress(null));
    expect(text()).toContain("1 ETH");
  });
});
