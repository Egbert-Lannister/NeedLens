# helper to write login page with correct div tags
content = r'''"use client";

import { signIn } from "next-auth/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    const res = await signIn("credentials", {
      email,
      password,
      redirect: false,
    });
    setLoading(false);
    if (res?.error) {
      setError("Invalid email or password");
      return;
    }
    router.push("/dashboard");
    router.refresh();
  }

  return (
    <WRAPPER className="flex min-h-screen items-center justify-center px-4">
      <WRAPPER className="card w-full max-w-md">
        <h1 className="text-2xl font-bold">Log in</h1>
        <p className="mt-1 text-sm text-stone-500">Welcome back to Need2Code</p>
        <form onSubmit={onSubmit} className="mt-6 space-y-4">
          <WRAPPER>
            <label className="text-sm font-medium">Email</label>
            <input
              className="input mt-1"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </WRAPPER>
          <WRAPPER>
            <label className="text-sm font-medium">Password</label>
            <input
              className="input mt-1"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </WRAPPER>
          {error && <p className="text-sm text-red-600">{error}</p>}
          <button type="submit" className="btn btn-primary w-full" disabled={loading}>
            {loading ? "Signing in..." : "Sign in"}
          </button>
        </form>
        <p className="mt-4 text-center text-sm text-stone-500">
          No account?{" "}
          <Link href="/signup" className="text-teal-700 hover:underline">
            Sign up
          </Link>
        </p>
      </WRAPPER>
    </WRAPPER>
  );
}
'''
tag = "div"
content = content.replace("WRAPPER", tag)
path = r"WORKSPACE\Need2Code\src\app\login\page.tsx"
open(path, "w", encoding="utf-8").write(content)
print("wrote", path)
