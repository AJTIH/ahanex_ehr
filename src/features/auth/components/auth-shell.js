import Link from "next/link";
import { ThemeToggle } from "@/components/theme/theme-toggle";
import { BrandLogo } from "@/components/common/brand-logo";

// Shared frame for the signed-out auth pages (login, forgot, reset, change password).
export function AuthShell({ title, description, children }) {
  return (
    <div className="relative flex h-dvh w-full items-center justify-center overflow-y-auto px-4 py-8">
      <div className="absolute top-4 right-4 z-10">
        <ThemeToggle />
      </div>

      <div className="flex w-full max-w-sm flex-col items-center">
        <Link href="/" className="mb-4 flex items-center justify-center">
          <BrandLogo adaptive className="h-8" />
        </Link>

        <div className="mb-6 text-center">
          <h1 className="text-xl font-bold text-foreground">{title}</h1>
          {description && <p className="text-sm text-muted-foreground">{description}</p>}
        </div>

        {children}
      </div>
    </div>
  );
}
