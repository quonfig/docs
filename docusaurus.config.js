// @ts-check
// Note: type annotations allow type checking and IDEs autocompletion

// One syntax theme for both modes: code blocks are dark in light mode too.
// The body is navy (#040035) in light mode and night-800 (#100C50) in dark
// mode; the header strip with the exhaust stripes and language label is drawn
// in src/css/custom.css. Every token colour keeps at least 4.5:1 on both.
const codeTokenStyles = [
  {
    types: ["comment", "prolog", "doctype", "cdata", "shebang"],
    style: { color: "#8E99F0", fontStyle: "italic" },
  },
  // Keywords and shell commands: yellow, bold.
  {
    types: ["keyword", "important", "atrule", "rule"],
    style: { color: "#F8D254", fontWeight: "bold" },
  },
  {
    languages: ["bash", "shell", "sh", "zsh", "console"],
    types: ["function", "builtin"],
    style: { color: "#F8D254", fontWeight: "bold" },
  },
  // Functions, builtins, tags and selectors: yellow.
  {
    types: ["function", "function-name", "builtin", "tag", "selector", "macro", "directive"],
    style: { color: "#F8D254" },
  },
  // Flags, parameters, property keys, attribute names, types: lavender.
  {
    types: [
      "parameter",
      "property",
      "attr-name",
      "key",
      "variable",
      "assign-left",
      "class-name",
      "annotation",
      "decorator",
      "namespace",
      "label",
    ],
    style: { color: "#A9B2F5" },
  },
  // Strings and values: mint.
  {
    types: ["string", "char", "attr-value", "template-string", "url", "regex", "inserted", "environment"],
    style: { color: "#BFF3E6" },
  },
  // Literals: coral.
  {
    types: ["boolean", "number", "null", "nil", "constant", "symbol", "entity", "deleted", "unit"],
    style: { color: "#ED6F78" },
  },
  {
    types: ["punctuation", "operator", "interpolation-punctuation", "template-punctuation"],
    style: { color: "#B4B6DC" },
  },
  { types: ["bold"], style: { fontWeight: "bold" } },
  { types: ["italic"], style: { fontStyle: "italic" } },
];
const lightCodeTheme = {
  plain: { color: "#F1F2FD", backgroundColor: "#040035" },
  styles: codeTokenStyles,
};
const darkCodeTheme = {
  plain: { color: "#F1F2FD", backgroundColor: "#100C50" },
  styles: codeTokenStyles,
};

/** @type {import('@docusaurus/types').Config} */
const config = {
  title: "Quonfig Documentation",
  tagline: "API Docs for Quonfig",
  url: "https://docs.quonfig.com",
  baseUrl: "/",
  organizationName: "quonfig",
  projectName: "docs",
  trailingSlash: false,
  onBrokenLinks: "throw",
  favicon: "img/brand/favicon.ico",
  plugins: [
    async function myPlugin(context, options) {
      return {
        name: "docusaurus-tailwindcss",
        configurePostCss(postcssOptions) {
          // Appends TailwindCSS and AutoPrefixer.
          postcssOptions.plugins.push(require("tailwindcss"));
          postcssOptions.plugins.push(require("autoprefixer"));
          return postcssOptions;
        },
      };
    },
    // Expose the resolved docs sidebar tree as global data so the mobile
    // hamburger drawer can render the full table of contents on non-docs pages
    // (home, 404, search), where the docs plugin's sidebar context is absent.
    function homepageSidebarPlugin() {
      return {
        name: "quonfig-homepage-sidebar",
        allContentLoaded({ allContent, actions }) {
          // eslint-disable-next-line global-require
          // Deep import needs the explicit .js extension: the package's
          // "exports" map exposes "./lib/*" verbatim (no extension resolution).
          const { toSidebarsProp } = require("@docusaurus/plugin-content-docs/lib/props.js");
          const docsContent = allContent["docusaurus-plugin-content-docs"]?.default;
          const versions = docsContent?.loadedVersions ?? [];
          const version = versions.find((v) => v.isLast) ?? versions[0];
          // toSidebarsProp() yields the same prop shape that <DocSidebarItems>
          // consumes on real docs pages (doc links resolved to hrefs).
          const docsSidebars = version ? toSidebarsProp(version) : {};
          actions.setGlobalData({ docsSidebars });
        },
      };
    },
    // PostHog analytics, sharing the same project (us.posthog.com 434893) as
    // app-quonfig and www so all three Quonfig web properties feed one project.
    // Options beyond apiKey/appUrl/enableInDevelopment are passed straight into
    // posthog.init() by the plugin (JSON-serialized, so no functions).
    //
    // `persistence: "memory"` runs docs COOKIELESS, matching www-quonfig: no
    // `ph_*` cookie and no localStorage, so each page load is a fresh anonymous
    // visitor. That meets the Privacy & Data-Subject Rights policy (no
    // non-essential cookies without consent) without a consent banner, and it
    // stops docs from reading app.quonfig.com's `.quonfig.com` cookie — before
    // this, a signed-in customer reading docs sent *identified* pageviews with
    // no organization group, inflating the "None" series of the WAU-by-org
    // insight. Docs activity is therefore NOT stitched to the user that
    // app-quonfig later identifies. We still don't identify() docs visitors
    // ourselves. Do not switch back to cookie persistence without a consent
    // banner.
    //
    // The apiKey is a public `phc_` client key that ships in the browser
    // regardless, so it's a literal here (matching the public project id already
    // hardcoded in app-quonfig's next.config).
    //
    // `capture_pageview: false` because the plugin's own client module
    // (posthog-docusaurus/src/posthog.js) already fires `$pageview` on every
    // Docusaurus route change; leaving posthog-js's automatic pageview on would
    // double-count. Note: only active in a production build (NODE_ENV=production
    // / `docusaurus build`), not `docusaurus start`.
    [
      "posthog-docusaurus",
      {
        apiKey: "phc_vGeR6TXjXAXZnkPcYEKdyp86dy7Np4fjRBEWWhKFJDWk",
        appUrl: "https://us.i.posthog.com",
        enableInDevelopment: false,
        ui_host: "https://us.posthog.com",
        defaults: "2026-01-30",
        persistence: "memory",
        capture_exceptions: true,
        capture_pageview: false,
        session_recording: { maskAllInputs: false },
      },
    ],
  ],
  themes: ["@docusaurus/theme-mermaid"],
  // In order for Mermaid code blocks in Markdown to work,
  // you also need to enable the Remark plugin with this option
  markdown: {
    mermaid: true,
    hooks: {
      onBrokenMarkdownLinks: "warn",
    },
  },

  // GitHub pages deployment config.
  // If you aren't using GitHub pages, you don't need these.
  organizationName: "quonfig", // Usually your GitHub org/user name.
  projectName: "docs", // Usually your repo name.

  trailingSlash: false,

  // Even if you don't use internalization, you can use this field to set useful
  // metadata like html lang. For example, if your site is Chinese, you may want
  // to replace "en" with "zh-Hans".
  i18n: {
    defaultLocale: "en",
    locales: ["en"],
  },

  headTags: [
    {
      tagName: "link",
      attributes: {
        rel: "apple-touch-icon",
        href: "/img/brand/apple-icon.png",
      },
    },
    {
      tagName: 'meta',
      attributes: {
        name: 'algolia-site-verification',
        content: 'EFBF915913050FB9',
      },
    },
  ],

  scripts: [],

  presets: [
    [
      "classic",
      /** @type {import('@docusaurus/preset-classic').Options} */
      ({
        docs: {
          sidebarPath: require.resolve("./sidebars.js"),
          // Please change this to your repo.
          // Remove this to remove the "edit this page" links.
          editUrl:
            "https://github.com/quonfig/docs/tree/main/",
        },
        blog: false,
        theme: {
          customCss: [
            require.resolve("./src/css/brand.css"),
            require.resolve("./src/css/custom.css"),
          ],
        },
        gtag: {
          trackingID: "G-CB91P8FVG3",
          anonymizeIP: true,
        },
      }),
    ],
  ],

  themeConfig:
    /** @type {import('@docusaurus/preset-classic').ThemeConfig} */
    ({
      // Social card for link previews (og:image / twitter:image).
      image: "img/social-card.png",
      navbar: {
        title: "",
        logo: {
          alt: "Quonfig",
          src: "img/brand/wordmark-on-indigo.svg",
          width: 138,
          height: 25,
          href: "https://www.quonfig.com/",
        },
        items: [
          {
            to: "/",
            position: "right",
            label: "Quonfig Docs Home",
            className: "text-white", // workaround for the fact that docusuarus wants to always treat this link as active
          },
          {
            type: "custom-NavbarCta",
            position: "right",
          },
        ],
      },
      tableOfContents: {
        minHeadingLevel: 2,
        maxHeadingLevel: 4,
      },
      footer: {
        style: "dark",
        links: [
          {
            title: "Docs",
            items: [
              {
                label: "Tutorial",
                to: "/docs/tutorials/get-started/",
              },
            ],
          },
          {
            title: "Community",
            items: [
              {
                label: "Stack Overflow",
                href: "https://stackoverflow.com/questions/tagged/quonfig",
              },
            ],
          },
          {
            title: "More",
            items: [
              {
                label: "GitHub",
                href: "https://github.com/quonfig",
              },
            ],
          },
        ],
        copyright: `Copyright © ${new Date().getFullYear()} Quonfig Inc. Built with Docusaurus.`,
      },
      mermaid: {
        theme: { light: "base", dark: "base" },
        options: {
          theme: "base",
          // One set of variables serves both colour modes (Docusaurus passes
          // the same options to each), so nodes keep a light haze fill with
          // navy text, and lines use a mid indigo (#6672DA) that clears 4:1 on
          // both the cream and the navy page. Text that sits directly on the
          // page is recoloured for dark mode in src/css/custom.css.
          themeVariables: {
            fontFamily: '"Golos Text", ui-sans-serif, system-ui, sans-serif',
            primaryColor: "#ECEDFA",
            primaryTextColor: "#040035",
            primaryBorderColor: "#4352D1",
            secondaryColor: "#FDF0F1",
            secondaryTextColor: "#040035",
            secondaryBorderColor: "#ED6F78",
            tertiaryColor: "#FEFAEE",
            tertiaryTextColor: "#040035",
            tertiaryBorderColor: "#C9CEF6",
            lineColor: "#6672DA",
            textColor: "#040035",
            clusterBkg: "#FFFFFF",
            clusterBorder: "#C9CEF6",
            edgeLabelBackground: "#ECEDFA",
            noteBkgColor: "#FCE9A6",
            noteTextColor: "#040035",
            noteBorderColor: "#F8D254",
            actorBkg: "#ECEDFA",
            actorBorder: "#4352D1",
            actorTextColor: "#040035",
            actorLineColor: "#6672DA",
            signalColor: "#6672DA",
            signalTextColor: "#040035",
            labelBoxBkgColor: "#ECEDFA",
            labelBoxBorderColor: "#4352D1",
            labelTextColor: "#040035",
            loopTextColor: "#040035",
            sequenceNumberColor: "#FFFFFF",
          },
        },
      },
      prism: {
        theme: lightCodeTheme,
        darkTheme: darkCodeTheme,
        // bash and csharp are not in Docusaurus's default Prism bundle; without
        // them shell and .NET blocks render as untokenized plain text.
        additionalLanguages: ["java", "ruby", "python", "bash", "csharp"],
      },
      algolia: {
        // The application ID provided by Algolia
        appId: "LSBZI7B3YC",

        // Public API key: it is safe to commit it
        apiKey: "caa1592d833e68e465d3bcb96eab9207",

        indexName: "Documentation website",

        // Optional: see doc section below
        contextualSearch: true,
        askAi: "xv1BasYt7SJh",

        // Optional: Specify domains where the navigation should occur through window.location instead on history.push. Useful when our Algolia config crawls multiple documentation sites and we want to navigate with window.location.href to them.
        // externalUrlRegex: "external\\.com|domain\\.com",

        // Optional: Replace parts of the item URLs from Algolia. Useful when using the same search index for multiple deployments using a different baseUrl. You can use regexp or string in the `from` param. For example: localhost:3000 vs myCompany.com/docs
        // replaceSearchResultPathname: {
        //   from: "/docs/", // or as RegExp: /\/docs\//
        //   to: "/",
        // },

        // Optional: Algolia search parameters
        searchParameters: {},

        // Optional: path for search page that enabled by default (`false` to disable it)
        searchPagePath: "search",

        //... other Algolia params

        // insights: true, // Optional, automatically send insights when user interacts with search results

        // container: '### REPLACE ME WITH A CONTAINER (e.g. div) ###'

        // debug: false // Set debug to true if you want to inspect the modal
      },
    }),
};

module.exports = config;
