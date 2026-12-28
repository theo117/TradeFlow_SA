"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AuthError, CredentialsSignin } from "next-auth";
import { eq } from "drizzle-orm";
import { ZodError } from "zod";
import { signIn, signOut } from "@/auth";
import { normalizeRedirectTarget } from "@/lib/workflows";
import { db } from "@/lib/db";
import { businesses, users } from "@/lib/db/schema";
import { logAuditEvent } from "@/lib/audit";
import {
  createEmailVerificationToken,
  sendEmailVerification,
  verifyEmailToken
} from "@/lib/email-verification";
import { logError, logInfo, logWarn } from "@/lib/observability";
import {
  createPasswordResetToken,
  resetPasswordWithToken,
  sendPasswordResetEmail
} from "@/lib/password-reset";
import { isEmailEnabled } from "@/lib/env";
import { buildRateLimitKey, consumeRateLimit } from "@/lib/rate-limit";
import { hashPassword } from "@/lib/password";
import {
  forgotPasswordSchema,
  registerSchema,
  resetPasswordSchema
} from "@/lib/validations";
import { getKeyFeatureTrialDays } from "@/lib/auth";

function isRedirectError(error: unknown) {
  return (
    typeof error === "object" &&
    error !== null &&
    "digest" in error &&
    String((error as { digest?: unknown }).digest).startsWith("NEXT_REDIRECT")
  );
}

function getClientIp(headerStore: Headers) {
  const forwardedFor = headerStore.get("x-forwarded-for");
  return forwardedFor?.split(",")[0]?.trim() ?? null;
}

async function enforceAnonymousActionLimit({
  action,
  ip,
  email,
  redirectTo
}: {
  action: string;
  ip: string | null;
  email?: string | null;
  redirectTo: string;
}) {
  const result = await consumeRateLimit({
    namespace: `auth.${action}`,
    key: buildRateLimitKey(action, [email?.toLowerCase() || ip]),
    limit: 5,
    windowMs: 15 * 60 * 1000,
    blockMs: 15 * 60 * 1000,
    failClosed: true
  });

  if (result.blocked) {
    logWarn("Anonymous auth action blocked by rate limit", {
      action,
      ip,
      retryAfterSeconds: result.retryAfterSeconds
    });
    redirect(redirectTo);
  }
}

export async function login(formData: FormData) {
  try {
    await signIn("credentials", {
      email: formData.get("email"), password: formData.get("password"),
      redirectTo: normalizeRedirectTarget(formData.get("next"))
    });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    if (error instanceof AuthError) {
      const code = error instanceof CredentialsSignin ? error.code : "unavailable";
      redirect(`/login?code=${encodeURIComponent(code)}`);
    }
    logError("Login failed", error);
    redirect("/login?code=unavailable");
  }
}

export async function register(formData: FormData) {
  // Unconfirmed accounts cannot log in, so never create one without delivery.
  if (!isEmailEnabled()) redirect("/register?code=unavailable");
  const startedAt = Date.now();
  const ip = getClientIp(await headers());

  try {
    const payload = registerSchema.parse({
      businessName: formData.get("businessName"),
      email: String(formData.get("email") ?? "").trim(),
      password: formData.get("password")
    });
    const email = payload.email.toLowerCase();
    // Limit by visitor as well: each attempt can use a different address.
    await enforceAnonymousActionLimit({ action: "register-ip", ip, redirectTo: "/register?code=too_many_attempts" });
    await enforceAnonymousActionLimit({ action: "register", ip, email, redirectTo: "/register?code=too_many_attempts" });

    const passwordHash = await hashPassword(payload.password);
    const account = await db.transaction(async (tx) => {
      const [created] = await tx.insert(users).values({ email, passwordHash })
        .onConflictDoNothing({ target: users.email })
        .returning({ id: users.id });
      if (!created) {
        // Never replace the stored password: this visitor has proven nothing yet.
        const [existing] = await tx.select({ id: users.id, emailVerifiedAt: users.emailVerifiedAt })
          .from(users).where(eq(users.email, email)).limit(1);
        return { id: existing.id, created: false, needsVerification: !existing.emailVerifiedAt };
      }
      await tx.insert(businesses).values({
        ownerId: created.id,
        name: payload.businessName,
        email,
        trialEndsAt: new Date(Date.now() + getKeyFeatureTrialDays() * 24 * 60 * 60 * 1000).toISOString()
      });
      return { id: created.id, created: true, needsVerification: true };
    });

    if (account.created) {
      await logAuditEvent({
        action: "auth.register_pending_email_verification",
        entityType: "user",
        entityId: account.id,
        userId: account.id,
        ip
      });
      logInfo("Registration created pending email verification", { userId: account.id, ip, ms: Date.now() - startedAt });
    }

    if (account.needsVerification) {
      try {
        const verification = await createEmailVerificationToken(account.id);
        await sendEmailVerification({ email, verificationUrl: verification.url });
      } catch (error) {
        // The account exists and the next page offers another link.
        logError("Email verification send failed during registration", error, { userId: account.id, ip });
      }
    }

    // The same answer for new and existing addresses, so it reveals neither.
    redirect("/verify-email?registered=1");
  } catch (error) {
    if (isRedirectError(error)) throw error;
    if (error instanceof ZodError) redirect("/register?code=invalid");
    logError("Registration failed", error, { ip, ms: Date.now() - startedAt });
    redirect("/register?code=unavailable");
  }
}

export async function logout() {
  await signOut({
    redirectTo: "/login"
  });
}

export async function resendEmailVerification(formData: FormData) {
  const startedAt = Date.now();
  const headerStore = await headers();
  const ip = getClientIp(headerStore);

  try {
    const payload = forgotPasswordSchema.parse({
      email: formData.get("email")
    });
    const email = payload.email.toLowerCase();
    await enforceAnonymousActionLimit({
      action: "verify-email-resend",
      ip,
      email,
      redirectTo:
        "/verify-email?sent=1"
    });
    const [user] = await db
      .select({ id: users.id, emailVerifiedAt: users.emailVerifiedAt })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (user && !user.emailVerifiedAt) {
      const verification = await createEmailVerificationToken(user.id);
      try {
        await sendEmailVerification({
          email,
          verificationUrl: verification.url
        });
      } catch (error) {
        logError("Email verification resend provider failed", error, {
          userId: user.id,
          ip,
          ms: Date.now() - startedAt
        });
        await logAuditEvent({
          userId: user.id,
          action: "auth.email_verification_resend_failed",
          entityType: "user",
          entityId: user.id,
          ip,
          metadata: {
            reason: error instanceof Error ? error.message : String(error)
          }
        });
        redirect("/verify-email?sent=1");
      }

      await logAuditEvent({
        userId: user.id,
        action: "auth.email_verification_resent",
        entityType: "user",
        entityId: user.id,
        ip
      });
    }

    logInfo("Email verification resend requested", {
      matchedUser: Boolean(user),
      alreadyVerified: Boolean(user?.emailVerifiedAt),
      ip,
      ms: Date.now() - startedAt
    });

    redirect("/verify-email?sent=1");
  } catch (error) {
    if (error instanceof ZodError) {
      logWarn("Email verification resend validation failed", {
        ip,
        ms: Date.now() - startedAt
      });
      redirect("/verify-email?code=invalid_email");
    }

    if (!isRedirectError(error)) {
      logError("Email verification resend failed", error, {
        ip,
        ms: Date.now() - startedAt
      });
    }
    if (isRedirectError(error)) throw error;
    redirect("/verify-email?sent=1");
  }
}

export async function requestPasswordReset(formData: FormData) {
  const startedAt = Date.now();
  const headerStore = await headers();
  const ip = getClientIp(headerStore);

  try {
    const payload = forgotPasswordSchema.parse({
      email: formData.get("email")
    });
    const email = payload.email.toLowerCase();
    await enforceAnonymousActionLimit({
      action: "password-reset-request",
      ip,
      email,
      redirectTo: "/forgot-password?sent=1"
    });
    const [user] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (user) {
      const reset = await createPasswordResetToken(user.id);
      await sendPasswordResetEmail({
        email,
        resetUrl: reset.url
      });

      await logAuditEvent({
        userId: user.id,
        action: "auth.password_reset_requested",
        entityType: "user",
        entityId: user.id,
        ip
      });
    }

    logInfo("Password reset requested", {
      matchedUser: Boolean(user),
      ip,
      ms: Date.now() - startedAt
    });

    redirect("/forgot-password?sent=1");
  } catch (error) {
    if (error instanceof ZodError) {
      logWarn("Password reset request validation failed", {
        ip,
        ms: Date.now() - startedAt
      });
      redirect("/forgot-password?code=invalid_email");
    }

    if (!isRedirectError(error)) {
      logError("Password reset request failed", error, {
        ip,
        ms: Date.now() - startedAt
      });
    }
    if (isRedirectError(error)) throw error;
    redirect("/forgot-password?sent=1");
  }
}

export async function resetPassword(formData: FormData) {
  const startedAt = Date.now();
  const rawToken = String(formData.get("token") ?? "");
  const headerStore = await headers();
  const ip = getClientIp(headerStore);

  try {
    const payload = resetPasswordSchema.parse({
      token: formData.get("token"),
      password: formData.get("password")
    });
    await enforceAnonymousActionLimit({
      action: "password-reset-submit",
      ip,
      email: rawToken.slice(0, 12),
      redirectTo:
        "/reset-password?code=too_many_attempts"
    });
    const result = await resetPasswordWithToken(payload);

    if (!result.ok) {
      logWarn("Password reset token rejected", {
        reason: result.reason,
        ip,
        ms: Date.now() - startedAt
      });
      redirect("/reset-password?code=invalid_token");
    }

    await logAuditEvent({
      userId: result.userId,
      action: "auth.password_reset_completed",
      entityType: "user",
      entityId: result.userId,
      ip
    });

    logInfo("Password reset completed", {
      userId: result.userId,
      ip,
      ms: Date.now() - startedAt
    });

    redirect("/login?success=password_reset");
  } catch (error) {
    if (error instanceof ZodError) {
      logWarn("Password reset validation failed", {
        ip,
        ms: Date.now() - startedAt
      });
      const url = new URLSearchParams({
        code: "invalid_password"
      });

      if (rawToken) {
        url.set("token", rawToken);
      }

      redirect(`/reset-password?${url.toString()}`);
    }

    if (!isRedirectError(error)) {
      logError("Password reset failed", error, {
        ip,
        ms: Date.now() - startedAt
      });
    }
    if (isRedirectError(error)) throw error;
    redirect("/reset-password?code=unavailable");
  }
}

export async function confirmEmail(formData: FormData) {
  try {
    await enforceAnonymousActionLimit({ action: "verify-email-submit", ip: getClientIp(await headers()), redirectTo: "/verify-email?code=too_many_attempts" });
    const token = formData.get("token");
    if (typeof token !== "string" || !(await verifyEmailToken(token)).ok) redirect("/verify-email?code=invalid_token");
    redirect("/login?success=email_verified");
  } catch (error) {
    if (isRedirectError(error)) throw error;
    logError("Email verification failed", error);
    redirect("/verify-email?code=unavailable");
  }
}
