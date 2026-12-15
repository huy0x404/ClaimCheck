export type Eip1193Provider = {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
  removeListener?: (event: string, listener: (...args: unknown[]) => void) => void;
};

export type WalletInfo = {
  id: string;
  name: string;
  provider: Eip1193Provider;
  icon?: string;
};

type LegacyProvider = Eip1193Provider & {
  isMetaMask?: boolean;
  isOkxWallet?: boolean;
  providers?: Eip1193Provider[];
};

type Eip6963Detail = {
  info: { uuid: string; name: string; icon?: string; rdns?: string };
  provider: Eip1193Provider;
};

function legacyName(provider: Eip1193Provider): string {
  const p = provider as LegacyProvider;
  if (p.isOkxWallet) return "OKX Wallet";
  if (p.isMetaMask) return "MetaMask";
  return "Injected wallet";
}

/**
 * Discover injected wallets from both the OKX/MetaMask global injections and
 * the EIP-6963 provider announcements. Returns a deduplicated list so a
 * wallet announced through several channels appears only once.
 */
export function discoverWallets(): Promise<WalletInfo[]> {
  return new Promise((resolve) => {
    const found: WalletInfo[] = [];

    const add = (info: WalletInfo) => {
      const duplicate = found.find(
        (w) =>
          w.provider === info.provider ||
          w.id.toLowerCase() === info.id.toLowerCase() ||
          (info.name !== "Injected wallet" &&
            w.name.toLowerCase() === info.name.toLowerCase())
      );
      if (duplicate) {
        if (duplicate.name === "Injected wallet" && info.name !== "Injected wallet") {
          duplicate.name = info.name;
        }
        if (!duplicate.icon && info.icon) duplicate.icon = info.icon;
        return;
      }
      found.push(info);
    };

    // Legacy injections: OKX exposes window.okxwallet, MetaMask window.ethereum.
    const w = window as unknown as {
      ethereum?: LegacyProvider;
      okxwallet?: Eip1193Provider;
    };
    if (w.okxwallet) {
      add({ id: "okxwallet", name: "OKX Wallet", provider: w.okxwallet });
    }
    if (w.ethereum) {
      const providers = w.ethereum.providers ?? [w.ethereum];
      providers.forEach((provider, i) => {
        add({ id: `injected-${i}`, name: legacyName(provider), provider });
      });
    }

    // EIP-6963 discovery (OKX Wallet, Rainbow, Coinbase, etc.).
    const onAnnounce = (event: Event) => {
      const detail = (event as CustomEvent<Eip6963Detail>).detail;
      if (!detail?.provider) return;
      add({
        id: detail.info.rdns || detail.info.uuid || detail.info.name,
        name: detail.info.name,
        provider: detail.provider,
        icon: detail.info.icon,
      });
    };
    window.addEventListener("eip6963:announceProvider", onAnnounce);
    window.dispatchEvent(new Event("eip6963:requestProvider"));

    // Wallets respond asynchronously to the request event.
    setTimeout(() => {
      window.removeEventListener("eip6963:announceProvider", onAnnounce);
      resolve(found);
    }, 150);
  });
}

export async function connectWallet(provider: Eip1193Provider): Promise<string> {
  const accounts = (await provider.request({ method: "eth_requestAccounts" })) as string[];
  const address = accounts?.[0];
  if (!address) throw new Error("No account returned from the wallet.");
  return address;
}
