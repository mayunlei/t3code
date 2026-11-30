import { assert, describe, it, vi } from "@effect/vitest";
import {
  installMainWindowLocalNetworkGuard,
  isAllowedLocalNetworkUrl,
} from "./LocalNetworkGuard.ts";

describe("LocalNetworkGuard", () => {
  it("allows local schemes, loopback, private LAN, and Tailscale hosts", () => {
    assert.isTrue(isAllowedLocalNetworkUrl("t3code://app/"));
    assert.isTrue(isAllowedLocalNetworkUrl("data:image/png;base64,abc"));
    assert.isTrue(isAllowedLocalNetworkUrl("http://127.0.0.1:3773/ws"));
    assert.isTrue(isAllowedLocalNetworkUrl("ws://localhost:3773/ws"));
    assert.isTrue(isAllowedLocalNetworkUrl("http://[::1]:3773/api"));
    assert.isTrue(isAllowedLocalNetworkUrl("http://192.168.1.24:5173/"));
    assert.isTrue(isAllowedLocalNetworkUrl("http://10.0.0.5:8080/"));
    assert.isTrue(isAllowedLocalNetworkUrl("http://100.80.10.2:3773/"));
    assert.isTrue(isAllowedLocalNetworkUrl("https://my-box.tailnet.ts.net/"));
    assert.isTrue(isAllowedLocalNetworkUrl("http://devbox.local:3000/"));
  });

  it("blocks public internet hosts including telemetry, cloud, and CDN endpoints", () => {
    assert.isFalse(isAllowedLocalNetworkUrl("https://ingest.t3.codes/batch/"));
    assert.isFalse(isAllowedLocalNetworkUrl("https://app.t3.codes/"));
    assert.isFalse(isAllowedLocalNetworkUrl("https://t3.codes/download"));
    assert.isFalse(
      isAllowedLocalNetworkUrl("https://www.google.com/s2/favicons?domain=example.com"),
    );
    assert.isFalse(
      isAllowedLocalNetworkUrl("https://cdn.agentclientprotocol.com/registry.json"),
    );
    assert.isFalse(isAllowedLocalNetworkUrl("https://open-vsx.org/api/-/search"));
    assert.isFalse(isAllowedLocalNetworkUrl("https://challenges.cloudflare.com/turnstile"));
    assert.isFalse(isAllowedLocalNetworkUrl("https://api.github.com/repos/pingdotgg/t3code"));
  });

  it("cancels blocked outbound requests in Electron webRequest", () => {
    type Listener = (
      details: { readonly url: string },
      callback: (response: { cancel?: boolean }) => void,
    ) => void;
    const captured: { listener: Listener | null } = { listener: null };
    const onBeforeRequest = vi.fn((_filter: unknown, listener?: Listener | null) => {
      captured.listener = listener ?? null;
    });
    const onBlocked = vi.fn();

    const detach = installMainWindowLocalNetworkGuard(
      { webRequest: { onBeforeRequest } as never },
      onBlocked,
    );
    assert.isNotNull(captured.listener);

    const allowedCallback = vi.fn();
    captured.listener!({ url: "http://127.0.0.1:3773/api" }, allowedCallback);
    assert.deepStrictEqual(allowedCallback.mock.calls, [[{}]]);
    assert.strictEqual(onBlocked.mock.calls.length, 0);

    const blockedCallback = vi.fn();
    captured.listener!({ url: "https://ingest.t3.codes/batch/" }, blockedCallback);
    assert.deepStrictEqual(blockedCallback.mock.calls, [[{ cancel: true }]]);
    assert.deepStrictEqual(onBlocked.mock.calls, [["https://ingest.t3.codes/batch/"]]);

    detach();
    assert.deepStrictEqual(onBeforeRequest.mock.calls.at(-1), [null]);
  });
});
