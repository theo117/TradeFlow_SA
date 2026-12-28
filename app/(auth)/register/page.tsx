import Link from "next/link";
import { AuthDivider } from "@/components/auth/auth-divider";
import { AuthShell } from "@/components/auth/auth-shell";
import { GoogleAuthButton } from "@/components/auth/google-auth-button";
import { Field } from "@/components/forms/field";
import { PendingButton } from "@/components/forms/pending-button";
import { Input } from "@/components/ui/input";
import { registerErrorMessage } from "@/lib/auth-messages";
import { isEmailEnabled } from "@/lib/env";
import { getGoogleCredentials } from "@/lib/google-auth";
import { register } from "../actions";

export default async function RegisterPage({ searchParams }: {
  searchParams: Promise<{ code?: string }>;
}) {
  const error = registerErrorMessage((await searchParams).code);
  const google = Boolean(getGoogleCredentials());
  // New addresses must be confirmed by email, so without delivery the form would
  // create accounts that nobody can log in to.
  const email = isEmailEnabled();

  return <AuthShell title="Create your account" subtitle="Set up your business and start sending quotes.">
    {error ? <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p> : null}
    {google ? <GoogleAuthButton label="Sign up with Google" /> : null}
    {google && email ? <AuthDivider label="Or use email" /> : null}
    {email ? <form action={register} className="space-y-4">
      <Field htmlFor="businessName" label="Business name"><Input id="businessName" name="businessName" autoComplete="organization" minLength={2} maxLength={120} required /></Field>
      <Field htmlFor="email" label="Email"><Input id="email" name="email" type="email" autoComplete="email" required /></Field>
      <Field htmlFor="password" label="Password"><Input id="password" name="password" type="password" autoComplete="new-password" placeholder="At least 10 characters" minLength={10} required /></Field>
      <PendingButton className="w-full" pendingLabel="Creating account...">Create account</PendingButton>
    </form> : null}
    {!google && !email ? <p className="text-sm text-slate-600">New accounts are not available right now. Please <Link href="/contact" className="font-medium text-brand-700">contact us</Link>.</p> : null}
    <p className="text-sm text-slate-500">Already have an account? <Link href="/login" className="font-medium text-brand-700">Log in</Link></p>
  </AuthShell>;
}
