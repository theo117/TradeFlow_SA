import { and, eq, isNull, sql } from "drizzle-orm";
import { getKeyFeatureTrialDays } from "@/lib/billing-access";
import { db } from "@/lib/db";
import { businesses, emailVerificationTokens, passwordResetTokens, users } from "@/lib/db/schema";

// Not a bcrypt hash, so password login can never match it. The owner can still
// add a password later through "Forgot password?".
const NO_PASSWORD = "oauth:google";

/** Undefined unless both values are set, which also hides the Google buttons. */
export function getGoogleCredentials() {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret || clientId === "replace_me" || clientSecret === "replace_me") return undefined;
  return { clientId, clientSecret };
}

/** Finds or creates the account for an address that Google has verified. */
export async function findOrCreateGoogleUser(rawEmail: string, name?: string | null) {
  const email = rawEmail.trim().toLowerCase();
  return db.transaction(async (tx) => {
    const [created] = await tx.insert(users)
      .values({ email, passwordHash: NO_PASSWORD, emailVerifiedAt: sql`clock_timestamp()` })
      .onConflictDoNothing({ target: users.email })
      .returning({ id: users.id, sessionVersion: users.sessionVersion });

    let user = created;
    if (!user) {
      // Lock the row so simultaneous sign-ins cannot create two businesses.
      const [existing] = await tx.select({ id: users.id, sessionVersion: users.sessionVersion, emailVerifiedAt: users.emailVerifiedAt })
        .from(users).where(eq(users.email, email)).for("update");
      user = existing;
      if (!existing.emailVerifiedAt) {
        // Someone else may have registered this address with a password of their
        // own. Google has now proven the owner, so drop that password and its links.
        [user] = await tx.update(users)
          .set({ emailVerifiedAt: sql`clock_timestamp()`, passwordHash: NO_PASSWORD, sessionVersion: sql`${users.sessionVersion} + 1` })
          .where(eq(users.id, existing.id))
          .returning({ id: users.id, sessionVersion: users.sessionVersion });
        for (const tokens of [emailVerificationTokens, passwordResetTokens]) {
          await tx.update(tokens).set({ usedAt: sql`clock_timestamp()` })
            .where(and(eq(tokens.userId, existing.id), isNull(tokens.usedAt)));
        }
      }
    }

    const [business] = await tx.select({ id: businesses.id }).from(businesses).where(eq(businesses.ownerId, user.id)).limit(1);
    if (!business) {
      await tx.insert(businesses).values({
        ownerId: user.id,
        name: name?.trim() || email.split("@")[0],
        email,
        trialEndsAt: new Date(Date.now() + getKeyFeatureTrialDays() * 24 * 60 * 60 * 1000).toISOString()
      });
    }
    return { id: user.id, email, sessionVersion: user.sessionVersion, created: Boolean(created) };
  });
}
