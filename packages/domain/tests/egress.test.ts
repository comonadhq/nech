import { describe, expect, test } from "bun:test";
import {
  classifyIpAddress,
  MAX_DESTINATION_URL_LENGTH,
  parseDestinationUrl,
  RESERVED_DESTINATION_SUFFIXES,
} from "../src/egress";

describe("packages/domain pure outbound destination URL parser and bigint CIDR classifier", () => {
  test("[control:b08-egress-url] accepts canonical HTTPS port-443 public URLs and punycode IDNs while rejecting non-443 ports, fragments, userinfo, IP literals, and reserved suffixes", () => {
    const basic = parseDestinationUrl(
      "https://hooks.acme.com/v1/events?a=1&notify=ops@acme.com",
    );
    expect(basic.ok).toBe(true);
    if (basic.ok) {
      expect(basic.value.canonicalUrl).toBe(
        "https://hooks.acme.com/v1/events?a=1&notify=ops@acme.com",
      );
      expect(basic.value.hostname).toBe("hooks.acme.com");
      expect(basic.value.port).toBe(443);
    }

    const explicit443 = parseDestinationUrl("https://hooks.acme.com:443/cb");
    expect(explicit443.ok).toBe(true);
    if (explicit443.ok) {
      expect(explicit443.value.canonicalUrl).toBe("https://hooks.acme.com/cb");
      expect(explicit443.value.port).toBe(443);
    }

    const uppercase = parseDestinationUrl("https://HOOKS.ACME.COM/cb");
    expect(uppercase.ok).toBe(true);
    if (uppercase.ok) {
      expect(uppercase.value.hostname).toBe("hooks.acme.com");
      expect(uppercase.value.canonicalUrl).toBe("https://hooks.acme.com/cb");
    }

    const idn = parseDestinationUrl("https://bücher.example-vendor.de/hook");
    expect(idn.ok).toBe(true);
    if (idn.ok) {
      expect(idn.value.hostname).toBe("xn--bcher-kva.example-vendor.de");
    }

    const rejectedUrls: readonly string[] = [
      "",
      `https://hooks.acme.com/${"a".repeat(MAX_DESTINATION_URL_LENGTH)}`,
      "http://hooks.acme.com/cb",
      "ftp://hooks.acme.com/cb",
      "https://hooks.acme.com:8443/cb",
      "https://hooks.acme.com:0/cb",
      "https://hooks.acme.com:80/cb",
      "https://user:pass@hooks.acme.com/cb",
      "https://user@hooks.acme.com/cb",
      "https://@hooks.acme.com/cb",
      "https://:@hooks.acme.com/cb",
      "https:@hooks.acme.com/cb",
      "https:hooks.acme.com/cb",
      "https:///hooks.acme.com/cb",
      "https://hooks.acme.com/cb#frag",
      "https://hooks.acme.com/cb#",
      "https://hooks.acme.com\\cb",
      "https://hooks.acme.com/cb ",
      " https://hooks.acme.com/cb",
      "https://hooks.acme.com/cb\n",
      "https://hooks.acme.com/cb\u0000",
      "https://127.0.0.1/cb",
      "https://2130706433/cb",
      "https://0x7f.1/cb",
      "https://0177.0.0.1/cb",
      "https://127.1/cb",
      "https://0/cb",
      "https://[::1]/cb",
      "https://[2606:4700:4700::1111]/cb",
      "https://intranet/cb",
      "https://hooks.acme.123/cb",
      "https://hooks..acme.com/cb",
      "https://HOOKS.ACME.COM./cb",
      "https://hooks.acme.com../cb",
      "https://-bad.acme.com/cb",
      "https://bad-.acme.com/cb",
      "https://localhost/cb",
      ...RESERVED_DESTINATION_SUFFIXES.flatMap((suffix) => [
        `https://${suffix}/cb`,
        `https://sub.${suffix}/cb`,
        `https://sub.${suffix}./cb`,
      ]),
    ];

    for (const raw of rejectedUrls) {
      const result = parseDestinationUrl(raw);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error._tag).toBe("DestinationRejected");
        expect(result.error.reason).toBe("syntax");
      }
    }

    const loopbackAllowed = parseDestinationUrl("https://localhost:9443/hook", {
      allowLoopback: true,
    });
    expect(loopbackAllowed.ok).toBe(true);
    if (loopbackAllowed.ok) {
      expect(loopbackAllowed.value.hostname).toBe("localhost");
      expect(loopbackAllowed.value.port).toBe(9443);
    }

    expect(
      parseDestinationUrl("https://hooks.acme.com:9443/hook", {
        allowLoopback: true,
      }).ok,
    ).toBe(false);
    expect(
      parseDestinationUrl("https://localhost:0/hook", {
        allowLoopback: true,
      }).ok,
    ).toBe(false);
    expect(
      parseDestinationUrl("https://127.0.0.1:9443/hook", {
        allowLoopback: true,
      }).ok,
    ).toBe(false);
  });

  test("[control:b08-egress-address] enforces explicit bigint IPv4 deny-list and IPv6 2000::/3 allow-only rules and fails closed on malformed inputs", () => {
    const allowedIps: readonly string[] = [
      "1.1.1.1",
      "8.8.8.8",
      "9.255.255.255",
      "11.0.0.0",
      "100.63.255.255",
      "100.128.0.0",
      "126.255.255.255",
      "128.0.0.0",
      "169.253.255.255",
      "169.255.0.0",
      "172.15.255.255",
      "172.32.0.0",
      "192.167.255.255",
      "192.169.0.0",
      "198.17.255.255",
      "198.20.0.0",
      "223.255.255.255",
      "2001:4860:4860::8888",
      "2606:4700:4700::1111",
      "2a00:1450:4001:827::200e",
      "3ffe::1",
    ];
    for (const ip of allowedIps) {
      const verdict = classifyIpAddress(ip);
      expect(verdict.allowed).toBe(true);
    }

    const blockedIps: readonly string[] = [
      "0.0.0.0",
      "0.255.255.255",
      "10.0.0.0",
      "10.255.255.255",
      "100.64.0.0",
      "100.127.255.255",
      "127.0.0.1",
      "127.255.255.254",
      "169.254.169.254",
      "172.16.0.1",
      "172.31.255.255",
      "192.0.0.1",
      "192.0.2.1",
      "192.88.99.1",
      "192.168.0.1",
      "192.168.255.255",
      "198.18.0.1",
      "198.19.255.255",
      "198.51.100.1",
      "203.0.113.1",
      "224.0.0.1",
      "239.255.255.255",
      "240.0.0.0",
      "255.255.255.255",
      "::",
      "::1",
      "::ffff:127.0.0.1",
      "::ffff:1.1.1.1",
      "::ffff:169.254.169.254",
      "::1.1.1.1",
      "64:ff9b::1.1.1.1",
      "64:ff9b:1::1",
      "100::1",
      "fc00::1",
      "fd00:ec2::254",
      "fe80::1",
      "fe80::1%en0",
      "fec0::1",
      "ff02::1",
      "2001::1",
      "2001:01ff::1",
      "2001:db8::1",
      "2002:0101:0101::1",
      "3fff::1",
      "3fff:0fff:ffff:ffff:ffff:ffff:ffff:ffff",
      "4000::1",
      "",
      "not-an-ip",
      "01.1.1.1",
      "999.1.1.1",
      "2606:4700:4700::1111%lo0",
      "2606::4700::1111",
    ];
    for (const ip of blockedIps) {
      const verdict = classifyIpAddress(ip);
      expect(verdict.allowed).toBe(false);
    }

    expect(
      classifyIpAddress("127.0.0.1", { allowLoopback: true }).allowed,
    ).toBe(true);
    expect(classifyIpAddress("::1", { allowLoopback: true }).allowed).toBe(
      true,
    );
    expect(classifyIpAddress("10.0.0.1", { allowLoopback: true }).allowed).toBe(
      false,
    );
    expect(
      classifyIpAddress("169.254.169.254", { allowLoopback: true }).allowed,
    ).toBe(false);
    expect(
      classifyIpAddress("::ffff:127.0.0.1", { allowLoopback: true }).allowed,
    ).toBe(false);
  });
});
