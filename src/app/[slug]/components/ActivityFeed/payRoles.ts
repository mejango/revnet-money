import type { Address } from "viem";

// Pure pay-role copy shared by the project and account rows and the compact
// homepage feed. No runtime imports: the homepage must not load a row renderer
// to format roles.

/**
 * Who funded a pay and who it was for, as far as the indexed evidence shows.
 * `lead` is absent when nothing supports naming a funder; `recipient` is absent
 * when the beneficiary is unknown.
 */
export type PayAttribution = {
  lead?:
    | { kind: "payer" | "via" | "router" | "croptop"; address: Address }
    | { kind: "fee" | "payout"; projectId: number };
  recipient?: Address;
  /** The pay's raw issued count was positive, even when it formats to 0. */
  issued: boolean;
};

/** Text, or an account to link: by its `label` when it has a name, else as an address. */
export type RolePart = string | { address: Address; label?: string };

type Entry = {
  type: string;
  beneficiary?: Address;
  attribution?: PayAttribution;
  also?: Entry[];
};

function leadParts(lead: PayAttribution["lead"]): RolePart[] {
  switch (lead?.kind) {
    case "payer":
      return ["paid by ", { address: lead.address }];
    case "via":
      return ["via ", { address: lead.address }];
    case "router":
      return ["via ", { address: lead.address, label: "Juicebox Router" }];
    case "croptop":
      return ["via ", { address: lead.address, label: "Croptop" }];
    case "fee":
      return [`fee from project #${lead.projectId}`];
    case "payout":
      return [`payout from project #${lead.projectId}`];
    default:
      return [];
  }
}

/** Only the pay's own positive issuance supports "tokens to"; otherwise the role is just named. */
function recipientParts(pay: Entry): RolePart[] {
  const recipient = pay.attribution?.recipient;
  const lead = pay.attribution?.lead;
  if (lead?.kind === "payer" && lead.address.toLowerCase() === recipient?.toLowerCase()) return [];
  return recipient
    ? [pay.attribution?.issued ? "tokens to " : "beneficiary ", { address: recipient }]
    : [];
}

const joined = (...groups: RolePart[][]): RolePart[] =>
  groups
    .filter((group) => group.length)
    .flatMap((group, index) => (index ? [", ", ...group] : group));

/** Every group opens with text. */
const capitalized = (parts: RolePart[]): RolePart[] =>
  typeof parts[0] === "string"
    ? [parts[0].replace(/^./, (first) => first.toUpperCase()), ...parts.slice(1)]
    : parts;

/**
 * The pay roles of a row and its same-tx companions.
 * - `row`: a lone pay's "Paid by <payer>, tokens to <recipient>", or the one
 *   lead several pays share. Empty when there is no pay, nothing is known, or
 *   the pays' leads differ.
 * - `legLead`: the lead a pay's own fragment must carry because the leads differ.
 * - `leg`: `legLead` plus the recipient, for fragments that do not already name
 *   who each of several pays was for.
 */
export function payRoles(event: Entry) {
  const pays = [event, ...(event.also ?? [])].filter((entry) => entry.type === "in");
  const leadKey = (pay: Entry) => JSON.stringify(pay.attribution?.lead ?? null).toLowerCase();
  const mixed = pays.some((pay) => leadKey(pay) !== leadKey(pays[0]));
  const lead = mixed ? [] : leadParts(pays[0]?.attribution?.lead);
  const legLead = (entry: Entry): RolePart[] =>
    mixed && entry.type === "in" ? leadParts(entry.attribution?.lead) : [];
  return {
    row: capitalized(pays.length === 1 ? joined(lead, recipientParts(pays[0])) : lead),
    legLead,
    leg: (entry: Entry): RolePart[] =>
      pays.length > 1 && entry.type === "in" ? joined(legLead(entry), recipientParts(entry)) : [],
  };
}

/**
 * Every account the rows can name, lower-cased and deduped, for one profile lookup.
 * ponytail: takes each folded entry's accounts whether or not its fragment shows
 * them; a few spare lookups cost less than mirroring the row's display rules.
 */
export function displayedAddresses(events: Entry[]): Address[] {
  const seen = new Set<string>();
  for (const event of events) {
    for (const entry of [event, ...(event.also ?? [])]) {
      const lead = entry.attribution?.lead;
      const named = [
        entry.type === "in" ? entry.attribution?.recipient : entry.beneficiary,
        lead?.kind === "payer" || lead?.kind === "via" ? lead.address : undefined,
      ];
      for (const address of named) if (address) seen.add(address.toLowerCase());
    }
  }
  return [...seen] as Address[];
}
