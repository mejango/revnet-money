"use client";

import {
  createContext,
  Dispatch,
  PropsWithChildren,
  SetStateAction,
  useCallback,
  useContext,
  useMemo,
  useState,
} from "react";

/**
 * The 721 shop cart shared by Overview, the Shop tab and the pay card
 * (mirrors website/'s single nftCart driving both surfaces).
 */
export interface ShopCartItem {
  tierId: bigint;
  quantity: number;
  /** The tier's price, in the shop's pricing-context currency units. */
  price: bigint;
  currency: number;
  name?: string;
  imageUri?: string;
  /** The 721 hook the tier belongs to. */
  hook: `0x${string}`;
  chainId: number;
}

interface ShopCart {
  items: ShopCartItem[];
  previewSlot: HTMLDivElement | null;
  setPreviewSlot: (slot: HTMLDivElement | null) => void;
  add: (item: ShopCartItem, mode?: "increment" | "at-least") => void;
  remove: (tierId: bigint, chainId: number) => void;
  setQuantity: (tierId: bigint, chainId: number, quantity: number) => void;
  clear: () => void;
}

type CartsByScope = Record<string, ShopCartItem[]>;

const ShopCartsCtx = createContext<[CartsByScope, Dispatch<SetStateAction<CartsByScope>>] | null>(
  null,
);

/** Above the project route, so a cart outlives a change of chain in the URL. */
export function ShopCartsProvider({ children }: PropsWithChildren) {
  const carts = useState<CartsByScope>({});
  return <ShopCartsCtx.Provider value={carts}>{children}</ShopCartsCtx.Provider>;
}

const ShopCartCtx = createContext<ShopCart | null>(null);

/** One project's cart. `scope` is shared by the project's routes on every chain. */
export function ShopCartProvider({ scope, children }: PropsWithChildren<{ scope: string }>) {
  const shared = useContext(ShopCartsCtx);
  if (!shared) throw new Error("ShopCartProvider must be used inside ShopCartsProvider");
  const [carts, setCarts] = shared;
  const [previewSlot, setPreviewSlot] = useState<HTMLDivElement | null>(null);
  const items = useMemo(() => carts[scope] ?? [], [carts, scope]);
  const setItems = useCallback(
    (update: (prev: ShopCartItem[]) => ShopCartItem[]) =>
      setCarts((current) => ({ ...current, [scope]: update(current[scope] ?? []) })),
    [scope, setCarts],
  );

  const add = useCallback(
    (item: ShopCartItem, mode: "increment" | "at-least" = "increment") => {
      setItems((prev) => {
        const existing = prev.find((i) => i.tierId === item.tierId && i.chainId === item.chainId);
        if (existing) {
          // An offer names the target quantity. A repeated or superseded Add must not stack it.
          if (
            mode === "at-least" &&
            (existing.quantity >= item.quantity ||
              existing.hook.toLowerCase() !== item.hook.toLowerCase())
          )
            return prev;
          const quantity = mode === "at-least" ? item.quantity : existing.quantity + item.quantity;
          return prev.map((i) => (i === existing ? { ...i, quantity } : i));
        }
        return [...prev, item];
      });
    },
    [setItems],
  );

  const remove = useCallback(
    (tierId: bigint, chainId: number) => {
      setItems((prev) => prev.filter((i) => !(i.tierId === tierId && i.chainId === chainId)));
    },
    [setItems],
  );

  const setQuantity = useCallback(
    (tierId: bigint, chainId: number, quantity: number) => {
      setItems((prev) =>
        quantity <= 0
          ? prev.filter((i) => !(i.tierId === tierId && i.chainId === chainId))
          : prev.map((i) =>
              i.tierId === tierId && i.chainId === chainId ? { ...i, quantity } : i,
            ),
      );
    },
    [setItems],
  );

  const clear = useCallback(() => setItems(() => []), [setItems]);

  const value = useMemo(
    () => ({ items, add, remove, setQuantity, clear, previewSlot, setPreviewSlot }),
    [items, add, remove, setQuantity, clear, previewSlot],
  );

  return <ShopCartCtx.Provider value={value}>{children}</ShopCartCtx.Provider>;
}

export function useShopCart(): ShopCart {
  const ctx = useContext(ShopCartCtx);
  if (!ctx) throw new Error("useShopCart must be used inside ShopCartProvider");
  return ctx;
}
