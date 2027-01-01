import {
  createPublicClient,
  createWalletClient,
  fallback,
  formatEther,
  http,
  isAddress,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { bscTestnet } from "viem/chains";

interface Env {
  FAUCET_PRIVATE_KEY?: string;
  CHAIN_ID?: string;
  DRIP_AMOUNT_WEI?: string;
  MIN_RECIPIENT_BALANCE_WEI?: string;
  MIN_FAUCET_RESERVE_WEI?: string;
  WARN_FAUCET_RESERVE_WEI?: string;
  MAX_IP_DRIPS_PER_HOUR?: string;
  PRIMARY_RPC_URL?: string;
  FALLBACK_RPC_URL?: string;
  ALLOWED_ORIGINS?: string;
}

const MIN_GAS_PRICE = 100_000_000n; // 0.1 gwei

function corsHeaders(request: Request, env: Env): Record<string, string> {
  const origin = request.headers.get("Origin") || "";
  const allowed = (env.ALLOWED_ORIGINS || "https://callbook.sidecoo.com")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const allowOrigin = allowed.includes(origin) ? origin : allowed[0] || "https://callbook.sidecoo.com";
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Vary": "Origin",
  };
}

function jsonResponse(request: Request, env: Env, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...corsHeaders(request, env),
    },
  });
}

function makeClients(env: Env) {
  const rawPk = (env.FAUCET_PRIVATE_KEY || "").trim();
  if (!rawPk) {
    throw new Error("FAUCET_PRIVATE_KEY secret not configured");
  }
  const pk = (rawPk.startsWith("0x") ? rawPk : `0x${rawPk}`) as Hex;
  const account = privateKeyToAccount(pk);
  const transport = fallback([
    http(env.PRIMARY_RPC_URL || "https://bsc-testnet.bnbchain.org", { timeout: 12_000, retryCount: 1 }),
    http("https://data-seed-prebsc-1-s1.bnbchain.org:8545", { timeout: 12_000, retryCount: 1 }),
    http("https://data-seed-prebsc-2-s1.bnbchain.org:8545", { timeout: 12_000, retryCount: 1 }),
    http(env.FALLBACK_RPC_URL || "https://bsc-testnet-rpc.publicnode.com", { timeout: 12_000, retryCount: 1 }),
  ]);
  const publicClient = createPublicClient({ chain: bscTestnet, transport });
  const walletClient = createWalletClient({ account, chain: bscTestnet, transport });
  return { account, publicClient, walletClient };
}

async function checkAndBumpRateLimit(key: string, maxCount: number, ttlSec: number): Promise<boolean> {
  try {
    const cache = caches.default;
    const cacheReq = new Request(`https://faucet-rl.internal/${encodeURIComponent(key)}`);
    const existing = await cache.match(cacheReq);
    const current = existing ? Number(await existing.text()) || 0 : 0;
    if (current >= maxCount) return false;
    await cache.put(
      cacheReq,
      new Response(String(current + 1), {
        headers: { "Cache-Control": `public, max-age=${ttlSec}` },
      }),
    );
    return true;
  } catch {
    return true;
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(request, env) });
    }

    const url = new URL(request.url);
    const dripWei = BigInt(env.DRIP_AMOUNT_WEI || "2000000000000000"); // 0.002 tBNB (covers guest Buy or Sell + gas)
    const minRecipientWei = BigInt(env.MIN_RECIPIENT_BALANCE_WEI || "1500000000000000");
    const minReserveWei = BigInt(env.MIN_FAUCET_RESERVE_WEI || "2500000000000000");
    const warnReserveWei = BigInt(env.WARN_FAUCET_RESERVE_WEI || "50000000000000000"); // 0.05 tBNB
    const maxIpPerHour = Number(env.MAX_IP_DRIPS_PER_HOUR || "4");

    if (request.method === "GET" && (url.pathname === "/health" || url.pathname === "/")) {
      try {
        const { account, publicClient } = makeClients(env);
        const bal = await publicClient.getBalance({ address: account.address });
        const available = bal >= minReserveWei;
        const lowReserveWarning = bal < warnReserveWei;
        const estimatedDripsRemaining = dripWei > 0n ? Number(bal / dripWei) : 0;
        return jsonResponse(request, env, {
          ok: true,
          service: "callbook-guest-faucet",
          chainId: 97,
          faucetAddress: account.address,
          balanceTbnb: Number(formatEther(bal)).toFixed(6),
          dripAmountTbnb: formatEther(dripWei),
          estimatedDripsRemaining,
          lowReserveWarning,
          available,
          maxIpDripsPerHour: maxIpPerHour,
        });
      } catch (err) {
        return jsonResponse(
          request,
          env,
          { ok: false, error: err instanceof Error ? err.message : "faucet_unavailable" },
          503,
        );
      }
    }

    if (request.method === "POST" && url.pathname === "/drip") {
      let payload: { address?: string };
      try {
        payload = (await request.json()) as { address?: string };
      } catch {
        return jsonResponse(request, env, { ok: false, reason: "invalid_json" }, 400);
      }

      const recipient = (payload.address || "").trim();
      if (!isAddress(recipient)) {
        return jsonResponse(request, env, { ok: false, reason: "invalid_address" }, 400);
      }

      try {
        const { account, publicClient, walletClient } = makeClients(env);
        const [recipientBal, faucetBal] = await Promise.all([
          publicClient.getBalance({ address: recipient as Address }),
          publicClient.getBalance({ address: account.address }),
        ]);

        if (recipientBal >= minRecipientWei) {
          return jsonResponse(request, env, {
            ok: true,
            alreadyFunded: true,
            address: recipient,
            balanceWei: recipientBal.toString(),
            balanceTbnb: formatEther(recipientBal),
          });
        }

        if (faucetBal < minReserveWei) {
          return jsonResponse(
            request,
            env,
            {
              ok: false,
              reason: "faucet_depleted",
              message: "Testnet guest faucet reserve is low; switching to local zero-wallet FHE encryption.",
            },
            503,
          );
        }

        // Per-address (1/24h) and per-IP (maxIpPerHour/1h) rate limits
        const addrAllowed = await checkAndBumpRateLimit(`addr:${recipient.toLowerCase()}`, 1, 86_400);
        if (!addrAllowed) {
          return jsonResponse(
            request,
            env,
            { ok: false, reason: "address_rate_limited", message: "This guest wallet already received testnet gas." },
            429,
          );
        }

        const ip = request.headers.get("CF-Connecting-IP") || "unknown";
        const ipAllowed = await checkAndBumpRateLimit(`ip:${ip}`, maxIpPerHour, 3_600);
        if (!ipAllowed) {
          return jsonResponse(
            request,
            env,
            {
              ok: false,
              reason: "ip_rate_limited",
              message: "Hourly testnet faucet limit reached for this network; try again later or connect MetaMask.",
            },
            429,
          );
        }

        let gasPrice = MIN_GAS_PRICE;
        try {
          const gp = await publicClient.getGasPrice();
          if (gp > MIN_GAS_PRICE) gasPrice = gp;
        } catch {
          // keep 0.1 gwei floor
        }

        const txHash = await walletClient.sendTransaction({
          to: recipient as Address,
          value: dripWei,
          gas: 21_000n,
          gasPrice,
        });

        return jsonResponse(request, env, {
          ok: true,
          alreadyFunded: false,
          chainId: 97,
          address: recipient,
          txHash,
          amountWei: dripWei.toString(),
          amountTbnb: formatEther(dripWei),
          explorerUrl: `https://testnet.bscscan.com/tx/${txHash}`,
        });
      } catch (err) {
        return jsonResponse(
          request,
          env,
          {
            ok: false,
            reason: "drip_failed",
            message: err instanceof Error ? err.message : "Failed to fund guest testnet wallet.",
          },
          502,
        );
      }
    }

    return jsonResponse(request, env, { ok: false, reason: "not_found" }, 404);
  },
};
