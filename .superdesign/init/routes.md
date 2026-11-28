# Routes

Next.js 16 App Router, file-based (no router config file). Route groups in parentheses do not appear in URLs. Most `page.js` files are thin re-exports from `src/features/<feature>/pages/*`.

## Layout hierarchy
- Root: `src/app/layout.js` (fonts, theme providers, Toaster) applies to everything.
- Public/auth pages (no shell): `/login`, `/forgot-password`, `/reset-password`, `/change-password`, `/mfa`.
- `(hub)` group: `src/app/(hub)/layout.js` - module picker / account pages (no sidebar).
- `(portal)` group: `src/app/(portal)/layout.js` - full shell (AppSidebar + DashboardTopbar + main). Module groups `(hr)`, `(settings)`, `(doc)`, `(document)`, `(task)`, `(campus)`, `(bis)` each have a `layout.js` that only gates module access.

## Route table
| URL | Page file | Layout chain |
| --- | --- | --- |
| `/` | `src/app/page.js` (redirect to /modules or /login) | root |
| `/login` | `src/app/login/page.js` (approved design, keep) | root |
| `/forgot-password`, `/reset-password`, `/change-password`, `/mfa` | `src/app/<name>/page.js` | root |
| `/modules` | `src/app/(hub)/modules/page.js` (module picker) | root > (hub) |
| `/account/sessions` | `src/app/(hub)/account/sessions/page.js` | root > (hub) |
| `/hr` | `src/app/(portal)/(hr)/hr/page.js` (ModuleLanding, moduleKey "hr") | root > (portal) > (hr) |
| `/hr/employees` | `src/app/(portal)/(hr)/hr/employees/page.js` -> `src/features/employee/pages/employee-page.js` | root > (portal) > (hr) |
| `/hr/employees/new` | `.../hr/employees/new/page.js` | same |
| `/hr/employees/[id]/edit` | `.../hr/employees/[id]/edit/page.js` -> `src/features/employee/pages/edit-employee-page.js` | same |
| `/hr/employees/[id]/profile` | `.../hr/employees/[id]/profile/page.js` -> `src/features/profile/pages/profile-page.js` (loading.js -> ProfileSkeleton) | same |
| `/doc` | `src/app/(portal)/(doc)/doc/page.js` | root > (portal) > (doc) |
| `/doc/documents`, `/doc/documents/new`, `/doc/documents/[id]`, `/doc/documents/[id]/edit` | `(doc)/doc/documents/...` | same |
| `/doc/categories`, `/doc/access` | `(doc)/doc/...` | same |
| `/doc/masters/[kind]`, `/new`, `/[id]/edit` | `(doc)/doc/masters/[kind]/...` | same |
| `/documents` | `(document)/documents/page.js` | root > (portal) > (document) |
| `/task`, `/task/my-tasks`, `/task/projects`, `/task/projects/new`, `/task/projects/[id]`, `/task/portfolios`, `/task/meetings`, `/task/schedules`, `/task/schedules/new`, `/task/tasks/new`, `/task/teams/new`, `/task/timesheets` | `(task)/task/...` | root > (portal) > (task) |
| `/campus` | `(campus)/campus/page.js` | root > (portal) > (campus) |
| `/bis` | `(bis)/bis/page.js` | root > (portal) > (bis) |
| `/approvals`, `/approvals/[id]` | `src/app/(portal)/approvals/...` | root > (portal) |
| `/settings` | `(settings)/settings/page.js` | root > (portal) > (settings) |
| `/settings/security`, `/settings/sessions`, `/settings/audit`, `/settings/access-review`, `/settings/file-storage`, `/settings/bis`, `/settings/bis-fetch` | `(settings)/settings/<name>/page.js` | same |
| `/settings/workflows`, `/settings/workflows/[id]` | `(settings)/settings/workflows/...` | same |
| `/settings/hrm`, `/settings/hrm/policy`, `/settings/hrm/renewals` | `(settings)/settings/hrm/...` | same |
| `/settings/hrm/categories` (+ `/new`, `/[id]/edit`), `/settings/hrm/seniority` (+ `/new`, `/[id]/edit`), `/settings/hrm/masters/[kind]` (+ `/new`, `/[id]/edit`) | `(settings)/settings/hrm/...` | same |
| `/users` (+ `/new`, `/[id]/edit`), `/roles` (+ `/new`, `/[id]/edit`) | `(settings)/users|roles/...` | same |
| `/departments`, `/designations`, `/buildings`, `/floors`, `/rooms` (each + `/new`, `/[id]/edit`), `/organizations` (+ `/[id]/edit`), `/campus-details` | `(settings)/<name>/...` | same |

Every list route has a `loading.js` sibling; errors: `src/app/error.js`, `global-error.js`, `(portal)/error.js`, `not-found.js`, `forbidden.js`, `unauthorized.js`.

## API routes (route handlers)
`/api/auth/{login,logout,me,change-password,forgot-password,reset-password}`, `/api/files/upload`, `/api/files/[id]/access`, `/api/files/download/[token]`, `/api/users/[id]/photo`.

## Key page summaries
- `/modules`: post-login module picker (CRM, HRM, BIS, Doc, Settings) shown per access permission.
- `/hr`: `ModuleLanding` (`src/features/modules/components/module-landing.jsx`) - module title, icon accent, phase note, quick links from `src/constants/nav.js`.
- `/hr/employees`: server page - back button, title, filters (`employee-filters`), a Table of employees with Badge status, row info dialog (`employee-info-dialog`), `Pager` pagination.
- `/hr/employees/[id]/edit`: employee edit form (RHF + shadcn Field).
- `/hr/employees/[id]/profile`: employee profile - `ProfileHeader` (photo, name, badges, action Buttons), `ProfileNav` (section Select/anchor nav), then stacked Card sections: Personal, Contact, Languages, Verification, Statutory (sensitive), Bank (sensitive), Relatives, Qualifications, Registrations, Experience (list tables with add/edit Dialogs and AlertDialog deletes), Documents (table + upload + viewer).
- Navigation is defined in one file: `src/constants/nav.js`.
