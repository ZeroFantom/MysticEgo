# Verified phone linking (closed pilot)

Account Security → Phone number. One verified phone association per account, not login, MFA, recovery or contact discovery. Existing HTTPS origin, human session, current password and explicit SMS consent are required. Twilio Verify sends and validates the code, fixed endpoints only. Challenge binds account/session/verification SID, expires in five minutes, maximum three checks, one active challenge per account. Successful proof is consumed before the transactional association; uniqueness uses the existing external identity store. Stored subject is HMAC-SHA256 of canonical E.164 number with a stable secret; full number is not stored in the identity table or returned by status. Provider receives the number and may retain it according to its terms. Do not log request bodies or enable HTTP body logging. Unlink requires password, revokes refresh sessions and is available even when provider is disabled. Phone proofs cannot issue login sessions. No carrier lookup, number-based calling, cross-studio sync or account recovery is enabled.

Configuration (server-side, never in Git or APK):

- ExternalIdentity__ManagementOrigin: exact official HTTPS origin
- PhoneLink__Enabled=false (default)
- PhoneLink__ServiceSid: dedicated Twilio Verify VA SID
- PhoneLink__ApiKeySid / PhoneLink__ApiKeySecret: dedicated limited API credentials
- PhoneLink__IndexKey: stable random 32 bytes hex encoded (64 characters); back up securely, no rotation without reviewed migration because plaintext is not retained.
- PhoneLink__AllowedPrefixes: explicit comma-separated allowed dialing prefixes
- PhoneLink__DailySendLimit: 1–100, default 20

Local cooldown per account and number 10 minutes, daily cap and pending challenges are in-memory single-process protections only; restart resets them. Keep disabled until persistent/shared quota, provider rate limits/geo permissions/Fraud Guard and cost alerts are configured and tested. Do not deploy multiple independent Auth writers with this pilot enabled. Keep Verify code lifetime at default ten minutes. A network failure may still charge an SMS; no automated retries. Configure separate service per trust domain. Avoid changing keys/provider configuration with active challenges. Verify uniqueness, session revoke, wrong/expired/replayed codes, provider timeouts, restart, UI and unlink on real test accounts before enabling. Existing tests only validate format and default-off behavior, not real SMS or approved callback. No actual SMS was sent in this PR.

Twilio docs: https://www.twilio.com/docs/verify/api/verification and https://www.twilio.com/docs/verify/api/verification-check . Carrier lookup is a separate opt-in provider operation; SIM metadata is not proof of number ownership.
