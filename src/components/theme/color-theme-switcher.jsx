"use client";

import {Palette} from "lucide-react";
import {Button} from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {COLOR_THEMES} from "@/constants/color-themes";
import {useColorTheme} from "@/components/theme/color-theme-provider";

export function ColorThemeSwitcher() {
  const {colorTheme, setColorTheme} = useColorTheme();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="Choose colour scheme" className="cursor-pointer rounded-full">
          <Palette className="size-4 text-chart-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={10} className="w-52">
        <DropdownMenuLabel>Colour scheme</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuRadioGroup value={colorTheme} onValueChange={setColorTheme}>
          {COLOR_THEMES.map((theme) => (
            <DropdownMenuRadioItem key={theme.id} value={theme.id} className="cursor-pointer">
              <span className="flex items-center gap-2">
                <span className="flex overflow-hidden rounded-full ring-1 ring-border">
                  <span className="size-4" style={{background: theme.swatch[0]}} />
                  <span className="size-4" style={{background: theme.swatch[1]}} />
                </span>
                {theme.label}
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
