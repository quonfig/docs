---
title: Rust
---

:::caution Draft
The Rust SDK is not on crates.io yet. This page describes the first release, `quonfig` 0.1.0.
:::

## Install the latest version

[Github](https://github.com/quonfig/sdk-rust) | [crates.io](https://crates.io/crates/quonfig) | [docs.rs](https://docs.rs/quonfig)

```toml
[dependencies]
quonfig = "0.1"
```

The minimum supported Rust version is 1.85. TLS is rustls with the platform certificate verifier,
so there is no OpenSSL dependency.

## Initialize Client

Build the client with your SDK key. If you don't call `sdk_key`, the SDK reads the key from
`QUONFIG_BACKEND_SDK_KEY`:

```rust
use quonfig::Client;

let client = Client::builder().sdk_key(sdk_key).build()?;
```

### Typical Usage

Build one client per process and share it. `Client` is `Clone + Send + Sync`, and a clone is a
cheap handle to the same client.

```rust
use quonfig::{BuildError, Client};

fn main() -> Result<(), BuildError> {
    // QUONFIG_BACKEND_SDK_KEY supplies the key.
    let client = Client::builder().build()?;

    // Pass `client.clone()` to your handlers, or keep it in your app state.

    client.close(); // on shutdown
    Ok(())
}
```

Getters are plain synchronous functions. Every read evaluates against an in-memory config set
and never waits on the network. The SDK runs delivery and telemetry on its own background
thread, so it works the same from a sync `main`, an async app on any executor, and
`#[tokio::test]`. In async code, use `build_async().await`, which waits without blocking an
executor thread:

```rust
let client = quonfig::Client::builder().build_async().await?;
```

### API URLs

By default, the SDK derives all of its hostnames from `QUONFIG_DOMAIN` (default `quonfig.com`).
It fetches config from `https://primary.quonfig.com` and streams live updates from
`https://stream.primary.quonfig.com`. It **automatically fails over** to
`https://secondary.quonfig.com`, which runs on separate infrastructure. See
[Reliability](/docs/explanations/architecture/resiliency) for the full model.

To change the hosts, use `api_urls`. Pass **both** a primary and a secondary URL to keep
automatic failover. A single URL turns failover off, and the SDK logs a warning at startup:

```rust
let client = Client::builder()
    .api_urls(["https://primary.quonfig.com", "https://secondary.quonfig.com"])
    .build()?;
```

## If Quonfig is unreachable at startup

`build()` blocks until the first config arrives. A healthy boot takes about 100-300ms. While
delivery is unreachable, it retries with backoff for up to `init_timeout` (default 10s) and logs
at WARN. What happens next is set by `on_init_failure`:

| Value | At the timeout |
|---|---|
| `OnInitFailure::Fail` (default) | `build()` returns `Err(BuildError::Init(..))`. No client exists, so your process exits and your orchestrator's restart is the retry. |
| `OnInitFailure::Wait` | `build()` keeps blocking and retrying until a config arrives, logging a WARN every 30s. |
| `OnInitFailure::Continue` | `build()` returns a client with no config and logs an ERROR. It keeps retrying in the background. Until it heals, the `_or` getters return your defaults, the `Result` getters return `Err(EvalError::NotReady)`, and evaluation details report `PROVIDER_NOT_READY`. |

If every delivery host rejects the SDK key (401, 403, 404 or 410), the policy acts at once instead
of waiting for the timeout. `Fail` returns `Err(BuildError::Init(..))` with reason
`InitErrorReason::Unauthorized`. `Continue` returns its not-ready client and logs an ERROR. `Wait`
logs one ERROR and keeps blocking, because the key may be provisioned late.

An `init_timeout` of zero runs exactly one attempt, then applies `on_init_failure`. It does not
mean "no deadline".

```rust
use std::time::Duration;
use quonfig::{BuildError, Client, OnInitFailure};

match Client::builder()
    .on_init_failure(OnInitFailure::Fail) // the default
    .init_timeout(Duration::from_secs(10))
    .build()
{
    Ok(client) => client,
    Err(BuildError::Init(e)) => {
        // e.reason(): Timeout | Unavailable | Unauthorized
        eprintln!("quonfig: {} after {:?}: {e}", e.reason(), e.elapsed());
        std::process::exit(1);
    }
    Err(e) => panic!("{e}"), // BuildError::Config or BuildError::Datadir
}
```

`build()` checks its settings before any I/O. An empty SDK key, or neither an SDK key nor a
datadir, returns `Err(BuildError::Config(..))`.

`client.is_ready()` reports whether the client holds a config. `wait_for_ready(Some(timeout))`
(or `wait_for_ready_async`) blocks until it does. Under `Continue`, wire your readiness probe to
`is_ready()`. Getters never block waiting for initialization.

The older names `OnInitFailure::Raise` and `OnInitFailure::Return` are deprecated aliases of
`Fail` and `Continue`. They still work and log a one-time WARN.

For how to choose between the three, see
[If Quonfig Is Unreachable at Startup](/docs/explanations/architecture/startup-failure).

## Feature Flags

For boolean flags, use `is_enabled`:

```rust
let enabled = client.is_enabled("my.feature.name", None);
```

Flags that don't exist yet count as off, so you can add `is_enabled` checks to your code before
you create the flag.

`is_enabled` never fails. It returns `true` only for a flag whose value is the bool `true`. In
every other case it returns `false`: a missing key, a flag with no matching rule, a non-bool
value (including a stored string `"true"`), or any resolution error. A missing key or no matching
rule also logs one WARN per key.

<details className="alert--info">
<summary>
Feature flags don't have to return just true or false.
</summary>

You can get other data types with the `get_*` functions:

```rust
let variant = client.get_string_or("my.string.feature.name", None, "control");
let config = client.get_json_or("my.json.feature.name", None, serde_json::json!({}));
```

</details>

## Context

Feature flags become more powerful when the flag evaluation rules have more information to work
with. You provide this as [context](/docs/explanations/concepts/context): the current user, team,
request, and so on.

```rust
use quonfig::{ContextValue, Contexts};

let ctx = Contexts::new()
    .with("user", [("key", "u-123"), ("email", "ada@example.com")])
    .with("team", [("key", ContextValue::from("t-42")), ("seats", ContextValue::from(12))]);
```

A context property can be a string, an `i64`, an `f64`, a `bool`, a list or null
(`ContextValue::Null`, or `None` through `From<Option<T>>`).

### Global Context

When you build the client, you can set a global context that every evaluation uses.

```rust
let client = Client::builder()
    .global_context(Contexts::new().with("host", [
        ("name", std::env::var("HOSTNAME").unwrap_or_default()),
        ("region", std::env::var("REGION").unwrap_or_default()),
    ]))
    .build()?;
```

Global context is the least specific context. More specific context passed at evaluation time
overrides it.

### Bound Context

In a web setting, we recommend setting [context](/docs/explanations/concepts/context) per
request. Once a request's context is bound, Quonfig uses it for feature flags and targeted log
levels, and you don't pass context to each `is_enabled` and `get_*` call:

```rust
let request = client.with_context(
    Contexts::new().with("user", [("key", user.id.as_str()), ("email", user.email.as_str())]),
);
let enabled = request.is_enabled("my.feature.name");
let limit = request.get_int_or("api.rate-limit", 100);
```

`with_context` returns a `BoundClient`. Its getters take no context argument, and calling
`with_context` on it merges more context over the bound one.

### Just-in-time Context

You can also pass context when you evaluate a single flag or config value. Pass it as the
`Option<&Contexts>` argument of a `Client` getter:

```rust
let team = Contexts::new().with("team", [("key", team.id.as_str())]);
let enabled = client.is_enabled("my.feature.name", Some(&team));
```

A more specific tier replaces a whole named context. The named contexts it does not mention are
kept. The tiers, from least to most specific, are global, bound, then just-in-time.

## Dynamic Config

Each config type has two getters:

- The `_or` form returns the config's value, or the default you pass. It never fails, and most
  code should use it.
- The `Result` form returns `Result<Option<T>, EvalError>`. It tells you why there was no value.

```rust
let bot = client.get_json_or("slack.bot.config", None, serde_json::json!({}));
let name = client.get_string_or("some.string.config", None, "default");
let ratio = client.get_float_or("some.float.config", None, 0.5);
```

### Typed getters

| Getter | Returns | Reads |
|---|---|---|
| `get_string_or` / `get_string` | `String` | `string` and `log_level` configs |
| `get_int_or` / `get_int` | `i64` | `int`, or a `double` holding a whole number within +/-(2^53-1) |
| `get_float_or` / `get_float` | `f64` | `double` or `int` |
| `get_bool_or` / `get_bool` | `bool` | `bool` |
| `get_string_list_or` / `get_string_list` | `Vec<String>` | `string_list` |
| `get_duration_or` / `get_duration` | `std::time::Duration` | `duration` |
| `get_json_or` / `get_json` | `serde_json::Value` | `json` |

Strings are never coerced. A stored `"false"` is a string, so `get_bool` reports a type mismatch
instead of returning `false`. The only conversions are between numbers, and only when they are
exact. `get_float` reads an int config (`30` becomes `30.0`). `get_int` reads a double config
holding a whole number (`3.0` becomes `3`, and `3.9` is a type mismatch, never truncated).

What the `Result` form returns:

| Situation | Result | Logged |
|---|---|---|
| Value of the getter's type | `Ok(Some(value))` | no |
| No rule matched | `Ok(None)` | no |
| Missing key | `Err(EvalError::NotFound)` | no |
| Value of another type | `Err(EvalError::TypeMismatch { .. })` | once per key |
| Malformed stored or ENV_VAR value (an int `"twelve"`, a duration `"30s"`) | `Err(EvalError::UnableToCoerce { .. })` | once per key |
| ENV_VAR not set | `Err(EvalError::MissingEnvVar { .. })` | once per key |
| Secret cannot be decrypted | `Err(EvalError::UnableToDecrypt { .. })` | once per key |

The `_or` form returns your default in every row but the first, and logs the same warnings. So a
wrong decryption key or an unset ENV_VAR degrades to your defaults, with one WARN per key. If a
broken config must stop your service, use the `Result` form and fail on the error.

`evaluate_details(key, ctx)` returns the value along with its `Reason`, `variant()` and flag
metadata. When there is no value, it also returns an `ErrorCode`: `FlagNotFound`, `TypeMismatch`,
`ParseError`, `ProviderNotReady` or `General`. The rules are the same in every Quonfig SDK; see
[Typed Getters, Defaults, and Error Codes](/docs/explanations/concepts/typed-getters).

To read a JSON config into your own type, deserialize the value:

```rust
#[derive(serde::Deserialize)]
struct BotConfig { channel: String }

let bot: Option<BotConfig> =
    serde_json::from_value(client.get_json_or("slack.bot.config", None, serde_json::Value::Null)).ok();
```

<details>
<summary>

#### Default Values for Configs

</summary>

This example reads the config `max-jobs-per-second` and falls back to `10` when there is no
value:

```rust
let max_jobs_per_second = client.get_int_or("max-jobs-per-second", None, 10);
```

To tell a missing config apart from a broken one, use the `Result` form:

```rust
let max_jobs_per_second = match client.get_int("max-jobs-per-second", None) {
    Ok(Some(n)) => n,
    Ok(None) => 10,
    Err(e) if e.is_not_found() => 10,
    Err(e) => {
        log::warn!("max-jobs-per-second: {e}"); // wrong type, malformed value, ...
        10
    }
};
```

</details>

### Secrets

A [secret](/docs/explanations/features/secret-management) is read like any string config, and the
SDK returns the decrypted value:

```rust
let dsn = client.get_string("database.password", None);
```

The SDK decrypts in your process. It uses the private key in the environment variable that the
value names, for example `QUONFIG_KEYSET_PROD`. If that variable is missing or doesn't hold the
right key, only that read fails. The error is `EvalError::UnableToDecrypt`, and its message names
the keyset and fingerprint it needed. Startup and every other config are unaffected. To read
keysets and ENV_VAR values from somewhere other than the process environment, pass a function to
`env_lookup`.

The first release reads `qf1` secrets only. A post-quantum `qf2:` value fails that read with
`unsupported_version`. `qfg` 0.18.0 and newer create only qf2 keys, so a Rust service can read
secrets only from a keyset made by an older `qfg`, and only until that keyset is rotated. Keysets,
writing secrets and what to do on a leak are covered on the
[Secret Management](/docs/explanations/features/secret-management) page.

## Developer overrides (`qfg override`)

The [`qfg override`](/docs/tools/cli#override) CLI flips a flag for *your* developer machine
without affecting anyone else. It writes a top-priority rule on the flag, keyed on the property
`quonfig-user.email`. The SDK adds that property automatically whenever the `qfg login` token
file is present. A server that never ran `qfg login` has no `quonfig-user.email` in its context,
so the rule can never fire in production.

Injection is **on by default**. When `~/.quonfig/tokens.json` (written by `qfg login`) exists,
the SDK reads it at startup and merges `quonfig-user.email = <userEmail>` under the global
context. If the file is missing, the SDK does nothing and startup still succeeds.

To opt out, for example on a shared machine where `qfg login` has run:

```rust
let client = Client::builder()
    .quonfig_user_context(false) // opt out
    .build()?;
```

You can also set `QUONFIG_DEV_CONTEXT=false` in the environment. The builder option takes
precedence over `QUONFIG_DEV_CONTEXT`, which takes precedence over the default (on).

## Dynamic Log Levels

Log levels in Quonfig are stored as a `log_level` config, such as `log-level.my-app`. The SDK
reads that config each time you ask, so a change made in Quonfig takes effect immediately over
the stream, with no restart.

### Concept

- Each app has one `log_level` config, keyed like `log-level.my-app`. The value is one of
  `TRACE`, `DEBUG`, `INFO`, `WARN`, `ERROR` or `FATAL` (`quonfig::LogLevel`).
- Tell the client which config to read with `logger_key(..)`.
- `should_log_path(logger_path, level, ctx)` puts `logger_path` into the evaluation context as
  `quonfig-sdk-logging.key`, unchanged, so one config can drive per-logger rules. A Rust module
  path such as `my_app::auth` works well as the logger path.
- `should_log(config_key, level, ctx)` evaluates a specific config, without the logger path.
- Both fail open: a missing or unreadable config returns `true`.

### Basic usage

```rust
use quonfig::{Client, LogLevel};

let client = Client::builder().logger_key("log-level.my-app").build()?;

if client.should_log_path("my_app::auth", LogLevel::Debug, None) {
    // ...
}
```

`should_log_path` on a client built without `logger_key` panics on the first call. This is a
programmer error, so it shows up in development.

### Rules

Set levels with the [`qfg` CLI](/docs/tools/cli#log-level). Each `--target` adds a rule that
matches every logger whose name starts with that prefix:

```bash
# Default to INFO for every logger in this app
qfg log-level log-level.my-app --value=INFO

# Bump one module to DEBUG
qfg log-level log-level.my-app --target=my_app::auth --value=DEBUG
```

For rules on other properties, such as turning on DEBUG for one developer by `user.email`, add
the rule in the Quonfig app.
[Dynamic Log Levels](../explanations/features/dynamic-log-levels.md) walks through rule order and
shows the stored JSON.

## SDK logging and panics

The SDK logs through the [`log`](https://docs.rs/log) facade with target `quonfig`. Install any
`log` backend (`env_logger`, `tracing-log`, ...) to see its messages.

Every getter is a panic boundary. If evaluation panics, the getter logs an ERROR and returns your
default (`EvalError::General` in the `Result` form). Rust still runs the process panic hook for a
caught panic, so you may see a `thread '...' panicked at` line on stderr, or an event in a panic
reporter such as Sentry, even though your code kept running.

## Shutdown and config updates

Call `close()` (or `close_async().await`) on shutdown. It stops the stream and the poller, then
sends the last telemetry window, bounded by 5 seconds. Calling it more than once is safe.

`on_config_update` runs after every config install, on the SDK's `quonfig-callbacks` thread,
one call at a time and in install order. The callback may call getters, `refresh()` or `close()`.
A callback that captures a `Client` keeps the client alive forever, so capture a `WeakClient`
from `client.downgrade()` instead. Call `upgrade()` on it inside the callback.

```rust
use std::sync::{Arc, OnceLock};
use quonfig::{Client, WeakClient};

let slot: Arc<OnceLock<WeakClient>> = Arc::new(OnceLock::new());
let in_callback = Arc::clone(&slot);

let client = Client::builder()
    .on_config_update(move || {
        if let Some(client) = in_callback.get().and_then(WeakClient::upgrade) {
            let theme = client.get_string_or("ui.theme", None, "light");
            log::info!("config updated; theme is {theme}");
        }
    })
    .build()?;
let _ = slot.set(client.downgrade());
```

A panic in the callback is caught and logged at ERROR, and later calls still run.

## Telemetry

By default, the SDK sends telemetry that powers several features in the Quonfig app. You can
change or turn off this behavior with these options:

| Name | Description | Default |
|---|---|---|
| `collect_evaluation_summaries` | Send counts of config/flag evaluation results to Quonfig, to view in the web app | `true` |
| `context_telemetry_mode` | Upload context "shapes" (the names and data types your app uses in Quonfig contexts), or also periodically send full example contexts | `ContextTelemetryMode::PeriodicExample` |

```rust
use quonfig::{Client, ContextTelemetryMode};

let client = Client::builder()
    .collect_evaluation_summaries(true)
    .context_telemetry_mode(ContextTelemetryMode::PeriodicExample)
    .build()?;
```

Available context telemetry modes:
- `ContextTelemetryMode::None`: don't upload any context information
- `ContextTelemetryMode::Shapes`: upload only context shapes (names and data types)
- `ContextTelemetryMode::PeriodicExample`: also periodically send full example contexts (default)

To turn off all telemetry at once:

```rust
let client = Client::builder().all_telemetry_disabled().build()?;
```

To send what has been collected so far without waiting for the next interval, call
`client.flush()` (or `flush_async().await`).

### Delivery options

How the SDK delivers telemetry, and what it does when the endpoint is slow or down, is the same
in every SDK and is explained once on the
[Telemetry](../explanations/architecture/telemetry.md) page. The Rust builder setters and
defaults:

| Setter | Default |
|---|---|
| `telemetry_sync_interval` | `Duration::from_secs(60)` |
| `telemetry_max_retained_batches` | `5` |
| `telemetry_max_retained_bytes` | `2097152` (2MB) |
| `telemetry_max_retained_age` | `Duration::from_secs(300)` |
| `telemetry_max_evaluation_summaries` | `10000` |
| `telemetry_max_context_shape_fields` | `10000` |
| `telemetry_max_example_contexts` | `10000` |
| `telemetry_max_example_contexts_seen` | `100000` |

Each POST times out after 15s and connects within 5s. A failed POST keeps its batch and resends
it later. `close()` returns within 5s even if the telemetry endpoint hangs. Telemetry is sent
only when the client has an SDK key.

## Offline and Testing Modes

### Local Data Directory (datadir)

For offline development, testing or air-gapped environments, you can load configuration from a
local Quonfig workspace directory instead of connecting to the Quonfig API. See
[Local Workspace (datadir)](/docs/explanations/concepts/local-workspace) for how to pull one.

```rust
let client = Client::builder()
    .datadir("/path/to/quonfig-workspace")
    .environment("production") // or "staging", "development"
    .build()?;
```

**Important notes:**
- `datadir` loads entirely from disk. The SDK does not contact the API or open a stream, and it
  sends telemetry only if you also give it an SDK key.
- `environment` (or the `QUONFIG_ENVIRONMENT` env var, which it overrides) selects which
  environment's values to evaluate.
- The directory is read once, in `build()`. The first release does not reload it while running.

## Invalid or revoked SDK key

If Quonfig rejects the SDK key while the client is running, the SDK stops streaming, probes every
150-300 seconds until the key works again, and logs one ERROR naming the HTTP status and host
(never the key). The full rule is on the
[Reliability](../explanations/architecture/resiliency.md#invalid-or-revoked-sdk-key) page.

While the key is rejected, `connection_state()` returns `ConnectionState::Disconnected`. Evaluation
keeps serving the last installed configuration, and the client recovers by itself on the first
accepted probe.

## Reference

### Builder

```rust
let client = Client::builder()
    .sdk_key(sdk_key) // or omit: read from QUONFIG_BACKEND_SDK_KEY
    .global_context(global_context)
    .collect_evaluation_summaries(true)
    .context_telemetry_mode(ContextTelemetryMode::PeriodicExample)
    .build()?;
```

#### Setters

| Name | Description | Default |
|---|---|---|
| `sdk_key` | Your Quonfig SDK key (not needed if the `QUONFIG_BACKEND_SDK_KEY` env var is set) | from env var |
| `api_urls` | Primary and secondary API base URLs. The stream URL prepends `stream.` to the primary's hostname | `["https://primary.quonfig.com", "https://secondary.quonfig.com"]` |
| `datadir` | Load configuration from a local Quonfig workspace directory instead of the API (offline/testing) | none (API mode) |
| `environment` | Which environment to evaluate in datadir mode (overrides `QUONFIG_ENVIRONMENT`) | from env var |
| `global_context` | A static context used as the base layer of every evaluation | empty |
| `on_init_failure` | What `build()` does if no config loads within `init_timeout`: `Fail`, `Wait` or `Continue` (see [startup](#if-quonfig-is-unreachable-at-startup)) | `Fail` |
| `init_timeout` | How long `build()` retries the initial fetch before `on_init_failure` applies | 10s |
| `config_fetch_hedge_delay` | How long a fetch waits on the primary before also asking the secondary | 2s |
| `config_fetch_hedge_abort` | How long either leg of a fetch may take | 6s |
| `sse` | Stream live updates | `true` |
| `fallback_poll` | Poll while the stream has been down for 2 minutes, and how often | on, 60s |
| `on_config_update` | Called after every config install, on the SDK's callback thread | none |
| `logger_key` | The `log_level` config `should_log_path` reads | none |
| `quonfig_user_context` | Add `quonfig-user.email` from `~/.quonfig/tokens.json` (written by `qfg login`) for `qfg override`. Pass `false` or set `QUONFIG_DEV_CONTEXT=false` to opt out | on (token-gated) |
| `env_lookup` | How ENV_VAR config values and secret keysets are read | the process environment |
| `telemetry_url` | The telemetry service's base URL | `https://telemetry.quonfig.com` |
| `collect_evaluation_summaries` | Send counts of config/flag evaluation results to Quonfig | `true` |
| `context_telemetry_mode` | `None`, `Shapes` or `PeriodicExample` | `PeriodicExample` |
| `all_telemetry_disabled` | Turn off all telemetry | n/a |

### Diagnostics

These read-only `Client` methods report delivery state: `connection_state()`, `resolved_from()`
(which host served the config you hold), `last_successful_refresh()`, `held_generation()`,
`config_install_count()`, `sse_failed_over_to_secondary()` and `fallback_poller_active()`.
`refresh()` fetches config now.
