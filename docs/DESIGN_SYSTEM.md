# My Dental Platform UI System

The interface follows a **quiet clinical confidence** direction: warm-white
surfaces, precise ink typography, tenant-controlled colour, generous spacing,
and restrained motion. Patient pages should feel calm and human. Operational
screens should feel dense enough to work quickly without becoming visually
noisy.

The source of truth is `src/design-system.css`. It is loaded after Tailwind and
the legacy compatibility styles, so its semantic primitives win without
breaking older screens during migration.

## 1. Typography

- **Newsreader** is the clinic-facing display typeface. Use it for patient-page
  hero and section headings only.
- **Instrument Sans** is the interface typeface. Use it for navigation, forms,
  cards, dashboards, tables, and all body copy.
- Platform and admin headings intentionally stay in Instrument Sans because
  operational software needs a quieter hierarchy than the public website.

Use:

```html
<p class="ui-eyebrow">Services</p>
<h1 class="ui-display">Care that starts with listening.</h1>
<p class="ui-lede">Clear next steps, transparent costs, and a calm visit.</p>
```

Available roles:

- `ui-display` — one page-level marketing headline
- `ui-heading` — section and major panel headings
- `ui-heading-interface` — pair with `ui-heading` for the shared sans-serif account-screen heading
- `ui-title` — card and list-item headings
- `ui-lede` — introductory body copy
- `ui-body` — ordinary copy
- `ui-caption` — metadata and supporting labels
- `ui-eyebrow` — short section context; never use for a sentence
- `ui-link` — contextual text links

## 2. Colour architecture

Never choose a raw colour in an Angular template. Use a semantic token.

### Neutral tokens

| Purpose | CSS token | Tailwind token |
|---|---|---|
| Page canvas | `--ui-canvas` | `bg-ui-canvas` |
| Raised surface | `--ui-surface` | `bg-ui-surface` |
| Muted surface | `--ui-surface-muted` | `bg-ui-muted` |
| Primary text | `--ui-ink` | `text-ui-ink` |
| Supporting text | `--ui-ink-soft` | `text-ui-ink-soft` |
| Muted text | `--ui-ink-muted` | `text-ui-ink-muted` |
| Divider | `--ui-line` | `border-ui-line` |

### Tenant-aware tokens

`ClinicConfigService` owns the underlying `--accent*` values. The UI consumes
only these semantic aliases:

- `--ui-primary`
- `--ui-primary-hover`
- `--ui-primary-soft`
- `--ui-primary-line`
- `--ui-primary-shadow`

This lets the same component work for every clinic theme without colour-class
override hacks.

### Status tokens

Use success, warning, danger, and info only when communicating a real state.
Do not use green to decorate a card or red to attract attention.

## 3. Layout

```html
<section class="ui-section">
  <div class="ui-container">...</div>
</section>
```

- `ui-container` — application content width and responsive gutters
- `ui-container-reading` — narrow copy, confirmations, and focused CTAs
- `ui-section` — primary page section rhythm
- `ui-section-compact` — dashboards and secondary public sections
- `ui-grid-auto` — responsive repeated-card layout
- `ui-stack` — vertical content rhythm
- `ui-cluster` — wrapping horizontal action/metadata group

Account screens use `ui-auth-layout` for their outer grid and responsive spacing.
Add `ui-auth-layout-split` when a desktop supporting aside is present. Pair
`ui-card` with `ui-auth-card` for the common 28rem maximum form width and 1.5rem
content gap; use `ui-auth-footer` for separated secondary actions. These are
presentation patterns; authentication and role-specific routing stay in their
existing components and services.

Clinic onboarding pairs `ui-auth-layout` with `ui-onboarding-layout` while the
desktop preview is present. Its three-stage progress list uses `ui-steps` and
`ui-step`, `aria-current="step"` for the active stage, and
`ui-step-complete` with accessible completion text for completed stages.

Do not create a new `max-w-* + px-*` combination for each page. Use the
container primitives and add a grid only where the content requires it.

## 4. Surfaces

```html
<article class="ui-card">...</article>
<article class="ui-card ui-card-muted">...</article>
<a class="ui-card ui-card-interactive">...</a>
```

- `ui-card` — normal panel
- `ui-card-muted` — highlighted or contextual panel
- `ui-card-interactive` — clickable/hoverable card
- `ui-lens` — subtle clinical grid texture for a hero or one key panel
- `ui-divider` — semantic divider
- `ui-table-shell` + `ui-table` — desktop data tables
- `ui-empty-state` — no-result and first-use state
- `ui-skeleton` — loading placeholder

Avoid cards inside cards. An inner bordered surface is appropriate only for a
real repeated item, form grouping, or independently actionable region.

Directory provider cards reuse the clinic listing stylesheet in
`dentist-listing-card.component.css`: profile, location, fee and expandable
details sit beside a muted booking panel on desktop, then stack below 768px.
Keep appointment times and the more-times action together, with explicit
availability failures and a non-bookable state for closed patient intake.
Time links include the dentist, day and IST time in their accessible names.

Directory search has one labelled form: visit format, area, optional dentist or
treatment, and a Find dentists submit action. Results update as choices change;
submitting moves keyboard focus to the results. Count, filters and sorting share
one results header. Location assistance stays with the search form, while
treatment guides remain collapsed below results. Provider recruitment stays in
the secondary guides and shared footer, not the patient empty state. The page
uses `ui-container` with a scoped 70rem content token.
Visit format remains visible in the search control rather than being repeated
as a removable filter chip and filter count.
When an unfiltered in-clinic search is empty but verified independent video
providers exist, offer an explicit switch to video rather than a reset loop.
Do not silently change consultation format or advertise an unsupported mode.

Keep location detection beside the area selector. On narrow screens, let
sorting and appointment times wrap rather than compressing touch targets.
Group profile details with qualifications and fees on both clinic and dentist
cards, leaving the booking panel for availability and appointment requests.
Keep three appointment times on one row when the booking panel has at least
17rem of usable width. Below that, stack all three instead of leaving a single
time on a second row. Use the same confirmation note for both listing types.

Use the shell's skip button when present instead of exposing a second global
skip link. Keep active workspace navigation distinguishable by a line as well
as colour. Let helper text, validation messages and long names wrap.

On profiles, pair the consultation fee with new-patient status. Use the same
primary booking action in the overview and mobile bar. In checkout, show the
selected dentist when supplied, keep the time and IST together, and give the
time-change action a full row on narrow phones.

On My appointments, keep date, time zone and visit type visible outside
the details disclosure. Do not show joining instructions on cancelled visits.

In the dentist workspace, keep Refresh beside patient search and mark the
selected appointment filter with both colour and an underline. Show the
weekday, date and IST time before the expandable visit details. Keep workspace
navigation in the desktop header or phone bottom bar, separate from appointment
filters. Show the patient, practice, visit mode, status and next action together;
keep contact details and booking references collapsed. Use the profile status
badge instead of a disabled verification action after submission.

### Video consultations

Show speciality and languages on video results when supplied. A sticky
in-clinic action must not hide the separate video option or its fee. In the
patient's call setup, identify the booked dentist (or clinic if unassigned)
from the appointment, not the connected participant. Keep host invitations
reachable above the mobile test room and guest calls full-screen on phones.

### Phone layout checks

Check 320 × 568 and 390 × 844 with touch emulation. Keep content inside the
shared safe-area gutters, use 44px minimum touch targets for standalone
actions and 16px text for editable fields. Expand optional panels when
checking their layout: the clinic colour picker uses a single column below
380px. Verify the destination of each guarded route; a login redirect is not
evidence of the workspace layout.

### Touch, keyboard and form recovery

Check tablet widths as well as phone and desktop layouts. Keep shared actions
at least 44px high and editable fields at least 16px on touch devices.
Use one skip control at the application root. Route layouts provide the main
landmark; the Mili heading follows its navigation.

On submit, reveal the section containing the first editable error before
focusing the field. Show save failures near the action, with room for the
mobile navigation. Never replace a failed clinic edit load with a blank form.
On short landscape screens, let the header and section picker scroll away
so the focused clinic field stays visible above the save bar.
In the dentist workspace, save professional changes before an action that
reloads the profile or switches to practice hours.

### Platform clinic list

Show website access, marketplace status and setup completeness separately.
The setup percentage is not a publication or compliance check. Use a table
on desktop and a single card per clinic on phones, with all four filters
visible. Keep billing and workspace controls inside the selected clinic.
Confirm permanent removal in the shared modal and show any failure there.
Linked records prevent deletion; disabling a website is a separate action,
not a way to remove an independent dentist profile.

When no verified listings are available, make “Request help finding a dentist”
the primary action. Keep failed loads separate from zero results, including in
staff queues. Assistance requests allow either flexible scheduling or a complete
preferred date/time pair; neither is a booked appointment. Emergency pages put
urgent guidance before search controls. Keep typed search text and coordinates
out of saved history and shareable links. A clinic receipt is shown only after
a successful submission, never because a URL includes a booking reference.

Validation: 33 directory unit tests, lint and the production build passed.
Local Chromium fixture checks covered 320/390/768/1440px, keyboard search and
details, filter application, preserved doctor/time booking links, compact
desktop cards, mobile stacking, 44px card targets, and loading/empty/error/retry
and closed-intake states. These checks do not verify live appointment creation
or production deployment.

## 5. Actions

Directory filter resets preserve the patient's visit type. Empty results
offer a wider search within that format, an explicit switch to another
listed format, or a request for help. Show video joining guidance only
when the search has video results.

Every action starts with `ui-btn`.

```html
<button class="ui-btn ui-btn-primary">Save changes</button>
<a class="ui-btn ui-btn-secondary">View details</a>
<button class="ui-btn ui-btn-ghost ui-btn-sm">Cancel</button>
```

Variants:

- `ui-btn-primary` — one primary action per region
- `ui-btn-secondary` — supporting action
- `ui-btn-ghost` — low-emphasis navigation or dismissal
- `ui-btn-danger` — destructive action only
- `ui-btn-sm`, `ui-btn-lg` — size modifiers
- `ui-btn-icon` — square icon-only control; requires `aria-label`
- `ui-btn-block` — full-width mobile/form action

Buttons use a minimum 46px target. Never reproduce button padding, radius,
shadow, or hover behaviour with a local utility string.

## 6. Forms

```html
<label for="phone" class="ui-label">Phone</label>
<input id="phone" class="ui-field" aria-describedby="phone-help">
<p id="phone-help" class="ui-helper">10-digit mobile number</p>
```

Use:

- `ui-label`
- `ui-field`
- `ui-field-with-action` — reserves trailing space for an adjacent control, such as password visibility; pair with `ui-field`
- `ui-field-invalid`
- `ui-helper`
- `ui-error`

Requirements:

1. Every control has a visible label.
2. Validation text is connected with `aria-describedby`.
3. Invalid controls set `aria-invalid="true"`.
4. Placeholder text is an example, never the only label.
5. Form submission retains the primary button label and shows progress without
   moving the layout.

Legacy `form-input`, `form-label`, `ds-field`, and `ds-label` are compatibility
aliases. Do not use them in new templates.

## 7. Status and feedback

- `ui-badge` — neutral metadata
- `ui-badge-primary`
- `ui-badge-success`
- `ui-badge-warning`
- `ui-badge-danger`
- `ui-alert` with `ui-alert-success|warning|danger`
- `ui-status-dot` — compact live/open status inside a labeled badge

A colour or dot never communicates state by itself. Always include text.

## 8. Navigation boundaries

Clinic-facing routes use:

- `clinic-nav`
- `clinic-nav-link`
- `clinic-nav-link-active`
- `clinic-mobile-menu`
- `clinic-footer*`

Platform routes use:

- `platform-shell`
- `ui-topbar`
- `ui-nav-link`
- `ui-nav-link-active`
- `platform-mobile-nav`

Clinic-owner routes use `clinic-admin-shell`. Tenant accent is allowed there,
but marketing typography is not.

## 9. Motion

Motion explains state; it does not decorate empty space.

- Controls respond in 140–220ms.
- Panels may enter in up to 420ms.
- Hover movement is limited to 1–3px.
- Infinite animations are prohibited except a loading indicator or a real live
  state.
- `prefers-reduced-motion` is handled globally by the design system.

### Discovery campaigns

The dentist directory includes brand-owned care highlights below search, inspired
by the image-led service promotions on Practo's public website, not copied assets
or campaign text. Search stays primary. This is curated platform content, not a
paid sponsored-listing system or a third-party advertising integration.

- Campaign definitions live in `DentistDirectoryComponent.promotions`; actions
  reuse treatment search or the existing cost guide. Location context follows
  the selected locality. Do not invent discounts, providers, reviews or slots.
- Rotation is every eight seconds and pauses on hover, keyboard focus, manual
  selection and background tabs. Reduced-motion users start paused and see no
  reveal animation. Icon controls use the shared button system and Phosphor.
- Keep all slides the same height at each breakpoint. Urgent-care journeys hide
  promotions so emergency guidance is not displaced.
- Illustrative photography is bundled as local WebP assets and labelled on each
  campaign; never represent it as a listed practice or verified provider.
- Verified with 26 discovery unit tests and isolated local Playwright checks at
  320/390/768/1440px, including image loading, stable height, overflow, rotation,
  pause behavior, reduced motion, guide focus and urgent-care exclusion. Mocked
  directory responses are UI evidence, not live marketplace availability.

Photo sources (Unsplash):
- `dental-preventive.webp`: https://images.unsplash.com/photo-1606811971618-4486d14f3f99
- `dental-alignment.webp`: https://images.unsplash.com/photo-1588776814546-1ffcf47267a5
- `dental-planning.webp`: https://images.unsplash.com/photo-1629909613654-28e377c37b09

## 10. Accessibility baseline

- All interactive elements are keyboard reachable.
- Focus rings must remain visible; do not add `outline-none` without the shared
  focus treatment.
- Minimum touch target is 44×44px; shared controls use 46px.
- Body text must meet WCAG AA contrast.
- Icon-only buttons need an accessible name.
- Modal focus trapping and restoration must be tested whenever a modal changes.
- Public pages must be checked at 320px, 390px, 768px, and desktop widths.

## 11. Migration rules

When editing an existing screen:

1. Replace local page width/padding with `ui-container`.
2. Replace local headings with semantic typography roles.
3. Replace repeated button strings with `ui-btn` variants.
4. Replace inputs with `ui-field` and associated label/error roles.
5. Replace repeated white bordered boxes with `ui-card`.
6. Remove raw hex, arbitrary shadows, and route-specific radius choices.
7. Keep business logic and content unchanged during a visual migration.

New code must not introduce another naming family. `ds-*`, `form-*`, and old
route-specific classes remain only until their screens are migrated.

## 12. Review checklist

Before merging UI work, confirm:

- one clear primary action per region
- no raw colour values in templates
- no new arbitrary shadow/radius values
- empty, loading, error, success, and disabled states exist
- keyboard focus is visible
- mobile sticky actions do not cover content
- tenant themes preserve readable contrast
- `npm run lint`, `npm test`, and `npm run build` pass

## 13. Consolidation progress

### Simple daily actions — 10 October 2026

Apply a 20-second usability target to frequent tasks for every role, subject to
real user testing. Show the appointment's next action and keep supplementary
details expandable. Search updates directly; time links open the short request
form. Clinic and dentist appointment search stays visible. See
`UX_SIMPLICITY.md` for implemented paths, validation and remaining scope.

### Shared authentication controls — 2026-09-27

The shared password form and account recovery now use `ui-field`, `ui-label`,
`ui-btn` variants, and `ui-alert` variants. The unused `auth-field` and
`auth-primary` definitions have been removed from `src/styles.css`. Password
visibility uses the shared ghost button and reserves input space through
`ui-field-with-action`. Authentication logic and role routing are unchanged.

Verification: ESLint, the production build, and all four existing
`PasswordLoginComponent` tests passed. Local Chrome checks of the compiled app
covered `/professional/login`, `/professional/signup`, `/business/login`,
`/appointments` (signed out), and `/account/recovery` (signed out) at 320, 390,
768, and 1440 pixels. Checked horizontal overflow, input/action sizes, password
visibility and keyboard focus where applicable. Reviewed mobile signup and
recovery screenshots and desktop clinic login. Signup mismatch validation and
login loading/disabled/error states passed using intercepted API responses.

This is presentation verification, not backend end-to-end evidence. Actual
signup, authenticated recovery, recovery-code success displays, platform staff
login, and clinic signup were not browser-verified in this pass. Their shared
form changes compile, but their complete journeys remain to be checked.
The surrounding auth page/card/link/icon styles and differing page layouts
remain for later consolidation; this pass does not certify every screen.

### Account layouts — subsequent consolidation, 2026-09-27

The page/card/link/icon follow-up above is now complete for dentist login and
signup, clinic/staff login, account recovery, and the patient account form.
They share card sizing, spacing, footer actions, and sans-serif account
headings. Dentist and clinic/staff login share the responsive split layout;
their role-specific content and navigation are preserved. The remaining
`auth-page`, `auth-card`, `auth-link`, and `auth-icon` styles were removed after
migrating every consumer. Decorative icon boxes and the nested signup-success
card were removed, leaving one clear form panel.

The production build, ESLint, and all 14 focused password-login, business-login,
and patient-appointments tests passed. Chrome presentation checks passed at
320, 390, 768, and 1440 pixels for the five routes above plus `/platform/login`
and `/business/signup`. Verified overflow, control sizing, password visibility,
keyboard focus, and the migrated cards' width, spacing, and heading font.
Reviewed desktop dentist login and mobile clinic login/recovery screenshots.
Additional mobile fixture checks and screenshots covered signup recovery-code
display, reset success, and authenticated recovery-code generation.

API responses were intercepted locally: these checks do not prove real account
creation, reset authorization, or production delivery. Clinic signup's full
multi-step layout and the authenticated appointments workspace remain outside
this layout migration. The existing `platform-auth-*` compatibility rules are
still used by those older business templates and have not been removed.

### Clinic onboarding shell and progress — 2026-09-27

Clinic signup now uses the shared page shell, top bar, account card, interface
headings, and primary/secondary actions. Its progress indicator is an ordered
three-stage list with an accessible current/completed state. Clinic-hours rows
wrap on narrow screens and use labeled shared time inputs and toggle buttons.
The preview column is removed from the success layout rather than leaving an
empty sidebar. Failed creation now displays the component's existing error
message in a shared alert, allowing the user to understand and retry a failure.

Production build, ESLint, and eight existing signup/password-login tests passed.
Local Chrome checks covered account, clinic, services, plan, and success states
at 320, 390, 768, and 1440 pixels without horizontal document overflow. Checked
next/back navigation, edited hours surviving back navigation, the active step,
disabled yearly billing, a monthly submission payload, and creation
loading/error/retry/success with intercepted API fixtures. Reviewed mobile
clinic/services and desktop plan screenshots.

Actual provisioning, Google Places, payment checkout, and live delivery were
not exercised. Theme/service/plan option styling, the website preview, and the
success celebration remain existing implementations for a later pass; the
entire onboarding UI is not yet fully migrated. `platform-auth-*` styles remain
for the legacy password-recovery templates, not for clinic signup.

### Shared neutral palette — 2026-09-28

35 templates now use the shared ink, surface, and border tokens instead of
independent gray/slate/zinc choices. Muted body text is darker for readability;
dark dashboard and preview panels use an explicit inverse text token. This
pass preserves status colors, tenant accent colors, and layout behavior.

ESLint, the production build, and all 157 enabled Angular tests passed (eight
existing tests remain skipped). Browser checks use local intercepted fixtures;
they are presentation checks, not live backend or authorization verification.
Screen consistency remains in progress: controls, populated tables, dialogs,
validation, and loading/error states require separate checks.

The route review found a pre-existing contact-page injection failure: it was
the only consumer of an unregistered HttpClient. Contact submission now uses
fetch, matching the application's existing transport, with explicit HTTP error
handling. Three regression tests cover submission/clinic scope/consent, failure
and retry, and rejecting a form without consent.

After fixing the fixture and contact failure, 46 route fixtures at 390 and
1440 pixels passed checks for horizontal document overflow, unexpected
redirects, browser errors, and Angular console errors. Most data screens used
empty fixtures; contacts, billing, verification detail and review moderation
endpoints exercised unavailable-data states. This is not coverage of every
screen state or a claim that all screens are complete.

### Patient and dentist workspace controls — 2026-09-28

The patient appointments page, dentist workspace and embedded professional
profile now share buttons, fields, cards, interface headings and alerts.
The dentist header wraps on narrow screens; break-time columns can shrink.
Patient review ratings have 44px targets and visible keyboard focus.

ESLint, production build and nine focused patient/workspace tests passed.
Local Chrome fixtures covered seven populated presentation states at 320,
390, 768 and 1440px: dentist decline, expanded profile, hours with a break,
patient appointments, cancellation, review and rescheduling. All 28 checks
passed for document overflow, visible shared controls at least 44px high,
unexpected redirects and browser/Angular errors. Reviewed mobile profile,
hours and patient review screenshots. This does not verify live mutations,
verification, email linking or media delivery.

### Clinic doctor controls and schedules — 2026-09-28

Doctor management now reuses shared actions and fields. Editor labels are
associated with their inputs, icon actions have accessible names, and dialogs
have named headings. Native labeled checkboxes replace the custom schedule
switches. Opening/closing and break times use the same paired field layout as
the dentist workspace, with days off below the weekly schedule.

Production build and ESLint passed. Local Chrome checked the populated list,
add editor, edit editor and remove confirmation at 320, 390, 768 and 1440px.
All 16 checks passed for document/dialog overflow, shared control heights and
browser/Angular errors. Mocked add/edit submissions preserved breaks and days
off. Mobile list and edit screenshots were reviewed. Live persistence,
conflicts and modal focus trapping remain outside this presentation pass.

### Mobile journey consolidation — October 2026

Use one persistent bottom action area per screen. Patient profiles reserve it
for booking; patient account screens keep the platform navigation. Dentist
workspace tabs move to the bottom on phones. Clinic navigation appears once,
with its desktop row hidden below 768px.

Secondary marketplace destinations use the shared native modal sheet and
existing ModalDirective. Discovery results precede promotional highlights.
Mobile listing cards prioritize provider, verification, fee and appointment
times; secondary treatment/language detail remains on the profile.

Clinic settings use a labeled native section selector on phones, retaining
desktop tabs and existing unsaved-change indicators. Clinic mobile fields use
16px text and at least 46px height; primary controls target at least 44px.
Keep appointment cards compact without stacking multiple padding wrappers.
See `MOBILE_UX_2026-10-04.md` for scope and verification limits.
