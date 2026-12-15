import { abi, createClient, isSuccessful } from "genlayer-js";
import { localnet, studioDevnet, studionet, testnetBradbury } from "genlayer-js/chains";
import type { TransactionHash } from "genlayer-js/types";

export const CONTRACT = (process.env.NEXT_PUBLIC_CONTRACT_ADDRESS || "").trim() as `0x${string}`;

const NETWORK_KEY = (process.env.NEXT_PUBLIC_GENLAYER_NETWORK || "studionet").trim();
const CUSTOM_RPC_URL = (process.env.NEXT_PUBLIC_GENLAYER_RPC_URL || "").trim();

const CHAINS = {
  testnetBradbury,
  studionet,
  studioDevnet,
  localnet,
} as const;

type SupportedNetwork = keyof typeof CHAINS;

const ACTIVE_NETWORK_KEY: SupportedNetwork =
  NETWORK_KEY in CHAINS ? (NETWORK_KEY as SupportedNetwork) : "studionet";
const baseChain = CHAINS[ACTIVE_NETWORK_KEY];

export const ACTIVE_CHAIN = CUSTOM_RPC_URL
  ? {
      ...baseChain,
      rpcUrls: {
        ...baseChain.rpcUrls,
        default: { http: [CUSTOM_RPC_URL] },
      },
    }
  : baseChain;

export const CHAIN_NAME = ACTIVE_CHAIN.name;
export const CHAIN_ID = ACTIVE_CHAIN.id;

// genlayer-js still ships the retired "genlayer-explorer.vercel.app" URL for
// studionet, which returns 503 and never shows studio transactions. Point each
// network at the explorer that actually indexes it.
const EXPLORER_OVERRIDES: Partial<Record<SupportedNetwork, string>> = {
  studionet: "https://explorer-studio.genlayer.com",
  studioDevnet: "https://explorer-studio.genlayer.com",
  testnetBradbury: "https://scan.testnet-chain.genlayer.com",
};
const EXPLORER_OVERRIDE = (process.env.NEXT_PUBLIC_GENLAYER_EXPLORER_URL || "").trim();

export const EXPLORER_URL = (
  EXPLORER_OVERRIDE ||
  EXPLORER_OVERRIDES[ACTIVE_NETWORK_KEY] ||
  ACTIVE_CHAIN.blockExplorers?.default?.url ||
  "https://explorer-studio.genlayer.com"
).replace(/\/$/, "");

export function getTxExplorerUrl(hash: string): string {
  return `${EXPLORER_URL}/tx/${hash}`;
}

export function getAddressExplorerUrl(address: string): string {
  return `${EXPLORER_URL}/address/${address}`;
}

export function isContractConfigured(): boolean {
  return /^0x[0-9a-fA-F]{40}$/.test(CONTRACT);
}

const readClient = createClient({ chain: ACTIVE_CHAIN });

export type Verdict = "TRUE" | "FALSE" | "UNCERTAIN";

export type Entry = {
  claim: string;
  verdict: Verdict;
  reason: string;
  by: string;
  tx?: string;
};

export type TxInfo = {
  hash: string;
  status: string;
  executionResult: string;
  validators: number | null;
  sender?: string;
};

export type ClaimsLoadResult = {
  entries: Entry[];
  recentTxs: TxInfo[];
  readNotice: string;
};

type Eip1193Provider = {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
  removeListener?: (event: string, listener: (...args: unknown[]) => void) => void;
};

type StudioTxSummary = {
  hash?: string;
  from_address?: string;
  txExecutionResultName?: string;
  data?: {
    calldata?: string;
  };
};

function decodeBase64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

async function fetchStudioClaimTxHashes(): Promise<
  Array<{ hash: string; by: string; claim: string }>
> {
  if (!ACTIVE_CHAIN.isStudio || !isContractConfigured()) return [];
  try {
    const rawList = (await (readClient as unknown as {
      request: (args: { method: string; params: unknown[] }) => Promise<unknown>;
    }).request({
      method: "sim_getTransactionsForAddress",
      params: [CONTRACT],
    })) as StudioTxSummary[];

    if (!Array.isArray(rawList)) return [];

    const out: Array<{ hash: string; by: string; claim: string }> = [];
    for (const item of rawList) {
      if (!item?.hash || !item?.data?.calldata) continue;
      if (item.txExecutionResultName && item.txExecutionResultName !== "FINISHED_WITH_RETURN") {
        continue;
      }
      try {
        const decoded = abi.calldata.decode(decodeBase64ToBytes(item.data.calldata));
        if (decoded instanceof Map) {
          const fn = decoded.get("");
          const args = decoded.get("args");
          if (fn === "check_claim" && Array.isArray(args) && typeof args[0] === "string") {
            out.push({
              hash: String(item.hash),
              by: String(item.from_address || "").toLowerCase(),
              claim: args[0].trim().slice(0, 280),
            });
          }
        }
      } catch {
        // Ignore unparseable calldata entries
      }
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchNetworkRecentTxs(): Promise<TxInfo[]> {
  if (ACTIVE_CHAIN.isStudio || !isContractConfigured()) return [];
  const consensusAddr = ACTIVE_CHAIN.consensusMainContract?.address;
  if (!consensusAddr) return [];

  try {
    const rpcClient = readClient as unknown as {
      request: (args: { method: string; params: unknown[] }) => Promise<unknown>;
    };
    const blockHex = (await rpcClient.request({
      method: "eth_blockNumber",
      params: [],
    })) as string;
    const latest = BigInt(blockHex);
    const fromBlock = `0x${(latest > 25000n ? latest - 25000n : 0n).toString(16)}`;
    const paddedRecipient = `0x000000000000000000000000${CONTRACT.slice(2).toLowerCase()}`;

    const logs = (await rpcClient.request({
      method: "eth_getLogs",
      params: [
        {
          address: consensusAddr,
          fromBlock,
          toBlock: "latest",
          topics: [null, null, paddedRecipient],
        },
      ],
    })) as Array<{ topics?: string[] }>;

    if (!Array.isArray(logs) || logs.length === 0) return [];

    const txIds = logs
      .map((l) => l.topics?.[1])
      .filter((id): id is string => Boolean(id))
      .slice(-15)
      .reverse();

    const infos = await Promise.all(
      txIds.map((txId) => fetchTransactionInfo(txId).catch(() => null))
    );
    return infos.filter((x): x is TxInfo => x !== null);
  } catch {
    return [];
  }
}

export async function ensureActiveNetwork(ethereum: Eip1193Provider): Promise<void> {
  const targetChainId = `0x${ACTIVE_CHAIN.id.toString(16)}`;
  const currentChainId = await ethereum.request({ method: "eth_chainId" });
  if (String(currentChainId).toLowerCase() === targetChainId.toLowerCase()) {
    return;
  }

  try {
    await ethereum.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: targetChainId }],
    });
  } catch (err: unknown) {
    const code = (err as { code?: number })?.code;
    if (code === 4902) {
      await ethereum.request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId: targetChainId,
            chainName: ACTIVE_CHAIN.name,
            rpcUrls: [...ACTIVE_CHAIN.rpcUrls.default.http],
            nativeCurrency: ACTIVE_CHAIN.nativeCurrency,
            blockExplorerUrls: [EXPLORER_URL],
          },
        ],
      });
    } else {
      throw err;
    }
  }
}

export async function fetchClaims(): Promise<Entry[]> {
  const { entries } = await fetchClaimsData();
  return entries;
}

export async function fetchClaimsData(): Promise<ClaimsLoadResult> {
  if (!isContractConfigured()) {
    return { entries: [], recentTxs: [], readNotice: "" };
  }

  try {
    const [res, txMatches] = await Promise.all([
      readClient.readContract({
        address: CONTRACT,
        functionName: "get_claims",
        args: [],
      }),
      fetchStudioClaimTxHashes(),
    ]);

    const parsed = JSON.parse(String(res || "[]"));
    if (!Array.isArray(parsed)) {
      return { entries: [], recentTxs: [], readNotice: "" };
    }

    const remaining = [...txMatches];
    const entries = parsed.map((entry: Entry) => {
      if (entry.tx) return entry;
      const byLower = String(entry.by || "").toLowerCase();
      const claimKey = String(entry.claim || "").trim().slice(0, 280);
      const idx = remaining.findIndex(
        (t) => t.claim === claimKey && (!t.by || t.by === byLower)
      );
      if (idx !== -1) {
        const [matched] = remaining.splice(idx, 1);
        return { ...entry, tx: matched.hash };
      }
      return entry;
    });

    return { entries, recentTxs: [], readNotice: "" };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    const isGenCallMissing = msg.toLowerCase().includes("gen_call");
    const recentTxs = await fetchNetworkRecentTxs();

    if (isGenCallMissing) {
      return {
        entries: [],
        recentTxs,
        readNotice:
          "Default Bradbury rollup RPC does not expose gen_call for reading contract state (genlayer-js#238). Set NEXT_PUBLIC_GENLAYER_RPC_URL to a GenLayer Node RPC supporting gen_call to load the full AI verdict feed; write transactions and on-chain tx inspection work normally.",
      };
    }

    throw err;
  }
}

export async function fetchTransactionInfo(hash: string): Promise<TxInfo> {
  const tx = (await readClient.getTransaction({
    hash: hash as TransactionHash,
  })) as Record<string, unknown> | null;
  if (!tx) {
    throw new Error("Transaction not found on RPC.");
  }
  const rawValidators = tx.num_of_initial_validators ?? tx.numOfInitialValidators;
  const validators =
    typeof rawValidators === "number"
      ? rawValidators
      : typeof rawValidators === "string" && rawValidators !== ""
      ? Number(rawValidators)
      : null;

  return {
    hash: String(tx.hash ?? tx.txId ?? hash),
    status: String(tx.statusName ?? tx.status ?? "UNKNOWN"),
    executionResult: String(tx.txExecutionResultName ?? tx.txExecutionResult ?? "PENDING"),
    validators: validators !== null && Number.isFinite(validators) ? validators : null,
    sender: tx.sender ? String(tx.sender) : tx.from_address ? String(tx.from_address) : undefined,
  };
}

export async function submitClaim(
  address: string,
  claim: string,
  onHash: (hash: string) => void,
  provider?: Eip1193Provider
): Promise<string> {
  if (!isContractConfigured()) {
    throw new Error("Contract address is not configured. Set NEXT_PUBLIC_CONTRACT_ADDRESS in .env.");
  }

  const ethereum =
    provider ?? (window as unknown as { ethereum?: Eip1193Provider }).ethereum;
  if (!ethereum) {
    throw new Error("Please install MetaMask or an EVM-compatible wallet.");
  }

  await ensureActiveNetwork(ethereum);

  const client = createClient({
    chain: ACTIVE_CHAIN,
    account: address as `0x${string}`,
    provider: ethereum as never,
  });

  let fees:
    | {
        distribution: Awaited<ReturnType<typeof client.estimateTransactionFees>>["distribution"];
        messageAllocations?: Awaited<
          ReturnType<typeof client.estimateTransactionFeesForWrite>
        >["messageAllocations"];
        feeValue: bigint;
      }
    | undefined;

  const policy = await readClient.getCurrentFeePolicy().catch(() => null);
  if (policy?.enabled) {
    try {
      const estimate = await client.estimateTransactionFeesForWrite({
        account: client.account,
        address: CONTRACT,
        functionName: "check_claim",
        args: [claim],
      });
      fees = {
        distribution: estimate.distribution,
        messageAllocations: estimate.messageAllocations,
        feeValue: estimate.feeValue,
      };
    } catch {
      const fallback = await readClient.estimateTransactionFees({
        leaderTimeunitsAllocation: 100n,
        validatorTimeunitsAllocation: 200n,
      });
      fees = {
        distribution: fallback.distribution,
        feeValue: fallback.feeValue,
      };
    }
  }

  const hash = (await client.writeContract({
    address: CONTRACT,
    functionName: "check_claim",
    args: [claim],
    value: 0n,
    ...(fees ? { fees } : {}),
  })) as TransactionHash;

  onHash(String(hash));

  const receipt = await readClient.waitForTransactionReceipt({
    hash,
    waitUntil: "decided",
    retries: 80,
    interval: 3000,
  });

  if (!isSuccessful(receipt)) {
    throw new Error(
      `Consensus failed (${receipt.statusName ?? receipt.status} / ${receipt.txExecutionResultName ?? "ERROR"})`
    );
  }

  return String(hash);
}
