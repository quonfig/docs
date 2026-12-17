---
title: Android
unlisted: true
---

<!-- DRAFT: unlisted until sdk-android 0.1.0 is published to Maven Central (qfg-lt5cr.7). -->

The native **Android** SDK (Android 7.0+, API 24) — artifact
`com.quonfig:sdk-android`, package `com.quonfig.android`. Written in Kotlin,
callable from Java, coroutines throughout. Its only runtime dependencies are
`kotlinx-coroutines-android` and `androidx.lifecycle:lifecycle-process`.

Like the [Swift], [JavaScript] and [React] clients it is a **frontend** SDK: it
sends a context to Quonfig, gets back the values Quonfig evaluated for it,
caches them, polls for updates with `ETag`/`304`, and reads typed values
synchronously. Evaluation happens server-side in Quonfig — there is no
on-device targeting engine.

## Install

Distributed via **Maven Central**. Add it to your module's `build.gradle.kts`,
replacing `VERSION` with the
[latest release](https://github.com/quonfig/sdk-android/releases/latest)
(without the leading `v`):

```kotlin
dependencies {
    implementation("com.quonfig:sdk-android:VERSION")
}
```

The SDK declares the `INTERNET` permission in its manifest. No ProGuard / R8
rules are needed: the SDK uses no reflection.

### Requirements

| | Minimum |
|---|---|
| Android | API 24 (Android 7.0) |
| Kotlin compiler | 1.9 |
| kotlinx-coroutines | 1.8 |
| Bytecode | Java 11 |
| Android Gradle Plugin | 8.x |
| compileSdk of your app | 35 |

Java-only apps can use the SDK too: every suspend function has a callback twin
(see [Java](#java)).

## Initialize the client

Initialize with your **frontend** SDK key (`qf_pk_...`, the same key type the
JavaScript / React / Swift SDKs use — never ship a backend key in an APK, it can
be unpacked):

```kotlin
import com.quonfig.android.OnInitFailure
import com.quonfig.android.Quonfig
import com.quonfig.android.QuonfigContext

val context =
    QuonfigContext.Builder()
        .context("user") {
            put("key", "u_123")
            put("email", "ada@example.com")
            put("plan", "pro")
        }
        .build()

val quonfig = Quonfig.initialize(
    context = applicationContext,
    sdkKey = "YOUR_FRONTEND_SDK_KEY",
    quonfigContext = context,
    onInitFailure = OnInitFailure.CONTINUE,
)
```

`initialize` is a suspend function and **returns once a config is available**:
from the network or from the on-disk cache of an earlier run. With no network
and no cache it follows `onInitFailure` (see
[below](#if-quonfig-is-unreachable-at-startup)). It does its disk and network
work on `Dispatchers.IO`, so calling it from `Dispatchers.Main` is safe.

For more options pass a `QuonfigOptions`:

```kotlin
val options = QuonfigOptions.Builder("YOUR_FRONTEND_SDK_KEY")
    .domain("quonfig.com")             // one knob for api + telemetry hosts
    .pollIntervalMillis(60_000)        // default 60s; 0 or less turns polling off
    .collectEvaluationSummaries(true)  // default true
    .build()

val quonfig = Quonfig.initialize(applicationContext, quonfigContext = context, options = options)
```

### Initialize in `Application.onCreate` without blocking

Start the init from your `Application` and return at once. Keep the client in
the `Application` (or your DI container): the SDK has no global singleton.

```kotlin
class MyApp : Application() {
    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val _quonfig = MutableStateFlow<Quonfig?>(null)
    val quonfig: StateFlow<Quonfig?> = _quonfig

    override fun onCreate() {
        super.onCreate()
        appScope.launch {
            try {
                _quonfig.value = Quonfig.initialize(
                    this@MyApp,
                    sdkKey = BuildConfig.QUONFIG_SDK_KEY,
                    quonfigContext = currentUserContext(),
                    onInitFailure = OnInitFailure.CONTINUE,
                )
            } catch (e: QuonfigInitException) {
                // A blank key throws MissingSdkKey even under CONTINUE.
                // Leave the client null: the app runs on code defaults.
                Log.w("MyApp", "Quonfig init failed", e)
            }
        }
    }
}
```

:::warning
Do **not** write `runBlocking { Quonfig.initialize(...) }` in `onCreate`: it
blocks app start for up to `initTimeout` (5s by default) and risks an ANR.
:::

Initialize Quonfig in one process. A client created in a secondary process
(`android:process=":sync"`) works, but polls continuously, because the process
lifecycle only reflects the main process.

### If Quonfig is unreachable at startup

**A cached copy from an earlier run counts as config.** With `CONTINUE`, a
cached copy returns at once and one background fetch confirms it. With `FAIL`
or `WAIT`, `initialize` waits for the network up to `initTimeout`, then returns
on the cache. Each attempt is a hedged fetch: the secondary API host is tried
2s after the primary (at once if the primary fails fast), and the first answer
wins. Attempts retry with backoff until `initTimeout` (default 5s). Only when
there is no answer and no cache does `onInitFailure` decide:

| `onInitFailure` | No network and no cache at `initTimeout` |
|---|---|
| `FAIL` (default) | `initialize` throws `QuonfigInitException.Timeout` (the last attempt hung), `Unavailable` (it failed fast) or `Unauthorized` (every API host rejected the key). No client is returned. |
| `CONTINUE` | Returns a client on code defaults: `isReady` is `false`, `source` is `DEFAULTS`. It keeps retrying in the background and heals on its own. |
| `WAIT` | Keeps waiting and retrying with no upper bound. |

`initialize` throws `QuonfigInitException.MissingSdkKey` at once, in every
mode, when the key is blank.

```kotlin
val quonfig = Quonfig.initialize(app, sdkKey = key, quonfigContext = ctx,
    onInitFailure = OnInitFailure.CONTINUE, initTimeout = 3.seconds)
if (quonfig.source == QuonfigConfigSource.DEFAULTS) { /* running on code defaults */ }
quonfig.waitForReady() // suspends until a config (network or cache) is applied
```

`source` is `NETWORK`, `CACHE` or `DEFAULTS`. For many apps `CONTINUE` is the
better choice; see
[Browsers and mobile apps](/docs/explanations/architecture/startup-failure#browsers-and-mobile-apps).

:::tip
Before a config is applied, `isEnabled` returns `false`, the typed getters
return your supplied default, and `shouldLog` logs everything.
:::

## Read flags & configs

Reads are **synchronous and never block** — they serve from an in-memory
snapshot, so they are safe on the main thread and in Compose. They never throw.
A typed getter returns your default for an absent key, a client with no config
yet, a value of another type or a malformed value; the last two log one WARN
per key.

```kotlin
val on      = quonfig.isEnabled("new-checkout")                      // Boolean
val color   = quonfig.string("button-color", "blue")                 // String
val limit   = quonfig.int("rate-limit", 100L)                        // Long
val ratio   = quonfig.double("sample-rate", 0.1)                     // Double
val hosts   = quonfig.stringList("allowed-hosts", emptyList())       // List<String>
val wait    = quonfig.duration("request-timeout", 30.seconds)        // kotlin.time.Duration
val pricing = quonfig.json("pricing")                                // Map / List / scalar, or null

// Full resolution details (value + reason + variant), for experiments/telemetry.
val details = quonfig.details("checkout-experiment")

// Typed details: the value read under the typed getters' rules, plus errorCode.
val typed = quonfig.details("rate-limit", QuonfigValueType.INT)
if (typed.errorCode == EvaluationErrorCode.TYPE_MISMATCH) {
    // the stored value is not an int, or is malformed
}
```

The getters follow the typed-getter contract shared by every Quonfig SDK:

- **No string coercion.** `string` reads only string and log_level configs. A
  stored `"false"` is a string, never a bool, and `"3"` is never an int.
- **Numbers convert only when exact.** `double` reads an int config. `int`
  reads a double only when it is whole and within ±(2^53-1); it never
  truncates.
- **`json` returns `null`** for a missing key or any config that is not a json
  config. Values come back as plain `Map` / `List` / scalars, never `org.json`
  types.
- **`isEnabled` is `true` only for a stored bool `true`.** A missing key or a
  non-bool value returns `false` and logs one WARN per key.

`details(key, asType)` takes a `QuonfigValueType` (`BOOL`, `INT`, `DOUBLE`,
`STRING`, `STRING_LIST`, `DURATION`, `JSON`). `EvaluationDetails` carries
`value`, `reason` (`STATIC`, `TARGETING_MATCH`, `SPLIT`, `DEFAULT`, `ERROR`),
`variant`, `ruleIndex`, `weightedValueIndex`, `configId`, `configType` and
`errorCode`, which is `null` on success and otherwise `TYPE_MISMATCH`,
`FLAG_NOT_FOUND` or `PROVIDER_NOT_READY`. The rules are the same in every
Quonfig SDK; see
[Typed Getters, Defaults, and Error Codes](/docs/explanations/concepts/typed-getters).

Configs (non-flag values) are read the same way. By default configs are **not**
sent to frontend SDKs — enable "Send to frontend SDKs" on each config you want a
frontend SDK to read. Feature flags are always sent.

### Java

Java sees `int` and `double` as `getInt` and `getDouble`, and reads durations
in milliseconds with `durationMillis`. `initializeAsync` takes a callback that
runs on the main thread:

```java
QuonfigOptions options = new QuonfigOptions.Builder("YOUR_FRONTEND_SDK_KEY").build();
QuonfigContext context = new QuonfigContext.Builder()
    .put("user", "key", "u_123")
    .put("user", "plan", "pro")
    .build();

Quonfig.initializeAsync(getApplicationContext(), options, context, (quonfig, error) -> {
    if (error != null) {
        // QuonfigInitException.Timeout, Unavailable, Unauthorized or MissingSdkKey
        return;
    }
    boolean on = quonfig.isEnabled("new-checkout");
    long limit = quonfig.getInt("rate-limit", 100L);
    double ratio = quonfig.getDouble("sample-rate", 0.1);
    long timeoutMs = quonfig.durationMillis("request-timeout", 30_000L);
}, OnInitFailure.CONTINUE);
```

The other Java twins are `waitForReadyAsync`, `updateContextAsync`,
`flushAsync` and `shutdownAsync`.

## Context & `updateContext`

A `QuonfigContext` maps context types (`user`, `device`, `team`, ...) to flat
attributes: strings, 64-bit integers, doubles, booleans and string lists. Give
each context type a `key` attribute (`user.key`, `device.key`): targeting rules
match a context by its key, and the server only records an example context that
has one. Give anonymous users a stable key too.

To switch identity (e.g. after a sign-in), call `updateContext` — it
immediately refetches the evaluated config for the new context and keeps
polling with it:

```kotlin
quonfig.updateContext(
    QuonfigContext.Builder().context("user") { put("key", "u_456") }.build(),
)
```

The previous context's values stop being served at once. Until the new fetch
lands you get the new context's cached values (if this device has seen it
before) or your code defaults, never the previous user's values. A failed fetch
keeps the cache or defaults and does not throw.

## React to live updates

While the app is in the foreground the SDK **polls** (default 60s) with
`ETag`/`If-None-Match`, so an unchanged flag set is a cheap `304`. It refetches
immediately when the app comes to the foreground and on `updateContext`. When
the app goes to the background polling stops; nothing runs while it is there
(no WorkManager, no AlarmManager, no wake-ups).

Two ways to hear about a change, both change-only (a poll that returns the same
values does nothing):

```kotlin
// A StateFlow<Long> that goes up once per applied change.
quonfig.changes.collect { render() }

// A listener, called on the main thread. Close the subscription to stop.
val subscription = quonfig.subscribe { render() }
subscription.close()
```

### Compose

The SDK ships no Compose code. Read the getters keyed on `changes`:

```kotlin
@Composable
fun CheckoutButton(quonfig: Quonfig) {
    val version by quonfig.changes.collectAsState()
    val showNew = remember(version) { quonfig.isEnabled("new-checkout") }
    if (showNew) NewCheckout() else OldCheckout()
}
```

### Invalid or revoked SDK key

If every API host rejects the SDK key after start-up (401, 403, 404 or 410),
the SDK logs one ERROR (never the key) and slows polling to one attempt every
150–300 seconds until a fetch is accepted again. The full rule is on the
[Reliability](../explanations/architecture/resiliency.md#invalid-or-revoked-sdk-key) page.

## Dynamic log levels

Drive a logger's minimum level from a Quonfig `log_level` config, so you can
raise or lower verbosity from the dashboard **without a release**:

```kotlin
val log = QuonfigLogger(quonfig, "log-level.my-app")

log.debug { "cache warm: $count entries" } // the lambda runs only when DEBUG passes
log.warn("retrying after $error")
```

The severity ladder is `TRACE < DEBUG < INFO < WARN < ERROR < FATAL` (the same
ranks every Quonfig SDK uses). A record emits iff its level is **at or above**
the configured threshold, re-checked on every call, so flipping the config takes
effect on the next log line. With no `log_level` config, everything is logged.
Records go to `android.util.Log` (tag `Quonfig`) unless you pass a
`QuonfigLogSink`.

Just want the decision (to gate your own logging framework)?

```kotlin
if (quonfig.shouldLog(QuonfigLogLevel.DEBUG, "log-level.my-app")) { /* ... */ }
```

Supply a `QuonfigLogSink` to bridge to another backend:

```kotlin
val sink = QuonfigLogSink { level, message -> /* forward anywhere */ }
val log = QuonfigLogger(quonfig, "log-level.my-app", sink)
```

:::info Client-side limitation
Quonfig evaluates server-side, so a frontend SDK gates against the single
threshold the server resolved for its **current context**. One `log_level`
config drives one threshold for the whole client. Call `updateContext` to
re-evaluate after a context change.
:::

## Exposure-decoupled reads

Every typed getter except `json` takes `logExposure = false`, so debug screens
and pre-render probes can read a flag without it counting as an exposure for
telemetry. `json` and `details` reads are not affected by it:

```kotlin
val on = quonfig.isEnabled("new-checkout", logExposure = false)
```

## Offline & server-side evaluation

Because Quonfig evaluates entirely server-side:

- **Cold start / offline for a previously-seen context** works — the last
  values for up to 10 recent contexts are kept on disk, so a cold start serves
  them before the network answers, and a failed fetch keeps the last
  known-good values.
- **Offline with a _new_ context** can't be evaluated on-device. With no cached
  copy, `onInitFailure` decides: the default `FAIL` throws from `initialize`,
  and `CONTINUE` serves your supplied defaults until the network returns (see
  [startup](#if-quonfig-is-unreachable-at-startup)).

The cache lives under the app's `noBackupFilesDir`, which Auto Backup never
includes, so a restored or new device never gets another device's per-user
values. File names come from a SHA-256 of the SDK key, domain and context, so
the SDK key is never stored in clear text.

## Telemetry & privacy

By default the SDK uploads per-flag evaluation summaries (opt out with
`collectEvaluationSummaries(false)`). Reads made with `logExposure = false`,
`details()` and reads of keys that do not exist are not counted. The client
never sends contexts to the telemetry endpoint; context shapes and examples are
recorded server-side from the context in each fetch. Tune that with
`collectContextMode` (`PERIODIC_EXAMPLE` default, `SHAPE_ONLY`, or `NONE`).

The SDK reads no device identifiers (no Android ID, no advertising ID), uses no
HTTP cache (the request path carries the context), and never writes to
backed-up storage.

### Google Play Data safety

What to declare for Quonfig depends on what you put in the context:

| Data type | Collected by the SDK? |
|---|---|
| User IDs, email address, name, other personal info | Only the attributes you put in the context. They are sent to Quonfig to evaluate flags, and the server may keep example contexts. |
| Device or other IDs | Only if you put one in the context (for example `device.key`). The SDK reads none itself. |
| App interactions / diagnostics | Evaluation counts (which flag values were read), not linked to a user. |
| Location, contacts, financial, health, files, messages | No. |

Data is encrypted in transit (HTTPS) and used for app functionality (feature
flags and configuration), not for advertising or tracking.

### Delivery options

How the SDK delivers telemetry, and what it does when the endpoint is slow or
down, is the same in every SDK and is explained once on the
[Telemetry](../explanations/architecture/telemetry.md) page. The Android
`QuonfigOptions.Builder` options and defaults (each `Duration` option also has a
`...Millis` twin for Java):

| option                            | default                 |
| --------------------------------- | ----------------------- |
| `telemetryFlushInterval`          | `60.seconds`            |
| `telemetryTimeout`                | `15.seconds`            |
| `telemetryMaxRetainedBatches`     | `5`                     |
| `telemetryMaxRetainedBytes`       | `524_288` (512KB)       |
| `telemetryMaxRetainedAge`         | `5.minutes`             |
| `telemetryMaxEvaluationSummaries` | `10_000`                |
| `logSink`                         | `null` (`android.util.Log`, tag `Quonfig`) |

A batch that cannot be sent is kept on disk under `noBackupFilesDir` and sent
on a later tick or the next app start. Pending counts are also sent when the
app goes to the background, on `flush()` and at `shutdown()`. A `401`, `403` or
`404` from the telemetry endpoint turns telemetry off for the rest of the
process. Telemetry never blocks a read.

## Teardown

```kotlin
quonfig.shutdown() // stops polling, sends pending evaluation counts, releases the client
```

`shutdown()` is idempotent. Call it if you replace a client; an app that keeps
one client for the life of the process does not need to.

## Reference

### `Quonfig` methods

| method | purpose |
| --- | --- |
| `Quonfig.initialize(context, sdkKey, quonfigContext, options, onInitFailure, initTimeout)` | create a client; returns once a config (network or cache) is available, otherwise follows `onInitFailure` |
| `Quonfig.initializeAsync(context, options, quonfigContext, callback, onInitFailure, initTimeoutMillis)` | Java twin of `initialize` |
| `isEnabled(key, logExposure)` | `Boolean` (default `false`) for a flag in the current context |
| `string(key, default, logExposure)` / `int(...)` / `double(...)` | typed value or your default (`getInt` / `getDouble` in Java) |
| `stringList(key, default, logExposure)` | `List<String>` or your default |
| `duration(key, default, logExposure)` / `durationMillis(key, defaultMillis, logExposure)` | `kotlin.time.Duration` / milliseconds, or your default |
| `json(key)` | `Map` / `List` / scalar for a json config, or `null` |
| `details(key)` | full resolution details (value + reason + variant + `errorCode`) |
| `details(key, asType)` | resolution details under the typed getters' rules for a `QuonfigValueType` |
| `changes` | `StateFlow<Long>` that goes up once per applied change |
| `subscribe(listener)` | run a listener on the main thread after every change; returns a closeable `QuonfigSubscription` |
| `updateContext(context)` | switch identity and refetch |
| `shouldLog(level, loggerKey)` | whether a record at a level should emit under a `log_level` config |
| `logLevelThreshold(loggerKey)` | the resolved `QuonfigLogLevel` for a `log_level` config, or `null` |
| `flush()` | send pending evaluation counts now |
| `shutdown()` | stop polling + telemetry (sends pending counts) |
| `context` / `isReady` / `source` | current context; whether a config has been applied; where values come from (`NETWORK`, `CACHE`, `DEFAULTS`) |
| `waitForReady()` | suspend until a config (network or cache) has been applied |

### `QuonfigOptions.Builder` options

| option | type | default | description |
| --- | --- | --- | --- |
| `Builder(sdkKey)` | `String` | required | your frontend SDK key |
| `domain` | `String` | `"quonfig.com"` | single knob flipping api + telemetry hosts in lockstep |
| `apiUrls` | `List<String>` | derived from `domain` | explicit API base URLs (failover order); wins over `domain` |
| `telemetryUrl` | `String` | derived from `domain` | explicit telemetry base URL; wins over `domain` |
| `pollInterval` / `pollIntervalMillis` | `Duration` / `Long` | `60s` | foreground poll interval; `0` or less disables polling |
| `collectEvaluationSummaries` | `Boolean` | `true` | upload per-flag evaluation summaries; other `telemetry*` options are under [Delivery options](#delivery-options) |
| `collectContextMode` | `CollectContextMode` | `PERIODIC_EXAMPLE` | `PERIODIC_EXAMPLE`, `SHAPE_ONLY`, or `NONE` |
| `requestTimeout` / `resourceTimeout` | `Duration` | `10s` / `30s` | per-request / resource timeouts (`...Millis` twins for Java) |
| `customHeaders` | `QuonfigHeadersProvider` | none | headers recomputed per request (e.g. rotating proxy tokens) |
| `logSink` | `QuonfigLogSink?` | `null` | where SDK log lines go; default `android.util.Log`, tag `Quonfig` |

[Swift]: /docs/sdks/swift
[JavaScript]: /docs/sdks/javascript
[React]: /docs/sdks/react
