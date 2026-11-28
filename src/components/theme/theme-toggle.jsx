"use client";

import {useEffect, useState} from "react";
import {useTheme} from "next-themes";
import {Moon, Sun} from "lucide-react";
import {Button} from "@/components/ui/button";

export function ThemeToggle() {
  const {resolvedTheme, setTheme} = useTheme();
  // Avoid a hydration mismatch: the server has no theme cookie/localStorage to read, so render
  // nothing meaningful until mounted on the client (next-themes' own recommended pattern).
  const [mounted, setMounted] = useState(false);

  // Documented next-themes pattern to avoid a hydration mismatch (theme is unknown on the
  // server) — not the "derive state instead" case this rule usually catches.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => setMounted(true), []);

  if (!mounted) {
    return <Button variant="ghost" size="icon" aria-hidden className="rounded-full opacity-0" />;
  }

  const isDark = resolvedTheme === "dark";

  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={isDark ? "Switch to light theme" : "Switch to dark theme"}
      onClick={() => setTheme(isDark ? "light" : "dark")}
      className="relative cursor-pointer overflow-hidden rounded-full hover:bg-brand/10 hover:text-brand"
    >
      <Sun className="size-4 text-chart-3 rotate-0 scale-100 transition-all duration-500 ease-out dark:-rotate-90 dark:scale-0" />
      <Moon className="absolute size-4 text-chart-3 rotate-90 scale-0 transition-all duration-500 ease-out dark:rotate-0 dark:scale-100" />
    </Button>
  );
}
