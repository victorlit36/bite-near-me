// Bite Near Me server. No dependencies: Node 18+ only.
// Serves the app in /public, the catalog API, the /join form endpoint
// (saved to data/submissions.json), the /deal form endpoint
// (saved to data/deal-submissions.json for review), the /share endpoint
// (experiences and business suggestions, saved to data/community-submissions.json),
// and the /report endpoint (problem reports and contact messages, saved to
// data/reports.json). Every form post is also emailed to the team with
// FormSubmit.co (free, no account), so posts survive hosts with no lasting disk.
// GET /api/health answers 200 for Render's health check.

import http from "node:http";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import config from "./site.config.js";
import { alertStartupLine, notifyNewDeal } from "./notify.js";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, "public");
// DATA_DIR can point at another folder (used by the importer and for testing).
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, "data");
const PLACES_FILE = path.join(DATA_DIR, "places.json");
const AREAS_FILE = path.join(DATA_DIR, "areas.json");
const SUBMISSIONS_FILE = path.join(DATA_DIR, "submissions.json");
const DEAL_SUBMISSIONS_FILE = path.join(DATA_DIR, "deal-submissions.json");
const COMMUNITY_SUBMISSIONS_FILE = path.join(DATA_DIR, "community-submissions.json");
const EXPERIENCES_FILE = path.join(DATA_DIR, "experiences.json");
const REPORTS_FILE = path.join(DATA_DIR, "reports.json");
const CONFIG_FILE = path.join(ROOT, "site.config.js");
const INDEX_FILE = path.join(PUBLIC_DIR, "index.html");

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || "0.0.0.0";

const PAGE_ROUTES = new Set(["/", "/surprise", "/deals", "/map", "/join", "/deal", "/share", "/privacy", "/contact"]);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

// The categories offered on the /join form.
const JOIN_CATEGORIES = [
  "Mexican", "Filipino", "Seafood", "Bakery", "Coffee", "Food trucks",
  "Vietnamese", "Burgers", "Pizza", "Japanese", "Chicken", "Breakfast",
  "Dessert", "Chinese", "Korean", "Cambodian", "Puerto Rican",
];

// ── Theme CSS built from site.config.js ─────────────────────────────────────

function cleanColor(value, fallback) {
  const v = String(value ?? "").trim();
  if (!v || /[;{}<>]/.test(v)) return fallback;
  return v;
}

function buildThemeCss() {
  const t = config.theme || {};
  const vars = [
    ["--accent", cleanColor(t.accent, "#0e8c7f")],
    ["--accent-strong", cleanColor(t.accentStrong, "#0a6a60")],
    ["--accent-ink", cleanColor(t.accentInk, "#ffffff")],
    ["--bg", cleanColor(t.background, "#faf4e8")],
    ["--surface", cleanColor(t.surface, "#fffdf8")],
    ["--ink", cleanColor(t.ink, "#33241a")],
    ["--muted", cleanColor(t.muted, "#7b6a5c")],
    ["--line", cleanColor(t.line, "#e8dcc9")],
    ["--deal-ink", cleanColor(t.dealInk, "#3b2416")],
    ["--deal-bg", cleanColor(t.dealSurface, "#fff1d6")],
    ["--deal-line", cleanColor(t.dealLine, "#e8c98f")],
    ["--header-shade", cleanColor(t.headerShade, "rgba(26, 15, 8, 0.72)")],
    ["--pin-closed", cleanColor(t.pinClosed, "#9a8a7b")],
    ["--danger", cleanColor(t.danger, "#b3261e")],
  ];
  return `:root{${vars.map(([k, v]) => `${k}:${v}`).join(";")}}`;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}

let indexTemplate = "";
let themeCss = "";
let headInjection = "";

function loadTemplates() {
  indexTemplate = fs.readFileSync(INDEX_FILE, "utf8");
  themeCss = buildThemeCss();
  const brand = config.brand || {};
  const images = config.images || {};
  const name = escapeHtml(brand.name || "Bite Near Me");
  const location = escapeHtml(brand.location || "");
  const description = escapeHtml(
    `Find good food nearby in ${brand.location || "National City"}. Real local places and deals.`
  );
  headInjection = [
    `<title>${name}${location ? ` · ${location}` : ""}</title>`,
    `<meta name="description" content="${description}">`,
    `<meta name="theme-color" content="${cleanColor(config.theme?.accent, "#0e8c7f")}">`,
    `<meta property="og:title" content="${name}">`,
    `<meta property="og:description" content="${description}">`,
    `<meta property="og:image" content="${escapeHtml(images.header || "")}">`,
    `<link rel="icon" type="image/png" href="${escapeHtml(images.favicon || images.logo || "")}">`,
    `<link rel="apple-touch-icon" sizes="180x180" href="${escapeHtml(images.appleTouchIcon || images.appIcon192 || images.logo || "")}">`,
    `<meta name="mobile-web-app-capable" content="yes">`,
    `<meta name="apple-mobile-web-app-capable" content="yes">`,
    `<meta name="apple-mobile-web-app-title" content="${name}">`,
    `<style id="theme-vars">${themeCss}</style>`,
  ].join("\n  ");
}

function renderIndex() {
  return indexTemplate.replace("<!--HEAD_INJECTION-->", headInjection);
}

function buildManifest() {
  const brand = config.brand || {};
  const images = config.images || {};
  const theme = config.theme || {};
  return JSON.stringify({
    id: "/",
    name: brand.name || "Bite Near Me",
    short_name: brand.name || "Bite Near Me",
    description: `Food and deals in ${brand.location || "National City"}`,
    start_url: "/",
    scope: "/",
    display: "standalone",
    lang: "en",
    dir: "ltr",
    background_color: cleanColor(theme.background, "#faf4e8"),
    theme_color: cleanColor(theme.accent, "#0e8c7f"),
    icons: [
      { src: images.appIcon192 || "/assets/brand/logo-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: images.appIcon512 || "/assets/brand/logo.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: images.appIconMaskable || "/assets/brand/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    categories: ["food", "lifestyle"],
  }, null, 2);
}

// ── Small static file helper (with gzip and an in-memory cache) ─────────────

const fileCache = new Map();

function loadCached(filePath) {
  const stat = fs.statSync(filePath);
  const hit = fileCache.get(filePath);
  if (hit && hit.mtimeMs === stat.mtimeMs) return hit;
  const raw = fs.readFileSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const type = MIME[ext] || "application/octet-stream";
  const compressible = /^(text\/|application\/(json|manifest\+json)|image\/svg)/.test(type);
  const gz = compressible && raw.length > 1024 ? zlib.gzipSync(raw, { level: 6 }) : null;
  const entry = { mtimeMs: stat.mtimeMs, raw, gz, type };
  fileCache.set(filePath, entry);
  return entry;
}

function send(req, res, status, body, headers = {}) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
  const outHeaders = { ...headers };
  const acceptsGzip = /\bgzip\b/.test(req.headers["accept-encoding"] || "");
  let payload = buf;
  if (acceptsGzip && outHeaders.__gzip && outHeaders.__gzip.length) {
    payload = outHeaders.__gzip;
    outHeaders["Content-Encoding"] = "gzip";
    outHeaders.Vary = "Accept-Encoding";
  }
  delete outHeaders.__gzip;
  outHeaders["Content-Length"] = payload.length;
  res.writeHead(status, outHeaders);
  if (req.method === "HEAD") res.end();
  else res.end(payload);
}

function sendFile(req, res, filePath, cacheControl = "public, max-age=300") {
  let entry;
  try {
    entry = loadCached(filePath);
  } catch {
    return false;
  }
  send(req, res, 200, entry.raw, {
    "Content-Type": entry.type,
    "Cache-Control": cacheControl,
    __gzip: entry.gz,
  });
  return true;
}

function sendJson(req, res, status, data, extraHeaders = {}) {
  const text = JSON.stringify(data);
  const gz = text.length > 1024 ? zlib.gzipSync(Buffer.from(text), { level: 6 }) : null;
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...extraHeaders,
  };
  send(req, res, status, text, { ...headers, __gzip: gz });
}

// ── Post rate limit ──────────────────────────────────────────────────────────
// A simple brake on form spam and phone alerts: each address gets a few posts
// per window per form. Counters live in memory, so a restart clears them.

const POST_WINDOW_MS = 10 * 60 * 1000;
const POST_LIMITS = { "/api/join": 5, "/api/deals": 3, "/api/share": 10, "/api/report": 10 };
const postHits = new Map(); // "path address" -> times of the posts in the window

// The visitor address. Behind a proxy on the same machine (Caddy, Nginx), the
// socket address is loopback and the proxy puts the visitor last in
// X-Forwarded-For. Without a local proxy the socket address is used, so a forged
// X-Forwarded-For header does not help.
function clientAddress(req) {
  const socket = req.socket.remoteAddress || "unknown";
  const local = socket === "::1" || /^(::ffff:)?127\./.test(socket);
  const forwarded = String(req.headers["x-forwarded-for"] || "").split(",").pop().trim();
  return local && forwarded ? forwarded : socket;
}

// Returns 0 when the post is allowed, or the seconds to wait when it is not.
function postLimitWait(pathname, req) {
  const limit = POST_LIMITS[pathname];
  if (!limit || req.method !== "POST") return 0;
  const key = `${pathname} ${clientAddress(req)}`;
  const now = Date.now();
  const hits = (postHits.get(key) || []).filter((time) => now - time < POST_WINDOW_MS);
  if (hits.length >= limit) return Math.ceil((POST_WINDOW_MS - (now - hits[0])) / 1000);
  hits.push(now);
  postHits.set(key, hits);
  if (postHits.size > 2000) {
    for (const [k, times] of postHits) {
      if (now - times[times.length - 1] >= POST_WINDOW_MS) postHits.delete(k);
    }
  }
  return 0;
}

// ── /join submissions ────────────────────────────────────────────────────────

const str = (v) => (typeof v === "string" ? v.trim() : "");

function validateJoin(body) {
  const errors = {};
  const data = {
    businessName: str(body.businessName),
    category: str(body.category),
    address: str(body.address),
    contactName: str(body.contactName),
    email: str(body.email),
    phone: str(body.phone),
    hours: str(body.hours),
    website: str(body.website),
    dealTitle: str(body.dealTitle),
    dealDetails: str(body.dealDetails),
    dealEnds: str(body.dealEnds),
  };

  if (!data.businessName) errors.businessName = "errName";
  else if (data.businessName.length > 120) errors.businessName = "errName";

  if (!JOIN_CATEGORIES.includes(data.category)) errors.category = "errCategory";
  if (!data.address) errors.address = "errAddress";
  else if (data.address.length > 200) errors.address = "errAddress";

  if (!data.contactName) errors.contactName = "errContact";
  else if (data.contactName.length > 120) errors.contactName = "errContact";

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email) || data.email.length > 200) errors.email = "errEmail";

  if (data.phone.replace(/\D/g, "").length < 7 || data.phone.length > 40) errors.phone = "errPhone";

  if (!data.hours) errors.hours = "errHours";
  else if (data.hours.length > 200) errors.hours = "errHours";

  if (data.website && (!/^https?:\/\/\S+$/i.test(data.website) || data.website.length > 300)) {
    errors.website = "errWebsite";
  }

  const dealStarted = Boolean(data.dealTitle || data.dealDetails || data.dealEnds);
  if (dealStarted) {
    if (!data.dealTitle) errors.dealTitle = "errDealTitle";
    else if (data.dealTitle.length > 120) errors.dealTitle = "errDealTitle";

    if (!data.dealDetails) errors.dealDetails = "errDealDetails";
    else if (data.dealDetails.length > 600) errors.dealDetails = "errDealDetails";

    if (!isIsoDate(data.dealEnds)) errors.dealEnds = "errDealEnds";
  }

  if (Object.keys(errors).length) return { errors };
  return { data };
}

let writeChain = Promise.resolve();

function saveSubmission(file, record) {
  const job = writeChain.then(async () => {
    let list = [];
    try {
      const text = await fsp.readFile(file, "utf8");
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) list = parsed;
    } catch (err) {
      if (err.code !== "ENOENT") throw err;
    }
    list.push(record);
    await fsp.mkdir(DATA_DIR, { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(list, null, 2));
    await fsp.rename(tmp, file);
    return record;
  });
  writeChain = job.catch(() => {});
  return job;
}

// ── Form email delivery (FormSubmit.co; free, no account) ───────────────────
// Render's free plan has no lasting disk. Each form post is emailed to Big Vic's
// address through FormSubmit.co (https://formsubmit.co). The first post makes
// FormSubmit send an activation email to that address. After one click on the
// link, FormSubmit delivers all held posts (30 days) and every new post.
// FORM_EMAIL changes the address. FORM_DELIVERY=off skips email (for local
// tests). The address is not a secret; it is the public contact address.

const FORM_EMAIL = process.env.FORM_EMAIL || "victorlit36@gmail.com";
// FORM_ENDPOINT is for local tests only (a fake server instead of FormSubmit).
const FORM_ENDPOINT = process.env.FORM_ENDPOINT || `https://formsubmit.co/ajax/${encodeURIComponent(FORM_EMAIL)}`;
const FORM_DELIVERY = String(process.env.FORM_DELIVERY || "on").toLowerCase() !== "off";
const FORM_TIMEOUT_MS = 9000;
// Shown in the email as the page that sent the form. Set PUBLIC_URL if your URL differs.
const PUBLIC_URL = String(process.env.PUBLIC_URL || "https://bite-near-me.onrender.com").replace(/\/+$/, "");

const FORM_SUBJECTS = {
  join: "New business sign-up (/join)",
  deal: "New deal for review (/deal)",
  "share-experience": "New experience post (/share)",
  "share-business": "New business suggestion (/share)",
  "report-place": "New place report",
  "report-experience": "New experience report",
  contact: "New contact message (/contact)",
};

const REPORT_REASON_TEXT = {
  closed: "Place is closed",
  wrong_info: "Wrong info (hours, address, phone)",
  duplicate: "Duplicate place",
  offensive: "Offensive or harmful",
  spam: "Spam or fake",
  other: "Something else",
};

// Turn a saved record into plain text fields for the email.
function formFields(kind, record) {
  const fields = {
    Form: FORM_SUBJECTS[kind] || kind,
    "Record id": record.id,
    "Sent at": record.submittedAt,
  };
  const add = (label, value) => {
    if (value === undefined || value === null) return;
    const text = String(value).trim();
    if (text) fields[label] = text;
  };
  if (kind === "join") {
    add("Business name", record.businessName);
    add("Category", record.category);
    add("Address", record.address);
    add("Hours", record.hours);
    add("Phone", record.phone);
    add("Website", record.website);
    add("First deal title", record.dealTitle);
    add("First deal details", record.dealDetails);
    add("First deal ends", record.dealEnds);
    add("Contact name", record.contactName);
    add("Email", record.email);
  } else if (kind === "deal") {
    add("Business", record.listingName);
    add("Area", record.area);
    add("Price", record.price);
    add("Item", record.item);
    add("Details", record.details);
    add("Starts", record.starts);
    add("Ends", record.ends);
    add("Contact name", record.contactName);
    add("Email", record.email);
  } else if (kind === "share-experience") {
    add("Place", record.listingName);
    add("Area", record.area);
    add("First name", record.name);
    add("Experience", record.text);
  } else if (kind === "share-business") {
    add("Business name", record.businessName);
    add("Category", record.category);
    add("Area", record.areaName || record.area);
    add("Address", record.address);
    add("Note", record.note);
    add("Suggested by", record.name);
  } else if (kind === "report-place" || kind === "report-experience") {
    add("Place", record.listingName);
    add("Area", record.area);
    add("Reason", REPORT_REASON_TEXT[record.reason] || record.reason);
    add("Details", record.details);
    add("Experience id", record.experienceId);
    add("Place id", record.listingId);
  } else if (kind === "contact") {
    add("Message", record.message);
    add("Email", record.email);
  }
  return fields;
}

async function sendToTeam(kind, record) {
  if (!FORM_DELIVERY) return { sent: false, skipped: true, reason: "disabled" };
  const fields = formFields(kind, record);
  const payload = {
    _subject: `${config.brand?.name || "Bite Near Me"}: ${FORM_SUBJECTS[kind] || kind}`,
    _template: "table",
    _captcha: "false",
    _url: `${PUBLIC_URL}/`,
    ...fields,
  };
  if (fields.Email) payload._replyto = fields.Email;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FORM_TIMEOUT_MS);
  try {
    const res = await fetch(FORM_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const data = await res.json().catch(() => ({}));
    const message = String(data.message || "");
    if (res.ok && String(data.success).toLowerCase() === "true") return { sent: true };
    // Before the first activation click, FormSubmit holds the post and emails an
    // activation link. It delivers the held post after the click.
    if (res.ok && /activat/i.test(message)) return { sent: true, pendingActivation: true };
    return { sent: false, reason: message ? message.slice(0, 200) : `FormSubmit answered ${res.status}` };
  } catch (err) {
    return { sent: false, reason: err.name === "AbortError" ? "timeout" : err.message };
  } finally {
    clearTimeout(timer);
  }
}

// Save a copy in data/ (for the review tools and local hosts) and email the post
// to the team. The email is the lasting copy on hosts with no disk.
async function acceptSubmission(file, record, kind) {
  let saved = false;
  try {
    await saveSubmission(file, record);
    saved = true;
  } catch (err) {
    console.error(`Could not save ${kind} record:`, err.message);
  }
  const delivery = await sendToTeam(kind, record);
  if (delivery.sent) {
    console.log(`Form email sent for ${record.id} (${kind}).`);
    if (delivery.pendingActivation) {
      console.warn(`FormSubmit needs activation for ${FORM_EMAIL}. It holds the post until the link in the activation email is clicked.`);
    }
  } else if (!delivery.skipped) {
    console.warn(`Form email was NOT sent for ${record.id} (${kind}): ${delivery.reason}`);
  }
  if (delivery.skipped) {
    if (!saved) return { status: 500, body: { ok: false, error: "save_failed" } };
    return { status: 201, body: { ok: true, id: record.id, emailed: false } };
  }
  if (!delivery.sent) return { status: 502, body: { ok: false, error: "send_failed" } };
  return { status: 201, body: { ok: true, id: record.id, emailed: true } };
}

// ── /deal submissions (saved for review, never shown until approved) ─────────

const DEAL_ITEM_MAX = 80;
const DEAL_DETAILS_MAX = 300;

// "8" -> "$8", "8.5" -> "$8.50", "$12" -> "$12". Anything else is not a price.
function normalizePrice(value) {
  const raw = str(value).replace(/\s+/g, "");
  const m = raw.match(/^\$?(\d{1,4})(?:\.(\d{1,2}))?$/);
  if (!m) return "";
  const cents = m[2] ? `.${m[2].padEnd(2, "0")}` : "";
  return `$${m[1]}${cents}`;
}

function isIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const t = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === value;
}

function pacificToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date());
}

function addDaysIso(dateStr, days) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function validateDeal(body) {
  const errors = {};
  const listingId = str(body.listingId);
  let listing = null;
  if (listingId) {
    const entry = readCatalogRaw();
    listing = entry.places.listings.find((l) => l.id === listingId) || null;
  }
  if (!listing) errors.listingId = "errPostPlace";

  const price = normalizePrice(body.price);
  if (!price) errors.price = "errPostPrice";

  const item = str(body.item).replace(/\s+/g, " ");
  if (!item || item.length > DEAL_ITEM_MAX) errors.item = "errPostItem";

  const details = str(body.details).replace(/[ \t]+/g, " ");
  if (details.length > DEAL_DETAILS_MAX) errors.details = "errPostDetails";

  const today = pacificToday();
  const rawStarts = str(body.starts);
  const starts = rawStarts || today;
  if (rawStarts && !isIsoDate(rawStarts)) errors.starts = "errPostStarts";
  else if (starts < today) errors.starts = "errPostStartsPast";

  const ends = str(body.ends);
  if (!isIsoDate(ends)) errors.ends = "errPostEnds";
  else if (!errors.starts && ends < starts) errors.ends = "errPostEndsBefore";
  else if (!errors.starts && ends > addDaysIso(starts, 366)) errors.ends = "errPostEndsFar";

  const contactName = str(body.contactName);
  if (!contactName || contactName.length > 120) errors.contactName = "errPostContact";

  const email = str(body.email);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) errors.email = "errPostEmail";

  if (body.confirm !== true) errors.confirm = "errPostConfirm";

  if (Object.keys(errors).length) return { errors };
  return {
    data: {
      listingId: listing.id,
      listingName: listing.name,
      area: listing.area || "",
      price,
      item,
      details,
      starts,
      ends,
      contactName,
      email,
      confirm: true,
    },
  };
}

// ── /share posts (experiences and business suggestions, saved for review) ────

const SHARE_TEXT_MIN = 10;
const SHARE_EXP_MAX = 600;
const SHARE_NOTE_MAX = 400;

function validateShare(body) {
  const errors = {};
  const kind = str(body.kind);
  const author = str(body.name).replace(/\s+/g, " ");
  if (author.length > 60) errors.name = "errShareName";

  if (kind === "experience") {
    const listingId = str(body.listingId);
    let listing = null;
    if (listingId) {
      const entry = readCatalogRaw();
      listing = entry.places.listings.find((l) => l.id === listingId) || null;
    }
    if (!listing) errors.listingId = "errSharePlace";

    const text = str(body.text);
    if (text.length < SHARE_TEXT_MIN) errors.text = "errShareTextShort";
    else if (text.length > SHARE_EXP_MAX) errors.text = "errShareTextLong";

    if (body.confirm !== true) errors.confirm = "errShareConfirm";
    if (Object.keys(errors).length) return { errors };
    return {
      data: {
        kind,
        listingId: listing.id,
        listingName: listing.name,
        area: listing.area || "",
        name: author,
        text,
        confirm: true,
      },
    };
  }

  if (kind === "business") {
    const businessName = str(body.businessName).replace(/\s+/g, " ");
    if (!businessName || businessName.length > 120) errors.businessName = "errShareBizName";

    const category = str(body.category);
    if (!JOIN_CATEGORIES.includes(category)) errors.category = "errCategory";

    let area = null;
    const areaId = str(body.area);
    if (areaId) {
      const entry = readCatalogRaw();
      area = entry.areas.find((a) => a.id === areaId) || null;
    }
    if (!area) errors.area = "errShareArea";

    const address = str(body.address).replace(/\s+/g, " ");
    if (!address || address.length > 200) errors.address = "errShareAddress";

    const note = str(body.note);
    if (note.length < SHARE_TEXT_MIN) errors.note = "errShareNoteShort";
    else if (note.length > SHARE_NOTE_MAX) errors.note = "errShareNoteLong";

    if (body.confirm !== true) errors.confirm = "errShareBizConfirm";
    if (Object.keys(errors).length) return { errors };
    return {
      data: {
        kind,
        businessName,
        category,
        area: area.id,
        areaName: area.name || area.id,
        address,
        note,
        name: author,
        confirm: true,
      },
    };
  }

  return { errors: { kind: "bad_request" } };
}

// ── /report posts (problem reports and contact messages, saved for review) ────

const REPORT_KINDS = ["place", "experience", "contact"];
const REPORT_REASONS = ["closed", "wrong_info", "duplicate", "offensive", "spam", "other"];
const REPORT_DETAILS_MAX = 600;
const REPORT_MESSAGE_MIN = 10;
const REPORT_MESSAGE_MAX = 1000;

function validateReport(body) {
  const errors = {};
  const kind = str(body.kind);
  if (!REPORT_KINDS.includes(kind)) return { errors: { kind: "bad_request" } };

  if (kind === "contact") {
    const message = str(body.message);
    if (message.length < REPORT_MESSAGE_MIN) errors.message = "errContactShort";
    else if (message.length > REPORT_MESSAGE_MAX) errors.message = "errContactLong";
    const email = str(body.email);
    if (email && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200)) errors.email = "errEmail";
    if (Object.keys(errors).length) return { errors };
    return { data: { kind, message, email } };
  }

  const listingId = str(body.listingId);
  let listing = null;
  let entry = null;
  if (listingId) {
    entry = readCatalogRaw();
    listing = entry.places.listings.find((l) => l.id === listingId) || null;
  }
  if (!listing) errors.listingId = "errReportPlace";

  const reason = str(body.reason);
  if (!REPORT_REASONS.includes(reason)) errors.reason = "errReportReason";

  const details = str(body.details).replace(/[ \t]+/g, " ");
  if (details.length > REPORT_DETAILS_MAX) errors.details = "errReportDetails";

  let experienceId = "";
  if (kind === "experience") {
    experienceId = str(body.experienceId);
    const hit = entry && entry.experiences.find((e) => e && e.id === experienceId && e.listing_id === listingId);
    if (!experienceId || !hit) errors.experienceId = "bad_request";
  }

  if (Object.keys(errors).length) return { errors };
  return {
    data: {
      kind,
      listingId: listing.id,
      listingName: listing.name,
      area: listing.area || "",
      experienceId,
      reason,
      details,
    },
  };
}

function readBody(req, limit = 32768) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let settled = false;
    const chunks = [];
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      fn(value);
    };
    req.on("data", (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > limit) {
        // Stop keeping the body. Keep reading it so the 413 response can be sent.
        finish(reject, Object.assign(new Error("too_large"), { statusCode: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => finish(resolve, Buffer.concat(chunks).toString("utf8")));
    req.on("error", (err) => finish(reject, err));
  });
}

// ── Catalog (places.json + areas.json) ──────────────────────────────────────

let catalogCache = null;

function readCatalogRaw() {
  const placesStat = fs.statSync(PLACES_FILE);
  let areasStat = null;
  try {
    areasStat = fs.statSync(AREAS_FILE);
  } catch {
    areasStat = null;
  }
  let expStat = null;
  try {
    expStat = fs.statSync(EXPERIENCES_FILE);
  } catch {
    expStat = null;
  }
  const sig = `${placesStat.mtimeMs}:${areasStat ? areasStat.mtimeMs : 0}:${expStat ? expStat.mtimeMs : 0}`;
  if (catalogCache && catalogCache.sig === sig) return catalogCache;
  const places = JSON.parse(fs.readFileSync(PLACES_FILE, "utf8"));
  let areas = [];
  if (areasStat) {
    try {
      areas = JSON.parse(fs.readFileSync(AREAS_FILE, "utf8"));
    } catch {
      areas = [];
    }
  }
  if (!Array.isArray(areas) || !areas.length) {
    areas = Array.isArray(places.areas) ? places.areas : [];
  }
  let experiences = [];
  if (expStat) {
    try {
      const parsed = JSON.parse(fs.readFileSync(EXPERIENCES_FILE, "utf8"));
      if (Array.isArray(parsed)) experiences = parsed;
    } catch {
      experiences = [];
    }
  }
  const buf = Buffer.from(JSON.stringify({ ...places, areas, experiences }));
  const gz = zlib.gzipSync(buf, { level: 6 });
  catalogCache = { sig, places, areas, experiences, buf, gz };
  return catalogCache;
}

// ── Request handler ──────────────────────────────────────────────────────────

// Pages and files may load only from this site. Map tiles come from OpenStreetMap.
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' https://tile.openstreetmap.org",
  "frame-ancestors 'self'",
  "base-uri 'none'",
  "form-action 'self'",
].join("; ");

function baseHeaders(extra = {}) {
  return {
    "Content-Security-Policy": CSP,
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Frame-Options": "SAMEORIGIN",
    ...extra,
  };
}

async function handle(req, res) {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
  } catch {
    return send(req, res, 400, "Bad request", baseHeaders({ "Content-Type": "text/plain; charset=utf-8" }));
  }

  if (req.method !== "GET" && req.method !== "HEAD" && req.method !== "POST") {
    return send(req, res, 405, "Method not allowed", baseHeaders({ "Content-Type": "text/plain; charset=utf-8" }));
  }

  const waitSeconds = postLimitWait(pathname, req);
  if (waitSeconds) {
    return sendJson(req, res, 429, { ok: false, error: "rate_limited" }, { "Retry-After": String(waitSeconds) });
  }

  // Health check (Render asks for this path; a 200 answer means the app is up)
  if (pathname === "/api/health") {
    if (req.method !== "GET" && req.method !== "HEAD") {
      return sendJson(req, res, 405, { ok: false, error: "Use GET for this endpoint." });
    }
    return sendJson(req, res, 200, { ok: true, service: "bite-near-me" });
  }

  // Catalog
  if (pathname === "/api/catalog" && (req.method === "GET" || req.method === "HEAD")) {
    try {
      const entry = readCatalogRaw();
      return send(req, res, 200, entry.buf, baseHeaders({
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-cache",
        __gzip: entry.gz,
      }));
    } catch (err) {
      console.error("Could not read the catalog:", err.message);
      return sendJson(req, res, 500, { ok: false, error: "catalog_failed" });
    }
  }

  // Join form
  if (pathname === "/api/join") {
    if (req.method !== "POST") {
      return sendJson(req, res, 405, { ok: false, error: "Use POST for this endpoint." });
    }
    let body;
    try {
      const raw = await readBody(req);
      body = raw ? JSON.parse(raw) : {};
    } catch (err) {
      const status = err.statusCode === 413 ? 413 : 400;
      return sendJson(req, res, status, { ok: false, error: "bad_request" });
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return sendJson(req, res, 400, { ok: false, error: "bad_request" });
    }
    const { errors, data } = validateJoin(body);
    if (errors) {
      return sendJson(req, res, 400, { ok: false, errors });
    }
    const record = {
      id: crypto.randomUUID(),
      submittedAt: new Date().toISOString(),
      status: "pending",
      ...data,
      dealTitle: data.dealTitle || null,
      dealDetails: data.dealDetails || null,
      dealEnds: data.dealEnds || null,
    };
    const result = await acceptSubmission(SUBMISSIONS_FILE, record, "join");
    return sendJson(req, res, result.status, result.body);
  }

  // Deal form: save a real deal as pending review (not shown in the app)
  if (pathname === "/api/deals") {
    if (req.method !== "POST") {
      return sendJson(req, res, 405, { ok: false, error: "Use POST for this endpoint." });
    }
    let body;
    try {
      const raw = await readBody(req);
      body = raw ? JSON.parse(raw) : {};
    } catch (err) {
      const status = err.statusCode === 413 ? 413 : 400;
      return sendJson(req, res, status, { ok: false, error: "bad_request" });
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return sendJson(req, res, 400, { ok: false, error: "bad_request" });
    }
    const { errors, data } = validateDeal(body);
    if (errors) {
      return sendJson(req, res, 400, { ok: false, errors });
    }
    const record = {
      id: crypto.randomUUID(),
      submittedAt: new Date().toISOString(),
      status: "pending",
      ...data,
    };
    const result = await acceptSubmission(DEAL_SUBMISSIONS_FILE, record, "deal");
    if (result.status !== 201) return sendJson(req, res, result.status, result.body);
    // Tell Big Vic about the new deal. A failed alert never blocks the post.
    const alert = await notifyNewDeal(record, { dataDir: DATA_DIR });
    if (alert.sent) console.log(`Deal alert sent for ${record.id} (${record.listingName}).`);
    else console.warn(`Deal ${record.id} was sent, but the phone alert was not sent: ${alert.reason}`);
    return sendJson(req, res, 201, result.body);
  }

  // Share form: experiences and business suggestions, saved as pending review
  if (pathname === "/api/share") {
    if (req.method !== "POST") {
      return sendJson(req, res, 405, { ok: false, error: "Use POST for this endpoint." });
    }
    let body;
    try {
      const raw = await readBody(req);
      body = raw ? JSON.parse(raw) : {};
    } catch (err) {
      const status = err.statusCode === 413 ? 413 : 400;
      return sendJson(req, res, status, { ok: false, error: "bad_request" });
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return sendJson(req, res, 400, { ok: false, error: "bad_request" });
    }
    const { errors, data } = validateShare(body);
    if (errors) {
      return sendJson(req, res, 400, { ok: false, errors });
    }
    const record = {
      id: crypto.randomUUID(),
      submittedAt: new Date().toISOString(),
      status: "pending",
      ...data,
    };
    const formKind = record.kind === "business" ? "share-business" : "share-experience";
    const result = await acceptSubmission(COMMUNITY_SUBMISSIONS_FILE, record, formKind);
    return sendJson(req, res, result.status, result.body);
  }

  // Reports and contact messages, saved for review (never shown in the app)
  if (pathname === "/api/report") {
    if (req.method !== "POST") {
      return sendJson(req, res, 405, { ok: false, error: "Use POST for this endpoint." });
    }
    let body;
    try {
      const raw = await readBody(req);
      body = raw ? JSON.parse(raw) : {};
    } catch (err) {
      const status = err.statusCode === 413 ? 413 : 400;
      return sendJson(req, res, status, { ok: false, error: "bad_request" });
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return sendJson(req, res, 400, { ok: false, error: "bad_request" });
    }
    const { errors, data } = validateReport(body);
    if (errors) {
      return sendJson(req, res, 400, { ok: false, errors });
    }
    const record = {
      id: crypto.randomUUID(),
      submittedAt: new Date().toISOString(),
      status: "new",
      ...data,
    };
    const formKind = record.kind === "contact" ? "contact" : `report-${record.kind}`;
    const result = await acceptSubmission(REPORTS_FILE, record, formKind);
    return sendJson(req, res, result.status, result.body);
  }

  if (pathname.startsWith("/api/")) {
    return sendJson(req, res, 404, { ok: false, error: "not_found" });
  }

  // Manifest from brand settings
  if (pathname === "/manifest.webmanifest") {
    const body = buildManifest();
    return send(req, res, 200, body, baseHeaders({
      "Content-Type": "application/manifest+json; charset=utf-8",
      "Cache-Control": "no-cache",
    }));
  }

  // Brand config for the browser (imported by app.js)
  if (pathname === "/site.config.js") {
    return sendFile(req, res, CONFIG_FILE, "no-cache");
  }

  // Service worker: always check for a new version, and allow it to control the site root
  if (pathname === "/sw.js") {
    try {
      const entry = loadCached(path.join(PUBLIC_DIR, "sw.js"));
      return send(req, res, 200, entry.raw, baseHeaders({
        "Content-Type": entry.type,
        "Cache-Control": "no-cache",
        "Service-Worker-Allowed": "/",
        __gzip: entry.gz,
      }));
    } catch {
      /* fall through to the 404 page */
    }
  }

  if (req.method === "POST") {
    return send(req, res, 405, "Method not allowed", baseHeaders({ "Content-Type": "text/plain; charset=utf-8" }));
  }

  // App pages (single-page app)
  if (PAGE_ROUTES.has(pathname) || pathname === "/index.html") {
    const html = renderIndex();
    return send(req, res, 200, html, baseHeaders({
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-cache",
    }));
  }

  // Static files in /public
  const safePath = path.normalize(pathname).replace(/^(\.\.[/\\])+/, "");
  const filePath = path.join(PUBLIC_DIR, safePath);
  if (filePath.startsWith(PUBLIC_DIR + path.sep)) {
    const ext = path.extname(filePath).toLowerCase();
    let exists = false;
    try {
      exists = fs.statSync(filePath).isFile();
    } catch {
      exists = false;
    }
    if (exists) {
      const isLongLived = [".png", ".jpg", ".jpeg", ".webp", ".svg", ".ico", ".woff2"].includes(ext);
      const cache = isLongLived ? "public, max-age=86400" : "public, max-age=300";
      return sendFile(req, res, filePath, cache);
    }
  }

  // Not found
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Not found · ${escapeHtml(config.brand?.name || "Bite Near Me")}</title><style>body{font-family:system-ui,sans-serif;background:${cleanColor(config.theme?.background, "#faf4e8")};color:${cleanColor(config.theme?.ink, "#33241a")};display:grid;place-items:center;min-height:100vh;margin:0;text-align:center;padding:24px}a{color:${cleanColor(config.theme?.accentStrong, "#0a6a60")}}</style></head><body><div><h1>Page not found</h1><p><a href="/">Go to ${escapeHtml(config.brand?.name || "Bite Near Me")}</a></p></div></body></html>`;
  return send(req, res, 404, html, baseHeaders({ "Content-Type": "text/html; charset=utf-8" }));
}

loadTemplates();

const server = http.createServer((req, res) => {
  handle(req, res).catch((err) => {
    console.error("Request failed:", err);
    if (!res.headersSent) {
      res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Server error");
    } else {
      res.end();
    }
  });
});

server.listen(PORT, HOST, () => {
  console.log(`Bite Near Me is running at http://localhost:${PORT}`);
  console.log(`Join form submissions are saved to ${SUBMISSIONS_FILE}`);
  console.log(`Deal submissions for review are saved to ${DEAL_SUBMISSIONS_FILE}`);
  console.log(`Experiences and business suggestions for review are saved to ${COMMUNITY_SUBMISSIONS_FILE}`);
  console.log(`Approved experiences shown in the app are saved to ${EXPERIENCES_FILE}`);
  console.log(`Reports and contact messages for review are saved to ${REPORTS_FILE}`);
  console.log(FORM_DELIVERY
    ? `Form posts are emailed to ${FORM_EMAIL} with FormSubmit.co. A saved copy also goes to ${DATA_DIR}.`
    : "Form email delivery is off (FORM_DELIVERY=off). Posts are only saved to the data folder.");
  console.log(`Health check: http://localhost:${PORT}/api/health`);
  console.log(alertStartupLine(DATA_DIR));
});
