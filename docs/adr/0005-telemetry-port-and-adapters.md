# 0005: telemetry goes through a port with Sentry-protocol and OTLP adapters

- Status: Accepted
- Date: 2026-10-02

## Context

The app needs crash reporting, traces and usage metrics, over open standards
where they fit, with a backend that can be replaced and with no personal data
in any event.

OpenTelemetry is the open standard for traces and metrics, and its coverage
of React Native is partial. Its own documentation says the JavaScript
packages "work for React Native" and "are not explicitly supported for that
environment". Its client platform pages list Android, iOS and Web. Native
crashes on iOS and Android are outside what the JavaScript SDK captures.

Options read for crash reporting:

| Client                     | License    | Native crashes               | Expo                                                 | Where the data can go                                                                                                  |
| -------------------------- | ---------- | ---------------------------- | ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `@sentry/react-native`     | MIT        | Yes, on both platforms       | Config plugin, documented by Expo                    | Any server speaking the Sentry protocol: Sentry (its server is under the Functional Source License) or GlitchTip (MIT) |
| `@embrace-io/react-native` | Apache 2.0 | Yes, as an OpenTelemetry log | Config plugin; OTLP export needs manual native edits | Any OTLP over HTTP endpoint                                                                                            |
| OpenTelemetry JS alone     | Apache 2.0 | No                           | No statement                                         | Any OTLP endpoint                                                                                                      |

## Decision

The app talks to a **telemetry port** in `packages/telemetry`. Adapters sit
behind it. Screens and features never import a vendor SDK; one composition
root in the app initialises the SDK and hands it to the port.

- **Crashes and errors: the Sentry protocol**, through `@sentry/react-native`.
  The DSN is the swap point. Pointing it at GlitchTip moves the data to an
  MIT-licensed server with no code change.
- **Traces and usage events: OTLP over HTTP, in its JSON encoding**, sent
  with `fetch`. Spans go to `/v1/traces` and usage events go to `/v1/logs`
  as log records. The endpoint is the swap point. The OpenTelemetry
  JavaScript SDK is left out on the device, because OpenTelemetry does not
  list React Native as a supported runtime; the wire format is the stable
  part of the standard and `fetch` is enough to speak it. This adapter is
  marked experimental, matching the status OpenTelemetry gives the platform.
- **Default: a no-op adapter.** With no DSN and no endpoint configured, the
  app sends nothing.
- **A PII guard runs inside the port**, before any adapter.
  - Attributes outside an allowlist of keys are dropped.
  - Free text is not sent by default: an error travels as its code, its
    type and its stack frames, without the message.
  - When an adopter turns messages on, they pass a redactor for e-mail
    addresses, phone numbers and long digit runs. Pattern redaction misses
    names and addresses, which is why it is off by default and never the
    only control.
  - The only identifier is a session id, random per launch and not stored.
    A persistent installation id is an opt-in an adopter makes with their
    privacy notice in hand.

**Discarded as the crash client: Embrace.** It is the option closest to pure
OpenTelemetry, and its OTLP export on Expo still needs hand edits to native
files that `prebuild --clean` would discard.

## Consequences

- Each flavor has its own DSN and endpoint, read from the environment at
  build time.
- The Sentry build plugin, which uploads source maps, is added only when a
  Sentry organization and project are configured. A build with no account
  has no upload step.
- On Android the same plugin uploads the R8 mapping. Expo SDK 58 obfuscates
  release builds, and without the mapping a crash in Java or Kotlin code
  arrives with meaningless names. The option is marked experimental by
  Sentry.
- Version 3 of the Sentry CLI, which version 8 of the SDK brings, officially
  supports self-hosted Sentry from 25.11.1 on. An upload to an older server
  or to GlitchTip was not tested with it.
- Events the JavaScript side sends keep only the contexts on a list
  (`packages/telemetry/src/adapters/sentry.ts`). The two integrations that
  put the Expo session id and native module calls on events, on by default
  in version 8 of the SDK, are left out.
- The release workflow passes no telemetry setting. An adopter who adds a DSN
  to its build jobs adds the Sentry organization, project and token with it.
- Crashes in native code are captured by the native SDKs and do not pass
  the JavaScript scrubber. They carry a stack trace and device context
  (model, OS version). `sendDefaultPii` stays off for them as well.
- The Sentry SDK needs a native build. The app runs as a development build
  and never in Expo Go once this adapter is on.
- Sentry's own OTLP ingestion is in open beta and takes traces and logs. It
  is a possible single backend later and is not relied on here.

## Sources, read on 2026-10-02

- https://opentelemetry.io/docs/demo/services/react-native-app/
- https://opentelemetry.io/docs/platforms/client-apps/
- https://opentelemetry.io/docs/languages/js/
- https://raw.githubusercontent.com/getsentry/sentry-react-native/main/LICENSE.md
- https://raw.githubusercontent.com/getsentry/sentry/master/LICENSE.md
- https://docs.sentry.io/platforms/react-native/features.md
- https://docs.sentry.io/platforms/react-native/guides/expo.md
- https://docs.sentry.io/concepts/otlp/
- https://glitchtip.com/sdkdocs/react-native
- https://embrace.io/docs/react-native/
- https://raw.githubusercontent.com/embrace-io/embrace-react-native-sdk/main/packages/core/README.md
- https://docs.expo.dev/monitoring/services/

Read on 2026-12-15, for the upgrade to version 8 of the Sentry SDK:

- https://github.com/getsentry/sentry-react-native/releases/tag/8.0.0
- https://github.com/getsentry/sentry-cli/releases/tag/3.0.0
- https://expo.dev/changelog/sdk-58
