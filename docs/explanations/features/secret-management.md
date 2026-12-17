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
| Public key (`qf2-pub-...`) | your workspace repo, in `quonfig.json` | anyone writing a secret; the `qfg` CLI reads it for you |
| Private key (`qf2-priv-...`) | an environment variable named after the keyset, on each server that reads the secrets, and in your password manager | only the runtimes (and people) that must read the secrets |

Keysets made with `qfg` before 0.18.0 have `qf1-pub-`/`qf1-priv-` keys. They keep working; see [Post-quantum secrets (qf2)](#post-quantum-secrets).

The keyset's name is also the name of that environment variable. It is `QUONFIG_KEYSET` or starts with `QUONFIG_KEYSET_`, for example `QUONFIG_KEYSET_PROD`.

1. An admin creates a keyset once with `qfg keyset create`. The public key goes into `quonfig.json`; the private key is handed over once.
2. You put the private key in the environment variable of the same name on every server that reads those secrets, the same way you set any other secret env var.
3. Anyone with write access runs `qfg create --secret` or `qfg set-default --secret`. The CLI encrypts the value on their machine with the public key and stores only the encrypted text.
4. Quonfig delivers the encrypted text to your backend applications.
5. The SDK finds the private key in the environment variable the value names and decrypts it when your code reads the key.

A common setup is two keysets: `QUONFIG_KEYSET` for development and staging, and `QUONFIG_KEYSET_PROD` for production. Use more if you want separate trust groups, for example a keyset that only your payments service holds.

### What is stored

A secret lives in its own file in the `secrets/` directory of the workspace repo, beside `configs/` and `feature-flags/`. It has the same shape as a config: a default, per-environment rules and targeting. Its type is `secret` and its values are always strings that look like this:

```
qf2:QUONFIG_KEYSET_PROD:9c1e2f3a:4omlb-yZJdo1UPuCPYuiC0DXjew_IKvfdr8h...
```

That is the format version (`qf2`, or `qf1` on an older keyset), the keyset, the fingerprint of the public key it was encrypted to, and the encrypted payload. The public keys in `quonfig.json` look like this:

```json
{
  "secrets": {
    "keysets": {
      "QUONFIG_KEYSET": { "publicKeys": ["qf2-pub-..."] },
      "QUONFIG_KEYSET_PROD": { "publicKeys": ["qf2-pub-..."] }
    }
  }
}
```

A secret key shares the key namespace with flags and configs: `stripe.api-key` can be a secret or a config, not both.

The encryption is HKDF-SHA256 and AES-256-GCM with a fresh key for every value. The key exchange is X-Wing, a post-quantum hybrid of X25519 and ML-KEM-768, for `qf2`, and X25519 alone for `qf1`.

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

The `qfg keyset` commands on this page need `@quonfig/cli` 0.17.0 or newer. Before that, `qfg keyset create` and `qfg keyset status` were `qfg secret create-keyset` and `qfg secret status`; the old names still run and print a deprecation warning.

The OpenFeature providers read secrets through the SDK they wrap, so the SDK version above is what counts.

An older SDK does not fail on a secret, which is why this matters:

- **Over the network** (an SDK key), an older SDK returns the encrypted `qf1:...` or `qf2:...` text as if it were the value. Your code then passes a string like `qf1:QUONFIG_KEYSET_PROD:...` to Stripe or your database, which fails with a confusing credentials error.
- **From a local directory** (datadir mode), an older SDK never reads `secrets/`, so the key is missing.

Upgrade every backend service that reads a secret before you create it. When you write the first secret in a workspace, the CLI reminds you and links to this page.

A `qf2` value needs a newer release still; see [Post-quantum secrets (qf2)](#post-quantum-secrets).

**Browser and mobile SDKs never receive secrets.** The JavaScript, React, React Native and Swift SDKs use frontend keys, and Quonfig never sends a secret to a frontend key, whatever the secret's settings. The server-side evaluation endpoints (including OFREP) never return secrets either, because Quonfig cannot decrypt them.

## Post-quantum secrets (qf2) {#post-quantum-secrets}

`qf2` is the post-quantum secret format. It replaces the X25519 key exchange of `qf1` with X-Wing, a hybrid of X25519 and ML-KEM-768 (FIPS 203): a value stays protected as long as either of the two holds. It guards against an attacker who copies your workspace repo today and waits for a quantum computer to read it later.

- **New keysets are qf2.** From `@quonfig/cli` 0.18.0, `qfg keyset create` and `qfg keyset rotate start` always make a qf2 key (`qf2-pub-...`, `qf2-priv-...`). There is no option for qf1.
- **Existing qf1 keysets keep working.** Nothing changes until you rotate one; its next rotation makes it qf2.
- **One env var holds both.** `QUONFIG_KEYSET_PROD` may list `qf1-priv-` and `qf2-priv-` entries together, comma-separated, in any order.

### Who can read qf2

Every runtime that reads a qf2 keyset needs at least:

| Reader | First release that reads qf2 | Runtime it needs for qf2 |
|---|---|---|
| [Node.js](/docs/sdks/node) `@quonfig/node` | 3.1.0 | Node 24.7 or later |
| [Go](/docs/sdks/go) `github.com/quonfig/sdk-go/v3` | v3.1.0 | built with Go 1.24 or later |
| [Python](/docs/sdks/python) `quonfig` | 4.1.0 | `cryptography` 50 or later (its published wheels include ML-KEM) |
| [Ruby](/docs/sdks/ruby) `quonfig` gem | 3.1.0 | the openssl gem 4.1 or later on OpenSSL 3.5 or later (`gem 'openssl', '>= 4.1'`) |
| [Java](/docs/sdks/java) `com.quonfig:sdk-java` | 3.1.0 | a JDK with ML-KEM-768: Java 24 or later, or a 17/21 update that has it backported |
| [.NET](/docs/sdks/dotnet) `Quonfig.Sdk` | 3.1.0 | any supported .NET (ML-KEM comes from BouncyCastle, already a dependency) |
| [`qfg` CLI](/docs/tools/cli) `@quonfig/cli` | 0.18.0 | Node 24.7 or later |

None of these releases raises the SDK's minimum runtime or adds a dependency; qf1 still works on every runtime the SDK supports. The CLI line covers laptops and CI jobs that run `qfg run` or `qfg get --reveal`.

What happens to a qf2 value elsewhere:

- **A qf2-reading SDK on an older runtime** fails that one read with `unsupported_runtime`. The message names what is missing and the version that has it. SDK startup is not affected, and qf1 values in the same process keep working.
- **An SDK older than the releases above** fails the read with `unsupported_version`.
- **Browser and mobile SDKs** never receive secrets, qf1 or qf2.

### Move an existing keyset to qf2

Rotate it with `qfg` 0.18.0 or newer. This is the normal [keyset rotation](#rotate-a-keyset), with one extra check:

1. `qfg keyset rotate start QUONFIG_KEYSET_PROD --private-key-file <path>` makes the new qf2 key.
2. Put the new `qf2-priv-` entry beside the old `qf1-priv-` entry on every runtime that reads the keyset, comma-separated, and deploy. Paste the entry whole (52 characters) and confirm with `qfg keyset status` on a machine that has it: from the releases above, a malformed `qf2-priv-` entry fails every value on the keyset, qf1 included.
3. Upgrade every reader to a release and runtime in the table above. `qfg` cannot check this for you.
4. `qfg keyset rotate finish QUONFIG_KEYSET_PROD --apply` re-encrypts every value to the qf2 key. It prints the reader requirements first.
5. Drop the old `qf1-priv-` entry, as in [Rotate a keyset](#rotate-a-keyset).

After `rotate finish`, readers older than the minimums above, or on an older runtime, can no longer read that keyset's secrets, including after a rollback to an older image.

Moving to qf2 does not protect values already in your repo's git history: those stay `qf1`. To protect a credential that was stored as qf1, rotate it at its provider and write the new value. See [What rotating a keyset does not do](#what-rotating-a-keyset-does-not-do).

## Set up a keyset

Check what the workspace already has:

```bash
qfg keyset status
```

It lists each keyset in `quonfig.json`, its keys by fingerprint, whether your shell holds the matching private key, and how many secrets use each key. It never prints a key or a value, and it writes nothing. If the keyset you need exists, skip to [Write a secret](#write-a-secret).

To create one (a workspace admin, because it changes `quonfig.json`):

```bash
qfg keyset create QUONFIG_KEYSET_PROD
```

This makes a new key pair on your machine, commits the public key to `quonfig.json`, and then prints the private key entry once:

```
✔ Created keyset QUONFIG_KEYSET_PROD with key 9c1e2f3a (commit 3b0c...).

Private key entry for QUONFIG_KEYSET_PROD, shown once (Quonfig does not keep it):

qf2-priv-...
```

The entry is printed only to a terminal. To keep it off the screen, or when the command's output is captured (a script, CI, an agent), write it to a new file instead:

```bash
qfg keyset create QUONFIG_KEYSET_PROD --private-key-file ~/quonfig-keyset-prod.key
```

The file is created with mode 0600 and the command never overwrites an existing one. Move the entry into your password manager, then delete the file.

Quonfig does not keep the private key. Right away:

1. Save it in your password manager (1Password or similar). If it is lost, nothing encrypted to that key can be read.
2. Set it as the value of `QUONFIG_KEYSET_PROD` on every server that reads production secrets, through your host's secret settings (Fly secrets, Kubernetes secrets, AWS Secrets Manager, and so on).

```bash
QUONFIG_KEYSET_PROD="qf2-priv-..."
```

Don't commit it, log it, or paste it into chat or tickets. Default secret scanners such as gitleaks don't recognize the `qf2-priv-` or `qf1-priv-` formats; add a rule for `qf[12]-priv-[A-Za-z0-9_-]{43}` if you want yours to catch one.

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

## Rotate a secret

To rotate a secret is to replace its value. For a credential, get the new value from its provider first (a new Stripe key, a new database password), then write it:

```bash
qfg set-default stripe.api-key --environment=production --secret --value-from-env STRIPE_LIVE_KEY --confirm
```

The new value is encrypted to the same keyset as the one it replaces, and your servers pick it up like any other config change. Nothing about the keyset changes, and no private key is needed.

Replace the value everywhere the secret holds it:

- Run the command once for each environment that has its own value, and with `--environment="[Default]"` if environments inherit the default.
- `set-default` writes an environment's fallback value and keeps its targeting rules. If the secret has targeting rules that carry their own values, those still hold the old credential: rewrite them in the secret's file under `secrets/` (`qfg pull`, edit, `qfg push`), or pass `--replace-targeting` to drop the rules.

`qfg get <key> --environment=<env>` shows a new fingerprint for each value you replaced.

## Rotate a keyset

To rotate a keyset is to replace its key pair. Every secret keeps its value; only the key it is encrypted to changes. Do this when a private key may have been exposed, when someone who held it leaves, or on whatever schedule your policy sets.

A keyset holds one key, or two while a rotation is in progress. The rotation has two commands with a deploy between them, so that no server is ever asked to read a value it has no key for.

**1. Start the rotation** (a workspace admin):

```bash
qfg keyset rotate start QUONFIG_KEYSET_PROD --private-key-file ~/quonfig-keyset-prod-next.key
```

This makes a new key pair and adds the new public key to the keyset in `quonfig.json`, after the current one. New secrets are still encrypted to the current key. The new private key entry is handed over once, the same way as for `qfg keyset create`. Save it in your password manager.

**2. Put both private entries on every server that reads the keyset, and deploy.** The environment variable takes a comma-separated list:

```bash
QUONFIG_KEYSET_PROD="qf1-priv-<current>,qf2-priv-<new>"
```

If the current key is qf1, this rotation makes the keyset qf2: check the extra step in [Move an existing keyset to qf2](#move-an-existing-keyset-to-qf2) before you finish.

Cover everything that reads these secrets: each service, scheduled jobs, CI, and the shells of people who run `qfg run` or `qfg get --reveal`. `qfg keyset status` shows `rotation in progress` with both fingerprints until you finish.

**3. Finish the rotation** (an admin, on a machine whose `QUONFIG_KEYSET_PROD` holds both entries):

```bash
qfg keyset rotate finish QUONFIG_KEYSET_PROD           # dry run: reports what would change, writes nothing
qfg keyset rotate finish QUONFIG_KEYSET_PROD --apply
```

In one commit, this re-encrypts every value on the keyset to the new key and removes the old public key. It checks that each new value decrypts to the same plaintext before it writes anything, and it never prints a key or a value. If any value on the keyset can't be decrypted, it stops and lists them.

**4. Remove the old private entry, service by service.** A server can drop the old entry only once the config it serves comes from the finish commit or later. Until then it is still holding values encrypted to the old key.

- **Servers that read config over the network** usually have the new values within seconds, but not always: a server that has just started may briefly serve an older copy, and so may one that has fallen back to a cached copy or to a secondary that is behind.
- **Servers that read a workspace directory built into their image** (datadir mode) hold the old values until you deploy an image built after the finish commit. If you roll back to an older image, that image needs the old entry again.

Holding both entries costs nothing, so there is no hurry. Remove the old entry in a later deploy and watch the first instance. A secret read that fails with `key_not_held` and names the old key's fingerprint means that instance is still serving config from before the finish commit: put the old entry back and try again later.

**5. Delete the old entry from your password manager last**, once no server and no image you might roll back to still needs it.

### Back out of a rotation

Before you finish, `qfg keyset rotate abort QUONFIG_KEYSET_PROD` removes the pending key. Then remove its private entry from any server where you already added it.

After you finish, there is no unrotate command. While your servers still hold the old entry, you can undo the finish commit in a local copy of the workspace:

```bash
qfg pull
git revert <finish commit>
qfg push
```

The undo takes effect only once it is pushed.

### What rotating a keyset does not do

The workspace repo keeps every encrypted value in its git history. Rotating a keyset re-encrypts the current values, but anyone who holds the old private key and a copy of the repo can still decrypt every value that was ever written to the old key. Rotating a keyset protects what you write from now on. It does not take back what was already exposed.

## If a key or a secret leaks

If only a **secret value** leaked, [rotate that secret](#rotate-a-secret): get a new credential from its provider and write the new value. The keyset is fine.

If a **private key** leaked (an env var dump, a laptop, a CI log), treat every secret on that keyset as exposed, including past values. Do both of these, in this order:

1. **[Rotate the keyset](#rotate-a-keyset)** through the finish step. Until the rotation is finished, new values are still encrypted to the leaked key.
2. **Rotate every credential on that keyset at its provider**, and write the new values as in [Rotate a secret](#rotate-a-secret): every environment, and every targeting rule that carries its own value. Written after the finish, they are encrypted only to the new key.

The second step is the one that makes the leak harmless. Re-encrypting an old value does not help, because the leaked key still opens the copy in git history. Only changing the real credential makes the old one useless.

If a credential is being abused right now, revoke it at its provider at once, before the keyset rotation, and accept the outage until the new value is written.

## What Quonfig can and cannot see

Secrets are encrypted before they reach Quonfig, to public keys you publish in your workspace. Quonfig never holds a private key and cannot decrypt a stored secret.

| Someone who has | Gets |
|---|---|
| A copy of your workspace repo | encrypted values, keyset names and public keys. Nothing readable. |
| A Quonfig account in your organization | what their role allows on configs. They can write a secret, but not read one. |
| Quonfig's servers | encrypted values only. They can't read a stored secret for any customer. |
| One of your servers' environment | every value on the keysets that server holds, including past values in git history. Rotate the credentials at their providers. |

One limit to know: the public keys in `quonfig.json` decide who can read what you write next. Someone who could replace a public key there (a workspace admin, or an attacker in control of Quonfig) would receive the secrets written after the swap. Your servers would then fail to decrypt those values, so it would not go unnoticed, but the new values would already be exposed. Changing `quonfig.json` needs a workspace admin, and `qfg keyset status` shows the fingerprints of every public key, so you can check them against your own record.

## Using secrets with AI agents

An agent's shell commands and their output usually end up in a transcript, a log, or a model's context. Treat everything an agent runs or prints as visible to others.

- **An agent can write secrets without holding a key.** That is the point of public keys: give an agent write access through its role, never a `QUONFIG_KEYSET*` private key.
- **Never put a secret in a command line.** `--value=sk_live_...` lands in the transcript the moment the agent writes it. Have the agent use `--value-from-env <VAR>` with a variable you set yourself, or `--value-stdin` fed from a file or password manager.
- **Verify with the fingerprint.** `qfg get <key> --environment=<env>` shows the keyset, key and fingerprint, which is enough to confirm a write landed. An agent should never pass `--reveal`.
- **Don't read secret files.** An agent shouldn't `cat` a `.env` file or print `QUONFIG_KEYSET*` variables. To check a variable is set, use `[ -n "$QUONFIG_KEYSET_PROD" ] && echo set`.
- **Run, don't print.** To give a build step or migration a secret, use [`qfg run`](/docs/tools/qfg-run).
- **Keep private keys out of the transcript.** `qfg keyset create` and `qfg keyset rotate start` hand over a private key. When their output is captured they refuse to print it, so an agent passes `--private-key-file <path>` and tells you where the file is. An agent should never pass `--print-private-key`, and never read the file back.

For a coding agent, the [Quonfig agent skill](/docs/tools/agent-skill) includes these rules.

## Secrets in CI and tests

In datadir mode the SDK reads `secrets/` from your workspace checkout like any other directory (see [Testing with a datadir](/docs/explanations/concepts/testing#testing-with-a-datadir)). CI needs the private key only for the secrets its tests actually read: set `QUONFIG_KEYSET` (or whichever keyset those values use) in CI's environment. Without it, those reads fail and return your defaults; everything else works. Keep the production keyset out of CI unless a job really reads production secrets.

## Moving from the old secrets format

Before `qf1`, a secret was a config in `configs/` whose values named a key config with `decryptWith`, and keys were made with `qfg generate-new-hex-key`. That format is gone: the SDK versions above ignore `decryptWith`, and the Quonfig git server rejects any push that contains a `decryptWith` value.

If a workspace still holds an old-format secret, re-create it in the new format. For each such config, note its plaintext values, delete its file from `configs/`, and create it again as a secret with the same key (`qfg create <key> --secret`, then `qfg set-default <key> --environment=<env> --secret` for each environment). A key can live in only one directory, so the old file has to go before the secret is created.
