import prismIncludeLanguages from "@theme-original/prism-include-languages";

/*
 * Extends Prism's bash grammar for the docs' shell blocks.
 *
 * Prism only colours a fixed list of commands (npm, git, curl...), so the CLIs
 * the docs actually use were plain text. COMMANDS is an explicit list, not
 * "the first word of a line", so continuation lines, heredocs and FOO=bar
 * prefixes can never be mis-coloured. Add a word here when a new CLI shows up.
 *
 * Token colours come from the prism theme in docusaurus.config.js.
 */
const COMMANDS = [
  "qfg",
  "npx",
  "claude",
  "go",
  "pip",
  "poetry",
  "dotnet",
  "bundle",
  "gem",
  "mvn",
  "gradle",
  "brew",
  "op",
];

export default function prismIncludeLanguagesWithShell(PrismObject) {
  prismIncludeLanguages(PrismObject);

  if (!PrismObject.languages.bash) {
    return;
  }

  // --flag=value: flag as a parameter, bare value as a value. Also covers
  // hyphenated flags (--source-api-key), which Prism's own rule skips.
  PrismObject.languages.insertBefore("bash", "parameter", {
    "flag-assign": {
      pattern: /(^|\s)--?[a-zA-Z][\w-]*=[^\s"'$`;|&)]+/,
      lookbehind: true,
      inside: {
        parameter: /^--?[\w-]+/,
        operator: /^=/,
        "attr-value": /[\s\S]+/,
      },
    },
    "long-flag": {
      pattern: /(^|\s)--?[a-zA-Z][\w-]*(?=[=\s]|$)/,
      lookbehind: true,
      alias: "parameter",
    },
  });

  // Sits after strings and comments in the grammar, so a command name inside
  // either is left alone.
  PrismObject.languages.insertBefore("bash", "function", {
    "cli-command": {
      pattern: new RegExp(
        `(^|[\\s;|&]|[<>]\\()(?:${COMMANDS.join("|")})(?=$|[)\\s;|&])`,
      ),
      lookbehind: true,
      alias: "function",
    },
  });
}
