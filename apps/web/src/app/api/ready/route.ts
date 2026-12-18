export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  let reference = false;
  try {
    const { REFERENCE } = await import("../../../lib/reference.generated");
    reference = REFERENCE.openapi.openapi === "3.1.0";
  } catch {
    reference = false;
  }
  return Response.json(
    { ok: reference, checks: { reference } },
    { status: reference ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
