"use client";

import { ThemeProvider as NextThemesProvider } from "next-themes";

// class-based dark mode (globals.css defines `.dark`), light by default — matches the reference
// design. See doc/development/ui-theme.md for the token values this switches between.
export function ThemeProvider({ children, nonce }) {
  return (
    <NextThemesProvider attribute="class" defaultTheme="light" enableSystem={false} nonce={nonce}>
      {children}
    </NextThemesProvider>
  );
}
