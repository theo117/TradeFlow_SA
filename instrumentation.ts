// Next.js calls register once per server instance, before serving requests.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    // Node abandons each connection attempt after 250ms by default. Google can be
    // slower than that to reach from South Africa, which breaks login and email.
    const { setDefaultAutoSelectFamilyAttemptTimeout } = await import("node:net");
    setDefaultAutoSelectFamilyAttemptTimeout(2500);

    const { assertProductionEnv } = await import("@/lib/env");
    assertProductionEnv();
  }
}
