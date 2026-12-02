import { createServerFn } from "@tanstack/react-start";
import { WALLET_RPC_METHODS } from "@/lib/rpcMethods";
import {
  parseServerProxyHttp,
  parseServerProxyRpc,
  type HttpInput,
  type RpcInput,
} from "@/lib/rpcProxyValidation";

const RPC_METHODS = WALLET_RPC_METHODS;

function parseRpc(input: unknown): RpcInput {
  return parseServerProxyRpc(input, RPC_METHODS);
}

function parseHttp(input: unknown): HttpInput {
  return parseServerProxyHttp(input);
}

export const proxyRpc = createServerFn({ method: "POST" })
  .validator(parseRpc)
  .handler(async ({ data }) => {
    const started = Date.now();
    const headers: Record<string, string> = {
      "content-type": "application/json",
      accept: "application/json",
    };
    if (data.rpcToken) {
      headers.authorization = `Bearer ${data.rpcToken}`;
    }
    const response = await fetch(data.rpcUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: data.method, params: data.params }),
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
    const text = await response.text();
    return { ok: response.ok, status: response.status, body: text.slice(0, 20_000), ms: Date.now() - started };
  });

export const proxyHealth = createServerFn({ method: "POST" })
  .validator(parseHttp)
  .handler(async ({ data }) => {
    const base = new URL(data.url);
    base.pathname = "/health";
    base.search = "";
    const started = Date.now();
    const response = await fetch(base, {
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
    const text = await response.text();
    return { ok: response.ok, status: response.status, body: text.slice(0, 4000), ms: Date.now() - started };
  });

export const proxyIndexer = createServerFn({ method: "POST" })
  .validator(parseHttp)
  .handler(async ({ data }) => {
    const response = await fetch(data.url, {
      headers: { accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
    const text = await response.text();
    return { ok: response.ok, status: response.status, body: text.slice(0, 40_000) };
  });
