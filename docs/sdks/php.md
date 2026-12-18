---
title: PHP
---

:::caution Pre-release
The PHP SDK's first release, `0.1.0`, is not on Packagist yet. This page
describes that release.
:::

## Install the latest version

[Github](https://github.com/quonfig/sdk-php) | [Packagist](https://packagist.org/packages/quonfig/quonfig)

```bash
composer require quonfig/quonfig
```

The SDK needs PHP 8.2 or later and the `curl` and `json` extensions. Two
optional extensions help:

- `apcu` lets every PHP-FPM worker on a host share one config snapshot and one
  telemetry window.
- `sodium` and `openssl` are needed to read [secrets](#secrets).

Its only Composer dependency is `psr/log`.

```php
use Quonfig\Client;

$quonfig = new Client(); // reads QUONFIG_BACKEND_SDK_KEY

$context = [
    'user' => ['key' => 123, 'email' => 'alice@example.com'],
    'team' => ['key' => 456, 'name' => 'AliceCorp'],
];

$result = $quonfig->isEnabled('my-first-feature-flag', $context);

echo 'my-first-feature-flag is: ' . var_export($result, true);
```

## How the PHP SDK gets config

PHP-FPM keeps no memory between requests and runs no background threads, so
the PHP SDK can't hold a streaming connection the way the Go, Node or Ruby
SDKs do. It has two modes instead. Both evaluate in your process with the same
rules as every other server SDK, and the read API is the same.

| | Datadir (bundled at deploy) | Delivery (lazy TTL refresh) |
|---|---|---|
| Config comes from | A copy of your workspace shipped with your app | Quonfig, with your SDK key |
| Network on the request path | None | None while the snapshot is fresh |
| A config change goes live | At your next deploy | Within `snapshotTtl` (15s by default) |
| Delivery requests billed | None | About 4 a minute per host while it serves traffic |
| Configure with | `QUONFIG_DIR` and `QUONFIG_ENVIRONMENT` | `QUONFIG_BACKEND_SDK_KEY` |

Use datadir mode when a flag change can wait for a deploy, and always on
serverless. Use delivery mode when you want to change flags live.

### Datadir mode: bundle your workspace at deploy

Your workspace is a git repo of JSON files (see
[Local Workspace](/docs/explanations/concepts/local-workspace)). Pull it as a
build step and ship it with your app:

```bash
qfg pull --dir ./build/quonfig
# Ship the files and the commit id, but not the clone's .git directory:
# its .git/config holds the read token qfg used to clone the workspace.
mkdir -p ./quonfig-workspace/.git
rsync -a --delete --exclude .git ./build/quonfig/ ./quonfig-workspace/
git -C ./build/quonfig rev-parse HEAD > ./quonfig-workspace/.git/HEAD
```

Then point the client at it and choose the environment to evaluate:

```php
use Quonfig\Client;

$quonfig = new Client([
    'datadir' => __DIR__ . '/quonfig-workspace', // or QUONFIG_DIR
    'environment' => 'production',                // or QUONFIG_ENVIRONMENT
]);
```

The environment is required and must be one your workspace's `quonfig.json`
declares, spelled the same way (names are case-sensitive). Otherwise the
constructor throws `MissingEnvironmentError` or `InvalidEnvironmentError`.

Under PHP-FPM the SDK compiles the workspace once and caches the result in
APCu (or a private temp file), keyed on the commit `.git/HEAD` points at. So:

- Ship a `.git/HEAD` that holds the commit id, as the build step above does.
  Do not ship the clone's whole `.git` directory: `qfg pull` stores a read
  token for your workspace repo in its `.git/config`. Without any `.git/HEAD`,
  the SDK hashes every workspace file on each request to notice changes. That
  works, but it costs more.
- Ship a new workspace by checking it out into a new directory and switching
  a symlink. Edits to files in place are not picked up until HEAD moves.

In datadir mode the SDK makes no network calls for config. If you also set an
SDK key, it sends usage [telemetry](#telemetry).

### Delivery mode: lazy TTL refresh

```php
use Quonfig\Client;

$quonfig = new Client([
    'sdkKey' => getenv('QUONFIG_BACKEND_SDK_KEY'), // read from the env when omitted
]);
```

The SDK keeps the config snapshot in a store that every PHP process on the
host shares: APCu when it is enabled, otherwise a private file under
`sys_get_temp_dir()`.

- A request reads the snapshot and never waits on the network.
- When the snapshot is older than `snapshotTtl` (15 000 ms), one process takes
  a lock and refreshes it after its response is sent
  (`fastcgi_finish_request()`). No user waits for the fetch, and the other
  processes keep serving the current snapshot.
- A refresh fetches from `https://primary.quonfig.com` and fails over to
  `https://secondary.quonfig.com`, as every SDK does (see
  [Reliability](/docs/explanations/architecture/resiliency)). An unchanged
  config comes back as a `304`.
- There is no streaming connection in this release. A change reaches a host
  within `snapshotTtl` of its next request.

Each refresh, `304`s included, is one billed delivery request: about 4 a
minute per shared store at the default TTL (one per host for the file store,
or one per PHP-FPM master when APCu is on), and nothing on an idle host.
Long-lived workers that call `refresh()` themselves are billed differently; see
[worker mode](#octane-roadrunner-frankenphp-workers-and-queue-workers).

### API URLs

The SDK derives its hostnames from `QUONFIG_DOMAIN` (default `quonfig.com`).
Override them with `apiUrls`. Pass both a primary and a secondary URL to keep
failover; a single URL turns it off:

```php
$quonfig = new Client([
    'apiUrls' => ['https://primary.quonfig.com', 'https://secondary.quonfig.com'],
]);
```

### If Quonfig is unreachable on a cold host

A host with no snapshot yet (the first request after a deploy, an FPM reload,
a new container) has to fetch one. On that host the constructor is the init
call: it fetches, retrying with backoff for up to `initTimeout` (10 000 ms),
then applies `onInitFailure`, as described in
[If Quonfig Is Unreachable at Startup](/docs/explanations/architecture/startup-failure):

| `onInitFailure` | When no config arrives in time |
|---|---|
| `fail` (default) | The constructor throws `Quonfig\Exception\InitializationError` (`InitializationTimeoutError` when no leg answered), so that request errors instead of running on in-code defaults. |
| `continue` | The constructor returns. Getters return your defaults and `isReady()` is false until config arrives. |
| `wait` | The constructor keeps trying until config arrives or PHP's own request time limit ends the request. |

`raise` and `return` are accepted as older spellings of `fail` and `continue`.

```php
use Quonfig\Client;
use Quonfig\Exception\InitializationError;

try {
    $quonfig = new Client(['onInitFailure' => 'fail', 'initTimeout' => 10_000]);
} catch (InitializationError $e) {
    $e->reason; // "unavailable", "unauthorized" or "timeout"
    throw $e;
}
```

Only one request per host waits during an outage. The failure is recorded in
the shared store, and other requests in the backoff window apply
`onInitFailure` at once instead of each waiting `initTimeout`. A host that
already has a snapshot keeps serving it through any later outage.

If every leg rejects the SDK key (401, 403, 404 or 410), the constructor
throws at once with reason `unauthorized`. On a host that already has a
snapshot, the SDK keeps serving it, logs one ERROR, and checks the key again
every 150-300 seconds.

## Feature Flags

```php
if ($quonfig->isEnabled('my-first-feature-flag')) {
    // ...
}
```

`isEnabled()` is true only when the flag resolves to the bool `true`. It never
throws: a missing key, a flag with no matching rule, a non-bool value (a
stored string `"true"` included) or any error returns `false` and logs one
WARN per key (none for a missing key under `onNoDefault: ignore`).

## Context

Pass [context](/docs/explanations/concepts/context) as a nested array of named
contexts. Rules match on properties such as `user.key` or `team.plan`.

### Global context

```php
$quonfig = new Client([
    'globalContext' => [
        'application' => ['key' => 'my.corp.web'],
        'clock' => ['timezone' => 'UTC'],
    ],
]);
```

Contexts layer from least to most specific: `globalContext`, then
`withContext()`, then the context passed to a single call. A named context
replaces the one of the same name below it.

### Request-scoped context

`withContext()` returns a `BoundClient` with the same read methods. Build it
once per request, and don't keep it on a long-lived object:

```php
$bound = $quonfig->withContext([
    'user' => ['key' => $user->trackingId, 'email' => $user->email, 'plan' => $user->plan],
]);

$bound->isEnabled('beta-feature');
$bound->getString('homepage-hero', default: 'Welcome');
```

### Just-in-time context

```php
$quonfig->isEnabled('my-first-feature-flag', ['device' => ['key' => 'abcdef', 'mobile' => true]]);
```

## Developer overrides (`qfg override`)

The [`qfg override`](/docs/tools/cli#override) CLI flips a flag for *your*
developer machine without affecting anyone else. It writes a top-priority rule
on the flag keyed on the property `quonfig-user.email`. The SDK adds that
property whenever the `qfg login` token file is present, so the rule never
fires on a server that never ran `qfg login`.

Injection is **on by default**. When `~/.quonfig/tokens.json` (written by
`qfg login`) exists, the SDK reads it when the client is built and adds
`quonfig-user.email = <userEmail>` to the global context. A `quonfig-user`
context you pass in `globalContext` wins. If the file is missing, the SDK does
nothing; if it can't be read or parsed, it logs a warning and the client still
starts.

To opt out (for example on a shared box where `qfg login` has run):

```php
$quonfig = new Client(['enableQuonfigUserContext' => false]);
```

Or set `QUONFIG_DEV_CONTEXT=false` in the environment. Precedence: the option
wins, then `QUONFIG_DEV_CONTEXT`, then the default (on).

## Dynamic Config

### Typed getters

Each type has one getter. It takes the key, an optional context and an
optional default:

```php
$quonfig->getString('app.display-name', default: 'Acme');
$quonfig->getInt('rate-limit', ['user' => ['key' => 'user-123']], 100);
$quonfig->getFloat('sample-rate', default: 0.1);
$quonfig->getBool('beta-banner', default: false);
$quonfig->getStringList('allowed-regions', default: []);
$quonfig->getDuration('request-timeout', default: 5_000); // integer milliseconds
$quonfig->getJson('pricing-table', default: []);
```

They follow the shared [typed-getter contract](/docs/explanations/concepts/typed-getters):

- A missing key returns your default. A read that fails (a value of another
  type, a malformed value, an unset ENV_VAR, a decryption failure) also
  returns your default, and logs one WARN per key per process. An explicit `null` default
  counts as a default.
- There is no string coercion: a stored string `"false"` is not a bool, and
  `"3"` is not a number. An int is accepted for a float.
- `getJson()` returns objects as associative arrays, except an empty object,
  which is a `\stdClass`, so `{}` and `[]` stay distinct.

With no default, the `onNoDefault` option decides:

| `onNoDefault` | Missing key | Failed read |
|---|---|---|
| `error` (default) | Throws `MissingDefaultError` | Throws `TypeMismatchError`, `EnvVarParseError`, `MissingEnvVarError` or `DecryptionError` |
| `warn` | Returns `null` and logs a WARN on every such read | Returns `null` and logs one WARN per key |
| `ignore` | Returns `null` | Returns `null` and logs one WARN per key |

All of them are in `Quonfig\Exception\` and extend `QuonfigException`.

### Evaluation details

`evaluateDetails()` evaluates a key of any type and tells you why. It never
throws:

```php
$details = $quonfig->evaluateDetails('my-first-feature-flag', ['user' => ['key' => 'user-123']]);

$details->value;     // the value, or null
$details->reason;    // TARGETING_MATCH, SPLIT, STATIC, DEFAULT or ERROR
$details->errorCode; // null, FLAG_NOT_FOUND, PROVIDER_NOT_READY, PARSE_ERROR or GENERAL
```

### Secrets

A [secret](/docs/explanations/features/secret-management) is read like any
string config, and the SDK returns the decrypted value:

```php
$quonfig->getString('stripe.webhook.secret');
```

The SDK decrypts in your process with the private key in the environment
variable the value names, for example `QUONFIG_KEYSET_PROD`. It needs the
`sodium` and `openssl` extensions. If either is missing, or the variable is
missing or holds the wrong key, only that read fails with `DecryptionError`:
your default is returned, or with no default `onNoDefault` decides. Every other
config is unaffected, and plaintext is never written to the shared store.

## Dynamic Log Levels

Log levels are stored as a `log_level` config, such as `log-level.my-app`
(see [Dynamic Log Levels](/docs/explanations/features/dynamic-log-levels)).
Ask the SDK before you log, passing exactly one of `configKey` or
`loggerPath`:

```php
$quonfig = new Client(['loggerKey' => 'log-level.my-app']);

$quonfig->shouldLog(configKey: 'log-level.my-app', desiredLevel: 'debug');

if ($quonfig->shouldLog(loggerPath: 'App\Services\Auth', desiredLevel: 'debug')) {
    // ...
}
```

- `loggerPath` reads the config named by the `loggerKey` option and puts the
  logger name, verbatim, in the evaluation context as
  `quonfig-sdk-logging.key`, so one config can target loggers with rules.
  Without `loggerKey` it throws `\LogicException`.
- Levels are `TRACE`, `DEBUG`, `INFO`, `WARN`, `ERROR` and `FATAL`, in any
  case.
- `shouldLog()` returns true when the config is missing, so logging stays on.

Set levels with the [`qfg` CLI](/docs/tools/cli#log-level):

```bash
qfg log-level log-level.my-app --value=INFO
qfg log-level log-level.my-app --target='App\Services\Auth' --value=DEBUG
```

## Running in production

### PHP-FPM, mod_php and the CLI

Build the client once per request, for example as a shared service in your
container. On a warm host the constructor only reads the shared snapshot.
Under mod_php and in CLI scripts there is no `fastcgi_finish_request()`, so a
due refresh runs at the end of the request or script, bounded by
`initTimeout`.

### Octane, RoadRunner, FrankenPHP workers and queue workers

In a long-lived process, build the client once and share it. It holds no
per-request state; use `withContext()` for request context.

A long-lived process does not refresh config on its own: the after-response
refresh runs only when a PHP process ends. Call `refresh()` on a timer, every
15 seconds or so, from a point between requests or jobs:

```php
// Between requests or jobs in your worker loop:
static $last = null;
$last ??= time(); // the constructor just loaded config
if (time() - $last >= 15) {
    $last = time();
    $quonfig->refresh(); // never throws; keeps the current config on failure
}
```

In Laravel Octane, put that in a `RequestTerminated` listener; in a queue
worker, in a `Queue::looping()` callback.

The process also re-reads the shared snapshot store every `snapshotTtl`, so it
picks up a snapshot another process on the host wrote. `refresh()` always
fetches, and each call is a billed delivery request: N workers each calling it
every 15 seconds make about N x 4 requests a minute. To keep it at about 4 a
minute per host, call `refresh()` from one process per host instead (a small
loop run by supervisor, systemd or a sidecar, with the same `sdkKey` and
`apiUrls`) and let the workers pick the snapshot up from the store.

APCu is off in the CLI by default (`apc.enable_cli=0`), so workers and such a
loop share the snapshot through the temp-dir file store. Leave it off: each
CLI process gets its own APCu memory, so a snapshot one wrote there would not
reach the others. Call `close()` when a long-lived process is done with the
client, to send its last telemetry.

### Serverless (Bref, Laravel Vapor)

Use datadir mode. Run `qfg pull --dir` in your build and ship the workspace in
the deploy artifact with only its `.git/HEAD`, as
[datadir mode](#datadir-mode-bundle-your-workspace-at-deploy) shows. In delivery mode each new Lambda
instance, with its own empty APCu and `/tmp`, would fetch config inside a
user's request, and Lambda may freeze an instance before an after-response
refresh finishes.

### Health checks

To alert on a host that keeps serving old config because its refreshes are
failing (a revoked key, a broken egress proxy), check how old the last
successful refresh is:

```php
$last = $quonfig->lastSuccessfulRefresh(); // ?\DateTimeImmutable

$healthy = $quonfig->isReady()
    && $last !== null
    && time() - $last->getTimestamp() < 600;
```

`isReady()` is false only in delivery mode under `onInitFailure: continue`,
before any config has arrived. `connectionState()` returns `initializing`,
`connected` or `disconnected` (refreshes are failing and the last config is
being served).

### Without the SDK: OFREP

Quonfig's delivery service also answers
[OFREP](https://github.com/open-feature/protocol) remote-evaluation requests at
`https://primary.quonfig.com/ofrep/v1/evaluate/flags`, with your backend SDK
key as a `Bearer` token, so an OpenFeature OFREP provider can read your flags
without this SDK. Each evaluation is then a network call, and only flags
are available (no typed configs, secrets or log levels), so prefer this SDK.

## Telemetry

By default the SDK sends evaluation counts, context shapes and example
contexts to Quonfig, which power the usage views in the app. Telemetry needs
an SDK key, in datadir mode too. How it is sent depends on how PHP runs:

| Runtime | Telemetry |
|---|---|
| CLI scripts, queue workers, Octane, RoadRunner, FrankenPHP workers | Collected in process, sent every 60s and at shutdown |
| PHP-FPM with APCu | Requests merge into one shared window, sent once a minute after a response |
| PHP-FPM without APCu, mod_php | Off, with one INFO log line |
| Serverless | Best effort: each instance sends at shutdown with a short timeout |

| Option | Description | Default |
|---|---|---|
| `collectEvaluationSummaries` | Send counts of config and flag evaluations | `true` |
| `contextUploadMode` | `periodic_example` (shapes and example contexts), `shapes_only`, or `none` | `periodic_example` |

With `none` and `false`, no telemetry is sent. How delivery, retries and
limits work is the same in every SDK; see [Telemetry](/docs/explanations/architecture/telemetry).

## Testing

Run your tests against a datadir: see
[Testing with a datadir](/docs/explanations/concepts/local-workspace#testing-with-a-datadir).
`Client` is a final class, so it can't be mocked directly. Build a real client
on a test workspace, or put the reads your code makes behind your own interface
and fake that in tests.

## Reference

### Client options

```php
use Quonfig\Client;

$quonfig = new Client([
    'sdkKey' => getenv('QUONFIG_BACKEND_SDK_KEY'), // env QUONFIG_BACKEND_SDK_KEY
    'datadir' => null,                // env QUONFIG_DIR; selects datadir mode
    'environment' => null,            // env QUONFIG_ENVIRONMENT; datadir mode only
    'apiUrls' => [                    // primary first; derived from QUONFIG_DOMAIN when omitted
        'https://primary.quonfig.com',
        'https://secondary.quonfig.com',
    ],
    'telemetryUrl' => 'https://telemetry.quonfig.com',
    'snapshotTtl' => 15_000,          // ms; snapshot age that triggers a refresh after the response
    'initTimeout' => 10_000,          // ms a cold host retries; 0 or less = exactly one attempt
    'onInitFailure' => 'fail',        // fail | continue | wait
    'onNoDefault' => 'error',         // error | warn | ignore
    'globalContext' => [],
    'enableQuonfigUserContext' => true, // quonfig-user.email from qfg login; env QUONFIG_DEV_CONTEXT
    'logger' => null,                 // any PSR-3 logger; default error_log() for WARNING and up
    'loggerKey' => null,              // the log level config shouldLog(loggerPath: ...) reads
    'collectEvaluationSummaries' => true,
    'contextUploadMode' => 'periodic_example',
]);
```

- An unknown option throws `\InvalidArgumentException`.
- With neither an SDK key nor a `datadir`, the constructor throws
  `InvalidSdkKeyError`.
- `environment` is ignored, with a WARN, in delivery mode: the SDK key decides
  the environment there.
- The PHP SDK does not inject `quonfig-user.email` from `qfg login`, so
  [`qfg override`](/docs/tools/cli#override) rules don't apply to it.
