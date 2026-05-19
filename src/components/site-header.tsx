import Link from "next/link";

export function SiteHeader({ signedIn }: { signedIn?: boolean }) {
  return (
    <header className="border-b border-stone-200 bg-white/80 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-4">
        <Link href="/" className="text-lg font-bold text-teal-700">
          Need2Code
        </Link>
        <nav className="flex items-center gap-3 text-sm">
          {signedIn ? (
            <>
              <Link href="/dashboard" className="text-stone-600 hover:text-teal-700">
                Dashboard
              </Link>
              <Link href="/projects/new" className="btn btn-primary">
                New project
              </Link>
            </>
          ) : (
            <>
              <Link href="/login" className="text-stone-600 hover:text-teal-700">
                Log in
              </Link>
              <Link href="/signup" className="btn btn-primary">
                Get started
              </Link>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}

