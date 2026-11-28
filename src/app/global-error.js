"use client";

import { RotateCw } from "lucide-react";
import "./globals.css";

// Only fires when the root layout itself throws (ThemeProvider, fonts, etc.) — so this can't lean
// on anything that layout would normally provide. Deliberately minimal and self-contained.
export default function GlobalError({ error, reset }) {
  return (
    <html lang="en">
      <body className="flex h-dvh w-full flex-col items-center justify-center gap-5 bg-background px-6 text-center text-foreground antialiased">
        {/* eslint-disable-next-line @next/next/no-img-element -- static brand SVG; next/image adds nothing and global-error cannot rely on the app shell */}
        <img src="/brand/tmch-logo.svg" alt="" aria-hidden="true" className="h-8 w-auto opacity-80" />
        <div className="flex max-w-md flex-col gap-3">
          <h1 className="text-2xl font-extrabold tracking-tight">Ahanex couldn&rsquo;t start</h1>
          <p className="text-sm leading-relaxed text-muted-foreground">
            Something went wrong loading the application shell. Reloading usually fixes this.
          </p>
          {error?.digest && (
            <p className="flex flex-wrap items-center justify-center gap-2 text-xs text-muted-foreground">
              <span>Reference</span>
              <code className="rounded-md border border-border bg-muted px-2 py-1 font-mono text-foreground">{error.digest}</code>
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={() => reset()}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/80"
        >
          <RotateCw className="size-4" />
          Reload
        </button>
      </body>
    </html>
  );
}
