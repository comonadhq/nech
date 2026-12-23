const SECURITY_TXT = `Contact: mailto:security@nech.ai
Expires: 2027-12-23T00:00:00.000Z
Preferred-Languages: en
Canonical: https://nech.ai/.well-known/security.txt
`;

export function GET() {
  return new Response(SECURITY_TXT, {
    headers: {
      "content-type": "text/plain; charset=utf-8",
    },
  });
}
