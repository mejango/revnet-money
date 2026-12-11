
## 2026-10-06: Safe recovery follows intent, not signature serialization
- Correction: an extra owner confirmation changed exact bundle calldata keys and caused Retry checks to repeat a reservation warning.
- Rule: when resuming a saved quote, match complete identical Safe intent sets and keep its frozen original bytes. Preserve actual or ambiguous funding reservations across legacy records; quote-only replacement follows the corrected rule below.

## 2026-10-06: A Safe quote is not a funding attempt
- Correction: a quote-only historical selection still blocked the user's currently ready transactions even though they had never paid.
- Rule: distinguish quote creation from funding evidence in the shared Safe lifecycle; let the shared owner replace an eligible unfunded quote for the current reviewed selection, while preserving submitted, hashless, malformed and otherwise ambiguous funding history. Test the real four-saved/three-current user flow rather than only recovery messages.


## 2026-10-07: Display latency must not become an authority verdict
- Correction: Account showed Unknown on some chains and delayed pending multisig queues even when the same operator was a Safe elsewhere.
- Rule: share display identity probes, render independent chains as they finish, and expose retryable verification failures explicitly. Keep fresh action authority checks separate; never use a cached or failed display probe to authorize a write.

- Follow-up: after consent, say the quote is being requested; after payment, show each chain's submission and verification progress from shared lifecycle events. Never leave a paid flow presenting the Pay action or a stale wallet-confirmation message. A missing receipt is pending until proof is available, not proof of failure.
## 2026-10-07 — Make automatic phases visually distinct from actions

- User correction: per-chain Checking/Ready was buried in muted detail text, and preparation showed a disabled button despite advancing automatically.
- Rule: place concurrent status beside its chain heading, separate details below, and render one passive progress message while no action is available. Keep dismissal possible before payment; verify mobile wrapping and the quoted/paid states.


## 2026-10-07 — Keep payment actions concise
- Correction: the user wants the initial Safe bundle funding action and nested payment confirmation both labeled “Pay”.
- Rule: put the transaction count and execution explanation in the review content; keep the payment button label Pay. Preserve disabled, pending, recovery and authority behavior when changing labels. Existing Safe queue and payment-review assertions enforce the exact label.

## 2026-10-07 — Remove duplicate reads without removing final validation

- Correction: repeated checks delayed the final payment flow. Saved Safe preconditions and mandatory legacy guards caused identical nonce/hash reads within one validation pass.
- Rule: deduplicate only equivalent address/calldata/expected tuples inside the existing verifier invocation; retain conflicting expectations, synthesize missing legacy guards and reread on every later pass. Guard, raw-payment, direct-batch and Safe-payment regressions enforce exact per-pass counts and refusal after final state drift.

## 2026-10-07 — Describe the actual payment phase and verified effect

- Correction: final preparation retained Review payment copy, and a wrapped wallet payment left rows waiting for payment after submission.
- Rule: use the shared lifecycle's phase boundaries: Preparing payment covers consent and local preparation, Checking before payment covers final beforeSend guards, and submitted/ambiguous evidence says Checking payment status. Keep canonical wrapped-funding proof and per-chain verification in the SDK. Deferred actual-adapter and rendered progress regressions enforce the order without new app polling or weaker guards.

## 2026-10-07 — A package tarball does not include its installed nested dependencies

- Finding: replacing the entire installed SDK directory with a preview tarball also removed its nested bs58/base-x packages, causing fallback to different root major versions while every manifest hash stayed unchanged.
- Rule: retain nested node_modules when replacing only a package's own files, then verify the whole installed package-path/content graph and actual dependency resolution. Package metadata and compiled-file equality alone do not qualify the installation or bundle measurement. Invalidate measurements from an incorrect graph; require final clean-install CI before release.

## 2026-10-09 — Continue confirmation after a submitted payment
- User evidence: pending-payment batch funding showed confirmation uncertainty, but succeeded and registered when the existing action was clicked again.
- Rule: a temporary post-broadcast receipt/proof read failure must keep the existing canonical reconciliation observer running; preserve submitted-payment exclusion and show saved-batch continuation rather than a fresh confirmation. A submitted hash is not proof of failed execution.
- Gate: raw Relayr funding regression must recover from a transient proof-read failure with one wallet send; pending-routing regressions must resume the saved batch ID and wrap the complete hash/error.

## 2026-10-12 — Composite rankings display project chain membership
- User correction: Trending chain icons showed only the representative activity unit's chain.
- Rule: composite project rows use the indexed sucker group's member chains for their icons, deduplicated and supported; do not infer membership from a truncated ranking page or change rank/payment/volume values while fixing presentation. A rendered multi-chain regression enforces the distinction.

## 2026-10-24 — Price-based shop voting is an explicit policy
- User clarification: always compile new shop tiers with useVotingUnits=false, including legacy drafts containing custom votes.
- Rule: ignore legacy custom voting values in the owning compiler, describe price-based votes in the editor, and reject priced additions when an existing collection locks new voting power. Never flip true to bypass that lock.

## 2026-10-24 — Preserve module directives when adding imports
- Local verification caught an import inserted before a client module's directive.
- Rule: insert imports after existing directives, then run changed-file lint before an expensive artifact build. Prettier can turn a displaced directive into an ordinary expression, so formatting alone does not prove the client boundary survived.

## 2026-10-24 — Invoke within the acquisition continuation
- Astra reproduced an old provider invocation after a same-account connector switch inside wagmi acquisition; resolving through getWalletClient alone did not close that await race.
- Rule: acquire the explicit current connector, retry UID drift, run operation-scoped final guards and invoke in the same continuation. Test held real connector acquisition, distinguish pre-invocation cleanup from actual RPC uncertainty, and keep refusal text visible through the installed SDK's UI adapters.

## 2026-11-05 Same widget, same layout across clients
- When restyling a header tooltip or breakdown in one client, first open the equivalent in the other client and copy its layout. jango picked jbm's stacked per-chain layout (title line, chain icon and name, token amount over USD, divider, All chains) over a fresh column grid built in revnet. Diverging designs cost a second round; parity is the default, not a follow-up.

## 2026-11-06 — Cash out tax is a value, not a percentage
- Correction: a UX review proposed rendering the cash out tax as "10%" to match a chart. The tax is a 0 to 1 value and is never a percentage; any percentage is a derived output of the curve formula.
- Rule: render the tax as its 0 to 1 value everywhere, and when two surfaces disagree, check which one states the protocol's own unit before picking the fix.

## 2026-11-06 — Review proposals are hypotheses until checked three ways
- Correction: jango saw that some review fixes were wrong and asked for a triple check before changes. Two more of my claims then failed: a memo "no cap" answer rested on one contract grep, and a voting-units fix assumed a read flag that does not exist.
- Rule: before changing code from a review, confirm the symptom in the source, confirm the correct behavior from the authority (contract, live data, sibling client) with file and line, and prove the fix with a test or render. Search the concept across every repo on the path before saying a limit does not exist. An unconfirmed item is reported, not changed.

## 2026-11-16: A shared query key is only as fresh as its liveliest reader
- Correction: removing "static" project and sucker-group polls froze total supply and ownership percentages, because the supply display shared the key and relied on another hook's poll. Review also found retries removed for failures nothing else retries, a shared server answer stacked on a client poll, and a merge that trusted held rows without a time bound.
- Rule: before removing a poll, list every reader of that query key and every field each reads; the reader that shows a moving value owns the refresh. Keep one client retry except for a rate limit. Count staleness as server lifetime plus client interval. Any list kept across refreshes gets a full reload bound.

## 2026-12-04 — Overview Shop artwork size

- User preference: give the artwork more space in the Overview strip, even when fewer items fit.
- Check the narrow and wide card sizes in a browser with enough items to scroll and with the price and quantity controls visible.

## 2026-12-04 — Suggested shop items in the pay card

- Introduce optional purchases with “Paying could also get you”. Pair each quantity and name with its thumbnail. Each suggested row has its own “Add”, including one-row offers.
- Inventory tiles update the same cart shown in the pay card. Keep checkout in the pay card and verify it stays reachable when the layout stacks on mobile.
- User preference: suggested and selected rows share one artwork frame, 56px square below 640px and 64px from there, with a subtle 1px neutral border that also surrounds the missing or broken-art fallback.
- Correction: one Add for the whole offer left no way to take a single item. An Add button sets the selected tier to the displayed target quantity so a repeated press cannot duplicate it.
- Correction: a plan for the whole typed amount offered nothing once the cart held an item that plan would not have picked, so removing a tier or changing the amount over kept items ended the suggestions. Reserve everything the cart holds first (live cost, fresh-only share, eligible credits, stock and the shared 99 slots), then choose extras from what is left. Each offered row names its tier's held plus offered total, so a repeated Add changes nothing. Offer nothing when the amount, stock or slots no longer cover the cart.
- The cart sets the amount until the payer accepts an offer or types over a cart's total. From then the amount is theirs: cart edits keep it, and what it leaves is offered or paid on. The final review alone names that rest as additional project payment, beside the full typed amount it signs.
- Correction: the card explained the rest of a payment as “Additional project payment … becomes shop credit”, a forecast in the payment token. Show the outcome instead, under “You get”: the positive shop credit this payment newly earns, such as “0.2 ETH of shop credits”, for the cart as selected now and also before any item is selected. Never the offer's forecast.
- New credit is max(0, the payment's value in the shop's currency minus the whole cart's live effective cost). It is not net of applied credits and not the wallet's balance: credits held before are not new. `JB721TiersHookLib.prepareMint` adds saved credits to the leftover only for a payer who is the beneficiary, mints nothing without metadata and keeps the whole value, and reverts on any leftover when the collection prevents overspending.
- Promise credit only beside the settled direct quote for the exact amount and cart on screen, with a signed-in payer who is the beneficiary, the active REVOwner shop, known flags, stock, conversion and saved credits, and a cart the hook would accept. Show none for an estimate, a failed or router quote, an exact-payment shop, or a held cart with a problem. Guard this in the planner (`earnedShopCredits` shares `reserveHeldCart` with the suggestions), not only in typed-amount cart validation.
- `JBMultiTerminal._acceptFundsFor` credits an ERC-20's balance change, not the amount named. Only the native token and this chain's USDC, matched by chain and address through `canonicalTokenSymbol`, are taken to arrive as typed. A token that only carries the ticker earns no credit line.
- Print credit with `formatUnits` at the shop's decimals. A rounded figure would promise a different amount, or none.
- “You get at least” belongs to a positive project-token minimum. Credits or items without one read “You get”, including a payment that issues no tokens.
- A cart edit can change what the same payment returns. While the changed cart is quoted, the last direct quote for the same amount, token, route, terminals, shop, payer and tolerance may stay on screen only under “Previous estimate, updating”. It is never “You get at least”, never enables Pay, and no review, metadata or minimum is built from it. Another amount or scope, a failed quote or an error shows no estimate.
- Pay-card rows show one unit's price under the name, small and muted like the Shop, with “each” only above one. A selected row reads the current tier's effective price and the inventory's resolved symbol, never the price stored at Add or a symbol guessed from the payment token, and shows none when the tier is gone or the inventory read failed.

## Confirmed payment amounts

- A router can change currency and refund unused input. Show a destination amount as paid only when the confirmed terminal record and its currency agree. A terminal’s direct issuance also excludes later buyback transfers, so count verified hook movements before reporting tokens received.

## 2026-12-04 — Item detail controls and inventory

- Group the mint, media, details, discount and removal actions in the item detail modal's final Operator actions section. Mint and item management have independent eligibility. Suppress the section only when both are unavailable.
- The item detail's Supply by chain section owns stock counts and unlimited inventory. Keep the quantity control's sold-out state and supply cap.
- On the pay card, selected items belong to You get. Place them directly with the receipt and keep the thumbnail frame, avoiding a separate bordered card or divider against the totals.

## Project audit prompts

- The small outline frames the label while the button keeps a 44px touch target. Align it with the top of the project logo and give the title room below on narrow screens.
- Copy the resolved chain and project ID so a shared prompt identifies the reviewed deployment even after a handle changes. Ask for Revnet-specific checks only when applicable.

## Social share cards

- Judge titles, project art and fact text at a real 320px feed width. Give the project name and purpose more space when the available stats are zero or unknown. Preserve token units and omit a fact that cannot fit legibly.

- When centering a share-card wordmark, measure the painted outer edges at feed and full size. Match the requested brand placement on project cards while giving the project name and art visual priority.

- When a share card should look centered, measure and inspect the visible artwork, wordmark and each line of copy together at feed size. Check the balance of the composition against the requested background.
- When a screenshot chooses an existing slogan variant, share that exact copy and its type treatment with the card. For project metrics, check the actual value and caption hierarchy at feed size.
- Place project metrics in the same text column as their title and tagline when the requested hierarchy groups them. Measure the common left edge and the blank space between description and values at feed size.
- When a card should match the site background, use the same color source as the page canvas and verify computed browser styles against the generated pixels.
- Match related cards by their painted whitespace at full and feed size. Check the artwork-to-signature and description-to-figures gaps separately from alignment.
- A top-aligned title shares the image’s painted top, which can differ from its line box by the font ascent. Verify both the pixels and long-title fit.
- When centering a group relative to artwork, use the artwork alone as its reference. Verify the combined title, description and metrics at feed size and measure both painted centers.
- Verify the font face actually used by visible project content against the live site’s computed family and weight. Rendering the same brand’s proportional face can still change line wrapping and the feel of the card.
- For monospaced card titles, use the fixed glyph width and the available column width to fit real names, then exercise long unbroken and multiword names at feed size.
- Check branded font weights at the intended preview size. For the project tagline, use the site’s Regular face at 500 so its strokes survive downsampling.

## Shop and payment sharing

- The legacy orange yo-yo belongs to Juicebox Money. Retain Revnet’s established payment artwork when adding its receipt share prompt.
- A durable shop item link names its chain, project, collection address and tier. Check the current collection before showing a tier or its public preview.
- Revnet's confirmed receipt uses its double-chevron mark, left-aligned payment metadata and right-aligned actions. Center each minted item's artwork at its natural size with its name directly underneath.
- Item sharing shows Copy link, Post on X and More options. Keep all three available with desktop alternatives when native sharing is absent.
- The payment share sheet previews the actual post first and reuses the confirmed receipt’s minted artwork and captions. A plain payment has a text-only preview. Keep the branded merchandise card for sharing a shop item.
- Show purchased items in one horizontal, keyboard-scrollable strip in receipts and payment shares. Place a one-pixel rectangular border directly on the image with zero padding, retain its natural proportions and keep its caption outside the frame. Check all four edges on both transparent clothing and opaque backgrounds.

- For tier voting weight, use the SDK’s pricing-mode evidence and the immutable AddTier flag when an effective count is ambiguous. Show “Same as price” only for a proven inherited value. Show custom or unresolved values as exact whole units.
- When an earned shop credit and eligible items appear together, describe the choice once above those items. Use the requested introduction “<amount> <symbol> in shop credits you could put toward these:” for any item count.
- Classify PNG artwork by its file signature before sniffing incidental markup in its metadata. Verify the decoded file format and limits, and check the rendered image pixels.
- A payment priced solely by issuance should quote the full beneficiary amount and require it in calldata. Reserve slippage wording and retries for payments where an actual buyback affects the return.
- A payer can intentionally make an identical purchase. After a verified payment receipt, offer “Start a new payment” and run the normal review again. Use the actual held step so an approval alone never claims that a payment settled.

- Keep the exact submitted payment available while its receipt is pending. Count forwarded signatures independently of raw calls, require a fresh fee choice for each quote, and show each destination as confirmed only after checking its own canonical receipt. Exercise the fourth signature, read delays and paid recovery with a simulated wallet.

- Pass the reviewed sender into optional payout fee reads. Keep an unavailable return quiet while preserving known receipts, exact-call consent, and the final check. Aggregate payout activity identifies the sender as the actor. Only destination evidence can identify where funds went.

- Label lifetime payments “total” on project cards. Change their existing design version when the rendered wording changes.

- A terminal quote failure alone cannot identify the wallet’s cash-out policy. Classify the actual holder and active hook before displaying a restriction, and keep separately executable pool sales accessible.

- Filter project permissions by the live owner and exact chain/project scope before combining delegates. An unrelated grant must never supply a displayed permission or role, even when its delegate matches a valid row.

- In payment previews, group the token return and selected shop items before optional Add controls. A small lowercase “and” belongs between a visible token amount and a nonempty selection.

- Show reserved-recipient editing for a stage according to the issuance reserved on each chain. A positive rate with no recipients is precisely when adding a first recipient matters. Verify accrued distributions independently.
