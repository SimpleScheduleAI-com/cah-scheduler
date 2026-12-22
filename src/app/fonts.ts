/**
 * The app's two typefaces, loaded from files in ./fonts (from the npm packages
 * @fontsource-variable/inter and /fraunces 5.3.2, SIL Open Font License), so a
 * build needs no network. Do not go back to Next's Google font loader: it
 * downloads the files during the build, and a failed download fails the deploy.
 *
 * Each typeface comes in three files, as Google serves it: Latin, and two that
 * a browser fetches only when a name needs them (accented letters such as "ł",
 * and Vietnamese). next/font/local gives each its own variable; fonts.css
 * joins them into --font-inter and --font-fraunces and defines the fallback
 * shown while they load. The unicode ranges are Google's.
 *
 * The files hold every weight, but each weight is listed on its own on purpose:
 * a heading that asks for 560 (globals.css) then gets 600, as it did with
 * Google's version; one "400 600" range would draw it lighter. The options must
 * be written out literally: Next reads them at build time.
 */
import localFont from "next/font/local";

const interLatin = localFont({
  src: [
    {
      path: "./fonts/inter-latin-wght-normal.woff2",
      weight: "400",
      style: "normal",
    },
    {
      path: "./fonts/inter-latin-wght-normal.woff2",
      weight: "500",
      style: "normal",
    },
    {
      path: "./fonts/inter-latin-wght-normal.woff2",
      weight: "600",
      style: "normal",
    },
    {
      path: "./fonts/inter-latin-wght-normal.woff2",
      weight: "700",
      style: "normal",
    },
  ],
  variable: "--font-inter-latin",
  display: "swap",
  adjustFontFallback: false,
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD",
    },
  ],
});

const interLatinExt = localFont({
  src: [
    {
      path: "./fonts/inter-latin-ext-wght-normal.woff2",
      weight: "400",
      style: "normal",
    },
    {
      path: "./fonts/inter-latin-ext-wght-normal.woff2",
      weight: "500",
      style: "normal",
    },
    {
      path: "./fonts/inter-latin-ext-wght-normal.woff2",
      weight: "600",
      style: "normal",
    },
    {
      path: "./fonts/inter-latin-ext-wght-normal.woff2",
      weight: "700",
      style: "normal",
    },
  ],
  variable: "--font-inter-latin-ext",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF",
    },
  ],
});

const interVietnamese = localFont({
  src: [
    {
      path: "./fonts/inter-vietnamese-wght-normal.woff2",
      weight: "400",
      style: "normal",
    },
    {
      path: "./fonts/inter-vietnamese-wght-normal.woff2",
      weight: "500",
      style: "normal",
    },
    {
      path: "./fonts/inter-vietnamese-wght-normal.woff2",
      weight: "600",
      style: "normal",
    },
    {
      path: "./fonts/inter-vietnamese-wght-normal.woff2",
      weight: "700",
      style: "normal",
    },
  ],
  variable: "--font-inter-vietnamese",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0102-0103, U+0110-0111, U+0128-0129, U+0168-0169, U+01A0-01A1, U+01AF-01B0, U+0300-0301, U+0303-0304, U+0308-0309, U+0323, U+0329, U+1EA0-1EF9, U+20AB",
    },
  ],
});

// Display serif for headings — matches the marketing site's wordmark + headings.
const frauncesLatin = localFont({
  src: [
    {
      path: "./fonts/fraunces-latin-wght-normal.woff2",
      weight: "400",
      style: "normal",
    },
    {
      path: "./fonts/fraunces-latin-wght-normal.woff2",
      weight: "500",
      style: "normal",
    },
    {
      path: "./fonts/fraunces-latin-wght-normal.woff2",
      weight: "600",
      style: "normal",
    },
  ],
  variable: "--font-fraunces-latin",
  display: "swap",
  adjustFontFallback: false,
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD",
    },
  ],
});

const frauncesLatinExt = localFont({
  src: [
    {
      path: "./fonts/fraunces-latin-ext-wght-normal.woff2",
      weight: "400",
      style: "normal",
    },
    {
      path: "./fonts/fraunces-latin-ext-wght-normal.woff2",
      weight: "500",
      style: "normal",
    },
    {
      path: "./fonts/fraunces-latin-ext-wght-normal.woff2",
      weight: "600",
      style: "normal",
    },
  ],
  variable: "--font-fraunces-latin-ext",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF",
    },
  ],
});

const frauncesVietnamese = localFont({
  src: [
    {
      path: "./fonts/fraunces-vietnamese-wght-normal.woff2",
      weight: "400",
      style: "normal",
    },
    {
      path: "./fonts/fraunces-vietnamese-wght-normal.woff2",
      weight: "500",
      style: "normal",
    },
    {
      path: "./fonts/fraunces-vietnamese-wght-normal.woff2",
      weight: "600",
      style: "normal",
    },
  ],
  variable: "--font-fraunces-vietnamese",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0102-0103, U+0110-0111, U+0128-0129, U+0168-0169, U+01A0-01A1, U+01AF-01B0, U+0300-0301, U+0303-0304, U+0308-0309, U+0323, U+0329, U+1EA0-1EF9, U+20AB",
    },
  ],
});

/** Class names that define the font variables; for the <body>. */
export const fontVariables = [
  interLatin,
  interLatinExt,
  interVietnamese,
  frauncesLatin,
  frauncesLatinExt,
  frauncesVietnamese,
]
  .map((font) => font.variable)
  .join(" ");
