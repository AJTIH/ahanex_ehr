# Extractable components

Full source lives in `layouts.md` / `components.md`. Note: the app is Next.js with server-fed props; extract only the visual shell.

## Layout components

## AppSidebar
- Source: `src/components/layout/app-sidebar.jsx`
- Category: layout
- Description: Left sidebar with module switcher, collapsible nav groups for the current module (picked from URL), and account/logout footer
- Extractable props: activeModule/current URL (string, from pathname), user ({displayName, email, photoUrl, gender}), modules (accessible module list), menuUrls (visible menu URLs)
- Hardcoded: brand logo, nav structure from `src/constants/nav.js`, icon names and accents, CSS classes, version label

## DashboardTopbar
- Source: `src/components/layout/dashboard-topbar.jsx`
- Category: layout
- Description: Top bar with sidebar trigger, menu search, light/dark and colour-scheme toggles, approvals count and user menu
- Extractable props: approvalCount (number, default: 0), campus (string), user ({displayName, email, photoUrl, gender})
- Hardcoded: icons, tooltips/labels, CSS classes, theme toggle components

## PortalShell (app shell wrapper)
- Source: `src/app/(portal)/layout.js`
- Category: layout
- Description: SidebarProvider + AppSidebar + SidebarInset with DashboardTopbar and scrollable main (p-3 sm:p-4 md:p-6)
- Extractable props: children (page content)
- Hardcoded: overall h-svh overflow-hidden structure, paddings

## UserMenu
- Source: `src/components/layout/user-menu.jsx`
- Category: layout
- Description: Account dropdown in the top bar with avatar and logout
- Extractable props: user ({displayName, email, photoUrl, gender})
- Hardcoded: menu items, icons, CSS

## TopbarSearch
- Source: `src/components/layout/topbar-search.jsx`
- Category: layout
- Description: Popover command palette that searches accessible menu items
- Extractable props: menuUrls (visible URLs), modules
- Hardcoded: placeholder text, icons, CSS

## BackButton
- Source: `src/components/common/back-button.jsx`
- Category: layout
- Description: Back link shown at the top of detail/list pages (no breadcrumb component in the shell)
- Extractable props: href (string), label (string)
- Hardcoded: icon, CSS

## Pager
- Source: `src/components/common/pager.jsx`
- Category: layout
- Description: List pagination controls
- Extractable props: page, pageSize, total, baseHref
- Hardcoded: button labels, CSS

## Basic components

## Button
- Source: `src/components/ui/button.jsx`
- Category: basic
- Description: shadcn Button with variants (default, outline, secondary, ghost, destructive, link) and sizes
- Extractable props: variant (string, default: "default"), size (string, default: "default")
- Hardcoded: CSS classes

## Card
- Source: `src/components/ui/card.jsx`
- Category: basic
- Description: Card container with header/title/description/action/content/footer slots
- Extractable props: none beyond content
- Hardcoded: all CSS

## Input / Textarea
- Source: `src/components/ui/input.jsx`, `src/components/ui/textarea.jsx`
- Category: basic
- Description: Text inputs
- Extractable props: placeholder, disabled, aria-invalid
- Hardcoded: CSS

## Select
- Source: `src/components/ui/select.jsx`
- Category: basic
- Description: Radix select dropdown
- Extractable props: value, placeholder
- Hardcoded: CSS

## Field
- Source: `src/components/ui/field.jsx`
- Category: basic
- Description: Form field wrapper (Field, FieldLabel, FieldError, FieldDescription, FieldGroup)
- Extractable props: orientation, invalid state, error text
- Hardcoded: CSS

## Badge
- Source: `src/components/ui/badge.jsx`
- Category: basic
- Description: Status/tag badge with variants
- Extractable props: variant (string, default: "default")
- Hardcoded: CSS

## Avatar
- Source: `src/components/ui/avatar.jsx`
- Category: basic
- Description: User avatar with fallback
- Extractable props: image src, fallback text
- Hardcoded: CSS

## Table
- Source: `src/components/ui/table.jsx`
- Category: basic
- Description: Data table primitives
- Extractable props: none (rows are content)
- Hardcoded: CSS

## Tabs
- Source: `src/components/ui/tabs.jsx`
- Category: basic
- Description: Tabs list/trigger/content
- Extractable props: value/defaultValue (active tab)
- Hardcoded: CSS

## Dialog / AlertDialog
- Source: `src/components/ui/dialog.jsx`, `src/components/ui/alert-dialog.jsx`
- Category: basic
- Description: Modal dialog and confirmation dialog
- Extractable props: open, title, description
- Hardcoded: CSS

## Checkbox / Switch
- Source: `src/components/ui/checkbox.jsx`, `src/components/ui/switch.jsx`
- Category: basic
- Description: Boolean controls
- Extractable props: checked, disabled
- Hardcoded: CSS
