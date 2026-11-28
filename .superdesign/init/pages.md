# Pages - dependency trees

Paths relative to repo root. `ui/*` = `src/components/ui/*`. Server-only imports (services, repositories, `@/lib/auth`, actions, validations) are listed as leaves but are not UI. Shell chrome shared by every portal page is listed once under "Portal shell" and omitted elsewhere.

## Portal shell (applies to all /hr, /doc, /settings, /task pages)
Entry: `src/app/(portal)/layout.js`
- `src/components/layout/app-sidebar.jsx`
  - `src/features/auth/components/logout-menu-item`
  - `src/constants/nav.js`, `src/constants/icon-accents`
  - `src/components/layout/account-avatar.jsx` (-> `ui/avatar`, `src/components/icons/male-user-icon`, `female-user-icon`)
  - `ui/collapsible`, `ui/sidebar`
  - `src/components/common/app-version.jsx`
- `src/components/layout/dashboard-topbar.jsx`
  - `ui/sidebar`, `ui/button`, `src/components/common/app-version.jsx`
  - `src/components/theme/theme-toggle.jsx`, `src/components/theme/color-theme-switcher.jsx`
  - `src/components/layout/topbar-search.jsx` (-> `ui/popover`, `ui/command`, `src/constants/nav.js`)
  - `src/components/layout/user-menu.jsx` (-> `ui/dropdown-menu`, `account-avatar`, `logout-menu-item`)
- `src/app/(portal)/(hr)/layout.js` (permission gate only)

## /hr/employees/[id]/profile (Employee profile)
Entry: `src/app/(portal)/(hr)/hr/employees/[id]/profile/page.js` -> `src/features/profile/pages/profile-page.js`
Loading: `.../profile/loading.js` -> `src/features/profile/components/profile-skeleton.jsx` (-> `ui/card`, `ui/skeleton`)
Dependencies:
- `ui/button`
- (server) `src/lib/auth`, `src/features/hr-master/services/hrMasterService`, `src/features/employee/services/probationService`, `src/features/profile/repositories/profileRepository`, `src/features/profile/services/{profileService,profileDocumentService,statutoryService,bankService}`
- `src/features/profile/components/profile-header.jsx`
  - `ui/badge`, `ui/button`, `ui/card`
  - `src/features/profile/components/profile-photo.jsx`
    - `ui/avatar`, `ui/button`, `ui/dialog`
    - `src/components/common/file-upload.jsx`
    - `src/lib/action-result`, `src/lib/notify`, `src/features/profile/lib/profile-constants`
    - `src/features/profile/actions/document-actions`
- `src/features/profile/components/profile-nav.jsx`
  - `ui/select`
- `src/features/profile/components/section-personal.jsx`
  - `ui/input`, `ui/textarea`, `ui/field`
  - `profile-section.jsx` (-> `ui/button`, `ui/card`, `section-heading.jsx` (-> `ui/card`), `src/components/common/saving-overlay.jsx`, `src/hooks/use-online-status`)
  - `section-notice.jsx` (-> `ui/alert`, `ui/button`, `use-section-save.js` (-> `src/lib/action-result`, `src/lib/notify`))
  - `profile-fields.jsx` (-> `ui/select`, `ui/field`)
  - `use-section-save.js`
  - `src/features/profile/lib/profile-constants`, `validations/profile-validation`, `actions/profile-actions`
- `src/features/profile/components/section-contact.jsx`
  - `ui/checkbox`, `ui/input`, `ui/field`, `profile-section.jsx`, `section-notice.jsx`, `profile-fields.jsx`, `use-section-save.js`
- `src/features/profile/components/section-languages.jsx`
  - `ui/checkbox`, `ui/input`, `ui/field`, `profile-section.jsx`, `section-notice.jsx`, `use-section-save.js`
- `src/features/profile/components/section-verification.jsx`
  - `ui/checkbox`, `ui/textarea`, `ui/field`, `profile-section.jsx`, `section-notice.jsx`, `profile-fields.jsx`, `use-section-save.js`
- `src/features/profile/components/section-statutory.jsx`
  - `ui/switch`, `ui/field`, `profile-section.jsx`, `section-notice.jsx`, `use-section-save.js`
  - `sensitive-field.jsx` (-> `ui/button`, `ui/input`, `ui/field`)
  - `sensitive-section-states.jsx` (-> `ui/alert`, `profile-section.jsx`)
  - `actions/sensitive-actions`, `validations/sensitive-validation`
- `src/features/profile/components/section-bank.jsx`
  - `ui/input`, `ui/field`, `profile-section.jsx`, `section-notice.jsx`, `profile-fields.jsx`, `sensitive-field.jsx`, `sensitive-section-states.jsx`, `use-section-save.js`
- `src/features/profile/components/section-relatives.jsx`
  - `ui/badge`, `ui/field`, `ui/input`, `ui/textarea`, `profile-fields.jsx`
  - `profile-list-section.jsx`
    - `ui/alert`, `ui/alert-dialog`, `ui/badge`, `ui/button`, `ui/card`, `ui/dialog`, `ui/label`, `ui/switch`, `ui/table`
    - `src/components/common/saving-overlay.jsx`, `src/hooks/use-online-status`, `section-heading.jsx`
  - `src/features/employee/rules/termRules`, `lib/list-rules`, `validations/list-validation`, `actions/list-actions`
- `src/features/profile/components/section-qualifications.jsx`
  - `ui/field`, `ui/input`, `profile-fields.jsx`, `profile-list-section.jsx`
- `src/features/profile/components/section-registrations.jsx`
  - `ui/badge`, `ui/field`, `ui/input`, `profile-fields.jsx`, `profile-list-section.jsx`
- `src/features/profile/components/section-experience.jsx`
  - `ui/checkbox`, `ui/field`, `ui/input`, `profile-list-section.jsx`
- `src/features/profile/components/section-documents.jsx`
  - `ui/alert`, `ui/alert-dialog`, `ui/badge`, `ui/button`, `ui/card`, `ui/dialog`, `ui/field`, `ui/input`, `ui/label`, `ui/switch`, `ui/table`, `ui/textarea`
  - `src/components/common/saving-overlay.jsx`, `src/components/common/file-upload.jsx`
  - `src/features/file/components/file-viewer-dialog.jsx` (-> `ui/dialog`, `pdf-canvas-viewer`, `protected-surface`)
  - `profile-fields.jsx`, `section-heading.jsx`
  - `validations/document-validation`, `actions/document-actions`

## /hr/employees (Employees list)
Entry: `src/app/(portal)/(hr)/hr/employees/page.js` -> `src/features/employee/pages/employee-page.js`
- `ui/badge`, `ui/button`, `ui/table`
- `src/components/common/back-button.jsx`
- `src/components/common/pager.jsx` (-> `ui/button`, `src/lib/pagination`)
- `src/features/employee/components/employee-filters.jsx` (-> `ui/button`, `ui/field`, `ui/input`, `ui/select`, `src/features/employment-category/constants/stages`)
- `src/features/employee/components/employee-info-dialog.jsx` (-> `src/components/common/master-info-dialog.jsx`)
- (server) `src/lib/auth`, `src/features/employee/services/employeeService`

## /hr/employees/[id]/edit (Employee edit)
Entry: `.../[id]/edit/page.js` -> `src/features/employee/pages/edit-employee-page.js`
- `src/features/employee/components/employee-form.jsx` (RHF form; uses `ui/field`, `ui/input`, `ui/select` via shared form fields)
- (server) `src/features/employee/services/employeeService`, `validations/employee-validation`

## /hr (HRM module dashboard / landing)
Entry: `src/app/(portal)/(hr)/hr/page.js`
- `src/features/modules/components/module-landing.jsx`
  - `src/components/common/app-version.jsx`
  - `src/constants/nav.js`, `src/constants/icon-accents`

## /modules (module picker after login)
Entry: `src/app/(hub)/modules/page.js` (layout `src/app/(hub)/layout.js`); lists modules from `src/constants/nav.js` per access permission.

## /settings (Settings landing)
Entry: `src/app/(portal)/(settings)/settings/page.js`; module layout `src/app/(portal)/(settings)/layout.js`; master CRUD pages (e.g. `/designations`) follow the master-crud pattern: `src/components/common/data-table.jsx`, `search-filter.jsx`, `pager.jsx`, `master-info-dialog.jsx`, `back-to-settings-button.jsx`.
