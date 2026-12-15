"use client";

import { useEnsAddress } from "@/hooks/ens/useEnsAddress";
import { useEffect, useState } from "react";
import { type Address } from "viem";

/**
 * Lets any address field take an ENS name: put it beside the field. A name is replaced by its
 * address as soon as it resolves, so the form only ever checks, shows and sends an address.
 */
export function EnsNameLookup({
  value,
  onResolved,
}: {
  value: string;
  onResolved: (address: Address) => void;
}) {
  const [resolved, setResolved] = useState<{ name: string; address: Address } | null>(null);
  const trimmed = value.trim();
  if (trimmed.includes(".")) {
    return (
      <Lookup
        key={trimmed}
        name={trimmed}
        onResolved={(address) => {
          setResolved({ name: trimmed, address });
          onResolved(address);
        }}
      />
    );
  }
  return resolved?.address === trimmed ? <Note>{resolved.name}</Note> : null;
}

function Lookup({ name, onResolved }: { name: string; onResolved: (address: Address) => void }) {
  const { data, isLoading } = useEnsAddress(name, { enabled: true });
  // Runs until the field holds the address: two fields resolving together can overwrite each other.
  useEffect(() => {
    if (data) onResolved(data);
  });
  return <Note>{isLoading || data ? "Looking up…" : "Name not found"}</Note>;
}

function Note({ children }: { children: string }) {
  return (
    <p role="status" className="mt-1 basis-full text-xs text-zinc-500">
      {children}
    </p>
  );
}
