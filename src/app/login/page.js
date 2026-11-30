import { redirect } from "next/navigation";
import { ThemeToggle } from "@/components/theme/theme-toggle";
import { AppVersion } from "@/components/common/app-version";
import { LoginForm } from "./login-form";
import { getCurrentUser } from "@/lib/auth";

export const metadata = {
  title: "Log in — Ahanex",
};

export default async function LoginPage({ searchParams }) {
  const user = await getCurrentUser();
  if (user) redirect("/modules");

  const { next, reset } = await searchParams;

  return (
    <div className="relative flex min-h-screen bg-background">
      <div className="absolute top-4 right-4 z-20">
        <ThemeToggle />
      </div>

      {/* Brand panel — deliberately theme-independent so the logo's dark wordmark stays legible in both light and dark mode */}
      <div className="relative hidden w-1/2 flex-col lg:-mr-12 lg:w-[calc(50%+3rem)] xl:-mr-18 xl:w-[calc(50%+4.5rem)] justify-between overflow-hidden bg-linear-to-br from-[#fdf2f9] via-[#f4f1fc] to-[#eef8fc] px-12 py-10 lg:flex">
        <div
          className="pointer-events-none absolute -top-24 -left-24 size-72 rounded-full bg-[#d8478f]/20 blur-3xl"
          aria-hidden="true"
        />
        <div
          className="pointer-events-none absolute top-1/3 -right-28 size-80 rounded-full bg-[#6f42c1]/15 blur-3xl"
          aria-hidden="true"
        />
        <div
          className="pointer-events-none absolute -bottom-28 left-1/4 size-96 rounded-full bg-[#0097eb]/15 blur-3xl"
          aria-hidden="true"
        />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/brand/tmch-logo.svg"
          alt=""
          aria-hidden="true"
          className="pointer-events-none absolute -right-12 -bottom-14 h-72 w-auto opacity-[0.07]"
        />

        {/* Slanted (~75°) S-curved divider: the form side's background is painted over the panel's right edge */}
        <svg
          className="pointer-events-none absolute inset-y-0 right-0 z-[1] h-full w-24 fill-background xl:w-36"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path d="M100 0 C100 30 0 70 0 100 L100 100 Z" />
        </svg>

        <div className="relative z-10">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/tmc-logo-name.svg" alt="Ahanex" className="h-9 w-auto drop-shadow-sm" />
        </div>

        <div className="relative z-10 flex flex-1 items-center justify-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/illustrations/login-hero.svg"
            alt="Illustration of an online doctor consultation"
            className="w-full max-w-lg drop-shadow-2xl"
          />
        </div>

        <p className="relative z-10 flex flex-wrap items-baseline gap-x-3 text-xs text-slate-500">
          <span>&copy; {new Date().getFullYear()} Ahanex. All rights reserved.</span>
          <AppVersion className="!text-slate-400" />
        </p>
      </div>

      <div className="relative z-10 flex w-full flex-col items-center justify-center px-6 py-16 lg:w-1/2">
        <div className="w-full max-w-sm">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/brand/tmc-logo-name.svg"
            alt="Ahanex"
            className="mx-auto mb-8 h-9 w-auto lg:hidden"
          />

          <h1 className="font-heading text-3xl font-semibold tracking-tight text-foreground">
            Welcome to Ahanex !!
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Unified Healthcare &amp; Clinic Solution
          </p>

          {reset && (
            <p className="mt-6 w-full rounded-md border border-border bg-muted px-3 py-2 text-sm text-foreground">
              Your password was changed. Please sign in with your new password.
            </p>
          )}

          <LoginForm next={typeof next === "string" ? next : undefined} />

          <p className="mt-6 text-center text-sm text-muted-foreground">
            Need access? Contact your system administrator.
          </p>
        </div>
      </div>
    </div>
  );
}
