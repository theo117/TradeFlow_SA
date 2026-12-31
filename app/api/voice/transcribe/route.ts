import { requirePaidBusiness } from "@/lib/auth";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (process.env.NODE_ENV !== "development" || process.env.NEXT_PUBLIC_VOICE_QUOTES !== "1") {
    return new Response(null, { status: 404 });
  }
  if (request.headers.get("sec-fetch-site") !== "same-origin" || request.headers.get("x-voice") !== "pcm") {
    return new Response(null, { status: 403 });
  }
  await requirePaidBusiness();
  const parse = request.headers.get("content-type") === "application/json";
  const rate = Number(request.headers.get("x-rate"));
  const size = Number(request.headers.get("content-length"));
  if (!size || size > (parse ? 4096 : 6800000)) return new Response(null, { status: 413 });
  if (!parse && (!Number.isInteger(rate) || rate < 8000 || rate > 96000 || size > rate * 70)) {
    return new Response(null, { status: 400 });
  }
  try {
    const response = await fetch("http://127.0.0.1:8767/" + (parse ? "parse" : "listen"), {
      method: "POST", body: await request.arrayBuffer(),
      headers: { "content-type": parse ? "application/json" : "application/octet-stream",
        "x-rate": String(rate), "x-voice": "pcm" },
      signal: AbortSignal.timeout(45000), cache: "no-store"
    });
    if (!response.ok) return new Response(null, { status: response.status });
    return Response.json(await response.json(), { headers: { "Cache-Control": "no-store" } });
  } catch {
    return new Response(null, { status: 503 });
  }
}
