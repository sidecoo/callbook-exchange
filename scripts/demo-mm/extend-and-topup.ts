/**
 * Utility script for Callbook Exchange testnet operations:
 *   - Extends ERC-7984 setOperator(market, OPERATOR_UNTIL) for all 6 disclosed demo wallets
 *     (default: 2027-03-01T00:00:00Z, well past hackathon judging on 2027-01-22).
 *   - Optionally distributes tBNB from TOPUP_SOURCE_KEY_FILE to keeper & demo wallets,
 *     and optionally calls cWBNB.depositAndWrap() on the 3 demo sellers.
 *
 * Never commits secrets. Reads wallet files purely from env vars.
 */

import fs from "node:fs";
import {
  createPublicClient,
  createWalletClient,
  formatEther,
  http,
  parseAbi,
  parseEther,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { bscTestnet } from "viem/chains";

const RPC_URL = process.env.RPC_URL || "https://bsc-testnet-rpc.publicnode.com";
const MARKET = (process.env.MARKET_ADDRESS || "0xD0D4DEa970Ff4a908A964d094aCf84D79840301E") as Address;
const CWBNB = (process.env.CWBNB_ADDRESS || "0xA4F5dD56813f1AC0d1382cFBB8f298714e2031D4") as Address;
const CUSDC = (process.env.CUSDC_ADDRESS || "0xbD875FBC6048461f703691793049Da082CeF9e78") as Address;
// Default: 2027-03-01T00:00:00Z (1803859200)
const OPERATOR_UNTIL = Number(process.env.OPERATOR_UNTIL || "1803859200");
const MIN_GAS_PRICE = 100_000_000n;

const ERC7984_ABI = parseAbi([
  "function setOperator(address operator, uint48 until) external",
  "function isOperator(address holder, address spender) view returns (bool)",
  "function depositAndWrap(address to) external payable",
]);

interface WalletEntry {
  label: string;
  privateKey: Hex;
  address: Address;
}

interface DemoWalletSet {
  buyers: WalletEntry[];
  sellers: WalletEntry[];
}

const publicClient = createPublicClient({
  chain: bscTestnet,
  transport: http(RPC_URL, { timeout: 15_000, retryCount: 2 }),
});

async function getGasPrice(): Promise<bigint> {
  try {
    const p = await publicClient.getGasPrice();
    return p > MIN_GAS_PRICE ? p : MIN_GAS_PRICE;
  } catch {
    return MIN_GAS_PRICE;
  }
}

async function main() {
  const walletsFile = process.env.DEMO_WALLETS_FILE;
  if (!walletsFile || !fs.existsSync(walletsFile)) {
    throw new Error("DEMO_WALLETS_FILE env var is required.");
  }
  const wallets = JSON.parse(fs.readFileSync(walletsFile, "utf8")) as DemoWalletSet;

  // Optional tBNB top-up distribution
  const topupKey = process.env.TOPUP_PRIVATE_KEY?.trim();
  if (topupKey) {
    const srcAcct = privateKeyToAccount((topupKey.startsWith("0x") ? topupKey : `0x${topupKey}`) as Hex);
    const wcSrc = createWalletClient({ account: srcAcct, chain: bscTestnet, transport: http(RPC_URL) });
    const targets: Array<{ label: string; address: Address; amountBnb: string }> = [];
    const buyerTarget = process.env.BUYER_TOPUP_BNB;
    const sellerTarget = process.env.SELLER_TOPUP_BNB;
    const keeperTarget = process.env.KEEPER_TOPUP_BNB;
    const keeperAddr = process.env.KEEPER_ADDRESS as Address | undefined;

    if (keeperAddr && keeperTarget && Number(keeperTarget) > 0) {
      targets.push({ label: "keeper", address: keeperAddr, amountBnb: keeperTarget });
    }
    if (buyerTarget && Number(buyerTarget) > 0) {
      for (const b of wallets.buyers) targets.push({ label: b.label, address: b.address, amountBnb: buyerTarget });
    }
    if (sellerTarget && Number(sellerTarget) > 0) {
      for (const s of wallets.sellers) targets.push({ label: s.label, address: s.address, amountBnb: sellerTarget });
    }
    const gp = await getGasPrice();
    for (const t of targets) {
      const h = await wcSrc.sendTransaction({
        to: t.address,
        value: parseEther(t.amountBnb),
        gasPrice: gp,
      });
      await publicClient.waitForTransactionReceipt({ hash: h });
      console.log(`[topup] sent ${t.amountBnb} tBNB -> ${t.label} (${t.address}): ${h}`);
    }
  }

  // Extend setOperator for all 6 demo wallets to OPERATOR_UNTIL (2027-03-01 UTC)
  const gp = await getGasPrice();
  for (const b of wallets.buyers) {
    const wc = createWalletClient({ account: privateKeyToAccount(b.privateKey), chain: bscTestnet, transport: http(RPC_URL) });
    const h = await wc.writeContract({
      address: CUSDC,
      abi: ERC7984_ABI,
      functionName: "setOperator",
      args: [MARKET, OPERATOR_UNTIL],
      gasPrice: gp,
    });
    await publicClient.waitForTransactionReceipt({ hash: h });
    const ok = await publicClient.readContract({ address: CUSDC, abi: ERC7984_ABI, functionName: "isOperator", args: [b.address, MARKET] });
    console.log(`[operator] ${b.label} cUSDCMock until=${OPERATOR_UNTIL} ok=${ok} tx=${h}`);
  }
  for (const s of wallets.sellers) {
    const wc = createWalletClient({ account: privateKeyToAccount(s.privateKey), chain: bscTestnet, transport: http(RPC_URL) });
    const h = await wc.writeContract({
      address: CWBNB,
      abi: ERC7984_ABI,
      functionName: "setOperator",
      args: [MARKET, OPERATOR_UNTIL],
      gasPrice: gp,
    });
    await publicClient.waitForTransactionReceipt({ hash: h });
    const ok = await publicClient.readContract({ address: CWBNB, abi: ERC7984_ABI, functionName: "isOperator", args: [s.address, MARKET] });
    console.log(`[operator] ${s.label} cWBNB until=${OPERATOR_UNTIL} ok=${ok} tx=${h}`);

    const wrapBnb = process.env.SELLER_WRAP_BNB;
    if (wrapBnb && Number(wrapBnb) > 0) {
      const wh = await wc.writeContract({
        address: CWBNB,
        abi: ERC7984_ABI,
        functionName: "depositAndWrap",
        args: [s.address],
        value: parseEther(wrapBnb),
        gas: 3_000_000n,
        gasPrice: gp,
      });
      await publicClient.waitForTransactionReceipt({ hash: wh });
      console.log(`[wrap] ${s.label} depositAndWrap(${wrapBnb} tBNB) tx=${wh}`);
    }
  }

  console.log("--- Final tBNB Balances ---");
  for (const w of [...wallets.buyers, ...wallets.sellers]) {
    const bal = await publicClient.getBalance({ address: w.address });
    console.log(w.label.padEnd(15), w.address, formatEther(bal), "tBNB");
  }
  process.exit(0);
}

main().catch((err) => {
  console.error("[extend-and-topup] failed:", err);
  process.exit(1);
});
