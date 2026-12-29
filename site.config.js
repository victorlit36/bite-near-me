// ─────────────────────────────────────────────────────────────────────────────
// BITE NEAR ME · BRAND SETTINGS
//
// This is the one file to change the brand. Edit a value, save, and reload.
// After you change colors, restart the server (Ctrl+C, then `npm start`).
// See README.md → "Change the brand" for the image sizes to use.
// ─────────────────────────────────────────────────────────────────────────────

const config = {
  brand: {
    name: "Bite Near Me",
    location: "San Diego County",
    // Public contact email shown on /contact and /privacy. Leave empty ("") to
    // show only the contact form. Add your email before you submit to app stores.
    contactEmail: "",
  },

  // Colors. Any hex color or CSS color value works.
  theme: {
    accent: "#0e8c7f",        // teal/green: active chips, buttons, links, pins
    accentStrong: "#0a6a60",  // darker teal: links and text on cream
    accentInk: "#ffffff",     // text shown on top of the accent color
    background: "#faf4e8",    // cream page background
    surface: "#fffdf8",       // cards, inputs, header bar
    ink: "#33241a",           // main text (dark brown)
    muted: "#7b6a5c",         // secondary text
    line: "#e8dcc9",          // card borders and dividers
    dealInk: "#3b2416",       // deal text (dark brown)
    dealSurface: "#fff1d6",   // deal highlight background
    dealLine: "#e8c98f",      // deal highlight border
    headerShade: "rgba(26, 15, 8, 0.72)", // dark gradient behind the header photo text
    pinClosed: "#9a8a7b",     // map pin for places that are closed now
    danger: "#b3261e",        // form errors
  },

  // Images. Put your files in public/assets/brand/ and point to them here.
  images: {
    logo: "/assets/brand/logo.png",     // square logo, shown 44x44 in the header
    header: "/assets/brand/header.jpg", // wide photo behind "What are you craving?"
    favicon: "/assets/brand/logo-192.png",
    appIcon192: "/assets/brand/logo-192.png",
    appIcon512: "/assets/brand/logo.png",
    appIconMaskable: "/assets/brand/icon-maskable-512.png", // 512x512 with a safe margin for round icons
  },
};

export default config;
