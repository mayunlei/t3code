import * as NetAddress from "effect/net/NetAddress";
import * as Result from "effect/Result";
import type * as Electron from "electron";

const GUARDED_URL_PATTERNS = ["http://*/*", "https://*/*", "ws://*/*", "wss://*/*"];

const LOCAL_HOST_SUFFIXES = [".localhost", ".local", ".ts.net", ".lan", ".internal"] as const;

function normalizeHostname(hostname: string): string {
  return hostname
    .toLowerCase()
    .replace(/^\[(.*)\]$/, "$1")
    .replace(/\.$/, "");
}

function isPrivateIpv4(hostname: string): boolean {
  const parts = hostname.split(".");
  if (parts.length !== 4) return false;
  const octets = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : -1));
  if (octets.some((octet) => octet < 0 || octet > 255)) return false;
  const a = octets[0]!;
  const b = octets[1]!;
  if (a === 10 || a === 127) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  return false;
}

function isPrivateIpv6(hostname: string): boolean {
  if (!hostname.includes(":")) return false;
  return (
    hostname === "::1" ||
    hostname.startsWith("fc") ||
    hostname.startsWith("fd") ||
    hostname.startsWith("fe80:")
  );
}

/**
 * Allows only loopback, private LAN, and Tailscale destinations in the main Electron session.
 * All public internet requests from the desktop renderer/session are blocked at the network layer.
 */
export function isAllowedLocalNetworkUrl(rawUrl: string): boolean {
  const parsed = URL.parse(rawUrl);
  if (parsed === null) return false;
  if (
    parsed.protocol !== "http:" &&
    parsed.protocol !== "https:" &&
    parsed.protocol !== "ws:" &&
    parsed.protocol !== "wss:"
  ) {
    return true;
  }

  const hostname = normalizeHostname(parsed.hostname);
  if (!hostname) return false;
  if (hostname === "localhost" || LOCAL_HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix))) {
    return true;
  }
  if (isPrivateIpv4(hostname) || isPrivateIpv6(hostname)) {
    return true;
  }
  return Result.match(NetAddress.ipFromString(hostname), {
    onSuccess: NetAddress.isLoopback,
    onFailure: () => false,
  });
}

export function installMainWindowLocalNetworkGuard(
  session: Pick<Electron.Session, "webRequest">,
  onBlocked?: (url: string) => void,
): () => void {
  const webRequest = session.webRequest as Partial<Electron.WebRequest> | undefined;
  if (typeof webRequest?.onBeforeRequest !== "function") {
    return () => undefined;
  }

  webRequest.onBeforeRequest({ urls: GUARDED_URL_PATTERNS }, (details, callback) => {
    if (isAllowedLocalNetworkUrl(details.url)) {
      callback({});
      return;
    }
    onBlocked?.(details.url);
    callback({ cancel: true });
  });

  return () => {
    webRequest.onBeforeRequest?.(null);
  };
}
