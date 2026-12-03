# ClaimCheck — GenLayer AI Fact-Checker

Decentralized AI fact-checking dashboard built on **GenLayer Bradbury Testnet** (`genlayer-js` + Next.js 14).

Users submit a factual claim via MetaMask; an Intelligent Contract (`contracts/claim_check.py`) prompts LLMs inside `gl.nondet.exec_prompt`, reaches multi-validator consensus using `gl.eq_principle.prompt_comparative`, and stores the verdict (`TRUE`, `FALSE`, or `UNCERTAIN`) plus reasoning on-chain.

## Project Structure

- `contracts/claim_check.py` — GenLayer Intelligent Contract (`ClaimCheck`)
- `lib/genlayer.ts` — `genlayer-js` client for Bradbury Testnet (`id: 4221`), automatic network switching, fee estimation, and transaction finality checks
- `app/page.tsx` — Dashboard UI (stats, verdict breakdown bar, sample claims, submit form, filterable live feed)

## 1. Lint & Deploy the Contract (GenLayer VS Code Extension)

1. Open this folder in VS Code and install the **GenLayer VS Code Extension** (`genlayer.genlayer`).
2. Install Python 3.8+ and `pip install genvm-linter` if prompted by the extension.
3. Open `contracts/claim_check.py` and select **Studionet** (or **Localnet**) as the target network in the GenLayer VS Code Extension.
   - Note: Line 1 pins `# { "Depends": "py-genlayer:1jb45aa8ynh2a9c9xn3b7qqh8sm5q93hwfp7jqmwsfhh8jpz09h6" }` because live GenVM nodes reject `:latest` / `:test` in non-debug mode.
   - Also note: the default public Bradbury Rollup RPC (`https://rpc.testnet-chain.genlayer.com`) does not expose `gen_*` methods (`gen_call`, `gen_getContractSchema`), so use **Studionet** (or supply a custom GenLayer Node RPC URL via `NEXT_PUBLIC_GENLAYER_RPC_URL`).
4. Deploy `contracts/claim_check.py` from the **Run and Debug** panel in VS Code (or via [GenLayer Studio](https://studio.genlayer.com)) and copy the deployed contract address (`0x...`).

## 2. Configure & Run Frontend Locally

1. Create `.env.local` from `.env.example`:
   ```bash
   cp .env.example .env.local
   ```
2. Set your deployed contract address:
   ```env
   NEXT_PUBLIC_CONTRACT_ADDRESS=0xYourDeployedContractAddress
   ```
3. Install dependencies and start the dev server:
   ```bash
   npm install
   npm run dev
   ```
4. Open `http://localhost:3000`, connect MetaMask (the app automatically prompts to switch/add **GenLayer Bradbury Testnet**, Chain ID `4221`), and submit a few test claims using testnet `GEN` from the GenLayer faucet.

## 3. Deploy to Vercel

1. Push this repository to GitHub.
2. Import the repository in [Vercel](https://vercel.com).
3. Add the Environment Variable `NEXT_PUBLIC_CONTRACT_ADDRESS` with your deployed contract address.
4. Deploy and verify the live website.

## 4. GenLayer Project Explorer Submission Reference

- **Project name:** ClaimCheck
- **Primary tag:** `AI & Agents`
- **One-liner:** AI fact-checker where GenLayer validators reach consensus on claim verdicts, stored on-chain with a live dashboard.
- **Description:** ClaimCheck lets anyone submit a short claim and get a verdict (`TRUE`, `FALSE`, or `UNCERTAIN`) with a concise reason. Its Intelligent Contract queries LLMs across multiple validators and uses GenLayer's comparative equivalence principle (`gl.eq_principle.prompt_comparative`) to reach consensus. The Next.js dashboard connects via MetaMask to GenLayer Bradbury Testnet, estimates transaction fees, submits claims on-chain, and displays live stats and a filterable feed.
- **Expected verification outcome:** After submitting a claim and signing in MetaMask, the status updates to `"Consensus reached and stored on-chain."`, a new entry with verdict and reason appears in the Live feed, and the stats counters increment.
