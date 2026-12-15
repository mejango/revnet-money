import { EnsNameLookup } from "@/components/EnsNameLookup";
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

const NAMES: Record<string, string> = {
  "jango.eth": "0x1111111111111111111111111111111111111111",
};
vi.mock("@/hooks/ens/useEnsAddress", () => ({
  useEnsAddress: (name: string) => ({ data: NAMES[name] ?? null, isLoading: name === "slow.eth" }),
}));

// Both fields write one object from the render they were drawn in, as the per-chain editors do.
function Fields() {
  const [values, setValues] = useState({ a: "", b: "" });
  return (
    <>
      <button onClick={() => setValues({ a: "jango.eth", b: "jango.eth" })}>Import</button>
      {(["a", "b"] as const).map((key) => (
        <div key={key}>
          <input
            aria-label={key}
            value={values[key]}
            onChange={(event) => setValues({ ...values, [key]: event.target.value })}
          />
          <EnsNameLookup
            value={values[key]}
            onResolved={(address) => setValues({ ...values, [key]: address })}
          />
        </div>
      ))}
    </>
  );
}

describe("EnsNameLookup", () => {
  it("replaces a name with its address and keeps the name beside it", () => {
    render(<Fields />);
    fireEvent.change(screen.getByLabelText("a"), { target: { value: "jango.eth" } });
    expect(screen.getByLabelText("a")).toHaveValue(NAMES["jango.eth"]);
    expect(screen.getByText("jango.eth")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("a"), { target: { value: "0x22" } });
    expect(screen.queryByText("jango.eth")).not.toBeInTheDocument();
  });

  it("leaves an unknown or unfinished name in the field and says so", () => {
    render(<Fields />);
    fireEvent.change(screen.getByLabelText("a"), { target: { value: "nobody.eth" } });
    expect(screen.getByLabelText("a")).toHaveValue("nobody.eth");
    expect(screen.getByText("Name not found")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("a"), { target: { value: "slow.eth" } });
    expect(screen.getByText("Looking up…")).toBeInTheDocument();
  });

  it("resolves two fields that were filled at once", () => {
    render(<Fields />);
    fireEvent.click(screen.getByText("Import"));
    expect(screen.getByLabelText("a")).toHaveValue(NAMES["jango.eth"]);
    expect(screen.getByLabelText("b")).toHaveValue(NAMES["jango.eth"]);
  });
});
