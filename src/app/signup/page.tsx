"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { signIn } from "next-auth/react";
import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";
import { useLocale } from "@/components/locale-provider";

export default function SignupPage() {
  const router = useRouter();
  const { t } = useLocale();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    const res = await fetch("/api/auth/signup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name,
        email,
        password,
        invite_code: inviteCode,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || t("auth.signupFailed"));
      setLoading(false);
      return;
    }
    await signIn("credentials", { email, password, redirect: false });
    router.push("/projects/new");
    router.refresh();
  }

  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader />
      <div className="flex flex-1 items-center justify-center px-4 py-12">
        <div className="card w-full max-w-md">
          <h1 className="text-2xl font-bold">{t("auth.signupTitle")}</h1>
          <p className="mt-1 text-sm text-stone-500">{t("auth.signupSubtitle")}</p>
          <form onSubmit={onSubmit} className="mt-6 space-y-4">
            <div>
              <label className="text-sm font-medium">{t("auth.name")}</label>
              <input className="input mt-1" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div>
              <label className="text-sm font-medium">{t("auth.email")}</label>
              <input
                className="input mt-1"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="text-sm font-medium">{t("auth.passwordHintStrong")}</label>
              <input
                className="input mt-1"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={10}
              />
            </div>
            <div>
              <label className="text-sm font-medium">{t("auth.inviteCode")}</label>
              <input
                className="input mt-1"
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value)}
                autoComplete="off"
              />
              <p className="mt-1 text-xs text-stone-500">{t("auth.inviteCodeHint")}</p>
            </div>
            {error && <p className="text-sm text-red-600">{error}</p>}
            <button type="submit" className="btn btn-primary w-full" disabled={loading}>
              {loading ? t("auth.signingUp") : t("auth.signUp")}
            </button>
          </form>
          <p className="mt-4 text-center text-sm text-stone-500">
            {t("auth.hasAccount")}{" "}
            <Link href="/login" className="text-teal-700 hover:underline">
              {t("auth.signIn")}
            </Link>
          </p>
        </div>
      </div>
      <SiteFooter />
    </div>
  );
}
