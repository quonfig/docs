---
title: Secret Management
sidebar_label: Secret Management
sidebar_position: 2
---

Quonfig stores secrets (API keys, database passwords, webhook signing keys) next to your other configs, encrypted on your machine before they reach Quonfig. Your backend applications read them with the same getters they use for any string config, and the SDK decrypts them in your process.

One rule covers the whole design:

> **Permission decides who can write a secret. The private key decides who can read it.**

- Anyone whose Quonfig role lets them change a config can write a secret into it. Writing needs no key you have to share.
- Only a process holding the matching private key can read it. Quonfig never has that key.

## How it works

A **keyset** is a named lock. It has two halves:

| Half | Where it lives | Who needs it |
|---|---|---|
| Public key (`qf1-pub-...`) | your workspace repo, in `quonfig.json` | anyone writing a secret; the `qfg` CLI reads it for you |
| Private key (`qf1-priv-...`) | an environment variable named after the keyset, on each server that reads the secrets, and in your password manager | only the runtimes (and people) that must read the secrets |

The keyset's name is also the name of that environment variable. It is `QUONFIG_KEYSET` or starts with `QUONFIG_KEYSET_`, for example `QUONFIG_KEYSET_PROD`.

1. An admin creates a keyset once with `qfg secret create-keyset`. The public key goes into `quonfig.json`; the private key is printed once.
2. You put the private key in the environment variable of the same name on every server that reads those secrets, the same way you set any other secret env var.
3. Anyone with write access runs `qfg create --secret` or `qfg set-default --secret`. The CLI encrypts the value on their machine with the public key and stores only the encrypted text.
4. Quonfig delivers the encrypted text to your backend applications.
5. The SDK finds the private key in the environment variable the value names and decrypts it when your code reads the key.

A common setup is two keysets: `QUONFIG_KEYSET` for development and staging, and `QUONFIG_KEYSET_PROD` for production. Use more if you want separate trust groups, for example a keyset that only your payments service holds.

### What is stored

A secret lives in its own file in the `secrets/` directory of the workspace repo, beside `configs/` and `feature-flags/`. It has the same shape as a config: a default, per-environment rules and targeting. Its type is `secret` and its values are always strings that look like this:

```
qf1:QUONFIG_KEYSET_PROD:9c1e2f3a:4omlb-yZJdo1UPuCPYuiC0DXjew_IKvfdr8h...
```

That is the format version (`qf1`), the keyset, the fingerprint of the public key it was encrypted to, and the encrypted payload. The public keys in `quonfig.json` look like this:

```json
{
  "secrets": {
    "keysets": {
      "QUONFIG_KEYSET": { "publicKeys": ["qf1-pub-..."] },
      "QUONFIG_KEYSET_PROD": { "publicKeys": ["qf1-pub-..."] }
    }
  }
}
```

A secret key shares the key namespace with flags and configs: `stripe.api-key` can be a secret or a config, not both.

The encryption is X25519, HKDF-SHA256 and AES-256-GCM, with a fresh key for every value.

## Minimum SDK versions

Only backend SDKs read secrets. Every service that reads a secret needs at least these versions:

| SDK | Package | Minimum version | Ready for newer key versions |
|---|---|---|---|
| [Node.js](/docs/sdks/node) | `@quonfig/node` | 2.3.0 | 3.0.0 |
| [Go](/docs/sdks/go) | `github.com/quonfig/sdk-go/v2` (v3: `.../sdk-go/v3`) | 2.2.0 | 3.0.0 |
| [Python](/docs/sdks/python) | `quonfig` | 3.2.0 | 4.0.0 |
| [Ruby](/docs/sdks/ruby) | `quonfig` gem | 2.3.0 (Ruby 3.2 or newer, with OpenSSL; X25519 needs Ruby 3.1+ and the openssl gem 3.0+, which the gem's floor already covers) | 3.0.0 |
| [Java](/docs/sdks/java) | `com.quonfig:sdk-java` | 2.5.0 | 3.0.0 |
| [.NET](/docs/sdks/dotnet) | `Quonfig.Sdk` | 2.3.0 | 3.0.0 |
| [`qfg` CLI](/docs/tools/cli) | `@quonfig/cli` | 0.14.0 | 0.16.0 |

The last column is the first release whose `QUONFIG_KEYSET` reader skips a private key of a newer format instead of failing. A keyset can only hold such a key once every service that reads it is on that release, so upgrading now leaves room for a future key format. The 3.0 (Python 4.0) releases also remove the old `decryptWith` option.

The OpenFeature providers read secrets through the SDK they wrap, so the SDK version above is what counts.

An older SDK does not fail on a secret, which is why this matters:

- **Over the network** (an SDK key), an older SDK returns the encrypted `qf1:...` text as if it were the value. Your code then passes a string like `qf1:QUONFIG_KEYSET_PROD:...` to Stripe or your database, which fails with a confusing credentials error.
- **From a local directory** (datadir mode), an older SDK never reads `secrets/`, so the key is missing.

Upgrade every backend service that reads a secret before you create it. When you write the first secret in a workspace, the CLI reminds you and links to this page.

**Browser and mobile SDKs never receive secrets.** The JavaScript, React, React Native and Swift SDKs use frontend keys, and Quonfig never sends a secret to a frontend key, whatever the secret's settings. The server-side evaluation endpoints (including OFREP) never return secrets either, because Quonfig cannot decrypt them.

## Set up a keyset

Check what the workspace already has:

```bash
qfg secret status
```

It lists each keyset in `quonfig.json`, its keys by fingerprint, whether your shell holds the matching private key, and how many secrets use each key. It never prints a key or a value, and it writes nothing. If the keyset you need exists, skip to [Write a secret](#write-a-secret).

To create one (a workspace admin, because it changes `quonfig.json`):

```bash
qfg secret create-keyset QUONFIG_KEYSET_PROD
```

This makes a new key pair on your machine, commits the public key to `quonfig.json`, and then prints the private key entry once:

```
✔ Created keyset QUONFIG_KEYSET_PROD with key 9c1e2f3a (commit 3b0c...).

Private key entry for QUONFIG_KEYSET_PROD, shown once (Quonfig does not keep it):

qf1-priv-...
```

Quonfig does not keep the private key. Right away:

1. Save it in your password manager (1Password or similar). If it is lost, nothing encrypted to that key can be read.
2. Set it as the value of `QUONFIG_KEYSET_PROD` on every server that reads production secrets, through your host's secret settings (Fly secrets, Kubernetes secrets, AWS Secrets Manager, and so on).

```bash
QUONFIG_KEYSET_PROD="qf1-priv-..."
```

Don't commit it, log it, or paste it into chat or tickets. Default secret scanners such as gitleaks don't recognize the `qf1-priv-` format; add a rule for `qf1-priv-[A-Za-z0-9_-]{43}` if you want yours to catch one.

## Write a secret

Writing needs only the public key, which the CLI reads from the workspace. You don't need any private key in your shell.

```bash
# Prompts for the value and shows only *
qfg create stripe.api-key --secret

# Or read it from a local env var or stdin, so it stays out of shell history
qfg create stripe.api-key --secret --value-from-env STRIPE_API_KEY
op read "op://Engineering/Stripe/secret key" | qfg create stripe.api-key --secret --value-stdin
```

Set a different value per environment with `set-default`:

```bash
qfg set-default stripe.api-key --environment=production --secret \
  --keyset QUONFIG_KEYSET_PROD --value-from-env STRIPE_LIVE_KEY --confirm
```

Which keyset a value is encrypted to:

- An update keeps the keyset of the value it replaces.
- `--keyset` picks one explicitly. On an update it moves the value to that keyset, and the CLI warns that servers holding only the old keyset can no longer read it.
- With only one keyset in the workspace, the CLI uses it.
- With several keysets and nothing to inherit, it asks, or fails when it can't ask (scripts, CI, agents). Pass `--keyset` there.
- With no keysets, it tells you an admin has to create one first.

Changing a secret is the same command with the new value. Once a key is a secret, `set-default` encrypts new values for it even without `--secret`. To change the default that environments without their own rules inherit, use `--environment="[Default]"`.

The CLI never prints the value back. It confirms with a redacted summary:

```
✔ Set production fallback to [encrypted QUONFIG_KEYSET_PROD/9c1e2f3a *****3fa9c, 51 chars, ends …a1b2].
```

A few limits today:

- **Secrets are strings.** `--secret` implies `--type string`. See [Storing JSON in a secret](#storing-json-in-a-secret).
- **The CLI is the only writer.** The Quonfig app shows secrets masked and read-only. The [REST API](/docs/api/rest-api) and the [MCP server](/docs/api/mcp-server) return a secret's encrypted text and refuse to write one (`SECRET_NOT_WRITABLE`).
- **No change requests.** `--propose` and `--cr` can't carry a secret yet; write it directly.

### Keep the value out of your shell history

`--value="..."` works, but it puts the plaintext in your shell history, in the process list while the command runs, and in any terminal log or recording. For scripts, CI and anything you paste, pass the value one of these ways instead:

```bash
# From an environment variable already set (and exported) in this shell
qfg create my.api.key --secret --value-from-env STRIPE_SECRET_KEY

# Load a .env file first without printing it: `set -a` exports what it sets
set -a; source ./.env.local; set +a

# From stdin: a file, a pipe, or a password manager's CLI
qfg create my.api.key --secret --value-stdin < ./stripe-key.txt
```

- `--value-from-env <VAR>` reads the value from a variable in **your local environment, once, at the moment you run the command**. It fails if the variable is unset or empty, and the variable must be exported.
- `--value-stdin` reads the value from stdin and strips one trailing newline. If stdin is your terminal, it asks for the value without echoing it.

Don't confuse `--value-from-env` with `--env-var`. `--env-var=DATABASE_URL` stores no value at all: it saves a pointer, and your application reads `DATABASE_URL` from **its own** environment every time it runs. That is a different feature, and a fine one when the value already lives in your host's secret settings. `--value-from-env` copies the variable's current value into Quonfig, encrypted when you add `--secret`.

## Read a secret

In your application, a secret is a string config:

```typescript
const stripeKey = quonfig.getString("stripe.api-key");
```

The SDK reads the private key from the environment variable the value names (`QUONFIG_KEYSET_PROD` above) and decrypts it in your process. If the variable is missing, malformed, or doesn't hold the right key, only that read fails: startup still succeeds, every other config works, and the getter returns your default (or raises, depending on your SDK's settings). The error names the keyset and fingerprint it needed, never key material or the value. Telemetry reports a secret's evaluations redacted, never the plaintext.

For a value your app can't run without, read it without a default so a missing key fails loudly. Each SDK page shows how: [Node.js](/docs/sdks/node#secrets), [Go](/docs/sdks/go), [Python](/docs/sdks/python), [Ruby](/docs/sdks/ruby), [Java](/docs/sdks/java), [.NET](/docs/sdks/dotnet).

For tools that read secrets from the environment before your code runs (`drizzle-kit migrate`, `next build`), use [`qfg run`](/docs/tools/qfg-run). It decrypts with the same `QUONFIG_KEYSET*` variables and puts the values in the child process's environment without printing them.

### Checking a secret without revealing it

`qfg get` on a secret prints a redacted form, not the plaintext:

```bash
$ qfg get stripe.api-key --environment=production
stripe.api-key is a secret: value redacted. A human can pass --reveal to print the plaintext (never do this in an agent session or CI log).
[encrypted QUONFIG_KEYSET_PROD/9c1e2f3a *****3fa9c, 51 chars, ends …a1b2]
```

The redacted line is the only thing on stdout; the note is on stderr.

- **Keyset and key** (`QUONFIG_KEYSET_PROD/9c1e2f3a`): which keyset, and which of its public keys, the value is encrypted to.
- **Fingerprint** (`*****3fa9c`): `*****` and the first 5 hex characters of the MD5 of the stored encrypted text. SDK telemetry and the Quonfig app show the same fingerprint, so you can match them. Encryption is randomized, so every write gets a new fingerprint even when the plaintext hasn't changed: a new fingerprint means a new write landed.
- **Length** and **last 4** (`ends …a1b2`): shown only when your shell holds the private key, because they come from the plaintext. The last 4 is shown only for values of 12 or more characters.

Without the private key, the line ends with `not readable here:` and the reason, for example `[encrypted QUONFIG_KEYSET_PROD/9c1e2f3a *****3fa9c, not readable here: keyset_missing]`. That is normal for a developer who writes production secrets but doesn't hold the production key.

To print the plaintext, a person holding the key adds `--reveal`. With `--json`, a secret comes back as an object with `redacted`, `encrypted`, `keyset`, `keyFingerprint`, `fingerprint` and, when readable, `length` and `last4`.

## Storing JSON in a secret

Secrets are strings, so there's no `json` secret type. Store the JSON document as a string secret and parse it in your application:

```bash
qfg create payments.provider.credentials --secret --value-stdin < ./credentials.json
```

```typescript
const credentials = JSON.parse(quonfig.getString("payments.provider.credentials"));
```

`--secret` on a key that already exists as a `json` (or any other non-string) config is refused.

## If a key or a secret leaks

**Rotate the leaked credentials at their providers first.** Issue a new Stripe key, a new database password, and so on, then write the new values to Quonfig. Re-encrypting old values does not help: the workspace repo keeps every encrypted value in its git history, so anyone holding a leaked private key can still decrypt every past value on that key. Only changing the real credential makes the old one useless.

If a **private key** leaked (an env var dump, a laptop, a CI log), anyone holding it can also read every value written to that key from now on. Write the new credentials to a new key:

1. Create a new keyset, for example `qfg secret create-keyset QUONFIG_KEYSET_PROD_2`, and set its private key on every server that reads those secrets.
2. Write each rotated credential to it with `qfg set-default <key> --environment=<env> --secret --keyset QUONFIG_KEYSET_PROD_2`, once per environment that uses the old keyset (and `--environment="[Default]"` if the default rules do). `set-default` writes an environment's fallback value; a secret with targeting rules also needs those rule values rewritten in its file under `secrets/`.
3. When `qfg secret status` shows no values left on the old keyset, an admin removes it from `quonfig.json` (`qfg pull`, edit, `qfg push`) and you delete its env var. Quonfig refuses to remove a public key that values still use.

If only a **secret value** leaked, rotate that credential at its provider and write the new value with `qfg set-default`. The keyset is fine.

:::info Key rotation commands are not available yet
`qfg secret add-key` and `qfg secret rotate`, which will add a new key to an existing keyset and re-encrypt its values to it in one commit, are not released yet. Until they are, use a new keyset as above. Planned key rotation doesn't protect git history either, so after a leak the provider-side rotation is always the step that matters.
:::

## What Quonfig can and cannot see

Secrets are encrypted before they reach Quonfig, to public keys you publish in your workspace. Quonfig never holds a private key and cannot decrypt a stored secret.

| Someone who has | Gets |
|---|---|
| A copy of your workspace repo | encrypted values, keyset names and public keys. Nothing readable. |
| A Quonfig account in your organization | what their role allows on configs. They can write a secret, but not read one. |
| Quonfig's servers | encrypted values only. They can't read a stored secret for any customer. |
| One of your servers' environment | every value on the keysets that server holds, including past values in git history. Rotate the credentials at their providers. |

One limit to know: the public keys in `quonfig.json` decide who can read what you write next. Someone who could replace a public key there (a workspace admin, or an attacker in control of Quonfig) would receive the secrets written after the swap. Your servers would then fail to decrypt those values, so it would not go unnoticed, but the new values would already be exposed. Changing `quonfig.json` needs a workspace admin, and `qfg secret status` shows the fingerprints of every public key, so you can check them against your own record.

## Using secrets with AI agents

An agent's shell commands and their output usually end up in a transcript, a log, or a model's context. Treat everything an agent runs or prints as visible to others.

- **An agent can write secrets without holding a key.** That is the point of public keys: give an agent write access through its role, never a `QUONFIG_KEYSET*` private key.
- **Never put a secret in a command line.** `--value=sk_live_...` lands in the transcript the moment the agent writes it. Have the agent use `--value-from-env <VAR>` with a variable you set yourself, or `--value-stdin` fed from a file or password manager.
- **Verify with the fingerprint.** `qfg get <key> --environment=<env>` shows the keyset, key and fingerprint, which is enough to confirm a write landed. An agent should never pass `--reveal`.
- **Don't read secret files.** An agent shouldn't `cat` a `.env` file or print `QUONFIG_KEYSET*` variables. To check a variable is set, use `[ -n "$QUONFIG_KEYSET_PROD" ] && echo set`.
- **Run, don't print.** To give a build step or migration a secret, use [`qfg run`](/docs/tools/qfg-run).

For a coding agent, the [Quonfig agent skill](/docs/tools/agent-skill) includes these rules.

## Secrets in CI and tests

In datadir mode the SDK reads `secrets/` from your workspace checkout like any other directory (see [Testing with a datadir](/docs/explanations/concepts/testing#testing-with-a-datadir)). CI needs the private key only for the secrets its tests actually read: set `QUONFIG_KEYSET` (or whichever keyset those values use) in CI's environment. Without it, those reads fail and return your defaults; everything else works. Keep the production keyset out of CI unless a job really reads production secrets.

## Moving from the old secrets format

Before `qf1`, a secret was a config in `configs/` whose values named a key config with `decryptWith`, and keys were made with `qfg generate-new-hex-key`. The SDK versions above no longer read that format. `qfg secret migrate` moves those values into `secrets/`:

```bash
# Show what would change (writes nothing)
qfg secret migrate --map QUONFIG_SECRET_KEY_DEFAULT=QUONFIG_KEYSET --map QUONFIG_SECRET_KEY_PRODUCTION=QUONFIG_KEYSET_PROD

# Write it: one commit that only adds secrets/ files
qfg secret migrate --map QUONFIG_SECRET_KEY_DEFAULT=QUONFIG_KEYSET --map QUONFIG_SECRET_KEY_PRODUCTION=QUONFIG_KEYSET_PROD --apply
```

Each `--map` names an old key's env var (which must be set in your shell) and the keyset its values move to; create the keysets first. The old copies stay in `configs/` until you run the same command with `--cleanup --apply`, after every service runs an SDK version from the table above. Run `qfg secret migrate --help` for the details.
