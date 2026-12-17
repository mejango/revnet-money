"use client";

import { jbCenterRpcTransport } from "@/lib/jbcenter-rpc";
import { createPublicClient, type Chain, type PublicClient } from "viem";
import { usePublicClient } from "wagmi";

const clients = new Map<number, PublicClient>();

function payClient(chain: Chain): PublicClient {
  let client = clients.get(chain.id);
  if (!client) {
    client = createPublicClient({
      chain,
      batch: { multicall: true },
      transport: jbCenterRpcTransport(chain.id, "first"),
    }) as PublicClient;
    clients.set(chain.id, client);
  }
  return client;
}

/** `client`'s chain, read ahead of the page's other reads. */
export function payPublicClient(client: PublicClient): PublicClient {
  return client.chain ? payClient(client.chain) : client;
}

/** The client for the reads a payer waits on: the same RPC, ahead of the page's other reads. */
export function usePayPublicClient(chainId: number | undefined): PublicClient | undefined {
  const client = usePublicClient({ chainId }) as PublicClient | undefined;
  return client && payPublicClient(client);
}
