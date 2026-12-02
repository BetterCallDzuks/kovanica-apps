import { assertPublicServerRpcUrl } from "@/lib/networks";
import { WALLET_RPC_METHODS } from "@/lib/rpcMethods";

export type RpcInput = { rpcUrl: string; method: string; params: unknown[]; rpcToken?: string };
export type HttpInput = { url: string };

export function parseServerProxyRpc(
  input: unknown,
  allowedMethods: ReadonlySet<string> = WALLET_RPC_METHODS,
): RpcInput {
  if (!input || typeof input !== "object") throw new Error("missing request");
  const value = input as Record<string, unknown>;
  if (typeof value.rpcUrl !== "string" || typeof value.method !== "string" || !Array.isArray(value.params)) {
    throw new Error("malformed RPC request");
  }
  if (!allowedMethods.has(value.method)) throw new Error("RPC method is not used by the wallet");
  if (value.params.length > 8) throw new Error("too many RPC params");
  assertPublicServerRpcUrl(value.rpcUrl);
  let rpcToken: string | undefined;
  if (typeof value.rpcToken === "string") {
    const cleaned = value.rpcToken.replace(/[\r\n]/g, "").trim();
    if (cleaned.length > 2048) throw new Error("RPC token is too long");
    if (cleaned.length > 0) rpcToken = cleaned;
  }
  return { rpcUrl: value.rpcUrl, method: value.method, params: value.params, ...(rpcToken ? { rpcToken } : {}) };
}

export function parseServerProxyHttp(input: unknown): HttpInput {
  if (!input || typeof input !== "object") throw new Error("missing request");
  const url = (input as Record<string, unknown>).url;
  if (typeof url !== "string") throw new Error("missing url");
  assertPublicServerRpcUrl(url);
  return { url };
}
