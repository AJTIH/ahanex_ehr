"use client"

import { useTheme } from "next-themes"
import { Toaster as Sonner } from "sonner";
import { CircleCheckIcon, InfoIcon, TriangleAlertIcon, OctagonXIcon, Loader2Icon } from "lucide-react"

const Toaster = ({
  ...props
}) => {
  const { theme = "system" } = useTheme()

  return (
    <Sonner
      theme={theme}
      className="toaster group"
      position="top-right"
      richColors
      closeButton
      visibleToasts={4}
      offset={16}
      icons={{
        success: (
          <CircleCheckIcon className="size-4" />
        ),
        info: (
          <InfoIcon className="size-4" />
        ),
        warning: (
          <TriangleAlertIcon className="size-4" />
        ),
        error: (
          <OctagonXIcon className="size-4" />
        ),
        loading: (
          <Loader2Icon className="size-4 animate-spin" />
        ),
      }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius)"
        }
      }
      toastOptions={{
        classNames: {
          // "!" suffix (Tailwind v4 important) — Sonner's own [data-sonner-toast] rules outrank
          // plain utilities. The coloured left bar is the premium accent per toast type.
          toast: "cn-toast shadow-lg! border-l-4! gap-3!",
          title: "font-semibold!",
          description: "opacity-90!",
          success: "border-l-emerald-500!",
          error: "border-l-red-500!",
          warning: "border-l-amber-500!",
        },
      }}
      {...props}
    />
  );
}

export { Toaster }
