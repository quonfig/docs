---
title: SDK performance
---

Reading a flag or config is something your code does in the middle of handling
a request, and with [dynamic log levels](/docs/explanations/features/dynamic-log-levels)
on every log line. This page shows what one read costs in each backend SDK, how
we measured it, and how to measure it yourself.

## What a read costs, and why it is cheap

Backend SDKs keep your flags and configs in memory and evaluate them in your
process ([how backend SDKs work](/docs/explanations/concepts/backend-sdks)).
Reading a value makes no network call. What a read does cost is CPU time to
walk the rules, plus the memory it allocates, on the thread that calls it.
That is what the numbers below measure.

## The workload

Every SDK runs the same benchmark, defined once in
[integration-test-data/bench](https://github.com/quonfig/integration-test-data/tree/v2026.12.09/bench):
a static flag, a targeted flag (a list of 50 user keys, then a segment, then a
25% rollout), a log-level config with four rules, and a read of a key that
does not exist. Each is measured with telemetry off and at default settings,
and with the context built fresh on every read (as request middleware does) or
built once and reused.

The two tables below are the cases that walk every rule:

- **Targeted flag**: a user who matches none of the three rules and gets the
  default.
- **Log level**: a request that matches none of the first three rules and gets
  the catch-all. A global context (`app`) is set on the client, and the
  per-call context is a `request` with a status, method and route.

Both are read through the SDK's public typed getter, with telemetry at default
settings: the SDK has an SDK key and sends its normal telemetry (context
shapes, example contexts, evaluation summaries) to a local server.

### Targeted flag

| SDK | Version | ns per read, context built per call | ns per read, context reused | Allocation per read, built per call | Allocation per read, reused |
|---|---|---|---|---|---|
| Go | 2.2.1 | 1,360 | 1,012 | 16 allocs, 1,217 B | 10 allocs, 593 B |
| Node | 2.3.0 | 1,562 | 1,648 | about 4.5 KB (estimate) | about 5.0 KB (estimate) |
| Python | 3.2.1 | 6,839 | 6,714 | not measured | not measured |
| Ruby | 2.3.1 | 24,477 | 23,712 | 23 objects | 21 objects |
| Java | 2.5.1 | 578 | 477 | 1,328 B | 400 B |
| .NET | 2.3.1 | 733 | 539 | 1,488 B | 480 B |

### Log level

| SDK | Version | ns per read, context built per call | ns per read, context reused | Allocation per read, built per call | Allocation per read, reused |
|---|---|---|---|---|---|
| Go | 2.2.1 | 987 | 698 | 11 allocs, 944 B | 5 allocs, 320 B |
| Node | 2.3.0 | 1,716 | 1,709 | about 4.9 KB (estimate) | about 5.3 KB (estimate) |
| Python | 3.2.1 | 4,752 | 4,702 | not measured | not measured |
| Ruby | 2.3.1 | 18,453 | 17,706 | 21 objects | 19 objects |
| Java | 2.5.1 | 464 | 299 | 1,432 B | 496 B |
| .NET | 2.3.1 | 582 | 380 | 1,368 B | 336 B |

1,000 ns is one microsecond. Node 2.3.0 is the latest published Node release.

### With telemetry off

The same reads with all telemetry turned off, context built per call:

| SDK | Version | Targeted flag, ns per read | Log level, ns per read |
|---|---|---|---|
| Go | 2.2.1 | 854 | 632 |
| Node | 2.3.0 | 929 | 666 |
| Python | 3.2.1 | 4,686 | 3,671 |
| Ruby | 2.3.1 | 18,439 | 13,581 |
| Java | 2.5.1 | 448 | 335 |
| .NET | 2.3.1 | 569 | 407 |

The benchmark also covers the static flag and the missing key. Every case is
in the raw results each runner prints.

### How allocation is counted

Each runtime counts memory differently, so each row uses its own unit, and the
units are not comparable across languages:

- **Go**: allocations and bytes per read, exact (Go's benchmark counters).
- **Java** and **.NET**: bytes allocated per read on the calling thread,
  exact.
- **Ruby**: objects allocated per read, exact. Ruby does not count bytes.
- **Node**: bytes, estimated from heap measurements. V8 cannot count
  allocations exactly, so treat these as approximate.
- **Python**: not measured. CPython has no exact allocation counter.

## How it was measured

- **Machine**: Apple M1 Max, arm64, macOS.
- **Runtimes**: Go 1.26.2, Node 25.6.1, CPython 3.11.5, Ruby 3.2.7 (no YJIT),
  OpenJDK 17.0.1, .NET 10.0.7 (running the SDK's net8.0 build).
- **Date**: 10 December 2026.
- **Method**: one thread calling the getter. Each case is read once and its
  result checked before timing starts. Then a warmup of at least one second,
  and the median of five runs of at least one second each.

### Run it yourself

Check out the SDK repo and
[integration-test-data](https://github.com/quonfig/integration-test-data) side
by side in the same folder, with integration-test-data at tag `v2026.12.09`.
Then, from the SDK's folder:

| SDK | Command |
|---|---|
| Go | `scripts/bench.sh` |
| Node | `npm ci && npm run bench` |
| Python | `poetry install && poetry run python scripts/bench.py` |
| Ruby | `bundle install && bundle exec rake bench` |
| Java | `./gradlew :core:bench` |
| .NET | `scripts/bench.sh` |

Each prints one JSON line per scenario, case and setting. The Python, Ruby,
Java and .NET runners are in the release tags measured above. The Go and Node
runners were added after the releases measured here (Go 2.2.1, Node 2.3.0), in
changes that touch only tests and scripts: to reproduce those rows, check out
the release tag and copy the runner (`scripts/bench.mjs` for Node; the
`bench_*_test.go` files and `scripts/bench.sh` for Go) from the repo's `main`
branch.

## How the numbers are kept honest

- **Guard tests in CI.** Each SDK has a test that fails the build if a read
  starts doing more work than it does today: an exact allocation limit in Go,
  Java, .NET and Ruby, and a count of the work done per read in Node and
  Python.
- **A weekly benchmark run.** Each SDK repo runs this benchmark every week and
  keeps the results, so a slow drift shows up. It never blocks a change,
  because shared build machines are too noisy for timing to gate anything.
- **A 20,000-case golden corpus.** A generated set of configs and contexts,
  also in
  [integration-test-data](https://github.com/quonfig/integration-test-data),
  is read through each SDK's public client. Every change made for performance
  has to leave the SDK's answers on all 20,000 cases exactly as they were.

## What these numbers do not tell you

- They come from one machine, one thread and one run per SDK. Your hardware,
  runtime version and load will give different numbers.
- This is a microbenchmark: the same read in a tight loop, with warm caches.
  In a real application other work competes for the CPU, and your flags may
  have more or fewer rules than these.
- Telemetry at default settings does part of its work on the calling thread.
  Compare the telemetry-off table with the "context built per call" columns
  above to see that cost.
- If a read is in your hottest path, measure it in your own application.
