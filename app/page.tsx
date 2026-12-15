"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CHAIN_NAME,
  CONTRACT,
  Entry,
  TxInfo,
  Verdict,
  ensureActiveNetwork,
  fetchClaimsData,
  fetchTransactionInfo,
  getAddressExplorerUrl,
  getTxExplorerUrl,
  isContractConfigured,
  submitClaim,
} from "@/lib/genlayer";
import {
  Eip1193Provider,
  WalletInfo,
  connectWallet,
  discoverWallets,
} from "@/lib/wallets";

const short = (a: string) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : "");

const SAMPLE_CLAIMS = [
  "The Great Wall of China is visible from space with the naked eye.",
  "Bitcoin's protocol caps total supply at 21 million coins.",
  "Python was publicly released before Java.",
];

export default function Home() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [recentTxs, setRecentTxs] = useState<TxInfo[]>([]);
  const [readNotice, setReadNotice] = useState("");
  const [address, setAddress] = useState("");
  const [claim, setClaim] = useState("");
  const [status, setStatus] = useState("");
  const [txHash, setTxHash] = useState("");
  const [txInfo, setTxInfo] = useState<TxInfo | null>(null);
  const [cardTxInfo, setCardTxInfo] = useState<Record<string, TxInfo>>({});
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<"ALL" | Verdict>("ALL");
  const [wallets, setWallets] = useState<WalletInfo[]>([]);
  const [walletPickerOpen, setWalletPickerOpen] = useState(false);
  const [selectedProvider, setSelectedProvider] = useState<Eip1193Provider | null>(null);

  const configured = isContractConfigured();

  const load = useCallback(async () => {
    if (!configured) {
      setLoading(false);
      return;
    }
    try {
      const data = await fetchClaimsData();
      setEntries(data.entries);
      setRecentTxs(data.recentTxs);
      setReadNotice(data.readNotice);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      setStatus("Read failed: " + msg);
    } finally {
      setLoading(false);
    }
  }, [configured]);

  useEffect(() => {
    load();
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => {
    let cancelled = false;
    discoverWallets().then((list) => {
      if (cancelled) return;
      setWallets(list);
      // Restore a previous session only when there is exactly one wallet.
      // With several wallets installed, defaulting to window.ethereum (usually
      // MetaMask) would hide the picker and make OKX impossible to choose.
      if (list.length === 1) {
        const provider = list[0].provider;
        setSelectedProvider(provider);
        provider
          .request({ method: "eth_accounts" })
          .then((accounts) => {
            const acc = accounts as string[];
            if (acc?.[0]) setAddress(acc[0]);
          })
          .catch(() => {});
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!selectedProvider) return;
    const eth = selectedProvider;

    const onAccountsChanged = (...args: unknown[]) => {
      const list = args[0] as string[] | undefined;
      setAddress(list?.[0] || "");
    };
    eth.on?.("accountsChanged", onAccountsChanged);
    return () => {
      eth.removeListener?.("accountsChanged", onAccountsChanged);
    };
  }, [selectedProvider]);

  const stats = useMemo(
    () => ({
      total: entries.length,
      t: entries.filter((e) => e.verdict === "TRUE").length,
      f: entries.filter((e) => e.verdict === "FALSE").length,
      u: entries.filter((e) => e.verdict === "UNCERTAIN").length,
    }),
    [entries]
  );

  const filteredEntries = useMemo(
    () => (filter === "ALL" ? entries : entries.filter((e) => e.verdict === filter)),
    [entries, filter]
  );

  const connectWith = async (provider: Eip1193Provider) => {
    setWalletPickerOpen(false);
    try {
      const acc = await connectWallet(provider);
      setAddress(acc);
      setSelectedProvider(provider);
      await ensureActiveNetwork(provider);
      setStatus("");
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      setStatus("Wallet connection failed: " + msg);
    }
  };

  const connect = async () => {
    let list = wallets;
    if (list.length === 0) {
      list = await discoverWallets();
      setWallets(list);
    }
    if (list.length === 0) {
      setStatus("Please install OKX Wallet or an EVM-compatible wallet.");
      return;
    }
    if (list.length === 1) {
      await connectWith(list[0].provider);
      return;
    }
    setWalletPickerOpen(true);
  };

  const toggleWalletPicker = async () => {
    if (walletPickerOpen) {
      setWalletPickerOpen(false);
      return;
    }
    // Refresh the list so a newly installed OKX Wallet shows up immediately.
    setWallets(await discoverWallets());
    setWalletPickerOpen(true);
  };

  const submit = async () => {
    if (!claim.trim() || !address || !configured) return;
    setBusy(true);
    setTxHash("");
    setTxInfo(null);
    setStatus("Waiting for wallet signature…");
    try {
      const hash = await submitClaim(
        address,
        claim.trim(),
        (h) => {
          setTxHash(h);
          setStatus(`Tx sent ${short(h)} · validators reaching consensus…`);
        },
        selectedProvider ?? undefined
      );
      setTxHash(hash);
      setStatus("✅ Consensus reached and stored on-chain.");
      setClaim("");
      await load();
      try {
        setTxInfo(await fetchTransactionInfo(hash));
      } catch {}
    } catch (e: unknown) {
      const err = e as { shortMessage?: string; message?: string };
      setStatus("❌ " + (err?.shortMessage || err?.message || String(e)));
    } finally {
      setBusy(false);
    }
  };

  const inspectTx = async () => {
    if (!txHash) return;
    try {
      setTxInfo(await fetchTransactionInfo(txHash));
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      setStatus("Could not inspect tx: " + msg);
    }
  };

  const inspectCardTx = async (hash: string) => {
    if (cardTxInfo[hash]) {
      setCardTxInfo((prev) => {
        const next = { ...prev };
        delete next[hash];
        return next;
      });
      return;
    }
    try {
      const info = await fetchTransactionInfo(hash);
      setCardTxInfo((prev) => ({ ...prev, [hash]: info }));
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      setStatus("Could not inspect tx: " + msg);
    }
  };

  const copyContract = async () => {
    if (!configured) return;
    try {
      await navigator.clipboard.writeText(CONTRACT);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {}
  };

  const pct = (count: number) => (stats.total > 0 ? `${(count / stats.total) * 100}%` : "0%");

  return (
    <main>
      <header>
        <div className="brand">
          <span className="logo">◆</span>
          <span>ClaimCheck</span>
        </div>
        <div className="right">
          <span className="pill">
            <i /> {CHAIN_NAME}
          </span>
          <button className="ghost" onClick={load} disabled={loading || !configured}>
            Refresh
          </button>
          <div className="wallet-connect">
            {address ? (
              <button
                className="pill pill-button"
                onClick={toggleWalletPicker}
                title="Change wallet"
                aria-label="Change wallet"
              >
                {short(address)} <span className="pill-caret">▾</span>
              </button>
            ) : (
              <button className="primary" onClick={connect}>
                Connect wallet
              </button>
            )}
            {walletPickerOpen && (
              <div className="wallet-picker">
                <div className="wallet-picker-title">Choose a wallet</div>
                {wallets.map((w) => (
                  <button
                    key={w.id}
                    className="wallet-option"
                    onClick={() => connectWith(w.provider)}
                  >
                    {w.icon ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={w.icon} alt="" width={18} height={18} />
                    ) : (
                      <span className="wallet-option-dot" />
                    )}
                    <span>{w.name}</span>
                  </button>
                ))}
                <button
                  className="ghost wallet-picker-cancel"
                  onClick={() => setWalletPickerOpen(false)}
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      <section className="hero">
        <h1>
          Fact-checking by <em>validator consensus</em>
        </h1>
        <p>
          Submit any factual claim. Multiple GenLayer validators independently query an LLM,
          agree on the verdict through Optimistic Democracy, and record the result on-chain.
        </p>
      </section>

      {!configured && (
        <section className="card notice">
          <strong>Contract address not configured.</strong> Deploy{" "}
          <code>contracts/claim_check.py</code> to {CHAIN_NAME}, then set{" "}
          <code>NEXT_PUBLIC_CONTRACT_ADDRESS</code> in <code>.env</code> (or Vercel
          Environment Variables).
        </section>
      )}

      {readNotice && (
        <section className="card notice">
          <strong>Bradbury RPC note:</strong> {readNotice}
        </section>
      )}

      <section className="stats">
        <div className="card">
          <b>{stats.total}</b>
          <span>Total checked</span>
        </div>
        <div className="card t">
          <b>{stats.t}</b>
          <span>True</span>
        </div>
        <div className="card f">
          <b>{stats.f}</b>
          <span>False</span>
        </div>
        <div className="card u">
          <b>{stats.u}</b>
          <span>Uncertain</span>
        </div>
      </section>

      {stats.total > 0 && (
        <div className="ratio-bar" aria-label="Verdict breakdown">
          <div className="ratio-t" style={{ width: pct(stats.t) }} />
          <div className="ratio-f" style={{ width: pct(stats.f) }} />
          <div className="ratio-u" style={{ width: pct(stats.u) }} />
        </div>
      )}

      <section className="card">
        <div className="samples">
          {SAMPLE_CLAIMS.map((sample) => (
            <button
              key={sample}
              type="button"
              className="chip"
              onClick={() => setClaim(sample)}
              disabled={busy}
            >
              Try: {sample.slice(0, 42)}…
            </button>
          ))}
        </div>
        <textarea
          value={claim}
          maxLength={280}
          placeholder="e.g. The Great Wall of China is visible from space with the naked eye."
          onChange={(e) => setClaim(e.target.value)}
        />
        <div className="row">
          <small className="muted">{claim.length}/280 characters</small>
          <button
            className="primary"
            disabled={busy || !address || !claim.trim() || !configured}
            onClick={submit}
          >
            {busy
              ? "Reaching consensus…"
              : !configured
              ? "Configure contract first"
              : address
              ? "Check claim"
              : "Connect wallet first"}
          </button>
        </div>
        {status && (
          <div className="status">
            <div className="status-top">
              <span>{status}</span>
              {txHash && (
                <div className="status-actions">
                  <button type="button" className="ghost" onClick={inspectTx}>
                    Inspect tx
                  </button>
                  <a href={getTxExplorerUrl(txHash)} target="_blank" rel="noreferrer">
                    View on Explorer ↗
                  </a>
                </div>
              )}
            </div>
            {txInfo && (
              <div className="tx-meta">
                <span>
                  Status: <strong>{txInfo.status}</strong>
                </span>
                <span>
                  Result: <strong>{txInfo.executionResult}</strong>
                </span>
                {txInfo.validators !== null && (
                  <span>
                    Validators: <strong>{txInfo.validators}</strong>
                  </span>
                )}
                <span>
                  Hash: <code>{short(txInfo.hash)}</code>
                </span>
              </div>
            )}
          </div>
        )}
      </section>

      <div className="feed-header">
        <h2>Live feed</h2>
        <div className="filters">
          {(["ALL", "TRUE", "FALSE", "UNCERTAIN"] as const).map((item) => (
            <button
              key={item}
              type="button"
              className={`filter-btn ${filter === item ? "active" : ""}`}
              onClick={() => setFilter(item)}
            >
              {item}
            </button>
          ))}
        </div>
      </div>

      {loading && <p className="muted">Loading claims from {CHAIN_NAME}…</p>}
      {!loading && configured && filteredEntries.length === 0 && recentTxs.length === 0 && (
        <p className="muted">No claims found for this filter yet — submit one above.</p>
      )}

      {recentTxs.length > 0 && filteredEntries.length === 0 && (
        <div className="feed">
          {recentTxs.map((tx) => (
            <article className="card" key={tx.hash}>
              <div className="entry-top">
                <span className="badge TRUE">{tx.status}</span>
                <div className="entry-meta">
                  {tx.sender && <small className="muted">by {short(tx.sender)}</small>}
                  <a
                    className="tx-link"
                    href={getTxExplorerUrl(tx.hash)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    tx {short(tx.hash)} ↗
                  </a>
                </div>
              </div>
              <div className="tx-meta">
                <span>
                  Result: <strong>{tx.executionResult}</strong>
                </span>
                {tx.validators !== null && (
                  <span>
                    Validators: <strong>{tx.validators}</strong>
                  </span>
                )}
                <span>
                  Hash: <code>{tx.hash}</code>
                </span>
              </div>
            </article>
          ))}
        </div>
      )}

      <div className="feed">
        {filteredEntries.map((e, i) => {
          const inspected = e.tx ? cardTxInfo[e.tx] : undefined;
          return (
            <article className="card" key={`${e.by}-${e.claim}-${i}`}>
              <div className="entry-top">
                <span className={`badge ${e.verdict}`}>{e.verdict}</span>
                <div className="entry-meta">
                  <small className="muted">by {short(e.by)}</small>
                  {e.tx && (
                    <>
                      <a
                        className="tx-link"
                        href={getTxExplorerUrl(e.tx)}
                        target="_blank"
                        rel="noreferrer"
                      >
                        tx {short(e.tx)} ↗
                      </a>
                      <button
                        type="button"
                        className="ghost mini"
                        onClick={() => inspectCardTx(e.tx!)}
                      >
                        {inspected ? "Hide tx" : "Inspect tx"}
                      </button>
                    </>
                  )}
                </div>
              </div>
              <p className="claim">{e.claim}</p>
              <p className="muted">{e.reason}</p>
              {inspected && (
                <div className="tx-meta">
                  <span>
                    Status: <strong>{inspected.status}</strong>
                  </span>
                  <span>
                    Result: <strong>{inspected.executionResult}</strong>
                  </span>
                  {inspected.validators !== null && (
                    <span>
                      Validators: <strong>{inspected.validators}</strong>
                    </span>
                  )}
                  <span>
                    Hash: <code>{inspected.hash}</code>
                  </span>
                </div>
              )}
            </article>
          );
        })}
      </div>

      <footer>
        <span className="footer-contract">
          Contract:{" "}
          {configured ? (
            <>
              <a href={getAddressExplorerUrl(CONTRACT)} target="_blank" rel="noreferrer">
                <code>{CONTRACT}</code> ↗
              </a>
              <button type="button" className="ghost" onClick={copyContract}>
                {copied ? "Copied!" : "Copy"}
              </button>
            </>
          ) : (
            <code>Not configured</code>
          )}
        </span>
        <span>Powered by GenLayer Optimistic Democracy</span>
      </footer>
    </main>
  );
}
