export function retryDelay(attempt: number) {
  return Math.min(8000, 500 * 2 ** Math.min(4, Math.max(0, attempt)));
}

export function pairingEndpoint(link: string): string | null {
  // React Native's URL implementation only parses hostnames for HTTP(S).
  const encoded = /^live-radio:\/\/station\/?\?url=([^&#]+)$/.exec(link)?.[1];
  if (!encoded) return null;
  try {
    const origin = decodeURIComponent(encoded);
    const match = /^http:\/\/((?:\d{1,3}\.){3}\d{1,3})(?::(\d{1,5}))?\/?$/.exec(
      origin,
    );
    if (!match) return null;
    const [, host, port] = match;
    const octets = host.split(".").map(Number);
    if (octets.some((octet) => octet > 255) || octets.join(".") !== host)
      return null;
    if (port && (Number(port) < 1 || Number(port) > 65535)) return null;
    const [a, b] = octets;
    if (
      !(
        a === 10 ||
        (a === 192 && b === 168) ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 169 && b === 254)
      )
    )
      return null;
    return "http://" + host + (port ? ":" + Number(port) : "");
  } catch {
    return null;
  }
}
