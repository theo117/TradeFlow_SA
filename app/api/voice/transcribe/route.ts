import { requirePaidBusiness } from "@/lib/auth";

export const runtime = "nodejs";

let recordingInProgress = false;

export async function POST(request: Request) {
  const development = process.env.NODE_ENV === "development" && process.env.NEXT_PUBLIC_VOICE_QUOTES === "1";
  const production = process.env.VOICE_QUOTES_ENABLED === "1";
  const endpoint = process.env.VOICE_QUOTES_URL ?? (development ? "http://127.0.0.1:8767" : undefined);
  if ((!development && !production) || !endpoint) return new Response(null, { status: 404 });
  if (request.headers.get("sec-fetch-site") !== "same-origin" || request.headers.get("x-voice") !== "pcm") {
    return new Response(null, { status: 403 });
  }

  await requirePaidBusiness();
  const type = request.headers.get("content-type")?.split(";")[0];
  const parse = type === "application/json";
  if (!parse && type !== "application/octet-stream") return new Response(null, { status: 415 });
  const rate = Number(request.headers.get("x-rate"));
  if (!parse && (!Number.isInteger(rate) || rate < 8000 || rate > 96000)) {
    return new Response(null, { status: 400 });
  }
  const limit = parse ? 4096 : rate * 70;
  const declaredLength = request.headers.get("content-length");
  if (declaredLength !== null && Number(declaredLength) > limit) return new Response(null, { status: 413 });
  if (!request.body) return new Response(null, { status: 400 });
  if (!parse && recordingInProgress) return new Response(null, { status: 429 });
  if (!parse) recordingInProgress = true;

  try {
    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        return new Response(null, { status: 413 });
      }
      chunks.push(value);
    }
    if (size === 0) return new Response(null, { status: 400 });

    const response = await fetch(new URL(parse ? "/parse" : "/listen", endpoint), {
      method: "POST",
      body: Buffer.concat(chunks, size),
      headers: { "content-type": type, "x-rate": String(rate), "x-voice": "pcm" },
      signal: AbortSignal.timeout(45000),
      cache: "no-store"
    });
    if (!response.ok) return new Response(null, { status: response.status });
    return Response.json(await response.json(), { headers: { "Cache-Control": "no-store" } });
  } catch {
    return new Response(null, { status: 503 });
  } finally {
    if (!parse) recordingInProgress = false;
  }
}
