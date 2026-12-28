import Link from "next/link";
import { AuthDivider } from "@/components/auth/auth-divider";
import { GoogleAuthButton } from "@/components/auth/google-auth-button";
import { loginErrorMessage, loginSuccessMessage } from "@/lib/auth-messages";
import { getGoogleCredentials } from "@/lib/google-auth";
import { normalizeRedirectTarget } from "@/lib/workflows";
import { AuthShell } from "@/components/auth/auth-shell";
import { LoginForm } from "@/components/auth/login-form";

export default async function LoginPage({
  searchParams
}: {
  searchParams: Promise<{ error?: string; code?: string; next?: string; success?: string }>;
}) {
  const params = await searchParams;
  const error = loginErrorMessage(params.code ?? params.error);

  return (
    <AuthShell
      title="Welcome back"
      subtitle="Login to access your quotes, services, and customer records."
    >
      {getGoogleCredentials() ? (
        <>
          <GoogleAuthButton redirectTo={normalizeRedirectTarget(params.next ?? null)} />
          <AuthDivider label="Or use email" />
        </>
      ) : null}
      <LoginForm
        next={params.next}
        initialError={error}
        initialSuccess={loginSuccessMessage(params.success)}
      />
      <p className="text-sm text-slate-500">
        New to TradeFlow?{" "}
        <Link href="/register" className="font-medium text-brand-700">
          Create an account
        </Link>
      </p>
    </AuthShell>
  );
}
