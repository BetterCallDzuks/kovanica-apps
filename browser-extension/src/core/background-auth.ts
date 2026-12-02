export interface SenderLike {
  id?: string;
  origin?: string;
  url?: string;
  tab?: { id?: number; url?: string };
  frameId?: number;
}

export interface TabLike {
  id?: number;
  url?: string;
}

const APPROVAL_WINDOW_ACTIONS = new Set(["APPROVAL_GET_REQUEST", "APPROVAL_RESOLVE"]);

/**
 * Derives a trusted origin strictly from Chrome's verified `MessageSender`
 * metadata (`sender.origin` when present, otherwise `new URL(sender.url).origin`).
 * Never trusts page-supplied message payloads and rejects opaque `"null"` origins.
 */
export function deriveTrustedSenderOrigin(sender: SenderLike | undefined): string | null {
  if (!sender) return null;
  const raw = sender.origin !== undefined ? sender.origin : sender.url;
  if (typeof raw !== "string" || raw.trim() === "" || raw === "null") {
    return null;
  }
  try {
    const parsed = new URL(raw);
    if (!parsed.origin || parsed.origin === "null") {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Verifies that an internal background action comes from this extension's own
 * trusted UI page (never a content script or external extension).
 *
 * - All internal actions require `sender.id === runtimeId` and
 *   `sender.url?.startsWith(extensionBaseUrl)`.
 * - Wallet popup actions strictly require `!sender.tab`.
 * - Approval window actions (`APPROVAL_GET_REQUEST`, `APPROVAL_RESOLVE`) allow
 *   either `!sender.tab` (action popup) or a top-level extension popup window
 *   created via `chrome.windows.create({ url: approval.html?... })` whose
 *   `sender.tab.url` and `sender.url` both match `${extensionBaseUrl}approval.html`.
 */
export function isTrustedInternalActionSender(params: {
  actionType: string;
  sender: SenderLike | undefined;
  runtimeId: string;
  extensionBaseUrl: string;
}): boolean {
  const { actionType, sender, runtimeId, extensionBaseUrl } = params;
  if (!sender || !runtimeId || !extensionBaseUrl) return false;
  if (sender.id !== runtimeId) return false;
  if (typeof sender.url !== "string" || !sender.url.startsWith(extensionBaseUrl)) {
    return false;
  }
  if (!sender.tab) {
    return true;
  }
  if (APPROVAL_WINDOW_ACTIONS.has(actionType)) {
    const approvalPrefix = `${extensionBaseUrl}approval.html`;
    const isTopFrame = sender.frameId === undefined || sender.frameId === 0;
    return (
      isTopFrame &&
      sender.url.startsWith(approvalPrefix) &&
      typeof sender.tab.url === "string" &&
      sender.tab.url.startsWith(approvalPrefix)
    );
  }
  return false;
}

/**
 * Extracts a canonical origin from a Chrome tab URL, returning null for missing,
 * invalid, or opaque origins.
 */
export function getTabOrigin(url: string | undefined): string | null {
  if (typeof url !== "string" || url.trim() === "") return null;
  try {
    const parsed = new URL(url);
    if (!parsed.origin || parsed.origin === "null") return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Filters browser tabs eligible to receive a provider event so unconnected tabs
 * never receive `accountsChanged`, `connect`, `chainChanged`, or `disconnect`.
 */
export function filterTabsForProviderEvent<T extends TabLike>(params: {
  tabs: readonly T[];
  event: string;
  connectedOrigins: readonly string[];
  targetOrigin?: string;
}): T[] {
  const { tabs, event, connectedOrigins, targetOrigin } = params;
  const connected = new Set(connectedOrigins);
  const result: T[] = [];

  for (const tab of tabs) {
    if (tab.id === undefined) continue;
    const tabOrigin = getTabOrigin(tab.url);
    if (!tabOrigin) continue;

    if (targetOrigin !== undefined) {
      if (tabOrigin !== targetOrigin) continue;
      if (event !== "disconnect" && !connected.has(tabOrigin)) continue;
      result.push(tab);
      continue;
    }

    if (connected.has(tabOrigin)) {
      result.push(tab);
    }
  }

  return result;
}
