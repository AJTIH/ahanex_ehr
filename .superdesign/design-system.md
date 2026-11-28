# Ahanex — design system (for Superdesign)

## Product context
Ahanex is the unified healthcare and campus platform (a hospital campus in Kollam, India). The target screen is the **Employee profile** page of the HRM module (`/hr/employees/[id]/profile`), used by HR staff and administrators on desktop (mostly) and tablet/phone (sometimes). One profile belongs to a person; it has sections, **each saved on its own** (per-section Save, not one big form):

1. Personal details (date of birth, gender, marital status, spouse/guardian, blood group, religion, nationality, notice period, remarks)
2. Contact and address (mobile, e-mail, phone, permanent and present address with state / district / locality / PIN, "same as permanent")
3. Languages (read / write / speak ticks for Malayalam, Hindi, English, Tamil, Arabic, Other)
4. Verification (background check, second-level check, status, remarks)
5. Statutory details (PAN, Aadhaar, passport, licence, PF / UAN / ESI / NPS / LWF) — encrypted, shown masked as `••••1234`, with a Reveal eye button; shows a "Restricted — ask an administrator for sensitive-data access" card to users without access
6. Bank details (bank, branch, IFSC, salary type, masked account number)
7. Relatives (hospital patients: relation, name, age, MRD number, "Not verified" badge, mobile) — table with Add / Edit / Remove in a dialog, "Show removed" switch
8. Qualifications, 9. Registrations (council, number, valid until, red "Expired" badge), 10. Experience — same list pattern
11. Documents (certificates, ID proofs, letters; view / download / remove; ID proofs "Restricted" lock row without sensitive access)

Header of the profile: photo (with "Change photo" camera button) inside a **completeness ring** with a percentage, name, designation · department, status chips (Active, probation, "Profile N of 5"), a list of facts with icons (Emp ID, Emp No, organization, department, designation, since date, mobile, e-mail) and a **"Complete the profile"** panel on the right: each missing detail is a row with a round icon, "Add date of birth", a "+20%" chip, and a full-width pill button "Add N missing details".
Left of the content: a sticky **Quick links** card listing the sections, with small count / "Add" hints. On mobile it becomes a "Jump to section" dropdown.

## Visual language (hard constraints)
- Stack: Next.js + React, **Tailwind CSS v4**, **shadcn/ui (radix-nova)**. Use shadcn components (Card, Button, Input, Select, Checkbox, Switch, Badge, Avatar, Table, Dialog, AlertDialog, Alert, Progress, Field/FieldLabel/FieldError). No hard-coded hex in components: use the theme tokens only.
- Palette is the Phoenix admin theme, with a light and a dark mode: **primary blue `#3874ff`** (dark mode `#85a9ff`), background `#f5f7fa` (dark `#0f111a`), card `#ffffff` (dark `#141824`), foreground `#141824`, muted surface `#eff2f6`, muted text `#525b75`, border `#cbd0dd`, success `#25b003`, warning `#e5780b`, danger `#fa3b1d`.
- Font: the app's sans font (Nunito Sans style, system fallback); headings use the same family, semibold/bold. Type is small and dense: body 14px, labels/help 12px, page title 24-30px bold.
- Radius: base `0.375rem`; cards use `rounded-xl`/`rounded-2xl`; pills (`rounded-full`) for chips, the completion CTA and the ring percentage. Soft shadows (`shadow-sm`) and `ring-1 ring-foreground/10` card outlines; no heavy shadows, no gradients except a very light primary tint (`bg-primary/5`) on highlight panels.
- Icons: **lucide-react**, 16px inside buttons/rows, 20px in section icon tiles (a 40px rounded-xl tile tinted `bg-primary/10` with a `text-primary` icon).
- Forms use label-above fields (12px label, 36px inputs), 2-3 columns on desktop, 1 column on mobile; Save button right-aligned in a card footer on a faint muted band, with a "Saved ✓" tick and "unsaved changes" note on the left.
- Works in light and dark and down to 360px wide; 16px side gutter on mobile; no horizontal page scroll (tables scroll inside their card).
- Accessibility: visible focus rings, 44px touch targets on mobile, status never by colour alone, icon-only buttons have labels.

## What must stay the same when exploring variations
Content and behaviour: all sections above, per-section Save buttons, the completion ring + "Complete the profile" panel with its round-icon rows, quick links with counts, the Restricted state for sensitive data, the photo with the camera button. Explore layout, hierarchy, header composition, card styling and density — never invent fonts, colours or components outside this system.
