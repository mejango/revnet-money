import { pinMediaFile } from "@/app/create/helpers/pinProjectMetaData";
import { ItemDraftFields } from "@/components/shop/ItemDraftFields";
import {
  draftPriceLabel,
  MAX_MEDIA_BYTES,
  newDraftItem,
  type DraftItem,
} from "@/components/shop/itemDraft";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SquarePen as PencilSquareIcon, X as XIcon } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { COMMUNITY_CATEGORY } from "@/lib/community-items";
import { useFormContext } from "@/lib/forms";
import { ipfsUriToGatewayUrl } from "@/lib/ipfs";
import { sortChains } from "@/lib/utils";
import { useEffect, useRef, useState } from "react";
import { storePriceDecimals } from "../helpers/createPricing";
import { RevnetFormData } from "../types";
import { useCreateForm } from "./useCreateForm";

/**
 * The shop that deploys with the revnet.
 *
 * Items are optional. The collection itself is not: REVDeployer deploys an empty 721 hook for
 * every revnet whether or not one is configured, so the only question here is what it holds and
 * how it is set up — which is why nothing in this section is gated on adding an item.
 */
export function StoreSection({ disabled = false }: { disabled?: boolean }) {
  const { values, setFieldValue } = useFormContext<RevnetFormData>();
  const { revnetTokenSymbol, issuanceBaseCurrencySymbol } = useCreateForm();
  const store = values.store;
  const chains = sortChains(values.chainIds);
  const [configOpen, setConfigOpen] = useState(false);
  /** The item open in the dialog. */
  const [editing, setEditing] = useState<number | null>(null);
  const [mediaError, setMediaError] = useState<string | null>(null);

  // Object URLs outlive the component unless they are handed back.
  const previews = useRef(new Set<string>());
  useEffect(
    () => () => {
      for (const preview of previews.current) URL.revokeObjectURL(preview);
      previews.current.clear();
    },
    [],
  );

  const priceSymbol = store.pricing === "USD" ? "USD" : issuanceBaseCurrencySymbol;

  // Two writes in one handler — naming a category, then putting the item in it — would each
  // spread the same render's `store` and the second would drop the first. The ref carries the
  // value forward within the tick.
  const storeRef = useRef(store);
  storeRef.current = store;
  const setStore = (patch: Partial<RevnetFormData["store"]>) => {
    storeRef.current = { ...storeRef.current, ...patch };
    setFieldValue("store", storeRef.current);
  };
  const setItem = (index: number, patch: Partial<DraftItem>) => {
    setStore({
      items: storeRef.current.items.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    });
  };
  const selectMedia = (index: number, file: File | null) => {
    if (file && file.size > MAX_MEDIA_BYTES) {
      setMediaError("Media must be 500 MB or smaller.");
      return;
    }
    setMediaError(null);
    const previous = store.items[index]?.mediaPreview;
    if (previous) {
      URL.revokeObjectURL(previous);
      previews.current.delete(previous);
    }
    const mediaPreview = file?.type.startsWith("image/") ? URL.createObjectURL(file) : null;
    if (mediaPreview) previews.current.add(mediaPreview);
    setItem(index, { mediaFile: file, mediaPreview, mediaUri: "", mediaType: "" });
    if (!file) return;
    // Pinned as it is chosen, so a saved or exported draft carries the media and not a
    // file that stays behind. A pin that fails here is tried again at launch.
    pinMediaFile(file)
      .then((cid) => {
        const at = storeRef.current.items.findIndex((item) => item.mediaFile === file);
        if (at < 0) return;
        setItem(at, { mediaUri: `ipfs://${cid}`, mediaType: file.type, mediaFile: null });
      })
      .catch(() => {});
  };
  const removeItem = (index: number) => {
    const preview = store.items[index]?.mediaPreview;
    if (preview) {
      URL.revokeObjectURL(preview);
      previews.current.delete(preview);
    }
    setStore({ items: store.items.filter((_, i) => i !== index) });
  };

  const moveItem = (index: number, by: -1 | 1) => {
    const items = [...store.items];
    [items[index], items[index + by]] = [items[index + by], items[index]];
    setStore({ items });
  };
  // An item added and closed untouched was not meant.
  const closeItem = () => {
    const blank = (item: DraftItem) => JSON.stringify({ ...item, moreOpen: false });
    const item = editing === null ? undefined : storeRef.current.items[editing];
    if (editing !== null && item && blank(item) === blank(newDraftItem())) removeItem(editing);
    // The shop lists items by category, then in the order they were added.
    setStore({
      items: [...storeRef.current.items].sort((a, b) => Number(a.category) - Number(b.category)),
    });
    setEditing(null);
  };
  const editingItem = editing === null ? undefined : store.items[editing];

  // Categories are just numbers onchain; their names ride along in each item's metadata, which
  // is where the shop reads its labels from.
  const addCategory = (name: string) => {
    const next = storeRef.current.categories.reduce((max, c) => Math.max(max, c.id), 0) + 1;
    const id = next === COMMUNITY_CATEGORY ? next + 1 : next;
    setStore({ categories: [...storeRef.current.categories, { id, name }] });
    return id;
  };

  return (
    <>
      <div className="md:col-span-1">
        <h2 className="mb-4 text-lg font-bold md:mb-2">4. Shop</h2>
        <p className="text-lg text-zinc-600">
          Sell things from your revnet. Each sale pays the revnet, and the buyer gets the purchased
          items plus {revnetTokenSymbol}.
        </p>
        <p className="mt-2 text-lg text-zinc-600">
          An operator can add items later if you allow it below.
        </p>
      </div>
      <div className="mt-6 md:col-span-2 md:mt-0">
        <div>
          <Label className="text-xs">Pricing currency</Label>
          <p className="mt-1 text-xs text-zinc-500">The currency your shop items are priced in.</p>
          <Select
            value={store.pricing}
            onValueChange={(value) => setStore({ pricing: value as typeof store.pricing })}
            disabled={disabled}
          >
            <SelectTrigger
              aria-label="Pricing currency"
              className="mt-2 w-56 border-2 border-melon-300 bg-melon-25 hover:border-melon-400 focus:border-melon-600 focus:ring-0"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="reserve">{issuanceBaseCurrencySymbol}</SelectItem>
              <SelectItem value="USD">USD</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {store.items.length > 0 ? (
          <div className="mt-5 divide-y">
            {store.items.map((item, index) => {
              const image =
                item.mediaPreview ||
                (item.mediaUri && (!item.mediaType || item.mediaType.startsWith("image/"))
                  ? ipfsUriToGatewayUrl(item.mediaUri)
                  : null);
              const split = item.splits.reduce((sum, row) => sum + (Number(row.percent) || 0), 0);
              const category = store.categories.find((c) => String(c.id) === item.category);
              return (
                <div key={index} className={index === 0 ? "pb-4" : "py-4"}>
                  <div className="mb-1 flex items-center justify-between">
                    <div className="font-semibold">{item.name || `Item ${index + 1}`}</div>
                    <div className="flex">
                      {store.items.length > 1
                        ? ([-1, 1] as const).map((by) => (
                            <Button
                              key={by}
                              type="button"
                              variant="ghost"
                              size="sm"
                              // The shop lists by category first, so an item moves within its own.
                              disabled={
                                disabled || store.items[index + by]?.category !== item.category
                              }
                              aria-label={`Move item ${index + 1} ${by < 0 ? "up" : "down"}`}
                              onClick={() => moveItem(index, by)}
                            >
                              {by < 0 ? "↑" : "↓"}
                            </Button>
                          ))
                        : null}
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={disabled}
                        aria-label={`Edit item ${index + 1}`}
                        onClick={() => setEditing(index)}
                      >
                        <PencilSquareIcon className="h-4 w-4" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={disabled}
                        aria-label={`Remove item ${index + 1}`}
                        onClick={() => removeItem(index)}
                      >
                        <XIcon className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                  <div className="flex gap-4">
                    {image ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={image} alt="" className="h-16 w-16 shrink-0 object-cover" />
                    ) : null}
                    <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-md text-zinc-600">
                      <dt className="font-medium">Price</dt>
                      {/* What a buyer pays, as it launches: the discount applied, 0 as free. */}
                      <dd>
                        {item.price.trim() ? (
                          draftPriceLabel(item, storePriceDecimals(values), priceSymbol)
                        ) : (
                          <span className="text-red-700">Set a price</span>
                        )}
                      </dd>
                      <dt className="font-medium">Supply</dt>
                      <dd>{item.supply || "Unlimited"}</dd>
                      {category ? (
                        <>
                          <dt className="font-medium">Category</dt>
                          <dd>{category.name}</dd>
                        </>
                      ) : null}
                      {split > 0 ? (
                        <>
                          <dt className="font-medium">Split</dt>
                          <dd>{split}% of each sale</dd>
                        </>
                      ) : null}
                    </dl>
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}

        <Dialog open={editingItem !== undefined} onOpenChange={(open) => !open && closeItem()}>
          <DialogContent className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-[44rem] overflow-y-auto p-4 max-sm:w-full max-sm:border-x-0 sm:p-6">
            <DialogHeader className="text-left">
              <DialogTitle className="text-xl">
                {editing === null ? "" : `Item ${editing + 1}`}
              </DialogTitle>
            </DialogHeader>
            {editingItem !== undefined && editing !== null ? (
              <>
                <ItemDraftFields
                  item={editingItem}
                  index={editing}
                  priceSymbol={priceSymbol}
                  categories={store.categories}
                  limits={{
                    noNewTiersWithReserves: store.noNewTiersWithReserves,
                    noNewTiersWithVotes: store.noNewTiersWithVotes,
                    noNewTiersWithOwnerMinting: store.noNewTiersWithOwnerMinting,
                    // Every stage of a new revnet keeps the collection's transfer gate closed,
                    // so a non-transferable item here is a permanent guarantee.
                    transferabilityFixed: true,
                  }}
                  disabled={disabled}
                  chains={chains}
                  onAddCategory={addCategory}
                  onChange={(patch) => setItem(editing, patch)}
                  onSelectMedia={(file) => selectMedia(editing, file)}
                />
                {mediaError ? <p className="mt-3 text-sm text-red-700">{mediaError}</p> : null}
                <div className="mt-5 flex justify-end">
                  <Button
                    type="button"
                    onClick={closeItem}
                    className="bg-teal-500 text-melon-950 hover:bg-teal-600"
                  >
                    Done
                  </Button>
                </div>
              </>
            ) : null}
          </DialogContent>
        </Dialog>

        {mediaError ? <p className="mt-3 text-sm text-red-700">{mediaError}</p> : null}

        <button
          type="button"
          onClick={() => {
            setStore({ items: [...store.items, newDraftItem()] });
            setEditing(store.items.length);
          }}
          disabled={disabled}
          className="mt-4 border border-dashed border-zinc-400 bg-white px-4 py-3 text-sm font-medium hover:border-zinc-600 disabled:opacity-50"
        >
          + Add an item
        </button>

        <div className="mt-6">
          <button
            type="button"
            onClick={() => setConfigOpen(!configOpen)}
            aria-expanded={configOpen}
            className="text-sm font-medium text-teal-700 hover:text-teal-900"
          >
            Shop settings {configOpen ? "▾" : "▸"}
          </button>
          {configOpen ? (
            <div className="mt-4 space-y-5 border border-zinc-200 p-4">
              <p className="text-xs text-zinc-500">
                The operator can change the collection&apos;s name and symbol later if it keeps the
                &ldquo;Update item details&rdquo; permission. The other store settings are fixed at
                launch.
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <Label className="text-xs">Collection name</Label>
                  <Input
                    value={store.collectionName}
                    onChange={(event) => setStore({ collectionName: event.target.value })}
                    placeholder={`${values.name || "Revnet"} Shop`}
                    disabled={disabled}
                    className="mt-1 h-11 bg-white"
                  />
                </div>
                <div>
                  <Label className="text-xs">Collection symbol</Label>
                  <Input
                    value={store.collectionSymbol}
                    onChange={(event) => setStore({ collectionSymbol: event.target.value })}
                    placeholder={`${values.tokenSymbol || "TOKEN"}SHOP`}
                    disabled={disabled}
                    className="mt-1 h-11 bg-white"
                  />
                </div>
              </div>

              <div className="space-y-2">
                {(
                  [
                    [
                      "preventOverspending",
                      "Require exact payment",
                      "Buyers must pay exactly the item price, they can't contribute extra to the revnet's balance.",
                    ],
                    [
                      "noNewTiersWithReserves",
                      "Lock reserved items after launch",
                      "Items added later can never set aside reserved inventory.",
                    ],
                    [
                      "noNewTiersWithVotes",
                      "Lock voting items after launch",
                      "Items added later can never carry voting power.",
                    ],
                    [
                      "noNewTiersWithOwnerMinting",
                      "Lock operator taking copies after launch",
                      "Items added later can never let the operator take copies for free.",
                    ],
                  ] as const
                ).map(([key, title, blurb]) => (
                  <label key={key} className="flex gap-3 border border-zinc-200 bg-white p-3">
                    <input
                      type="checkbox"
                      checked={store[key]}
                      onChange={() => setStore({ [key]: !store[key] })}
                      disabled={disabled}
                      className="mt-0.5 h-4 w-4"
                    />
                    <span>
                      <span className="block text-sm font-medium text-zinc-800">{title}</span>
                      <span className="mt-0.5 block text-xs text-zinc-500">{blurb}</span>
                    </span>
                  </label>
                ))}
                <p className="bg-zinc-50 px-3 py-2 text-xs leading-relaxed text-zinc-600">
                  Shop items cannot be exchanged for the revnet&apos;s balance sheet. Only{" "}
                  {revnetTokenSymbol} can cash out.
                </p>
              </div>

              <div className="space-y-2 border-t border-zinc-200 pt-4">
                <span className="text-xs font-semibold text-zinc-500">
                  What the revnet operator can do after launch
                </span>
                {(
                  [
                    ["operatorCanAdjustTiers", "Add & remove items"],
                    ["operatorCanUpdateMetadata", "Update item details"],
                    ["operatorCanMint", "Create items for free"],
                    ["operatorCanIncreaseDiscount", "Increase discounts"],
                  ] as const
                ).map(([key, title]) => (
                  <label key={key} className="flex gap-3 border border-zinc-200 bg-white p-3">
                    <input
                      type="checkbox"
                      checked={store[key]}
                      onChange={() => setStore({ [key]: !store[key] })}
                      disabled={disabled}
                      className="mt-0.5 h-4 w-4"
                    />
                    <span className="text-sm font-medium text-zinc-800">{title}</span>
                  </label>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </>
  );
}
