import https from "node:https";
import type { IncomingHttpHeaders, OutgoingHttpHeaders } from "node:http";

/**
 * DNS-over-HTTPS escape hatch for networks whose resolver lies.
 *
 * On this office network an internal Active Directory zone shadows the public
 * records: ibos.io resolves to the Hostinger origin instead of Cloudflare (the
 * origin then rejects the TLS handshake, because it only accepts Cloudflare),
 * and travilo.io does not resolve at all. Port 53 is intercepted, so pointing
 * the machine at 1.1.1.1 changes nothing — the query never leaves the network.
 *
 * When WP_DNS_OVER_HTTPS is set we resolve over HTTPS instead and dial the
 * returned address directly, passing the real hostname as the TLS servername so
 * Cloudflare still routes by SNI. Off by default: on a network with honest DNS
 * this is pure overhead.
 */

export const dohEnabled = () =>
  process.env.WP_DNS_OVER_HTTPS === "1" ||
  process.env.WP_DNS_OVER_HTTPS === "true";

const DOH_ENDPOINT =
  process.env.WP_DOH_ENDPOINT ?? "https://dns.google/resolve";

interface CacheEntry {
  addresses: string[];
  expiresAt: number;
}

const cache = new Map<string, CacheEntry>();

/** Resolves A records over HTTPS, honouring the TTL the resolver reports. */
export async function resolveOverHttps(hostname: string): Promise<string[]> {
  const hit = cache.get(hostname);
  if (hit && hit.expiresAt > Date.now()) return hit.addresses;

  const url = `${DOH_ENDPOINT}?name=${encodeURIComponent(hostname)}&type=A`;
  const res = await fetch(url, {
    headers: { Accept: "application/dns-json" },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    throw new Error(`DNS-over-HTTPS lookup for ${hostname} failed (${res.status}).`);
  }

  const body = (await res.json()) as {
    Answer?: { type: number; TTL?: number; data: string }[];
  };
  // type 1 = A. CNAME hops come back in the same array; ignore them, the
  // resolver has already followed them to an address for us.
  const answers = (body.Answer ?? []).filter((a) => a.type === 1);
  const addresses = answers.map((a) => a.data);

  if (!addresses.length) {
    throw new Error(`DNS-over-HTTPS returned no A record for ${hostname}.`);
  }

  const ttl = Math.max(30, Math.min(...answers.map((a) => a.TTL ?? 300)));
  cache.set(hostname, { addresses, expiresAt: Date.now() + ttl * 1000 });
  return addresses;
}

interface RawResponse {
  status: number;
  body: ArrayBuffer;
  headers: IncomingHttpHeaders;
}

function requestVia(
  address: string,
  hostname: string,
  path: string,
  method: string,
  headers: OutgoingHttpHeaders,
  body: string | ArrayBuffer | undefined,
): Promise<RawResponse> {
  // Buffer the body up front so Content-Length can be declared. Without it Node
  // falls back to chunked transfer-encoding, which the WordPress host accepts
  // for small JSON but silently stalls on a multi-hundred-KB image upload.
  const payload =
    body === undefined
      ? undefined
      : typeof body === "string"
        ? Buffer.from(body, "utf8")
        : Buffer.from(body);

  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        host: address,
        // The address is only how we dial; TLS and routing still key off the
        // real hostname.
        servername: hostname,
        path,
        method,
        headers: {
          ...headers,
          Host: hostname,
          ...(payload ? { "Content-Length": payload.byteLength } : {}),
        },
        timeout: 30_000,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          // Kept as bytes: this path also carries image uploads, and decoding
          // those to a string would corrupt them.
          const buffer = Buffer.concat(chunks);
          resolve({
            status: res.statusCode ?? 0,
            body: buffer.buffer.slice(
              buffer.byteOffset,
              buffer.byteOffset + buffer.byteLength,
            ) as ArrayBuffer,
            headers: res.headers,
          });
        });
      },
    );
    req.on("timeout", () => req.destroy(new Error("Request timed out.")));
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

/**
 * Drop-in replacement for `fetch` that resolves over HTTPS first. Returns a real
 * Response so callers keep using `res.ok` / `res.json()` unchanged.
 */
export async function fetchViaDoh(
  url: string,
  init: {
    method?: string;
    headers?: Record<string, string>;
    body?: string | ArrayBuffer;
  } = {},
): Promise<Response> {
  const target = new URL(url);
  if (target.protocol !== "https:") {
    throw new Error(`DNS-over-HTTPS mode only supports https, got ${target.protocol}`);
  }

  const addresses = await resolveOverHttps(target.hostname);
  const path = `${target.pathname}${target.search}`;

  let lastError: unknown;
  for (const address of addresses) {
    try {
      const raw = await requestVia(
        address,
        target.hostname,
        path,
        init.method ?? "GET",
        init.headers ?? {},
        init.body,
      );
      const type = raw.headers["content-type"];
      return new Response(raw.body, {
        status: raw.status,
        headers: type ? { "content-type": type } : undefined,
      });
    } catch (error) {
      // Cloudflare hands back several edge addresses; one being unreachable
      // says nothing about the next.
      lastError = error;
    }
  }
  throw lastError ?? new Error(`Could not reach ${target.hostname}.`);
}

/**
 * Use whichever resolver is correct for this network. Anything that may touch a
 * shadowed host — including downloading an image the user linked from one of
 * our own sites — should go through here rather than calling fetch directly.
 */
export async function netFetch(
  url: string,
  init: {
    method?: string;
    headers?: Record<string, string>;
    body?: string | ArrayBuffer;
  } = {},
): Promise<Response> {
  if (dohEnabled() && url.startsWith("https://")) {
    return fetchViaDoh(url, init);
  }
  return fetch(url, init as RequestInit);
}
