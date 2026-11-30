# MysticEgo — visual and motion system

## Product direction

Mobile is the daily companion, not an administrative dashboard squeezed into a phone. Default to Audit for players; Orchestra is an explicitly selected workspace, with the same account but server-authorized studio privileges. Agent / Local is contextual and unavailable unless an authenticated Local connection and station grant exist. Telephone and internet calls are separate surfaces with clear routing and consent. Native Android and shared web UI should use the same design tokens and language, without forcing desktop density onto a small screen.

## First native increment

MysticUi.java provides background #13101F, surface #251E36, border #4F426C, text #F4EFFF, muted text #BEB1D8, accent #BEA4FF. These are starting values, not a replacement for the existing configurable themes. Native launcher now uses four actions (Home, Phone, Mode, More), two-column fallback for narrow/large-font layouts, workspace cards, explicit capability messaging and a restrained page-loading bar. Phone uses a dedicated dial pad, local contact search, system permissions and call confirmation. System default dialer role and cloud contact sync are not implemented. No sensitive data in previews.

## Shared component direction

- Audit / Mobile: immersive but uncluttered home, easy access to profile, contacts, calls, streams, game and avatar. Use full-width cards, meaningful empty/error/offline states, keyboard-safe layouts, accessible labels. A persistent call chip and incoming call surface must eventually be reachable outside the calls page.
- Orchestra: dense data only where required; responsive summary cards, billing with actual currency/period, studio topology hierarchy; destructive actions distinct and confirmed.
- CloudDesk: guided setup with separate independent studio/replica paths, progress stages and recoverable errors. Never imply a clone is enrolled before verification.
- Plasma widgets: compact panel icons and expandable views with keyboard navigation; show no sensitive data by default. Live data, calls and notifications require explicit scoped integration.
- Design fidelity: reuse existing themes and localization for shared Web/Desktop; avoid hard-coded purple if user selects another theme. Native Android theme sync is a future task.

## Motion and accessibility

Interaction feedback 90–140 ms, transitions 160–220 ms, optional decorative ambient motion only when enabled. Prefer opacity/translation; avoid perpetual layout animation, large blurs and full-screen particles on weak devices. Respect system animation preference, reduced-motion CSS in shared UI and battery/thermal budget. The current native helper uses 180 ms fade/translation only when animators are enabled. Never defer answer/end call, authorization, errors, permissions or actual operations until animation completes. Never hide security state behind color alone. Minimum 48dp interactive target, contrast checks, TalkBack/keyboard order, scalable typography, edge-to-edge and IME insets. Avoid fake loading/success: show actual API state, fallback and error.

## Release acceptance

Check all major screens on at least a compact Android phone, large font, landscape/tablet, current and older Android, reduced motion, poor connectivity, keyboard, privacy, contact permissions and actual calls. Compare screenshots and motion recordings on real hardware; test shared Audit Web/Desktop and Orchestra responsive surfaces. Validate frame pacing rather than claim a measured FPS. Keep release signing and actual APK deployment separate. A written specification and a successful CI build do not establish visual fidelity.

Status: native navigation, styling and dial pad implemented in PR #154; broader design-system convergence, complete default dialer, SMS verification, cross-studio calls and live widget UI remain incomplete.
