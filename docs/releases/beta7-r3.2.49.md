# MysticEgo BETA7 R3.2.49 — candidate, not published

This is a candidate notes file, not a release announcement. The final published scope must be reconciled against issue #128 and the final reviewed commit.

- Architecture and studio/developer documentation, navigation, QR, appearance and language improvements.
- Development workspace, command and automation workspaces, service management and tutorial improvements.
- DarkIdentity mobile key and presence pilots; no full hardware identity or recovery acceptance.
- VRM client frame receipt; no independent hardware attestation.
- CloudDesk 17 planned topologies and offline lifecycle simulation, journal, checkpoints, fault matrix and report import; no paid cloud execution.

## Required before candidate build

- Final scope and all mandatory CI checks, including exact reviewed source, browser and security verification.
- All five source panel release-info.json files now identify this candidate version; the source check rejects mixed versions. This is not a published release. The predecessor overlay prunes deleted tracked source paths, rejects symlinks and path conflicts, and exports an inventory of inherited files before the overlay. That inventory still needs review: it is not a final package allowlist or proof that all inherited binaries were rebuilt.
- Independently confirm the previous published R3.2.48 full bundle SHA-256 and the approved monotonically increasing Android version code. Use the protected android-release signing environment; do not change secrets or distribute a debug/unsigned APK.
- Dispatch the R3.2.49 signed candidate workflow from main with its exact approved SHA. It verifies the previous bundle and builds the complete package with signed Android artifact and checksums. It uploads candidate artifacts only, without release write permission, tag creation, publication or deployment.

## Required before publication

Review candidate artifacts, verify exact commit, version, digests, signing certificate and real-device acceptance, reconcile all open gates in #128, and authorize a separate publication operation. Actual hardware/cloud acceptance, production webhook and independent cleanup remain unverified. Do not overwrite any previous release.
