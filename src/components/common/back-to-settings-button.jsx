import { BackButton } from "@/components/common/back-button";

// Settings masters are reached from the /settings menu page, not the sidebar — this is the way
// back to that menu from a master's list page.
export function BackToSettingsButton() {
  return <BackButton href="/settings" label="Back to Settings" />;
}
