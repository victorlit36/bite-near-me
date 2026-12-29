// Bite Near Me app (vanilla JavaScript, no build step).
// Routes: / (Explore), /surprise, /deals, /map, /join, /deal, /share, /privacy, /contact
// Areas come from data/areas.json (served inside /api/catalog).
// Places come from data/places.json. Only places in the data file are shown.

import config from "/site.config.js";
import { STRINGS, CAT_ES, translateHours } from "/i18n.js?v=20261229g";

// ── Constants ───────────────────────────────────────────────────────────────

const DEFAULT_AREA_ID = "national-city";
const FEATURED_DEAL_ID = "deal-sample-mariscos-capital";
const LANG_KEY = "bnm-lang";
const PAGE_SIZE = 48; // cards shown at first; "Show more" adds another page
const MAP_MAX_PINS = 400; // max pins drawn on the Map view for one area
// San Diego County box (a little loose). Coordinates outside it are treated as
// missing, so a bad pin never sends Directions to another city.
const COUNTY_BOX = { minLat: 32.45, maxLat: 33.6, minLng: -117.75, maxLng: -116.0 };

const CRAVING_IDS = [
  "tacos", "burritos", "burgers", "mariscos", "pho", "filipino",
  "pizza", "wings", "sushi", "breakfast", "coffee-boba", "bakery-desserts",
];
const VIBES = ["casual", "date-night", "family", "quick-bite"];
const PRICES = [1, 2, 3];
const JOIN_CATEGORIES = [
  "Mexican", "Filipino", "Seafood", "Bakery", "Coffee", "Food trucks",
  "Vietnamese", "Burgers", "Pizza", "Japanese", "Chicken", "Breakfast",
  "Dessert", "Chinese", "Korean", "Cambodian", "Puerto Rican",
];

// Reasons offered by the Report form. The server accepts this same list.
const REPORT_REASONS = {
  place: ["closed", "wrong_info", "duplicate", "other"],
  experience: ["offensive", "spam", "wrong_info", "other"],
};
const REASON_LABEL_KEYS = {
  closed: "reportReasonClosed", wrong_info: "reportReasonWrongInfo", duplicate: "reportReasonDuplicate",
  offensive: "reportReasonOffensive", spam: "reportReasonSpam", other: "reportReasonOther",
};

const CRAVING_ICONS = {
  tacos: "taco", burritos: "burrito", burgers: "burger", mariscos: "seafood",
  pho: "bowl", filipino: "plate", pizza: "pizza", wings: "wings", sushi: "sushi",
  breakfast: "sunrise", "coffee-boba": "cup", "bakery-desserts": "cake",
};

const app = document.getElementById("app");
const sheetRoot = document.getElementById("sheet-root");

// ── State ───────────────────────────────────────────────────────────────────

const state = {
  lang: readSavedLang(),
  route: "/",
  areaId: null,
  catalog: null,
  model: null,
  loadError: false,
  mode: "quick",
  limit: PAGE_SIZE,
  filters: { craving: null, price: null, vibe: null, openNow: false, openLate: false, query: "" },
  ask: { query: "", result: null },
  surprise: { craving: null, budget: null, vibe: null, pickId: null, relaxed: false, spinning: false },
  join: { errors: {}, values: null, done: false, formError: false },
  deal: { errors: {}, values: null, done: false, formError: false },
  share: {
    tab: "experience",
    presetPending: true,
    exp: { errors: {}, values: null, done: false, formError: false },
    biz: { errors: {}, values: null, done: false, formError: false },
  },
  installPrompt: null,
  report: { open: false, kind: "", listingId: "", experienceId: "", reason: "", details: "", errors: {}, formError: false, sent: false },
  contact: { errors: {}, values: null, done: false, formError: false },
};

let map = null;
let mapLoading = false;
let spinTimer = null;
let lastFocus = null;

function readSavedLang() {
  try {
    return localStorage.getItem(LANG_KEY) === "es" ? "es" : "en";
  } catch {
    return "en";
  }
}

function isStandalone() {
  return Boolean(window.matchMedia?.("(display-mode: standalone)")?.matches || window.navigator.standalone === true);
}

function canInstallNow() {
  return Boolean(state.installPrompt) && !isStandalone();
}

// ── Text helpers ────────────────────────────────────────────────────────────

function t(key, vars) {
  const table = STRINGS[state.lang] || STRINGS.en;
  const text = table[key] ?? STRINGS.en[key] ?? key;
  // A few strings are lists (for example askSuggestions). Return them as they are.
  if (typeof text !== "string") return text;
  let out = text;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) out = out.replaceAll(`{${k}}`, String(v));
  }
  return out.replaceAll("{app}", config.brand.name);
}

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}

function normalize(text) {
  return String(text ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9$ ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function safeUrl(url) {
  const s = String(url ?? "").trim();
  return /^https?:\/\//i.test(s) ? s : "";
}

// ── Icons (small inline SVGs) ───────────────────────────────────────────────

const ICON_PATHS = {
  taco: '<path d="M4 14c1.5-6 14.5-6 16 0"/><path d="M5 14h14v2.5a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V14z"/>',
  burrito: '<rect x="5" y="4" width="14" height="16" rx="6"/><path d="M9 8h6M9 12h6"/>',
  burger: '<path d="M5 10c0-3 14-3 14 0"/><path d="M4 13h16M6 16h12"/><path d="M5 16c0 2 14 2 14 0"/>',
  seafood: '<path d="M4 12c4-5 10-5 14 0-4 5-10 5-14 0z"/><path d="M18 12l3-2v4l-3-2z"/><circle cx="9" cy="12" r="0.6" fill="currentColor"/>',
  bowl: '<path d="M4 11h16a7 7 0 0 1-16 0z"/><path d="M8 8c1-2 2-2 3 0M13 7c1-2 2-2 3 0"/>',
  plate: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/>',
  pizza: '<path d="M12 3l8 16H4L12 3z"/><circle cx="12" cy="12" r="0.7" fill="currentColor"/><circle cx="10" cy="15" r="0.7" fill="currentColor"/>',
  wings: '<path d="M5 14c2-6 6-8 8-4 1-3 5-2 6 2-3 1-4 4-4 6H8c0-2-1-3-3-4z"/>',
  sushi: '<rect x="4" y="9" width="16" height="7" rx="3.5"/><path d="M8 9v7M16 9v7"/>',
  sunrise: '<path d="M4 16h16"/><path d="M7 16a5 5 0 0 1 10 0"/><path d="M12 6v2M5 10l1.5 1M19 10l-1.5 1"/>',
  cup: '<path d="M6 8h10v7a4 4 0 0 1-4 4h-2a4 4 0 0 1-4-4V8z"/><path d="M16 10h2a2 2 0 0 1 0 4h-2"/>',
  cake: '<path d="M5 12h14v7H5z"/><path d="M5 12c2-3 4-3 7 0 3-3 5-3 7 0"/><path d="M12 6v3"/>',
  truck: '<path d="M3 8h11v8H3z"/><path d="M14 11h4l3 3v2h-7"/><circle cx="7" cy="17" r="1.5"/><circle cx="17" cy="17" r="1.5"/>',
  explore: '<circle cx="11" cy="11" r="6"/><path d="M20 20l-3.5-3.5"/>',
  spark: '<path d="M12 3l1.4 5.2L19 10l-5.6 1.8L12 17l-1.4-5.2L5 10l5.6-1.8L12 3z"/>',
  tag: '<path d="M4 12V5h7l9 9-7 7-9-9z"/><circle cx="8.5" cy="8.5" r="1" fill="currentColor"/>',
  map: '<path d="M9 4l6 2 6-2v16l-6 2-6-2-6 2V6l6-2z"/><path d="M9 4v16M15 6v16"/>',
  pin: '<path d="M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11z"/><circle cx="12" cy="10" r="2.5"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  flag: '<path d="M6 21V4"/><path d="M6 4h11l-2 4 2 4H6"/>',
  install: '<path d="M12 4v11"/><path d="M8 11l4 4 4-4"/><path d="M5 19h14"/>',
};

function icon(name, size = 22) {
  const inner = ICON_PATHS[name] || '<circle cx="12" cy="12" r="7"/>';
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${inner}</svg>`;
}

// ── Time, open status, distance ─────────────────────────────────────────────

const DAYS = {
  sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2,
  wed: 3, wednesday: 3, thu: 4, thur: 4, thurs: 4, thursday: 4,
  fri: 5, friday: 5, sat: 6, saturday: 6,
};

function parseDayName(token) {
  const key = token.trim().toLowerCase().replace(/\./g, "");
  if (key in DAYS) return DAYS[key];
  const short = key.slice(0, 3);
  return short in DAYS ? DAYS[short] : null;
}

function parseDayList(text) {
  const s = text.trim().toLowerCase();
  if (!s) return null;
  if (s === "daily" || s === "every day") return [0, 1, 2, 3, 4, 5, 6];
  const days = new Set();
  for (const chunk of s.split(",")) {
    const part = chunk.trim();
    if (!part) continue;
    const range = part.split(/[–-]/).map((x) => x.trim()).filter(Boolean);
    if (range.length === 1) {
      const d = parseDayName(range[0]);
      if (d === null) return null;
      days.add(d);
    } else if (range.length === 2) {
      const from = parseDayName(range[0]);
      const to = parseDayName(range[1]);
      if (from === null || to === null) return null;
      let d = from;
      for (let i = 0; i < 7; i++) {
        days.add(d);
        if (d === to) break;
        d = (d + 1) % 7;
      }
    } else {
      return null;
    }
  }
  return days.size ? [...days] : null;
}

function parseTime(text, fallbackMeridiem) {
  const m = text.trim().toLowerCase().match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? "0");
  const mer = m[3] ?? fallbackMeridiem;
  if (!mer || h > 12 || min > 59) return null;
  if (mer === "pm" && h !== 12) h += 12;
  if (mer === "am" && h === 12) h = 0;
  return h * 60 + min;
}

function parseRange(raw) {
  const parts = raw.split(/[–-]/).map((s) => s.trim()).filter(Boolean);
  if (parts.length !== 2) return null;
  const a = parts[0].toLowerCase();
  const b = parts[1].toLowerCase();
  let mer = null;
  if (!/\b(am|pm)\b/.test(a)) {
    const endMer = b.match(/\b(am|pm)\b/)?.[1];
    if (endMer) {
      const ah = Number(a.match(/^(\d{1,2})/)?.[1] ?? NaN);
      const bh = Number(b.match(/^(\d{1,2})/)?.[1] ?? NaN);
      if (Number.isFinite(ah) && Number.isFinite(bh) && ah !== 12 && endMer === "pm" && ah > bh) mer = "am";
      else mer = endMer;
    }
  }
  const start = parseTime(parts[0], mer);
  const end = parseTime(parts[1], mer);
  if (start === null || end === null || start === end) return null; // 12-12 PM says nothing
  return { start, end };
}

function parseHoursPart(part) {
  const text = part.trim();
  if (!text) return null;
  if (/24\s*hours/i.test(text)) {
    const rest = text.replace(/open\s*24\s*hours/i, "").replace(/24\s*hours/i, "").trim() || "daily";
    const days = parseDayList(rest);
    return days ? { days, closed: false, ranges: [{ start: 0, end: 1440 }] } : null;
  }
  const closed = /\bclosed\b/i.test(text);
  const m = text.match(/^([A-Za-z,–\-\s]+?)(?:\s+Closed|\s+\d)/i);
  const dayText = (m ? m[1] : text.replace(/\bclosed\b/i, "")).trim();
  const days = parseDayList(dayText);
  if (!days) return null;
  if (closed) return { days, closed: true, ranges: [] };
  const ranges = text.slice(dayText.length).trim().split(",").map(parseRange).filter(Boolean);
  if (!ranges.length) return null;
  return { days, closed: false, ranges };
}

// OpenStreetMap opening_hours style, for example:
//   "Mo-Fr 08:00-17:00; Sa 09:00-13:00; Su off" or "Mo-Su 11:00-24:00" or "24/7".
const OSM_DAYS = { mo: 1, tu: 2, we: 3, th: 4, fr: 5, sa: 6, su: 0 };

function parseClock(text) {
  const m = String(text).trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 24 || min > 59 || (h === 24 && min !== 0)) return null;
  return h * 60 + min;
}

function parseOsmDays(spec) {
  const days = new Set();
  for (const chunk of spec.split(",")) {
    const part = chunk.trim();
    if (!part) continue;
    const m = part.match(/^(Mo|Tu|We|Th|Fr|Sa|Su)(?:\s*[-–]\s*(Mo|Tu|We|Th|Fr|Sa|Su))?$/i);
    if (!m) return null;
    const from = OSM_DAYS[m[1].toLowerCase()];
    const to = m[2] ? OSM_DAYS[m[2].toLowerCase()] : from;
    let d = from;
    for (let i = 0; i < 7; i++) {
      days.add(d);
      if (d === to) break;
      d = (d + 1) % 7;
    }
  }
  return days.size ? [...days] : null;
}

// Returns null when a rule cannot be read, so the place is never called open by guess.
function parseOsmRule(part) {
  const text = part.trim();
  if (!text) return null;
  const m = text.match(/^((?:Mo|Tu|We|Th|Fr|Sa|Su)(?:\s*[-–]\s*(?:Mo|Tu|We|Th|Fr|Sa|Su))?(?:\s*,\s*(?:Mo|Tu|We|Th|Fr|Sa|Su)(?:\s*[-–]\s*(?:Mo|Tu|We|Th|Fr|Sa|Su))?)*)\b\s*(.*)$/i);
  let days;
  let rest;
  if (m) {
    days = parseOsmDays(m[1]);
    if (!days) return null;
    rest = m[2].trim();
  } else {
    if (!/^\d{1,2}:\d{2}\s*[-–]/.test(text)) return null;
    days = [0, 1, 2, 3, 4, 5, 6];
    rest = text;
  }
  // A day name left inside the time text (for example "Mo-Fr 09:00-17:00, Sa by appointment")
  // means the rule was not split; treat the whole rule as unknown.
  if (/\b(Mo|Tu|We|Th|Fr|Sa|Su)\b/.test(rest)) return null;
  if (/^(off|closed)\b/i.test(rest)) return { days, closed: true, ranges: [] };
  const ranges = [];
  const re = /(\d{1,2}:\d{2})\s*[-–]\s*(\d{1,2}:\d{2})/g;
  let r;
  while ((r = re.exec(rest))) {
    const start = parseClock(r[1]);
    const end = parseClock(r[2]);
    if (start === null || end === null || start === end) return null; // 00:00-00:00 says nothing
    ranges.push({ start, end });
  }
  if (!ranges.length) return null;
  return { days, closed: false, ranges };
}

// Splits "Mo-Sa 10:00-21:00, Su 10:00-19:00, Mo closed" into separate rules.
// A comma inside a day list ("Mo,We,Fr 09:00-17:00"), before a second time range
// ("08:00-14:30, 16:30-21:00"), or after "PH" is left alone.
function splitDayRules(part) {
  const text = part.trim();
  const day = "(?:Mo|Tu|We|Th|Fr|Sa|Su)";
  const dayRun = `${day}(?:\\s*[-–]\\s*${day})?`;
  const daySpec = `${dayRun}(?:\\s*,\\s*${dayRun})*`;
  const time = "\\d{1,2}:\\d{2}\\s*[-–]\\s*\\d{1,2}:\\d{2}";
  const endRe = new RegExp(`(?:${time}|\\b(?:off|closed))\\s*$`, "i");
  const startRe = new RegExp(`^${daySpec}\\s+(?:${time}|off|closed)\\b`, "i");
  const out = [];
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== ",") continue;
    const before = text.slice(from, i).trim();
    const after = text.slice(i + 1).trim();
    if (endRe.test(before) && startRe.test(after)) {
      out.push(before);
      from = i + 1;
    }
  }
  out.push(text.slice(from).trim());
  return out.filter(Boolean);
}

// Reads both OpenStreetMap style and the plain demo style ("Daily 10 AM–9 PM").
function allHourRules(hours) {
  const text = String(hours ?? "").trim();
  if (!text) return null;
  const rules = [];
  let complete = true;
  for (const whole of text.split(";").map((x) => x.trim()).filter(Boolean)) {
    if (/24\s*\/\s*7/.test(whole)) {
      rules.push({ days: [0, 1, 2, 3, 4, 5, 6], closed: false, ranges: [{ start: 0, end: 1440 }] });
      continue;
    }
    for (const wholePart of splitDayRules(whole)) {
      const part = wholePart.replace(/^PH\s*,\s*/i, "");
      const osm = parseOsmRule(part);
      if (osm) { rules.push(osm); continue; }
      const plain = parseHoursPart(part);
      if (plain) { rules.push(plain); continue; }
      complete = false; // at least one rule could not be read
    }
  }
  if (!rules.length) return null;
  rules.complete = complete;
  return rules;
}

function rangeHas(r, mins) {
  if (r.end > r.start) return mins >= r.start && mins < r.end;
  if (r.end === r.start) return false;
  return mins >= r.start || mins < r.end; // overnight range, for example 10:00-02:00
}

// Returns false when hours are missing or cannot be read. Never guesses "open".
function isOpenNow(hours, now = new Date()) {
  const rules = allHourRules(hours);
  if (!rules) return false;
  const local = new Date(now.toLocaleString("en-US", { timeZone: "America/Los_Angeles" }));
  const day = local.getDay();
  const prev = (day + 6) % 7;
  const mins = local.getHours() * 60 + local.getMinutes();
  let open = false;
  for (const rule of rules) {
    if (rule.closed) {
      if (rule.days.includes(day)) open = false;
      continue;
    }
    for (const r of rule.ranges) {
      if (rule.days.includes(day) && rangeHas(r, mins)) open = true;
      else if (r.end < r.start && rule.days.includes(prev) && r.end > 0 && mins < r.end) open = true; // overnight spill-over
    }
  }
  return open;
}

function isOpenLate(hours) {
  const rules = allHourRules(hours);
  if (!rules) return false;
  for (const rule of rules) {
    if (rule.closed) continue;
    for (const r of rule.ranges) {
      if (r.end === 1440 || r.end >= 1260 || r.end < r.start) return true;
    }
  }
  return false;
}

// "11 AM", "9:30 PM", "12 AM". Minutes from midnight.
function formatClock(mins) {
  const m = ((Math.round(mins) % 1440) + 1440) % 1440;
  const h24 = Math.floor(m / 60);
  const mm = m % 60;
  const mer = h24 >= 12 ? "PM" : "AM";
  let h = h24 % 12;
  if (h === 0) h = 12;
  return mm ? `${h}:${String(mm).padStart(2, "0")} ${mer}` : `${h} ${mer}`;
}

// Today's open and close times in Pacific time. Returns null when the hours text
// cannot be read (the app then does not claim open or closed).
function todaySchedule(hours, now = new Date()) {
  const rules = allHourRules(hours);
  if (!rules) return null;
  const local = new Date(now.toLocaleString("en-US", { timeZone: "America/Los_Angeles" }));
  const day = local.getDay();
  let closed = false;
  const ranges = [];
  for (const rule of rules) {
    if (!rule.days.includes(day)) continue;
    if (rule.closed) { closed = true; continue; }
    for (const r of rule.ranges) {
      if (!ranges.some((x) => x.start === r.start && x.end === r.end)) ranges.push(r);
    }
  }
  if (closed && !ranges.length) return { closed: true, allDay: false, ranges: [] };
  if (!ranges.length) {
    // Every rule was readable and none covers today: closed today.
    // If any rule was unreadable, do not claim closed.
    return rules.complete ? { closed: true, allDay: false, ranges: [] } : null;
  }
  ranges.sort((a, b) => a.start - b.start);
  return { closed: false, allDay: ranges.some((r) => r.start === 0 && r.end === 1440), ranges };
}

// Short text for cards: "Today: 11 AM–9 PM", "Closed today", "Open 24 hours", ...
function todayHoursText(listing) {
  if (!listing.hasHours) return t("hoursNotListed");
  const s = listing.todaySched;
  if (!s) return t("hoursSeeDetails");
  if (s.closed) return t("closedToday");
  if (s.allDay) return t("open24");
  const range = s.ranges.map((r) => `${formatClock(r.start)}–${formatClock(r.end)}`).join(", ");
  return `${t("todayLabel")}: ${range}`;
}

// Detail text for the sheet: "Opens 11 AM · Closes 9 PM".
function todayDetailText(listing) {
  const s = listing.todaySched;
  if (!listing.hasHours || !s) return "";
  if (s.closed) return t("closedToday");
  if (s.allDay) return t("open24");
  return s.ranges.map((r) => `${t("opensAt")} ${formatClock(r.start)} · ${t("closesAt")} ${formatClock(r.end)}`).join(" · ");
}

const pacificDateFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit",
});

function pacificDate(date = new Date()) {
  return pacificDateFmt.format(date);
}

function weekAgoPacificDate() {
  return pacificDate(new Date(Date.now() - 7 * 24 * 60 * 60 * 1000));
}

function formatDate(iso) {
  const d = new Date(`${iso}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(state.lang === "es" ? "es-MX" : "en-US", {
    month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
  }).format(d);
}

function milesBetween(a, b) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 3958.8; // Earth radius in miles
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

// ── Catalog model ───────────────────────────────────────────────────────────

function isTruckListing(listing) {
  if (listing.category === "Food trucks") return true;
  return (listing.tags || []).some((tag) => /food[- ]?truck|^truck$/i.test(String(tag)));
}

function buildModel(catalog) {
  const today = pacificDate();
  let areas = Array.isArray(catalog.areas) ? catalog.areas.filter((a) => a && a.id && Number.isFinite(a.lat) && Number.isFinite(a.lng)) : [];
  if (!areas.length) {
    const o = catalog.origin || {};
    areas = [{
      id: DEFAULT_AREA_ID, name: "National City", name_es: "National City",
      lat: Number.isFinite(o.lat) ? o.lat : 32.6781, lng: Number.isFinite(o.lng) ? o.lng : -117.0992,
    }];
  }
  const areaIds = new Set(areas.map((a) => a.id));

  const activeDeals = (catalog.deals || [])
    .filter((d) => d.active && d.starts <= today && d.ends >= today)
    .slice()
    .sort((a, b) => (a.starts < b.starts ? 1 : a.starts > b.starts ? -1 : a.id.localeCompare(b.id)));
  const dealsBy = new Map();
  for (const d of activeDeals) {
    if (!dealsBy.has(d.listing_id)) dealsBy.set(d.listing_id, []);
    dealsBy.get(d.listing_id).push(d);
  }

  const listings = (catalog.listings || []).map((l) => {
    const hasCoords = Number.isFinite(l.lat) && Number.isFinite(l.lng)
      && l.lat >= COUNTY_BOX.minLat && l.lat <= COUNTY_BOX.maxLat
      && l.lng >= COUNTY_BOX.minLng && l.lng <= COUNTY_BOX.maxLng;
    const hasHours = Boolean(String(l.hours ?? "").trim());
    let area = areaIds.has(l.area) ? l.area : areas[0].id;
    return {
      ...l,
      area,
      hasCoords,
      hasHours,
      todaySched: hasHours ? todaySchedule(l.hours) : null,
      dist: null,
      open: hasHours && isOpenNow(l.hours),
      openLate: hasHours && isOpenLate(l.hours),
      truck: isTruckListing(l),
      deals: dealsBy.get(l.id) || [],
    };
  });

  const experiences = Array.isArray(catalog.experiences)
    ? catalog.experiences.filter((e) => e && typeof e.listing_id === "string" && typeof e.text === "string" && e.text.trim())
    : [];
  const experiencesBy = new Map();
  for (const e of experiences) {
    if (!experiencesBy.has(e.listing_id)) experiencesBy.set(e.listing_id, []);
    experiencesBy.get(e.listing_id).push(e);
  }
  for (const list of experiencesBy.values()) {
    list.sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")) || String(b.id || "").localeCompare(String(a.id || "")));
  }

  return { ...catalog, areas, activeDeals, listings, experiences, experiencesBy, today };
}

function getArea(id) {
  return state.model?.areas.find((a) => a.id === id) || null;
}

function currentArea() {
  return getArea(state.areaId) || state.model?.areas[0] || null;
}

function areaName(area) {
  if (!area) return "";
  return state.lang === "es" ? (area.name_es || area.name) : area.name;
}

function areaCounts() {
  const counts = new Map();
  for (const a of state.model.areas) counts.set(a.id, 0);
  for (const l of state.model.listings) counts.set(l.area, (counts.get(l.area) || 0) + 1);
  return counts;
}

function bestAreaId() {
  const counts = areaCounts();
  let best = state.model.areas[0];
  let max = -1;
  for (const a of state.model.areas) {
    const n = counts.get(a.id) || 0;
    if (n > max) {
      max = n;
      best = a;
    }
  }
  return best.id;
}

// Recompute every distance from the selected area's center.
function setDistances(areaId) {
  const center = getArea(areaId) || state.model.areas[0];
  for (const l of state.model.listings) {
    l.dist = l.hasCoords ? milesBetween(center, l) : null;
  }
}

function areaListings() {
  return state.model.listings.filter((l) => l.area === state.areaId);
}

function byId(id) {
  return state.model?.listings.find((l) => l.id === id) || null;
}

function byDistance(a, b) {
  const da = a.dist ?? 1e9;
  const db = b.dist ?? 1e9;
  return da - db || a.name.localeCompare(b.name);
}

function priceStr(level) {
  const n = Number(level);
  if (!Number.isFinite(n) || n < 1) return ""; // unknown price: show nothing
  return "$".repeat(Math.min(3, Math.max(1, Math.round(n))));
}

function distStr(listing) {
  if (!listing.hasCoords || listing.dist == null) return t("noDistance");
  if (listing.dist < 0.05) return t("nearby");
  return `${listing.dist.toFixed(1)} ${t("mi")}`;
}

function catLabel(category) {
  return state.lang === "es" ? (CAT_ES[category] || category) : category;
}

function cravingLabel(id) {
  if (id === "food-trucks") return t("foodTrucks");
  const info = state.model?.cravings.find((c) => c.id === id);
  if (!info) return id;
  return (state.lang === "es" ? info.label_es : info.label_en) || info.label_en || id;
}

function vibeLabel(vibe) {
  const key = { casual: "vibeCasual", "date-night": "vibeDate", family: "vibeFamily", "quick-bite": "vibeQuick" }[vibe];
  return key ? t(key) : vibe;
}

function iconForListing(listing) {
  if (listing.truck) return "truck";
  for (const id of listing.craving_ids || []) {
    if (CRAVING_ICONS[id]) return CRAVING_ICONS[id];
  }
  return "plate";
}

function listingIconForCraving(id) {
  if (id === "food-trucks") return "truck";
  return CRAVING_ICONS[id] || "plate";
}

// Deals show price first, then what you get: "$8" then "lumpia plate".
function dealParts(deal) {
  let price = String(deal.price ?? "").trim();
  let item = state.lang === "es" && (deal.item_es || deal.title_es)
    ? (deal.item_es || deal.title_es)
    : (deal.item || deal.title || "");
  if (!price) {
    const m = String(deal.title || "").match(/\$\s?\d+(?:\.\d{1,2})?/);
    if (m) price = m[0].replace(/\s+/g, "");
  }
  item = String(item).replace(/\$\s?\d+(?:\.\d{1,2})?/g, "").replace(/\s+/g, " ").trim();
  return { price, item };
}

function dealDetailsOf(deal) {
  return state.lang === "es" && deal.details_es?.trim() ? deal.details_es : deal.details;
}

// Sample deals are labeled as samples. Real deals come from a business and are reviewed first.
function isSampleDeal(deal) {
  return deal?.source === "sample";
}

function dealLabel(deal) {
  return isSampleDeal(deal) ? t("sampleDeal") : t("localDeal");
}

function dealFineText(deal) {
  const ends = `${t("ends")} ${formatDate(deal.ends)}`;
  return isSampleDeal(deal) ? `${ends} · ${t("sampleNote")}` : ends;
}

function listingDealBadge(listing) {
  if (!listing.deals.length) return "";
  const label = listing.deals.some(isSampleDeal) ? t("sampleDeal") : t("localDeal");
  return `<span class="badge badge-deal">${esc(label)}</span>`;
}

function poolHasSampleDeals(list) {
  return list.some((l) => l.deals.some(isSampleDeal));
}

function hasActiveSampleDeals() {
  return Boolean(state.model && state.model.activeDeals.some(isSampleDeal));
}

function experiencesFor(listingId) {
  return state.model?.experiencesBy?.get(listingId) || [];
}

// One checked experience from a neighbor, shown on the place page.
function storyHtml(entry, listingId = "") {
  const author = String(entry.author || "").trim() || t("neighborName");
  const date = entry.date ? formatDate(entry.date) : "";
  const expId = String(entry.id || "");
  const reportBtn = listingId && expId
    ? ` · <button type="button" class="story-report" data-act="report-open" data-kind="experience" data-id="${esc(listingId)}" data-exp="${esc(expId)}">${esc(t("reportExperienceButton"))}</button>`
    : "";
  return `<article class="story">
    <p class="story-text">${esc(entry.text)}</p>
    <p class="story-meta">${esc(author)}${date ? ` · ${esc(date)}` : ""}${reportBtn}</p>
  </article>`;
}

function descOf(listing) {
  return state.lang === "es" && listing.description_es?.trim() ? listing.description_es : (listing.description || "");
}

// Show the cuisine when it is known. Otherwise show the simple category label.
function kindLabel(listing) {
  const cuisine = String(listing.cuisine ?? "").trim();
  return cuisine || catLabel(listing.category);
}

// Street address when it exists. Otherwise the neighborhood and city line.
function addressLine(listing) {
  const address = String(listing.address ?? "").trim();
  if (address) return address;
  return [listing.neighborhood, listing.city]
    .map((v) => String(v ?? "").trim())
    .filter(Boolean)
    .join(", ");
}

function metaOf(listing) {
  return [priceStr(listing.price_level), distStr(listing), kindLabel(listing)].filter(Boolean).join(" · ");
}

function listingHaystack(listing) {
  const dealText = listing.deals.flatMap((d) => [
    d.title, d.title_es || "", d.item || "", d.item_es || "", d.price || "",
    d.details || "", d.details_es || "",
  ]);
  return normalize([
    listing.name, listing.category, catLabel(listing.category), listing.cuisine || "",
    listing.neighborhood || "", listing.city || "", listing.address,
    listing.description, listing.description_es || "", ...(listing.tags || []),
    ...(listing.craving_ids || []), ...dealText, listing.hours || "",
  ].join(" "));
}

// Links to Google Maps and Apple Maps directions for one place. Both get the same
// destination: the exact pin when coordinates exist, otherwise the name, address,
// and city (never a nearby guess).
function directionsUrls(listing) {
  let destination;
  if (listing.hasCoords) {
    destination = `${listing.lat},${listing.lng}`;
  } else {
    const area = getArea(listing.area);
    const name = String(listing.name ?? "").trim();
    const address = String(listing.address ?? "").trim();
    const city = String(listing.city ?? "").trim() || String(area?.name ?? "").trim();
    const parts = [name, address].filter(Boolean);
    if (city && !address.toLowerCase().includes(city.toLowerCase())) parts.push(city);
    const text = parts.join(", ");
    destination = /\bCA\b|\bCalifornia\b/i.test(text) ? text : `${text}, CA`;
  }
  destination = encodeURIComponent(destination);
  return {
    google: `https://www.google.com/maps/dir/?api=1&destination=${destination}`,
    apple: `https://maps.apple.com/?daddr=${destination}&dirflg=d`,
  };
}

// ── Shared HTML pieces ──────────────────────────────────────────────────────

function creditHtml(listing) {
  if (!listing.photo_credit) return "";
  return `<span class="credit">${esc(t("photoCredit"))} · ${esc(listing.photo_credit)}</span>`;
}

function hasPhoto(listing) {
  return Boolean(String(listing.photo ?? "").trim());
}

function photoBlock(listing, cls = "") {
  if (!hasPhoto(listing)) {
    return `<span class="photo photo-empty ${cls}" aria-hidden="true"><span class="photo-ico">${icon(iconForListing(listing), 30)}</span></span>`;
  }
  return `<span class="photo ${cls}"><img src="${esc(listing.photo)}" alt="" loading="lazy" decoding="async" width="160" height="160">${creditHtml(listing)}</span>`;
}

// Big photo for featured cards, picks, and the detail sheet.
function photoMediaHtml(listing, cls = "") {
  if (!hasPhoto(listing)) {
    return `<div class="${cls} photo-empty" aria-hidden="true"><span class="photo-ico">${icon(iconForListing(listing), 46)}</span></div>`;
  }
  return `<div class="${cls}"><img src="${esc(listing.photo)}" alt="" loading="lazy" decoding="async" width="700" height="394">${creditHtml(listing)}</div>`;
}

function openBadge(listing, showClosed = false) {
  if (listing.open) return `<span class="badge badge-open">${esc(t("openNowBadge"))}</span>`;
  if (!showClosed) return "";
  if (!listing.hasHours) return `<span class="badge badge-closed">${esc(t("hoursNotListed"))}</span>`;
  // Hours text we cannot read never means "closed".
  if (!listing.todaySched) return `<span class="badge badge-plain">${esc(t("hoursSeeDetails"))}</span>`;
  return `<span class="badge badge-closed">${esc(t("closedNow"))}</span>`;
}

function dealLineHtml(deal) {
  const { price, item } = dealParts(deal);
  return `<span class="deal-line"><em>${esc(dealLabel(deal))}</em><span class="deal-main">${price ? `<strong class="deal-price">${esc(price)}</strong>` : ""}<span class="deal-item">${esc(item)}</span></span></span>`;
}

function dealLines(listing, deals) {
  return deals.map((d) => dealLineHtml(d)).join("");
}

function dealCardHtml(deal) {
  const details = dealDetailsOf(deal);
  return `<div class="deal-card">
    ${dealLineHtml(deal)}
    ${details ? `<p class="deal-detail">${esc(details)}</p>` : ""}
    <p class="deal-fine">${esc(dealFineText(deal))}</p>
  </div>`;
}

function placeCard(listing, opts = {}) {
  const deals = opts.onlyDeal ? [opts.onlyDeal] : listing.deals;
  return `<button type="button" class="place-card" data-open="${esc(listing.id)}">
    ${photoBlock(listing)}
    <span class="place-body">
      <span class="place-head"><strong class="place-name">${esc(listing.name)}</strong>${openBadge(listing)}</span>
      <span class="meta">${esc(metaOf(listing))}</span>
      <span class="hours-line${listing.open ? " is-open" : ""}">${esc(todayHoursText(listing))}</span>
      ${dealLines(listing, deals)}
    </span>
  </button>`;
}

// Open and close times for today, shown under the place name on big cards.
function hoursLineHtml(listing, tag = "span") {
  return `<${tag} class="hours-line${listing.open ? " is-open" : ""}">${esc(todayHoursText(listing))}</${tag}>`;
}

function sectionHead(title, sub = "") {
  return `<div class="section-head"><h2>${esc(title)}</h2>${sub ? `<span>${esc(sub)}</span>` : ""}</div>`;
}

function pageHead(title, lede, eyebrow = "") {
  const top = eyebrow || (currentArea() ? `${areaName(currentArea())} · ${t("countyName")}` : t("countyName"));
  return `<section class="page-head">${top ? `<p class="eyebrow">${esc(top)}</p>` : ""}<h1>${esc(title)}</h1>${lede ? `<p class="lede">${esc(lede)}</p>` : ""}</section>`;
}

function joinOwnerLinkHtml() {
  return `<p class="owner-links"><a class="btn btn-soft btn-wide" href="/join" data-link>${esc(t("ownerLink"))}</a><a class="btn btn-soft btn-wide" href="/share" data-link>${esc(t("ownerShareLink"))}</a></p>`;
}

function ownerLinkHtml() {
  return `<p class="owner-links"><a class="btn btn-soft btn-wide" href="/deal" data-link>${esc(t("ownerDealLink"))}</a><a class="btn btn-soft btn-wide" href="/join" data-link>${esc(t("ownerLink"))}</a><a class="btn btn-soft btn-wide" href="/share" data-link>${esc(t("ownerShareLink"))}</a></p>`;
}

function dealCtaHtml() {
  return `<div class="panel deal-cta">
    <div>
      <strong>${esc(t("dealCtaTitle"))}</strong>
      <p class="muted small">${esc(t("dealCtaText"))}</p>
    </div>
    <a class="btn btn-primary" href="/deal" data-link>${esc(t("dealCtaButton"))}</a>
  </div>`;
}

function chipInner(iconName, label) {
  return `${iconName ? `<span class="chip-ico">${icon(iconName, 18)}</span>` : ""}<span>${esc(label)}</span>`;
}

// Shown when the selected area has no places in data/places.json yet.
function emptyAreaHtml() {
  const area = currentArea();
  const best = getArea(bestAreaId()) || area;
  const bestName = areaName(best);
  const counts = areaCounts();
  const showButton = best && best.id !== state.areaId && (counts.get(best.id) || 0) > 0;
  return `<div class="panel empty-panel empty-area">
    <h2>${esc(t("emptyAreaTitle", { area: areaName(area) }))}</h2>
    <p>${esc(t("emptyAreaNote", { area: bestName }))}</p>
    ${showButton ? `<button type="button" class="btn btn-primary" data-act="switch-area" data-value="${esc(best.id)}">${esc(t("seeArea", { area: bestName }))}</button>` : ""}
  </div>`;
}

function pickerAreas() {
  const counts = areaCounts();
  return state.model.areas.slice().sort((a, b) => {
    if (a.id === DEFAULT_AREA_ID) return -1;
    if (b.id === DEFAULT_AREA_ID) return 1;
    return (counts.get(b.id) || 0) - (counts.get(a.id) || 0) || areaName(a).localeCompare(areaName(b));
  });
}

function areaPickerHtml() {
  const counts = areaCounts();
  const options = pickerAreas().map((a) => {
    const n = counts.get(a.id) || 0;
    return `<option value="${esc(a.id)}" ${a.id === state.areaId ? "selected" : ""}>${esc(areaName(a))} (${n})</option>`;
  }).join("");
  return `<div class="area-row">
    <label class="area-label" for="area-select">${esc(t("areaLabel"))}</label>
    <span class="area-select-wrap">
      <span class="area-pin" aria-hidden="true">${icon("pin", 18)}</span>
      <select id="area-select" aria-label="${esc(t("areaPickerLabel"))}">${options}</select>
    </span>
  </div>`;
}

// ── Explore view ────────────────────────────────────────────────────────────

function cravingChipHtml(id, pressed) {
  return `<button type="button" class="chip chip-craving" data-filter="craving" data-value="${esc(id)}" aria-pressed="${pressed}">${chipInner(listingIconForCraving(id), cravingLabel(id))}</button>`;
}

function filtersHtml() {
  const f = state.filters;
  const cravingChips = CRAVING_IDS.map((id) => cravingChipHtml(id, f.craving === id)).join("")
    + cravingChipHtml("food-trucks", f.craving === "food-trucks");
  const priceChips = `<button type="button" class="chip" data-filter="price" data-value="any" aria-pressed="${f.price === null}">${esc(t("anyBudget"))}</button>`
    + PRICES.map((p) => `<button type="button" class="chip" data-filter="price" data-value="${p}" aria-pressed="${f.price === p}">${priceStr(p)}</button>`).join("");
  const vibeChips = `<button type="button" class="chip" data-filter="vibe" data-value="any" aria-pressed="${f.vibe === null}">${esc(t("anyVibe"))}</button>`
    + VIBES.map((v) => `<button type="button" class="chip" data-filter="vibe" data-value="${v}" aria-pressed="${f.vibe === v}">${esc(vibeLabel(v))}</button>`).join("");
  return `<div class="filters">
    <div class="chip-row" role="toolbar" aria-label="${esc(t("filtersLabel"))}">${cravingChips}</div>
    <div class="filter-line"><span class="filter-label">${esc(t("budgetLabel"))}</span><div class="chip-row">${priceChips}</div></div>
    <div class="filter-line"><span class="filter-label">${esc(t("vibeLabel"))}</span><div class="chip-row">${vibeChips}</div></div>
    <div class="chip-row toggle-row">
      <button type="button" class="chip chip-toggle" data-filter="openNow" aria-pressed="${f.openNow}">${esc(t("openNow"))}</button>
      <button type="button" class="chip chip-toggle" data-filter="openLate" aria-pressed="${f.openLate}">${esc(t("openLate"))}</button>
    </div>
    <label class="sr-only" for="search-input">${esc(t("searchLabel"))}</label>
    <input id="search-input" class="search" type="search" autocomplete="off" enterkeyhint="search" placeholder="${esc(t("searchPlaceholder"))}" value="${esc(f.query)}">
  </div>`;
}

function heroHtml() {
  const area = currentArea();
  return `<section class="hero">
    <img class="hero-img" src="${esc(config.images.header)}" alt="" fetchpriority="high" decoding="async" width="1400" height="600">
    <div class="hero-copy">
      <p class="eyebrow">${esc(area ? `${areaName(area)} · ${t("countyName")}` : t("countyName"))}</p>
      <h1>${esc(t("discoverTitle"))}</h1>
      <p class="lede">${esc(t(poolHasSampleDeals(areaListings()) ? "discoverLede" : "discoverLedeReal", { area: areaName(area) }))}</p>
    </div>
  </section>`;
}

function askPanelHtml() {
  return `<div class="ask-panel">
    <form class="ask-form" data-form="ask" novalidate>
      <label class="sr-only" for="ask-input">${esc(t("modeAsk"))}</label>
      <input id="ask-input" class="search" type="search" autocomplete="off" enterkeyhint="search" placeholder="${esc(t("askPlaceholder"))}" value="${esc(state.ask.query)}">
      <button type="submit" class="btn btn-primary">${esc(t("askSubmit"))}</button>
    </form>
    <p class="ask-note">${esc(t("askNote"))}</p>
  </div>`;
}

function exploreHtml() {
  if (!areaListings().length) {
    return `${heroHtml()}${emptyAreaHtml()}${ownerLinkHtml()}`;
  }
  const quick = state.mode === "quick";
  return `${heroHtml()}
  <div class="mode-toggle" role="tablist" aria-label="${esc(t("discoverTitle"))}">
    <button type="button" role="tab" data-mode="quick" aria-selected="${quick}">${esc(t("modeQuick"))}</button>
    <button type="button" role="tab" data-mode="ask" aria-selected="${!quick}">${esc(t("modeAsk"))}</button>
  </div>
  ${quick ? filtersHtml() : askPanelHtml()}
  <div id="explore-results" class="results-region">${exploreResultsHtml()}</div>
  ${ownerLinkHtml()}`;
}

function filtersActive() {
  const f = state.filters;
  return Boolean(f.craving || f.price || f.vibe || f.openNow || f.openLate || f.query.trim());
}

function filteredListings(pool) {
  const f = state.filters;
  const terms = normalize(f.query).split(" ").filter(Boolean);
  return pool.filter((l) => {
    if (f.craving) {
      if (f.craving === "food-trucks") {
        if (!l.truck) return false;
      } else if (!l.craving_ids.includes(f.craving)) {
        return false;
      }
    }
    if (f.price && l.price_level !== f.price) return false;
    if (f.vibe && !l.vibe_tags.includes(f.vibe)) return false;
    if (f.openNow && !l.open) return false;
    if (f.openLate && !l.openLate) return false;
    if (terms.length) {
      const hay = listingHaystack(l);
      if (!terms.every((word) => hay.includes(word))) return false;
    }
    return true;
  }).sort(byDistance);
}

function groupHtml(list) {
  const hasSample = poolHasSampleDeals(list);
  const groups = [
    { key: hasSample ? "groupOpenDeal" : "groupOpenDealReal", items: list.filter((l) => l.open && l.deals.length > 0) },
    { key: "groupOpen", items: list.filter((l) => l.open && l.deals.length === 0) },
    { key: hasSample ? "groupDeal" : "groupDealReal", items: list.filter((l) => !l.open && l.deals.length > 0) },
    { key: "groupMore", items: list.filter((l) => !l.open && l.deals.length === 0) },
  ];
  return groups.filter((g) => g.items.length).map((g) => {
    const items = g.items.slice().sort(byDistance);
    return `<section class="result-group">
      <h3>${esc(t(g.key))}<span class="count">${items.length}</span></h3>
      <div class="card-list">${items.map((l) => placeCard(l)).join("")}</div>
    </section>`;
  }).join("");
}

function showMoreHtml(remaining) {
  if (remaining <= 0) return "";
  return `<div class="show-more-wrap"><button type="button" class="btn btn-soft btn-wide" data-act="show-more">${esc(t("showMoreLeft", { n: remaining }))}</button></div>`;
}

function filteredHtml() {
  const list = filteredListings(areaListings());
  if (!list.length) {
    return `<div class="panel empty-panel">
      <p>${esc(t("noMatches"))}</p>
      <button type="button" class="btn" data-act="clear-filters">${esc(t("clearFilters"))}</button>
    </div>`;
  }
  const shown = list.slice(0, state.limit);
  const remaining = list.length - shown.length;
  return `<div class="results-head">
      <h2>${esc(t("results"))}</h2>
      <span class="muted small">${esc(remaining > 0 ? t("showingCount", { shown: shown.length, total: list.length }) : t("resultsCount", { n: list.length }))}</span>
      <button type="button" class="link-btn" data-act="clear-filters">${esc(t("clearFilters"))}</button>
    </div>${groupHtml(shown)}${showMoreHtml(remaining)}`;
}

function trendingScore(l) {
  return (l.deals.length ? 3 : 0) + (l.open ? 2 : 0) + (l.dist != null ? Math.max(0, 2 - l.dist) : 0);
}

function pickNewDealPlaces(deals, used, limit = 6) {
  const picks = [];
  const seen = new Set();
  for (const d of deals) {
    if (picks.length >= limit) break;
    if (used.has(d.listing_id) || seen.has(d.listing_id)) continue;
    const listing = byId(d.listing_id);
    if (!listing || listing.area !== state.areaId || listing.truck) continue;
    seen.add(listing.id);
    picks.push({ listing, deal: d });
  }
  return picks;
}

function featuredCardHtml(listing, deal) {
  const { price, item } = dealParts(deal);
  return `<article class="featured-card">
    ${photoMediaHtml(listing, "featured-photo")}
    <div class="featured-body">
      <div class="row wrap">
        <span class="badge badge-deal">${esc(dealLabel(deal))}</span>
        ${openBadge(listing, true)}
      </div>
      <h3 class="featured-name">${esc(listing.name)}</h3>
      <p class="meta">${esc(metaOf(listing))}</p>
      ${hoursLineHtml(listing, "p")}
      <p class="featured-deal">${price ? `<strong class="deal-price deal-price-xl">${esc(price)}</strong>` : ""}<span class="deal-item deal-item-xl">${esc(item)}</span></p>
      <p class="deal-detail">${esc(dealDetailsOf(deal))}</p>
      <div class="row wrap">
        <button type="button" class="btn btn-primary" data-open="${esc(listing.id)}">${esc(t("seeDetails"))}</button>
        <span class="muted small">${esc(dealFineText(deal))}</span>
      </div>
    </div>
  </article>`;
}

// The default Explore view for the selected area.
// Every place in that area appears in exactly one section.
function curatedHtml() {
  const m = state.model;
  const pool = areaListings();
  const poolIds = new Set(pool.map((l) => l.id));
  const used = new Set();
  const out = [];

  // 1. Featured deal (real deal first; sample deal if this area only has samples)
  const featuredDeal = m.activeDeals.find((d) => d.id === FEATURED_DEAL_ID && poolIds.has(d.listing_id))
    || m.activeDeals.find((d) => poolIds.has(d.listing_id) && !isSampleDeal(d) && !byId(d.listing_id)?.truck)
    || m.activeDeals.find((d) => poolIds.has(d.listing_id) && !byId(d.listing_id)?.truck);
  const featuredListing = featuredDeal ? byId(featuredDeal.listing_id) : null;
  if (featuredListing && featuredDeal) {
    used.add(featuredListing.id);
    out.push(`<section class="section">${sectionHead(t(isSampleDeal(featuredDeal) ? "featuredDeal" : "featuredDealReal"))}${featuredCardHtml(featuredListing, featuredDeal)}</section>`);
  }

  // 2. Trending near you (up to 6 places in this area, no food trucks)
  const trending = pool
    .filter((l) => !used.has(l.id) && !l.truck)
    .slice()
    .sort((a, b) => trendingScore(b) - trendingScore(a) || byDistance(a, b))
    .slice(0, 6);
  trending.forEach((l) => used.add(l.id));
  if (trending.length) {
    out.push(`<section class="section">${sectionHead(t("trending"), t("spotCount", { n: trending.length }))}<div class="card-list">${trending.map((l) => placeCard(l)).join("")}</div></section>`);
  }

  // 3. New deals today (one card per place in this area)
  const areaDeals = m.activeDeals.filter((d) => poolIds.has(d.listing_id));
  const areaHasSample = areaDeals.some(isSampleDeal);
  const dealKeys = areaHasSample
    ? { title: "newDealsToday", note: "newDealsNote", newest: "newestDealsNote", none: "noNewDeals" }
    : { title: "newDealsTodayReal", note: "newDealsNoteReal", newest: "newestDealsNoteReal", none: "noNewDealsReal" };
  const freshDeals = areaDeals.filter((d) => d.starts >= weekAgoPacificDate() && d.starts <= m.today);
  let newPicks = pickNewDealPlaces(freshDeals, used);
  let newNote = t(dealKeys.note);
  if (!newPicks.length) {
    newNote = t(dealKeys.newest);
    newPicks = pickNewDealPlaces(areaDeals, used);
  }
  if (newPicks.length) {
    newPicks.forEach((p) => used.add(p.listing.id));
    out.push(`<section class="section">${sectionHead(t(dealKeys.title), newNote)}<div class="rail">${newPicks.map((p) => placeCard(p.listing, { onlyDeal: p.deal })).join("")}</div></section>`);
  } else {
    out.push(`<section class="section">${sectionHead(t(dealKeys.title))}<p class="muted">${esc(t(dealKeys.none))}</p></section>`);
  }

  // 4. Open now (open places without a sample deal, up to 6)
  const openNow = pool
    .filter((l) => l.open && !used.has(l.id) && !l.truck)
    .slice()
    .sort(byDistance)
    .slice(0, 6);
  openNow.forEach((l) => used.add(l.id));
  if (openNow.length) {
    out.push(`<section class="section">${sectionHead(t("openNow"), t("spotCount", { n: openNow.length }))}<div class="card-list">${openNow.map((l) => placeCard(l)).join("")}</div></section>`);
  }

  // 5. Food trucks nearby
  const trucks = pool.filter((l) => l.truck && !used.has(l.id)).slice().sort(byDistance);
  trucks.forEach((l) => used.add(l.id));
  if (trucks.length) {
    out.push(`<section class="section">${sectionHead(t("trucksNearby"), t("spotCount", { n: trucks.length }))}<div class="card-list">${trucks.map((l) => placeCard(l)).join("")}</div></section>`);
  }

  // 6. Nearby spots (everything in this area not shown yet), nearest first, in pages
  const rest = pool.filter((l) => !used.has(l.id)).slice().sort(byDistance);
  if (rest.length) {
    const shown = rest.slice(0, state.limit);
    out.push(`<section class="section">${sectionHead(t("nearbySpots"), t("allPlacesNote", { n: pool.length }))}${groupHtml(shown)}${showMoreHtml(rest.length - shown.length)}</section>`);
  }

  return out.join("");
}

// ── Ask Bite (simple keyword helper, no AI) ─────────────────────────────────

function runAskQuery(raw) {
  const q = normalize(raw);
  if (!q) return null;
  const pool = areaListings();
  const found = {};
  let matched = false;
  let surprise = false;

  for (const entry of state.model.phrases.entries) {
    const words = [...(entry.en || []), ...(entry.es || []), ...(entry.spanglish || [])]
      .map(normalize).filter(Boolean);
    const hit = words.some((w) => new RegExp(`(^| )${escapeRegExp(w)}($| )`).test(q));
    if (!hit) continue;
    if (entry.filter.surprise) {
      surprise = true;
      continue;
    }
    matched = true;
    for (const [k, v] of Object.entries(entry.filter)) found[k] = v;
  }

  if (surprise && !matched) return { surprise: true, q: raw.trim(), list: [], matched: false, relaxed: false, found };

  if (!matched) {
    const list = pool.filter((l) => listingHaystack(l).includes(q)).sort(byDistance).slice(0, 8);
    return { matched: false, q: raw.trim(), list, relaxed: false, found };
  }

  const base = pool.filter((l) => {
    if (found.cravingId) {
      if (found.cravingId === "food-trucks") {
        if (!l.truck) return false;
      } else if (!l.craving_ids.includes(found.cravingId)) {
        return false;
      }
    }
    if (found.foodTruck && !l.truck) return false;
    return true;
  });
  const sorter = (a, b) => (Number(b.open) - Number(a.open))
    || (Number(b.deals.length > 0) - Number(a.deals.length > 0))
    || byDistance(a, b);
  const strict = base.filter((l) => (
    (!found.priceLevel || l.price_level === found.priceLevel)
    && (!found.vibe || l.vibe_tags.includes(found.vibe))
    && (!found.openNow || l.open)
    && (!found.openLate || l.openLate)
  ));
  if (strict.length) {
    return { matched: true, q: raw.trim(), list: strict.sort(sorter).slice(0, 8), relaxed: false, found };
  }
  const loose = base.slice().sort(sorter).slice(0, 8);
  return { matched: true, q: raw.trim(), list: loose, relaxed: loose.length > 0, found };
}

function askSuggestRow() {
  const suggestions = t("askSuggestions");
  const list = Array.isArray(suggestions) ? suggestions : [];
  return `<div class="ask-suggest"><span class="muted small">${esc(t("askTry"))}</span><div class="chip-row wrap">${list.map((s) => `<button type="button" class="chip" data-act="ask-try" data-q="${esc(s)}">${esc(s)}</button>`).join("")}</div></div>`;
}

function askResultsHtml() {
  const res = state.ask.result;
  if (!res) return askSuggestRow();
  if (res.surprise) return "";
  const q = res.q;
  if (res.matched && res.list.length) {
    return `<div class="results-head"><h2>${esc(t("askFound", { n: res.list.length, q }))}</h2></div>
      ${res.relaxed ? `<p class="note">${esc(t("askRelaxed"))}</p>` : ""}
      <div class="card-list">${res.list.map((l) => placeCard(l)).join("")}</div>
      ${askSuggestRow()}`;
  }
  if (!res.matched && res.list.length) {
    return `<div class="results-head"><h2>${esc(t("askTextFound", { q }))}</h2></div>
      <div class="card-list">${res.list.map((l) => placeCard(l)).join("")}</div>
      ${askSuggestRow()}`;
  }
  return `<div class="panel empty-panel"><p>${esc(t("askNoMatch", { q }))}</p></div>${askSuggestRow()}`;
}

function exploreResultsHtml() {
  if (state.mode === "ask") return askResultsHtml();
  if (filtersActive()) return filteredHtml();
  return curatedHtml();
}

function updateExploreResults() {
  const box = document.getElementById("explore-results");
  if (box) box.innerHTML = exploreResultsHtml();
}

// Called by Ask Bite suggestions or the mode toggle when the area may be empty.
function refreshExploreAfterAreaChange() {
  renderRoute({ keepScroll: true });
}

function syncFilterButtons() {
  const f = state.filters;
  document.querySelectorAll("[data-filter]").forEach((btn) => {
    const kind = btn.dataset.filter;
    const value = btn.dataset.value ?? "";
    let pressed = false;
    if (kind === "craving") pressed = f.craving === value;
    else if (kind === "price") pressed = value === "any" ? f.price === null : f.price === Number(value);
    else if (kind === "vibe") pressed = value === "any" ? f.vibe === null : f.vibe === value;
    else if (kind === "openNow") pressed = f.openNow;
    else if (kind === "openLate") pressed = f.openLate;
    btn.setAttribute("aria-pressed", String(pressed));
  });
}

// ── Surprise Me view ────────────────────────────────────────────────────────

function surChip(kind, value, label, iconName) {
  const current = state.surprise[kind];
  const pressed = kind === "budget"
    ? current === (value === "" ? null : Number(value))
    : current === (value === "" ? null : value);
  return `<button type="button" class="chip${iconName ? " chip-craving" : ""}" data-surprise="${kind}" data-value="${esc(value)}" aria-pressed="${pressed}">${chipInner(iconName, label)}</button>`;
}

function surprisePool() {
  const s = state.surprise;
  const pool = areaListings();
  const matchBase = (l) => {
    if (!s.craving) return true;
    return s.craving === "food-trucks" ? l.truck : l.craving_ids.includes(s.craving);
  };
  let result = pool.filter((l) => matchBase(l)
    && (!s.budget || l.price_level === s.budget)
    && (!s.vibe || l.vibe_tags.includes(s.vibe)));
  let relaxed = false;
  if (!result.length) {
    relaxed = true;
    result = pool.filter(matchBase);
  }
  if (!result.length) {
    relaxed = true;
    result = pool.slice();
  }
  return { pool: result, relaxed };
}

function surprisePickHtml(listing, relaxed) {
  const s = state.surprise;
  const why = [];
  if (s.craving) why.push(t("whyCraving"));
  if (s.vibe && listing.vibe_tags.includes(s.vibe)) why.push(t("whyVibe"));
  if (s.budget && listing.price_level === s.budget) why.push(t("whyBudget"));
  if (listing.open) why.push(t("whyOpen"));
  if (listing.deals.length) why.push(t(listing.deals.some(isSampleDeal) ? "whyDeal" : "whyDealReal"));
  if (listing.dist != null && listing.dist <= 1) why.push(t("whyNearby"));
  if (!why.length) why.push(t("whyNearby"));

  const deals = listing.deals.map(dealCardHtml).join("");

  return `<article class="pick-card">
    ${photoMediaHtml(listing, "featured-photo")}
    <div class="featured-body">
      <div class="row wrap">
        <span class="badge badge-accent">${esc(t("surprisePickTitle"))}</span>
        ${openBadge(listing, true)}
      </div>
      <h2 class="pick-name">${esc(listing.name)}</h2>
      <p class="meta">${esc(metaOf(listing))}</p>
      ${hoursLineHtml(listing, "p")}
      ${descOf(listing) ? `<p>${esc(descOf(listing))}</p>` : ""}
      ${deals}
      ${relaxed ? `<p class="note">${esc(t("surpriseRelaxed"))}</p>` : ""}
      <div class="why">
        <span class="why-label">${esc(t("surpriseWhy"))}</span>
        <div class="why-chips">${why.map((w) => `<span class="why-chip">${esc(w)}</span>`).join("")}</div>
      </div>
      <div class="row wrap">
        <button type="button" class="btn btn-primary" data-open="${esc(listing.id)}">${esc(t("seeDetails"))}</button>
        <button type="button" class="btn" data-act="directions" data-id="${esc(listing.id)}" aria-haspopup="dialog">${esc(t("directions"))}</button>
      </div>
    </div>
  </article>`;
}

function surpriseHtml() {
  if (!areaListings().length) {
    return `${pageHead(t("surpriseTitle"), t("surpriseLede"))}${emptyAreaHtml()}`;
  }
  const s = state.surprise;
  const foodChips = surChip("craving", "", t("surpriseAny"), null)
    + CRAVING_IDS.map((id) => surChip("craving", id, cravingLabel(id), listingIconForCraving(id))).join("")
    + surChip("craving", "food-trucks", t("foodTrucks"), "truck");
  const budgetChips = surChip("budget", "", t("surpriseAny"), null)
    + PRICES.map((p) => surChip("budget", String(p), priceStr(p), null)).join("");
  const vibeChips = surChip("vibe", "", t("surpriseAny"), null)
    + VIBES.map((v) => surChip("vibe", v, vibeLabel(v), null)).join("");

  let pickArea = "";
  if (s.spinning) {
    pickArea = `<div class="shuffle" role="status" aria-live="polite">
      <div class="shuffle-card"></div><div class="shuffle-card"></div><div class="shuffle-card"></div>
      <p class="muted">${esc(t("surpriseShuffling"))}</p>
    </div>`;
  } else if (s.pickId) {
    const listing = byId(s.pickId);
    if (listing && listing.area === state.areaId) pickArea = surprisePickHtml(listing, s.relaxed);
  }

  const buttonLabel = s.pickId ? t("surpriseSpin") : t("surpriseGo");
  return `${pageHead(t("surpriseTitle"), t("surpriseLede"))}
  <div class="panel surprise-panel">
    <div class="filter-block">
      <span class="filter-label">${esc(t("surpriseFoodTitle"))}</span>
      <div class="chip-row wrap" role="toolbar" aria-label="${esc(t("surpriseFoodTitle"))}">${foodChips}</div>
    </div>
    <div class="filter-block">
      <span class="filter-label">${esc(t("surpriseBudgetTitle"))}</span>
      <div class="chip-row wrap" role="toolbar" aria-label="${esc(t("surpriseBudgetTitle"))}">${budgetChips}</div>
    </div>
    <div class="filter-block">
      <span class="filter-label">${esc(t("surpriseVibeTitle"))}</span>
      <div class="chip-row wrap" role="toolbar" aria-label="${esc(t("surpriseVibeTitle"))}">${vibeChips}</div>
    </div>
    <button type="button" class="btn btn-primary btn-wide" data-act="surprise-spin" ${s.spinning ? "disabled" : ""}>${esc(buttonLabel)}</button>
  </div>
  <div id="surprise-pick" class="results-region" aria-live="polite">${pickArea}</div>`;
}

function runSurprise() {
  const s = state.surprise;
  if (s.spinning) return;
  if (!areaListings().length) return;
  const { pool, relaxed } = surprisePool();
  let candidates = pool;
  if (s.pickId && pool.length > 1) candidates = pool.filter((l) => l.id !== s.pickId);
  if (!candidates.length) return;
  const pick = candidates[Math.floor(Math.random() * candidates.length)];
  const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

  if (reduceMotion) {
    s.pickId = pick.id;
    s.relaxed = relaxed;
    renderRoute({ keepScroll: true });
    return;
  }
  s.spinning = true;
  s.pickId = null;
  if (spinTimer) clearTimeout(spinTimer);
  renderRoute({ keepScroll: true });
  spinTimer = setTimeout(() => {
    spinTimer = null;
    s.spinning = false;
    if (state.route !== "/surprise") return;
    s.pickId = pick.id;
    s.relaxed = relaxed;
    renderRoute({ keepScroll: true });
  }, 700);
}

// ── Deals view ──────────────────────────────────────────────────────────────

function dealPlaceCard(listing) {
  const deals = listing.deals.map((d) => {
    const details = dealDetailsOf(d);
    return `<span class="deal-block">
      ${dealLineHtml(d)}
      ${details ? `<span class="deal-detail">${esc(details)}</span>` : ""}
      <span class="deal-fine">${esc(dealFineText(d))}</span>
    </span>`;
  }).join("");
  return `<button type="button" class="place-card place-card-col" data-open="${esc(listing.id)}">
    ${photoBlock(listing, "photo-wide")}
    <span class="place-body">
      <span class="place-head"><strong class="place-name">${esc(listing.name)}</strong>${openBadge(listing)}</span>
      <span class="meta">${esc(metaOf(listing))}</span>
      <span class="hours-line${listing.open ? " is-open" : ""}">${esc(todayHoursText(listing))}</span>
      ${deals}
    </span>
  </button>`;
}

function dealsHtml() {
  const area = currentArea();
  const withDeals = areaListings().filter((l) => l.deals.length > 0).slice().sort(byDistance);
  const hasSample = poolHasSampleDeals(withDeals);
  const countKey = withDeals.length === 1 ? (hasSample ? "dealsCountOne" : "dealsCountOneReal") : (hasSample ? "dealsCount" : "dealsCountReal");
  const body = withDeals.length
    ? `<p class="results-meta muted small">${esc(t(countKey, { n: withDeals.length }))}</p>
       <div class="card-list">${withDeals.map(dealPlaceCard).join("")}</div>`
    : `<div class="panel empty-panel"><p>${esc(t(hasSample ? "dealsEmptyArea" : "dealsEmptyAreaReal", { area: areaName(area) }))}</p></div>`;
  return `${pageHead(t("dealsTitle"), t(hasSample ? "dealsLede" : "dealsLedeReal"))}${dealCtaHtml()}${body}${joinOwnerLinkHtml()}`;
}

// ── Map view ────────────────────────────────────────────────────────────────

function mapHtml() {
  const pool = areaListings();
  const empty = pool.length === 0;
  const pinCount = pool.filter((l) => l.hasCoords).length;
  const pinNote = pinCount > MAP_MAX_PINS ? t("mapPinsNote", { shown: MAP_MAX_PINS, total: pinCount }) : "";
  const hasSample = poolHasSampleDeals(pool);
  return `${pageHead(t("mapTitle"), t(hasSample ? "mapLede" : "mapLedeReal"))}
  ${empty ? `<p class="note">${esc(t("emptyAreaTitle", { area: areaName(currentArea()) }))}</p>` : ""}
  ${pinNote ? `<p class="note">${esc(pinNote)}</p>` : ""}
  <div class="map-legend">
    <span><span class="key-dot key-open"></span>${esc(t("mapLegendOpen"))}</span>
    <span><span class="key-dot key-closed"></span>${esc(t("mapLegendClosed"))}</span>
    <span><span class="key-dot key-deal"></span>${esc(t(hasSample ? "mapLegendDeal" : "mapLegendDealReal"))}</span>
  </div>
  <div id="map" class="map" role="application" aria-label="${esc(t("mapLabel", { area: areaName(currentArea()) }))}"></div>
  <p id="map-fallback" class="note" hidden>${esc(t("mapLoadError"))}</p>
  ${hasSample ? `<p class="muted small map-note">${esc(t("sampleNote"))}</p>` : ""}`;
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing && existing.dataset.loaded === "1") return resolve();
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.onload = () => { script.dataset.loaded = "1"; resolve(); };
    script.onerror = () => { script.remove(); reject(new Error("load")); };
    document.head.appendChild(script);
  });
}

async function initMap() {
  const el = document.getElementById("map");
  if (!el || map) return;
  if (window.L) {
    setupMap(el);
    return;
  }
  if (mapLoading) return;
  mapLoading = true;
  try {
    await loadScript("/vendor/leaflet/leaflet.js");
    if (state.route === "/map" && state.catalog) {
      const fresh = document.getElementById("map");
      if (fresh && !map) setupMap(fresh);
    }
  } catch {
    const fallback = document.getElementById("map-fallback");
    if (fallback) fallback.hidden = false;
  } finally {
    mapLoading = false;
  }
}

function setupMap(el) {
  const L = window.L;
  if (!L) return;
  const area = currentArea();
  map = L.map(el, { scrollWheelZoom: false });
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
  }).addTo(map);

  const bounds = [];
  let pinPool = areaListings().filter((l) => l.hasCoords);
  if (pinPool.length > MAP_MAX_PINS) pinPool = pinPool.slice().sort(byDistance).slice(0, MAP_MAX_PINS);
  for (const listing of pinPool) {
    const cls = `pin ${listing.open ? "pin-open" : "pin-closed"}${listing.deals.length ? " pin-deal" : ""}`;
    const markerIcon = L.divIcon({
      className: "pin-wrap",
      html: `<span class="${cls}"></span>`,
      iconSize: [26, 26],
      iconAnchor: [13, 24],
    });
    const marker = L.marker([listing.lat, listing.lng], {
      icon: markerIcon,
      title: listing.name,
      alt: listing.name,
      keyboard: true,
    });
    marker.on("click", () => openDetail(listing.id));
    marker.addTo(map);
    bounds.push([listing.lat, listing.lng]);
  }
  if (bounds.length) {
    map.fitBounds(bounds, { padding: [28, 28], maxZoom: 15 });
  } else {
    map.setView([area.lat, area.lng], 13);
  }
}

// ── Join view ───────────────────────────────────────────────────────────────

function fieldHtml(opts) {
  const { name, label, type = "text", required = false, value = "", hint = "", placeholder = "", autocomplete = "", error = "", inputmode = "", idPrefix = "jf", maxlength = 0, prefix = "" } = opts;
  const id = `${idPrefix}-${name}`;
  const errId = `${id}-err`;
  const describedBy = [error ? errId : "", hint ? `${id}-hint` : ""].filter(Boolean).join(" ");
  const input = `<input id="${id}" name="${name}" type="${type}" value="${esc(value)}"
      ${required ? 'required aria-required="true"' : ""}
      ${maxlength ? `maxlength="${maxlength}"` : ""}
      ${placeholder ? `placeholder="${esc(placeholder)}"` : ""}
      ${autocomplete ? `autocomplete="${esc(autocomplete)}"` : ""}
      ${inputmode ? `inputmode="${esc(inputmode)}"` : ""}
      ${describedBy ? `aria-describedby="${describedBy}"` : ""}
      ${error ? 'aria-invalid="true"' : ""}>`;
  return `<div class="field${error ? " has-error" : ""}">
    <label for="${id}">${esc(label)}${required ? ' <span class="req" aria-hidden="true">*</span>' : ""}</label>
    ${hint ? `<p class="hint" id="${id}-hint">${esc(hint)}</p>` : ""}
    ${prefix ? `<div class="input-prefix"><span class="input-prefix-mark" aria-hidden="true">${esc(prefix)}</span>${input}</div>` : input}
    <p class="field-error" id="${errId}" role="alert" ${error ? "" : "hidden"}>${error ? esc(t(error)) : ""}</p>
  </div>`;
}

function joinHtml() {
  if (state.join.done) {
    return `${pageHead(t("joinTitle"), "", `${config.brand.name} · ${t("countyName")}`)}
    <div class="panel success-panel" role="status">
      <h2>${esc(t("signupSuccess"))}</h2>
      <p>${esc(t("signupSuccessNote"))}</p>
      <div class="row wrap">
        <button type="button" class="btn" data-act="join-reset">${esc(t("addAnother"))}</button>
        <a class="btn btn-primary" href="/" data-link>${esc(t("backToExplore"))}</a>
      </div>
    </div>`;
  }
  const v = state.join.values || {};
  const e = state.join.errors || {};
  const catOptions = JOIN_CATEGORIES.map((c) => `<option value="${esc(c)}" ${v.category === c ? "selected" : ""}>${esc(catLabel(c))}</option>`).join("");
  return `${pageHead(t("joinTitle"), t("joinLede"), `${config.brand.name} · ${t("countyName")}`)}
  <form id="join-form" class="join-form panel" novalidate>
    ${fieldHtml({ name: "businessName", label: t("businessName"), required: true, value: v.businessName, autocomplete: "organization", error: e.businessName })}
    <div class="field${e.category ? " has-error" : ""}">
      <label for="jf-category">${esc(t("category"))} <span class="req" aria-hidden="true">*</span></label>
      <select id="jf-category" name="category" required aria-required="true" ${e.category ? 'aria-invalid="true" aria-describedby="jf-category-err"' : ""}>
        <option value="">${esc(t("chooseCategory"))}</option>
        ${catOptions}
      </select>
      <p class="field-error" id="jf-category-err" role="alert" ${e.category ? "" : "hidden"}>${e.category ? esc(t(e.category)) : ""}</p>
    </div>
    ${fieldHtml({ name: "address", label: t("address"), required: true, value: v.address, hint: t("addressHint"), autocomplete: "street-address", error: e.address })}
    ${fieldHtml({ name: "contactName", label: t("contactName"), required: true, value: v.contactName, autocomplete: "name", error: e.contactName })}
    <div class="form-grid">
      ${fieldHtml({ name: "email", label: t("email"), type: "email", required: true, value: v.email, autocomplete: "email", inputmode: "email", error: e.email })}
      ${fieldHtml({ name: "phone", label: t("phone"), type: "tel", required: true, value: v.phone, autocomplete: "tel", inputmode: "tel", error: e.phone })}
    </div>
    ${fieldHtml({ name: "hours", label: t("hoursLabel"), required: true, value: v.hours, placeholder: t("hoursPlaceholder"), error: e.hours })}
    ${fieldHtml({ name: "website", label: t("websiteOptional"), type: "url", value: v.website, placeholder: "https://", autocomplete: "url", inputmode: "url", error: e.website })}

    <fieldset class="deal-fieldset">
      <legend>${esc(t("firstDeal"))}</legend>
      ${fieldHtml({ name: "dealTitle", label: t("dealTitle"), value: v.dealTitle, placeholder: t("dealTitlePlaceholder"), error: e.dealTitle })}
      <div class="field${e.dealDetails ? " has-error" : ""}">
        <label for="jf-dealDetails">${esc(t("dealDetails"))}</label>
        <textarea id="jf-dealDetails" name="dealDetails" rows="3" maxlength="600" ${e.dealDetails ? 'aria-invalid="true" aria-describedby="jf-dealDetails-err"' : ""}>${esc(v.dealDetails || "")}</textarea>
        <p class="field-error" id="jf-dealDetails-err" role="alert" ${e.dealDetails ? "" : "hidden"}>${e.dealDetails ? esc(t(e.dealDetails)) : ""}</p>
      </div>
      ${fieldHtml({ name: "dealEnds", label: t("dealEnds"), type: "date", value: v.dealEnds, error: e.dealEnds })}
    </fieldset>

    <p class="required-note muted small">${esc(t("requiredNote"))}</p>
    <p class="form-error" role="alert" ${state.join.formError ? "" : "hidden"}>${state.join.formError ? esc(t("signupError")) : ""}</p>
    <button type="submit" class="btn btn-primary btn-wide">${esc(t("submitListing"))}</button>
  </form>`;
}

function readJoinForm() {
  const form = document.getElementById("join-form");
  if (!form) return null;
  const fd = new FormData(form);
  const pick = (key) => String(fd.get(key) ?? "").trim();
  return {
    businessName: pick("businessName"),
    category: pick("category"),
    address: pick("address"),
    contactName: pick("contactName"),
    email: pick("email"),
    phone: pick("phone"),
    hours: pick("hours"),
    website: pick("website"),
    dealTitle: pick("dealTitle"),
    dealDetails: pick("dealDetails"),
    dealEnds: pick("dealEnds"),
  };
}

function validateJoinClient(d) {
  const errors = {};
  if (!d.businessName) errors.businessName = "errName";
  if (!JOIN_CATEGORIES.includes(d.category)) errors.category = "errCategory";
  if (!d.address) errors.address = "errAddress";
  if (!d.contactName) errors.contactName = "errContact";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email)) errors.email = "errEmail";
  if (d.phone.replace(/\D/g, "").length < 7) errors.phone = "errPhone";
  if (!d.hours) errors.hours = "errHours";
  if (d.website && !/^https?:\/\/\S+$/i.test(d.website)) errors.website = "errWebsite";
  if (d.dealTitle || d.dealDetails || d.dealEnds) {
    if (!d.dealTitle) errors.dealTitle = "errDealTitle";
    if (!d.dealDetails) errors.dealDetails = "errDealDetails";
    if (!isIsoDate(d.dealEnds)) errors.dealEnds = "errDealEnds";
  }
  return errors;
}

function focusFirstError(formSelector = ".join-form") {
  const el = document.querySelector(`${formSelector} .has-error input, ${formSelector} .has-error select, ${formSelector} .has-error textarea`);
  if (el) {
    el.focus();
    el.scrollIntoView({ block: "center", behavior: "smooth" });
  }
}

async function submitJoin(form) {
  const values = readJoinForm();
  if (!values) return;
  const errors = validateJoinClient(values);
  if (Object.keys(errors).length) {
    state.join.values = values;
    state.join.errors = errors;
    state.join.formError = false;
    renderRoute({ keepScroll: true });
    focusFirstError();
    return;
  }
  const button = form.querySelector('button[type="submit"]');
  if (button) {
    button.disabled = true;
    button.textContent = t("submitting");
  }
  const errorBox = form.querySelector(".form-error");
  if (errorBox) errorBox.hidden = true;

  try {
    const res = await fetch("/api/join", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(values),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.ok) {
      state.join = { errors: {}, values: null, done: true, formError: false };
      renderRoute();
      window.scrollTo({ top: 0 });
      return;
    }
    if (res.status === 400 && data.errors) {
      state.join.values = values;
      state.join.errors = data.errors;
      state.join.formError = false;
      renderRoute({ keepScroll: true });
      focusFirstError();
      return;
    }
    state.join.values = values;
    state.join.errors = {};
    state.join.formError = true;
    renderRoute({ keepScroll: true });
  } catch {
    state.join.values = values;
    state.join.errors = {};
    state.join.formError = true;
    renderRoute({ keepScroll: true });
  }
}

// ── Deal post view (/deal) ──────────────────────────────────────────────────

// "8" -> "$8", "8.5" -> "$8.50". The server checks the same rule.
function normalizeDealPrice(value) {
  const raw = String(value ?? "").trim().replace(/\s+/g, "");
  const m = raw.match(/^\$?(\d{1,4})(?:\.(\d{1,2}))?$/);
  if (!m) return "";
  const cents = m[2] ? `.${m[2].padEnd(2, "0")}` : "";
  return `$${m[1]}${cents}`;
}

function isIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value;
}

function addDaysIso(dateStr, days) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function dealPlaceOptions(areaId, selectedId = "", placeholderKey = "chooseBusiness") {
  const list = state.model.listings
    .filter((l) => l.area === areaId)
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name));
  const options = list.map((l) => {
    const street = String(l.address || "").split(",")[0].trim();
    const extra = street ? ` — ${street}` : "";
    return `<option value="${esc(l.id)}" ${l.id === selectedId ? "selected" : ""}>${esc(l.name)}${esc(extra)}</option>`;
  }).join("");
  return `<option value="">${esc(t(placeholderKey))}</option>${options}`;
}

function dealHtml() {
  if (state.deal.done) {
    return `${pageHead(t("postDealTitle"), "", `${config.brand.name} · ${t("countyName")}`)}
    <div class="panel success-panel" role="status">
      <h2>${esc(t("postDealSuccessTitle"))}</h2>
      <p>${esc(t("postDealSuccessNote"))}</p>
      <div class="row wrap">
        <button type="button" class="btn" data-act="deal-reset">${esc(t("postAnother"))}</button>
        <a class="btn btn-primary" href="/deals" data-link>${esc(t("seeDeals"))}</a>
      </div>
    </div>`;
  }
  const v = state.deal.values || {};
  const e = state.deal.errors || {};
  const areaId = v.area && getArea(v.area) ? v.area : state.areaId;
  const areaOptions = pickerAreas().map((a) => `<option value="${esc(a.id)}" ${a.id === areaId ? "selected" : ""}>${esc(areaName(a))}</option>`).join("");
  const placeOptions = dealPlaceOptions(areaId, v.listingId || "");
  return `${pageHead(t("postDealTitle"), t("postDealLede"), `${config.brand.name} · ${t("countyName")}`)}
  <form id="deal-form" class="join-form deal-form panel" novalidate>
    <fieldset class="deal-fieldset">
      <legend>${esc(t("postDealSection"))}</legend>
      ${fieldHtml({ idPrefix: "df", name: "price", label: t("postPriceLabel"), required: true, value: v.price, placeholder: t("postPricePlaceholder"), inputmode: "decimal", prefix: "$", error: e.price })}
      ${fieldHtml({ idPrefix: "df", name: "item", label: t("postItemLabel"), required: true, value: v.item, placeholder: t("postItemPlaceholder"), maxlength: 80, error: e.item })}
      <div class="field${e.details ? " has-error" : ""}">
        <label for="df-details">${esc(t("postDetailsLabel"))}</label>
        <textarea id="df-details" name="details" rows="3" maxlength="300" placeholder="${esc(t("postDetailsPlaceholder"))}" ${e.details ? 'aria-invalid="true" aria-describedby="df-details-err"' : ""}>${esc(v.details || "")}</textarea>
        <p class="field-error" id="df-details-err" role="alert" ${e.details ? "" : "hidden"}>${e.details ? esc(t(e.details)) : ""}</p>
      </div>
      <div class="form-grid">
        ${fieldHtml({ idPrefix: "df", name: "starts", label: t("postStartsLabel"), type: "date", value: v.starts, hint: t("postStartsHint"), error: e.starts })}
        ${fieldHtml({ idPrefix: "df", name: "ends", label: t("postEndsLabel"), type: "date", required: true, value: v.ends, hint: t("postEndsHint"), error: e.ends })}
      </div>
    </fieldset>

    <fieldset class="deal-fieldset">
      <legend>${esc(t("postBusinessSection"))}</legend>
      <div class="form-grid">
        <div class="field">
          <label for="deal-area">${esc(t("postAreaLabel"))}</label>
          <select id="deal-area" name="area">${areaOptions}</select>
        </div>
        <div class="field${e.listingId ? " has-error" : ""}">
          <label for="deal-place">${esc(t("postBusinessLabel"))} <span class="req" aria-hidden="true">*</span></label>
          <select id="deal-place" name="listingId" required aria-required="true" ${e.listingId ? 'aria-invalid="true" aria-describedby="deal-place-err"' : ""}>${placeOptions}</select>
          <p class="field-error" id="deal-place-err" role="alert" ${e.listingId ? "" : "hidden"}>${e.listingId ? esc(t(e.listingId)) : ""}</p>
        </div>
      </div>
      <p class="hint">${esc(t("postPlaceHint"))} <a class="text-link" href="/join" data-link>${esc(t("postNotListed"))} ${esc(t("postNotListedLink"))}</a></p>
      ${fieldHtml({ idPrefix: "df", name: "contactName", label: t("postContactNameLabel"), required: true, value: v.contactName, autocomplete: "name", error: e.contactName })}
      ${fieldHtml({ idPrefix: "df", name: "email", label: t("postEmailLabel"), type: "email", required: true, value: v.email, autocomplete: "email", inputmode: "email", error: e.email })}
    </fieldset>

    <div class="field check-field${e.confirm ? " has-error" : ""}">
      <label class="check-label" for="df-confirm">
        <input id="df-confirm" name="confirm" type="checkbox" ${v.confirm ? "checked" : ""} required aria-required="true" ${e.confirm ? 'aria-invalid="true" aria-describedby="df-confirm-err"' : ""}>
        <span>${esc(t("postConfirmLabel"))}</span>
      </label>
      <p class="field-error" id="df-confirm-err" role="alert" ${e.confirm ? "" : "hidden"}>${e.confirm ? esc(t(e.confirm)) : ""}</p>
    </div>

    <p class="required-note muted small">${esc(t("requiredNote"))}</p>
    <p class="form-error" role="alert" ${state.deal.formError ? "" : "hidden"}>${state.deal.formError ? esc(t("postDealError")) : ""}</p>
    <button type="submit" class="btn btn-primary btn-wide">${esc(t("postSubmit"))}</button>
  </form>`;
}

function readDealForm() {
  const form = document.getElementById("deal-form");
  if (!form) return null;
  const fd = new FormData(form);
  const pick = (key) => String(fd.get(key) ?? "").trim();
  return {
    area: pick("area"),
    listingId: pick("listingId"),
    price: pick("price"),
    item: pick("item"),
    details: pick("details"),
    starts: pick("starts"),
    ends: pick("ends"),
    contactName: pick("contactName"),
    email: pick("email"),
    confirm: form.querySelector('[name="confirm"]')?.checked === true,
  };
}

function validateDealClient(d) {
  const errors = {};
  if (!normalizeDealPrice(d.price)) errors.price = "errPostPrice";
  if (!d.item || d.item.length > 80) errors.item = "errPostItem";
  if (d.details.length > 300) errors.details = "errPostDetails";
  const today = pacificDate();
  const starts = d.starts || today;
  if (d.starts && !isIsoDate(d.starts)) errors.starts = "errPostStarts";
  else if (starts < today) errors.starts = "errPostStartsPast";
  if (!d.ends || !isIsoDate(d.ends)) errors.ends = "errPostEnds";
  else if (!errors.starts && d.ends < starts) errors.ends = "errPostEndsBefore";
  else if (!errors.starts && d.ends > addDaysIso(starts, 366)) errors.ends = "errPostEndsFar";
  if (!d.listingId) errors.listingId = "errPostPlace";
  if (!d.contactName) errors.contactName = "errPostContact";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email)) errors.email = "errPostEmail";
  if (!d.confirm) errors.confirm = "errPostConfirm";
  return errors;
}

async function submitDeal(form) {
  const values = readDealForm();
  if (!values) return;
  const errors = validateDealClient(values);
  if (Object.keys(errors).length) {
    state.deal.values = values;
    state.deal.errors = errors;
    state.deal.formError = false;
    renderRoute({ keepScroll: true });
    focusFirstError("#deal-form");
    return;
  }
  const button = form.querySelector('button[type="submit"]');
  if (button) {
    button.disabled = true;
    button.textContent = t("submitting");
  }
  const errorBox = form.querySelector(".form-error");
  if (errorBox) errorBox.hidden = true;

  try {
    const res = await fetch("/api/deals", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(values),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.ok) {
      state.deal = { errors: {}, values: null, done: true, formError: false };
      renderRoute();
      window.scrollTo({ top: 0 });
      return;
    }
    if (res.status === 400 && data.errors) {
      state.deal.values = values;
      state.deal.errors = data.errors;
      state.deal.formError = false;
      renderRoute({ keepScroll: true });
      focusFirstError("#deal-form");
      return;
    }
    state.deal.values = values;
    state.deal.errors = {};
    state.deal.formError = true;
    renderRoute({ keepScroll: true });
  } catch {
    state.deal.values = values;
    state.deal.errors = {};
    state.deal.formError = true;
    renderRoute({ keepScroll: true });
  }
}

// ── Share view (/share): experiences and business suggestions ───────────────

// A link from a place page opens /share?place=<id> with that place picked.
// presetPending is set on each visit to /share, so the link works every time.
function applySharePreset() {
  if (!state.share.presetPending) return;
  state.share.presetPending = false;
  let placeId = "";
  try {
    placeId = new URLSearchParams(window.location.search).get("place") || "";
  } catch {
    placeId = "";
  }
  if (!placeId) return;
  const listing = byId(placeId);
  if (!listing) return;
  const prev = state.share.exp.values || {};
  state.share.exp = {
    errors: {},
    values: {
      area: listing.area,
      listingId: listing.id,
      text: prev.text || "",
      name: prev.name || "",
      confirm: Boolean(prev.confirm),
    },
    done: false,
    formError: false,
  };
  state.share.tab = "experience";
}

function shareTabsHtml(tab) {
  return `<div class="mode-toggle" role="tablist" aria-label="${esc(t("shareTitle"))}">
    <button type="button" role="tab" data-act="share-tab" data-value="experience" aria-selected="${tab === "experience"}">${esc(t("shareTabExperience"))}</button>
    <button type="button" role="tab" data-act="share-tab" data-value="business" aria-selected="${tab === "business"}">${esc(t("shareTabBusiness"))}</button>
  </div>`;
}

function shareExpFormHtml() {
  const v = state.share.exp.values || {};
  const e = state.share.exp.errors || {};
  const areaId = v.area && getArea(v.area) ? v.area : state.areaId;
  const areaOptions = pickerAreas().map((a) => `<option value="${esc(a.id)}" ${a.id === areaId ? "selected" : ""}>${esc(areaName(a))}</option>`).join("");
  const placeOptions = dealPlaceOptions(areaId, v.listingId || "", "chooseSharePlace");
  return `<form id="share-exp-form" class="join-form panel" novalidate>
    <div class="form-grid">
      <div class="field">
        <label for="se-area">${esc(t("postAreaLabel"))}</label>
        <select id="se-area" name="area">${areaOptions}</select>
      </div>
      <div class="field${e.listingId ? " has-error" : ""}">
        <label for="se-place">${esc(t("shareExpPlaceLabel"))} <span class="req" aria-hidden="true">*</span></label>
        <select id="se-place" name="listingId" required aria-required="true" ${e.listingId ? 'aria-invalid="true" aria-describedby="se-place-err"' : ""}>${placeOptions}</select>
        <p class="field-error" id="se-place-err" role="alert" ${e.listingId ? "" : "hidden"}>${e.listingId ? esc(t(e.listingId)) : ""}</p>
      </div>
    </div>
    <p class="hint">${esc(t("shareExpPlaceHint"))} <button type="button" class="link-btn" data-act="share-tab" data-value="business">${esc(t("shareExpNotListed"))} ${esc(t("shareExpNotListedLink"))}</button></p>
    <div class="field${e.text ? " has-error" : ""}">
      <label for="se-text">${esc(t("shareExpTextLabel"))} <span class="req" aria-hidden="true">*</span></label>
      <textarea id="se-text" name="text" rows="4" maxlength="600" required aria-required="true" placeholder="${esc(t("shareExpTextPlaceholder"))}" aria-describedby="se-text-hint se-text-err" ${e.text ? 'aria-invalid="true"' : ""}>${esc(v.text || "")}</textarea>
      <p class="hint" id="se-text-hint">${esc(t("shareExpTextHint"))}</p>
      <p class="field-error" id="se-text-err" role="alert" ${e.text ? "" : "hidden"}>${e.text ? esc(t(e.text)) : ""}</p>
    </div>
    ${fieldHtml({ idPrefix: "se", name: "name", label: t("shareNameLabel"), value: v.name, placeholder: t("shareNamePlaceholder"), autocomplete: "given-name", maxlength: 60, error: e.name })}
    <div class="field check-field${e.confirm ? " has-error" : ""}">
      <label class="check-label" for="se-confirm">
        <input id="se-confirm" name="confirm" type="checkbox" ${v.confirm ? "checked" : ""} required aria-required="true" ${e.confirm ? 'aria-invalid="true" aria-describedby="se-confirm-err"' : ""}>
        <span>${esc(t("shareExpConfirm"))}</span>
      </label>
      <p class="field-error" id="se-confirm-err" role="alert" ${e.confirm ? "" : "hidden"}>${e.confirm ? esc(t(e.confirm)) : ""}</p>
    </div>
    <p class="required-note muted small">${esc(t("requiredNote"))}</p>
    <p class="form-error" role="alert" ${state.share.exp.formError ? "" : "hidden"}>${state.share.exp.formError ? esc(t("shareError")) : ""}</p>
    <button type="submit" class="btn btn-primary btn-wide">${esc(t("shareExpSubmit"))}</button>
  </form>`;
}

function shareBizFormHtml() {
  const v = state.share.biz.values || {};
  const e = state.share.biz.errors || {};
  const areaId = v.area && getArea(v.area) ? v.area : state.areaId;
  const areaOptions = pickerAreas().map((a) => `<option value="${esc(a.id)}" ${a.id === areaId ? "selected" : ""}>${esc(areaName(a))}</option>`).join("");
  const catOptions = JOIN_CATEGORIES.map((c) => `<option value="${esc(c)}" ${v.category === c ? "selected" : ""}>${esc(catLabel(c))}</option>`).join("");
  return `<form id="share-biz-form" class="join-form panel" novalidate>
    ${fieldHtml({ idPrefix: "sb", name: "businessName", label: t("businessName"), required: true, value: v.businessName, autocomplete: "organization", maxlength: 120, error: e.businessName })}
    <div class="field${e.category ? " has-error" : ""}">
      <label for="sb-category">${esc(t("category"))} <span class="req" aria-hidden="true">*</span></label>
      <select id="sb-category" name="category" required aria-required="true" ${e.category ? 'aria-invalid="true" aria-describedby="sb-category-err"' : ""}>
        <option value="">${esc(t("chooseCategory"))}</option>
        ${catOptions}
      </select>
      <p class="field-error" id="sb-category-err" role="alert" ${e.category ? "" : "hidden"}>${e.category ? esc(t(e.category)) : ""}</p>
    </div>
    <div class="form-grid">
      <div class="field${e.area ? " has-error" : ""}">
        <label for="sb-area">${esc(t("postAreaLabel"))} <span class="req" aria-hidden="true">*</span></label>
        <select id="sb-area" name="area" required aria-required="true" ${e.area ? 'aria-invalid="true" aria-describedby="sb-area-err"' : ""}>${areaOptions}</select>
        <p class="field-error" id="sb-area-err" role="alert" ${e.area ? "" : "hidden"}>${e.area ? esc(t(e.area)) : ""}</p>
      </div>
      ${fieldHtml({ idPrefix: "sb", name: "address", label: t("shareBizAddressLabel"), required: true, value: v.address, hint: t("shareBizAddressHint"), autocomplete: "street-address", maxlength: 200, error: e.address })}
    </div>
    <div class="field${e.note ? " has-error" : ""}">
      <label for="sb-note">${esc(t("shareBizNoteLabel"))} <span class="req" aria-hidden="true">*</span></label>
      <textarea id="sb-note" name="note" rows="4" maxlength="400" required aria-required="true" placeholder="${esc(t("shareBizNotePlaceholder"))}" aria-describedby="sb-note-hint sb-note-err" ${e.note ? 'aria-invalid="true"' : ""}>${esc(v.note || "")}</textarea>
      <p class="hint" id="sb-note-hint">${esc(t("shareBizNoteHint"))}</p>
      <p class="field-error" id="sb-note-err" role="alert" ${e.note ? "" : "hidden"}>${e.note ? esc(t(e.note)) : ""}</p>
    </div>
    ${fieldHtml({ idPrefix: "sb", name: "name", label: t("shareNameLabel"), value: v.name, placeholder: t("shareNamePlaceholder"), autocomplete: "given-name", maxlength: 60, error: e.name })}
    <div class="field check-field${e.confirm ? " has-error" : ""}">
      <label class="check-label" for="sb-confirm">
        <input id="sb-confirm" name="confirm" type="checkbox" ${v.confirm ? "checked" : ""} required aria-required="true" ${e.confirm ? 'aria-invalid="true" aria-describedby="sb-confirm-err"' : ""}>
        <span>${esc(t("shareBizConfirm"))}</span>
      </label>
      <p class="field-error" id="sb-confirm-err" role="alert" ${e.confirm ? "" : "hidden"}>${e.confirm ? esc(t(e.confirm)) : ""}</p>
    </div>
    <p class="required-note muted small">${esc(t("requiredNote"))}</p>
    <p class="form-error" role="alert" ${state.share.biz.formError ? "" : "hidden"}>${state.share.biz.formError ? esc(t("shareError")) : ""}</p>
    <button type="submit" class="btn btn-primary btn-wide">${esc(t("shareBizSubmit"))}</button>
  </form>`;
}

function shareHtml() {
  applySharePreset();
  const tab = state.share.tab === "business" ? "business" : "experience";
  const st = tab === "business" ? state.share.biz : state.share.exp;
  const head = pageHead(t("shareTitle"), t("shareLede"), `${config.brand.name} · ${t("countyName")}`);
  const tabs = shareTabsHtml(tab);
  if (st.done) {
    const isBiz = tab === "business";
    return `${head}${tabs}
    <div class="panel success-panel" role="status">
      <h2>${esc(t(isBiz ? "shareBizSuccessTitle" : "shareExpSuccessTitle"))}</h2>
      <p>${esc(t(isBiz ? "shareBizSuccessNote" : "shareExpSuccessNote"))}</p>
      <div class="row wrap">
        <button type="button" class="btn" data-act="${isBiz ? "share-biz-reset" : "share-exp-reset"}">${esc(t(isBiz ? "shareAnotherBusiness" : "shareAnotherExperience"))}</button>
        <a class="btn btn-primary" href="/" data-link>${esc(t("backToExplore"))}</a>
      </div>
    </div>`;
  }
  return `${head}${tabs}${tab === "business" ? shareBizFormHtml() : shareExpFormHtml()}`;
}

function readShareExpForm() {
  const form = document.getElementById("share-exp-form");
  if (!form) return null;
  const fd = new FormData(form);
  const pick = (key) => String(fd.get(key) ?? "").trim();
  return {
    kind: "experience",
    area: pick("area"),
    listingId: pick("listingId"),
    text: pick("text"),
    name: pick("name"),
    confirm: form.querySelector('[name="confirm"]')?.checked === true,
  };
}

function readShareBizForm() {
  const form = document.getElementById("share-biz-form");
  if (!form) return null;
  const fd = new FormData(form);
  const pick = (key) => String(fd.get(key) ?? "").trim();
  return {
    kind: "business",
    businessName: pick("businessName"),
    category: pick("category"),
    area: pick("area"),
    address: pick("address"),
    note: pick("note"),
    name: pick("name"),
    confirm: form.querySelector('[name="confirm"]')?.checked === true,
  };
}

function validateShareExpClient(d) {
  const errors = {};
  if (!d.listingId || !byId(d.listingId)) errors.listingId = "errSharePlace";
  if (d.text.length < 10) errors.text = "errShareTextShort";
  else if (d.text.length > 600) errors.text = "errShareTextLong";
  if (d.name.length > 60) errors.name = "errShareName";
  if (!d.confirm) errors.confirm = "errShareConfirm";
  return errors;
}

function validateShareBizClient(d) {
  const errors = {};
  if (!d.businessName || d.businessName.length > 120) errors.businessName = "errShareBizName";
  if (!JOIN_CATEGORIES.includes(d.category)) errors.category = "errCategory";
  if (!d.area || !getArea(d.area)) errors.area = "errShareArea";
  if (!d.address || d.address.length > 200) errors.address = "errShareAddress";
  if (d.note.length < 10) errors.note = "errShareNoteShort";
  else if (d.note.length > 400) errors.note = "errShareNoteLong";
  if (d.name.length > 60) errors.name = "errShareName";
  if (!d.confirm) errors.confirm = "errShareBizConfirm";
  return errors;
}

// Keep what the person typed when they switch tabs or the language.
function captureShareDraft() {
  if (state.route !== "/share") return;
  if (state.share.tab === "business") {
    if (state.share.biz.done) return;
    const draft = readShareBizForm();
    if (draft) state.share.biz.values = draft;
  } else {
    if (state.share.exp.done) return;
    const draft = readShareExpForm();
    if (draft) state.share.exp.values = draft;
  }
}

async function submitShare(form, kind) {
  const isBiz = kind === "business";
  const values = isBiz ? readShareBizForm() : readShareExpForm();
  if (!values) return;
  const errors = isBiz ? validateShareBizClient(values) : validateShareExpClient(values);
  const key = isBiz ? "biz" : "exp";
  const selector = isBiz ? "#share-biz-form" : "#share-exp-form";
  if (Object.keys(errors).length) {
    state.share[key] = { errors, values, done: false, formError: false };
    renderRoute({ keepScroll: true });
    focusFirstError(selector);
    return;
  }
  const button = form.querySelector('button[type="submit"]');
  if (button) {
    button.disabled = true;
    button.textContent = t("submitting");
  }
  const errorBox = form.querySelector(".form-error");
  if (errorBox) errorBox.hidden = true;

  try {
    const res = await fetch("/api/share", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(values),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.ok) {
      state.share[key] = { errors: {}, values: null, done: true, formError: false };
      renderRoute();
      window.scrollTo({ top: 0 });
      return;
    }
    if (res.status === 400 && data.errors && typeof data.errors === "object") {
      const fields = isBiz
        ? ["businessName", "category", "area", "address", "note", "name", "confirm"]
        : ["listingId", "text", "name", "confirm"];
      const errors = {};
      for (const field of fields) {
        if (data.errors[field]) errors[field] = data.errors[field];
      }
      if (Object.keys(errors).length) {
        state.share[key] = { errors, values, done: false, formError: false };
        renderRoute({ keepScroll: true });
        focusFirstError(selector);
        return;
      }
    }
    state.share[key] = { errors: {}, values, done: false, formError: true };
    renderRoute({ keepScroll: true });
  } catch {
    state.share[key] = { errors: {}, values, done: false, formError: true };
    renderRoute({ keepScroll: true });
  }
}

// ── Contact page (/contact) and privacy page (/privacy) ─────────────────────

function contactEmailBlockHtml() {
  const email = String(config.brand?.contactEmail || "").trim();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return "";
  return `<p><strong>${esc(t("contactEmailLine"))}</strong> <a class="text-link" href="mailto:${esc(email)}">${esc(email)}</a></p>`;
}

function contactFormHtml() {
  const c = state.contact;
  if (c.done) {
    return `<div class="panel success-panel" role="status">
      <h2>${esc(t("contactSuccess"))}</h2>
      <p>${esc(t("contactSuccessNote"))}</p>
      <div class="row wrap">
        <button type="button" class="btn btn-primary" data-act="contact-reset">${esc(t("contactSendAnother"))}</button>
        <a class="btn" href="/" data-link>${esc(t("backToExplore"))}</a>
      </div>
    </div>`;
  }
  const v = c.values || {};
  const e = c.errors || {};
  return `<form id="contact-form" class="join-form panel" novalidate>
    <p class="hint">${esc(t("contactMessageHint"))}</p>
    <div class="field${e.message ? " has-error" : ""}">
      <label for="contact-message">${esc(t("contactMessageLabel"))} <span class="req" aria-hidden="true">*</span></label>
      <textarea id="contact-message" name="message" required aria-required="true" maxlength="1000" ${e.message ? 'aria-invalid="true" aria-describedby="contact-message-err"' : ""}>${esc(v.message || "")}</textarea>
      <p class="field-error" id="contact-message-err" role="alert" ${e.message ? "" : "hidden"}>${e.message ? esc(t(e.message)) : ""}</p>
    </div>
    <div class="field${e.email ? " has-error" : ""}">
      <label for="contact-email">${esc(t("contactEmailOptional"))}</label>
      <input id="contact-email" name="email" type="email" inputmode="email" autocomplete="email" maxlength="200" value="${esc(v.email || "")}" ${e.email ? 'aria-invalid="true" aria-describedby="contact-email-err"' : ""}>
      <p class="field-error" id="contact-email-err" role="alert" ${e.email ? "" : "hidden"}>${e.email ? esc(t(e.email)) : ""}</p>
    </div>
    <p class="form-error" role="alert" ${c.formError ? "" : "hidden"}>${esc(t("contactFormError"))}</p>
    <button type="submit" class="btn btn-primary btn-wide">${esc(t("contactSend"))}</button>
  </form>`;
}

function contactHtml() {
  const emailBlock = contactEmailBlockHtml();
  return `${pageHead(t("contactTitle"), t("contactLede"))}
    ${emailBlock ? `<div class="panel contact-block">${emailBlock}</div>` : ""}
    <div class="panel contact-block">
      <h2 class="sheet-sub">${esc(t("contactOptionsTitle"))}</h2>
      <div class="owner-links">
        <a class="btn btn-soft" href="/join" data-link>${esc(t("footerListBusiness"))}</a>
        <a class="btn btn-soft" href="/deal" data-link>${esc(t("footerPostDeal"))}</a>
        <a class="btn btn-soft" href="/share" data-link>${esc(t("footerShare"))}</a>
      </div>
    </div>
    ${contactFormHtml()}`;
}

function validateContactClient(values) {
  const errors = {};
  if (values.message.length < 10) errors.message = "errContactShort";
  else if (values.message.length > 1000) errors.message = "errContactLong";
  if (values.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email)) errors.email = "errEmail";
  return errors;
}

async function submitContact(form) {
  const values = {
    message: (form.querySelector("#contact-message")?.value || "").trim(),
    email: (form.querySelector("#contact-email")?.value || "").trim(),
  };
  const errors = validateContactClient(values);
  if (Object.keys(errors).length) {
    state.contact = { errors, values, done: false, formError: false };
    renderRoute({ keepScroll: true });
    focusFirstError("#contact-form");
    return;
  }
  const button = form.querySelector('button[type="submit"]');
  if (button) {
    button.disabled = true;
    button.textContent = t("submitting");
  }
  const errorBox = form.querySelector(".form-error");
  if (errorBox) errorBox.hidden = true;
  try {
    const res = await fetch("/api/report", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "contact", message: values.message, email: values.email }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.ok) {
      state.contact = { errors: {}, values: null, done: true, formError: false };
      renderRoute();
      window.scrollTo({ top: 0 });
      return;
    }
    if (res.status === 400 && data.errors && typeof data.errors === "object") {
      const mapped = {};
      for (const field of ["message", "email"]) {
        if (data.errors[field]) mapped[field] = data.errors[field];
      }
      if (Object.keys(mapped).length) {
        state.contact = { errors: mapped, values, done: false, formError: false };
        renderRoute({ keepScroll: true });
        focusFirstError("#contact-form");
        return;
      }
    }
    state.contact = { errors: {}, values, done: false, formError: true };
    renderRoute({ keepScroll: true });
  } catch {
    state.contact = { errors: {}, values, done: false, formError: true };
    renderRoute({ keepScroll: true });
  }
}

function privacyHtml() {
  const sections = [
    ["privacyCollectTitle", "privacyCollectBody"],
    ["privacyUseTitle", "privacyUseBody"],
    ["privacyNoTitle", "privacyNoBody"],
    ["privacyDeviceTitle", "privacyDeviceBody"],
    ["privacyOtherTitle", "privacyOtherBody"],
    ["privacyChoiceTitle", "privacyChoiceBody"],
  ];
  const emailBlock = contactEmailBlockHtml();
  const body = sections.map(([titleKey, bodyKey]) => `<section class="policy-section">
      <h2>${esc(t(titleKey))}</h2>
      <p>${esc(t(bodyKey))}</p>
    </section>`).join("");
  return `${pageHead(t("privacyTitle"), t("privacyLede"))}
    <article class="panel policy">
      ${body}
      <section class="policy-section">
        <h2>${esc(t("privacyContactTitle"))}</h2>
        <p>${esc(t("privacyContactBody"))}</p>
        ${emailBlock}
      </section>
      <p class="muted small">${esc(t("privacyUpdated"))}</p>
      <div class="row wrap">
        <a class="btn btn-primary" href="/contact" data-link>${esc(t("footerContact"))}</a>
        <a class="btn" href="/" data-link>${esc(t("backToExplore"))}</a>
      </div>
    </article>`;
}

// ── Directions map chooser ──────────────────────────────────────────────────

let dirChooserLastFocus = null;

// Returns true when a chooser was open and is now closed.
function closeDirectionsChooser() {
  const layer = sheetRoot.querySelector(".dir-layer");
  if (!layer) return false;
  layer.remove();
  if (!sheetRoot.querySelector(".sheet")) document.body.classList.remove("modal-open");
  const back = dirChooserLastFocus;
  dirChooserLastFocus = null;
  if (back && document.contains(back)) {
    try { back.focus(); } catch { /* ignore */ }
  }
  return true;
}

function openDirectionsChooser(listing) {
  const urls = directionsUrls(listing);
  dirChooserLastFocus = document.activeElement;
  sheetRoot.querySelector(".dir-layer")?.remove();
  sheetRoot.insertAdjacentHTML("beforeend", `<div class="dir-layer">
    <div class="dir-backdrop" data-act="close-directions"></div>
    <div class="dir-chooser" role="dialog" aria-modal="true" aria-labelledby="dir-title">
      <h2 id="dir-title">${esc(t("directionsTitle"))}</h2>
      <p class="dir-place">${esc(listing.name)}</p>
      <div class="dir-options">
        <a class="btn btn-primary" href="${esc(urls.google)}" target="_blank" rel="noopener noreferrer" data-act="close-directions">Google Maps</a>
        <a class="btn" href="${esc(urls.apple)}" target="_blank" rel="noopener noreferrer" data-act="close-directions">Apple Maps</a>
        <button type="button" class="btn btn-soft" data-act="close-directions">${esc(t("cancel"))}</button>
      </div>
    </div>
  </div>`);
  document.body.classList.add("modal-open");
  requestAnimationFrame(() => {
    sheetRoot.querySelector(".dir-options a")?.focus();
  });
}

// ── Detail sheet ────────────────────────────────────────────────────────────

function openDetail(id) {
  const listing = byId(id);
  if (!listing) return;
  lastFocus = document.activeElement;
  state.report = { open: false, kind: "", listingId: "", experienceId: "", reason: "", details: "", errors: {}, formError: false, sent: false };

  const deals = listing.deals.map(dealCardHtml).join("");
  const stories = experiencesFor(listing.id);
  const phoneHref = String(listing.phone || "").replace(/[^\d+]/g, "");
  const website = safeUrl(listing.website);
  const instagram = safeUrl(listing.instagram);

  sheetRoot.innerHTML = `<div class="sheet-backdrop" data-act="close-sheet"></div>
  <div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title" tabindex="-1">
    <button type="button" class="sheet-close" data-act="close-sheet" aria-label="${esc(t("close"))}">${icon("close", 22)}</button>
    ${photoMediaHtml(listing, "sheet-photo")}
    <div class="sheet-body">
      <div class="row wrap">
        ${listingDealBadge(listing)}
        ${openBadge(listing, true)}
        <span class="badge badge-plain">${esc(catLabel(listing.category))}</span>
      </div>
      <h2 id="sheet-title">${esc(listing.name)}</h2>
      <p class="meta">${esc([addressLine(listing), priceStr(listing.price_level), distStr(listing)].filter(Boolean).join(" · "))}</p>
      ${descOf(listing) ? `<p>${esc(descOf(listing))}</p>` : ""}
      ${listing.cuisine ? `<p class="meta"><strong>${esc(t("cuisineLabel"))}:</strong> ${esc(listing.cuisine)}</p>` : ""}
      ${listing.hasHours && todayDetailText(listing)
        ? `<p class="meta"><strong>${esc(t("hoursToday"))}:</strong> ${esc(todayDetailText(listing))}</p>`
        : ""}
      ${listing.hasHours
        ? `<p class="meta"><strong>${esc(t("hours"))}:</strong> ${esc(translateHours(listing.hours, state.lang))}</p>`
        : `<p class="meta"><strong>${esc(t("hoursNotListed"))}</strong></p>`}
      ${phoneHref ? `<p><a class="text-link" href="tel:${esc(phoneHref)}">${esc(listing.phone)}</a></p>` : ""}
      ${website ? `<p><a class="text-link" href="${esc(website)}" target="_blank" rel="noopener noreferrer">${esc(t("website"))}</a></p>` : ""}
      ${instagram ? `<p><a class="text-link" href="${esc(instagram)}" target="_blank" rel="noopener noreferrer">${esc(t("instagram"))}</a></p>` : ""}
      ${/^https:\/\/(www\.)?openstreetmap\.org\//.test(String(listing.source || "")) ? `<p><a class="text-link" href="${esc(listing.source)}" target="_blank" rel="noopener noreferrer">${esc(t("osmSource"))}</a></p>` : ""}
      ${deals ? `<h3 class="sheet-sub">${esc(t("dealsHeading"))}</h3>${deals}` : ""}
      ${stories.length ? `<h3 class="sheet-sub">${esc(t("experiencesHeading"))}</h3><div class="story-list">${stories.map((entry) => storyHtml(entry, listing.id)).join("")}</div>` : ""}
      <div class="sheet-actions">
        <button type="button" class="btn btn-primary" data-act="directions" data-id="${esc(listing.id)}" aria-haspopup="dialog">${esc(t("directions"))}</button>
        <a class="btn" href="/share?place=${encodeURIComponent(listing.id)}" data-link>${esc(t("sheetShareButton"))}</a>
        <button type="button" class="btn btn-soft" data-act="report-open" data-kind="place" data-id="${esc(listing.id)}" data-exp="">${icon("flag", 17)}${esc(t("reportPlaceButton"))}</button>
      </div>
      <div id="report-slot"></div>
    </div>
  </div>`;
  document.body.classList.add("modal-open");
  requestAnimationFrame(() => {
    sheetRoot.querySelector(".sheet-close")?.focus();
  });
}

function closeDetail() {
  closeDirectionsChooser();
  state.report.open = false;
  if (!sheetRoot.innerHTML) return;
  sheetRoot.innerHTML = "";
  document.body.classList.remove("modal-open");
  if (lastFocus && document.contains(lastFocus)) {
    try { lastFocus.focus(); } catch { /* ignore */ }
  }
  lastFocus = null;
}

// ── Report form (inside the place sheet) ────────────────────────────────────

function reportPanelHtml() {
  const r = state.report;
  const titleKey = r.kind === "experience" ? "reportExperienceTitle" : "reportPlaceTitle";
  if (r.sent) {
    return `<div class="report-box" role="status">
      <h3 class="sheet-sub">${esc(t(titleKey))}</h3>
      <p><strong>${esc(t("reportSuccess"))}</strong> ${esc(t("reportSuccessNote"))}</p>
      <button type="button" class="btn btn-soft" data-act="report-close">${esc(t("close"))}</button>
    </div>`;
  }
  const reasons = REPORT_REASONS[r.kind] || REPORT_REASONS.place;
  const e = r.errors || {};
  const options = reasons.map((reason) => `<option value="${esc(reason)}" ${r.reason === reason ? "selected" : ""}>${esc(t(REASON_LABEL_KEYS[reason]))}</option>`).join("");
  return `<form id="report-form" class="report-box join-form" novalidate>
    <h3 class="sheet-sub">${esc(t(titleKey))}</h3>
    <p class="hint">${esc(t("reportIntro"))}</p>
    <div class="field${e.reason ? " has-error" : ""}">
      <label for="report-reason">${esc(t("reportReasonLabel"))} <span class="req" aria-hidden="true">*</span></label>
      <select id="report-reason" name="reason" required aria-required="true" ${e.reason ? 'aria-invalid="true" aria-describedby="report-reason-err"' : ""}>
        <option value="">${esc(t("reportReasonPlaceholder"))}</option>
        ${options}
      </select>
      <p class="field-error" id="report-reason-err" role="alert" ${e.reason ? "" : "hidden"}>${e.reason ? esc(t(e.reason)) : ""}</p>
    </div>
    <div class="field${e.details ? " has-error" : ""}">
      <label for="report-details">${esc(t("reportDetailsLabel"))}</label>
      <textarea id="report-details" name="details" maxlength="600" ${e.details ? 'aria-invalid="true" aria-describedby="report-details-err"' : ""}>${esc(r.details || "")}</textarea>
      <p class="field-error" id="report-details-err" role="alert" ${e.details ? "" : "hidden"}>${e.details ? esc(t(e.details)) : ""}</p>
    </div>
    <p class="form-error" role="alert" ${r.formError ? "" : "hidden"}>${esc(r.formError === "rate" ? t("reportLimit") : t("reportError"))}</p>
    <div class="row wrap">
      <button type="submit" class="btn btn-primary">${esc(t("reportSend"))}</button>
      <button type="button" class="btn btn-soft" data-act="report-close">${esc(t("cancel"))}</button>
    </div>
  </form>`;
}

function renderReportPanel() {
  const slot = document.getElementById("report-slot");
  if (!slot) return;
  slot.innerHTML = state.report.open ? reportPanelHtml() : "";
}

async function submitReport(form) {
  const r = state.report;
  const reason = form.querySelector("#report-reason")?.value || "";
  const details = (form.querySelector("#report-details")?.value || "").trim();
  const errors = {};
  if (!reason) errors.reason = "errReportReason";
  if (details.length > 600) errors.details = "errReportDetails";
  r.reason = reason;
  r.details = details;
  r.errors = errors;
  r.formError = false;
  if (Object.keys(errors).length) {
    renderReportPanel();
    document.getElementById(errors.reason ? "report-reason" : "report-details")?.focus();
    return;
  }
  const button = form.querySelector('button[type="submit"]');
  if (button) {
    button.disabled = true;
    button.textContent = t("submitting");
  }
  try {
    const res = await fetch("/api/report", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: r.kind, listingId: r.listingId, experienceId: r.experienceId, reason, details }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.ok) {
      r.open = true;
      r.sent = true;
      r.errors = {};
      r.formError = false;
      renderReportPanel();
      return;
    }
    if (res.status === 400 && data.errors && typeof data.errors === "object") {
      const mapped = {};
      for (const field of ["reason", "details"]) {
        if (data.errors[field]) mapped[field] = data.errors[field];
      }
      if (Object.keys(mapped).length) {
        r.errors = mapped;
        renderReportPanel();
        return;
      }
    }
    r.errors = {};
    r.formError = res.status === 429 ? "rate" : "error";
    renderReportPanel();
  } catch {
    r.errors = {};
    r.formError = "error";
    renderReportPanel();
  }
}

// ── Shell and router ────────────────────────────────────────────────────────

const ROUTE_META = {
  "/": { render: exploreHtml, title: () => `${config.brand.name} · ${t("countyName")}` },
  "/surprise": { render: surpriseHtml, title: () => `${t("surpriseTitle")} · ${config.brand.name}` },
  "/deals": { render: dealsHtml, title: () => `${t("dealsTitle")} · ${config.brand.name}` },
  "/map": { render: mapHtml, title: () => `${t("mapTitle")} · ${config.brand.name}` },
  "/join": { render: joinHtml, title: () => `${t("joinTitle")} · ${t("countyName")}` },
  "/deal": { render: dealHtml, title: () => `${t("postDealTitle")} · ${config.brand.name}` },
  "/share": { render: shareHtml, title: () => `${t("shareTitle")} · ${config.brand.name}` },
  "/privacy": { render: privacyHtml, title: () => `${t("privacyTitle")} · ${config.brand.name}` },
  "/contact": { render: contactHtml, title: () => `${t("contactTitle")} · ${config.brand.name}` },
};

function normalizePath(path) {
  if (path === "/index.html") return "/";
  return path.length > 1 ? path.replace(/\/+$/, "") : path;
}

function navLink(href, iconName, label, path) {
  const current = href === "/" ? path === "/" : path.startsWith(href);
  return `<a href="${href}" data-link ${current ? 'aria-current="page"' : ""}>
    <span class="nav-ico">${icon(iconName, 22)}</span><span>${esc(label)}</span>
  </a>`;
}

function shellHtml(viewHtml, path) {
  return `<div class="app-shell" data-route="${esc(path)}">
    <header class="topbar">
      <div class="topbar-main">
        <a class="brand" href="/" data-link aria-label="${esc(config.brand.name)} — ${esc(config.brand.location)}">
          <img class="brand-logo" src="${esc(config.images.logo)}" alt="" width="44" height="44">
          <span class="brand-text">
            <span class="brand-name">${esc(config.brand.name)}</span>
            <span class="brand-loc">${esc(config.brand.location)}</span>
          </span>
        </a>
        <div class="lang-toggle" role="group" aria-label="${esc(t("language"))}">
          <button type="button" data-lang="en" aria-pressed="${state.lang === "en"}">English</button>
          <button type="button" data-lang="es" aria-pressed="${state.lang === "es"}">Español</button>
        </div>
      </div>
      ${state.model ? areaPickerHtml() : ""}
    </header>
    <p class="demo-banner">${esc(t(hasActiveSampleDeals() ? "demoBanner" : "demoBannerReal"))}</p>
    <main id="main" class="page">${viewHtml}</main>
    <footer class="site-footer">
      <p>${esc(t("footerData"))} <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors</a></p>
      <p>${esc(t("footerNote"))}</p>
      <p><a href="/deal" data-link>${esc(t("footerPostDeal"))}</a> · <a href="/join" data-link>${esc(t("footerListBusiness"))}</a> · <a href="/share" data-link>${esc(t("footerShare"))}</a></p>
      <p><a href="/privacy" data-link>${esc(t("footerPrivacy"))}</a> · <a href="/contact" data-link>${esc(t("footerContact"))}</a></p>
      ${canInstallNow() ? `<p><button type="button" class="footer-install" data-act="install-app">${icon("install", 16)}${esc(t("installApp"))}</button></p>` : ""}
    </footer>
    <nav class="bottom-nav" aria-label="${esc(t("navLabel"))}">
      ${navLink("/", "explore", t("navExplore"), path)}
      ${navLink("/surprise", "spark", t("navSurprise"), path)}
      ${navLink("/deals", "tag", t("navDeals"), path)}
      ${navLink("/map", "map", t("navMap"), path)}
    </nav>
  </div>`;
}

function applyConfigTheme() {
  const theme = config.theme || {};
  const mapVars = {
    accent: "--accent", accentStrong: "--accent-strong", accentInk: "--accent-ink",
    background: "--bg", surface: "--surface", ink: "--ink", muted: "--muted", line: "--line",
    dealInk: "--deal-ink", dealSurface: "--deal-bg", dealLine: "--deal-line",
    headerShade: "--header-shade", pinClosed: "--pin-closed", danger: "--danger",
  };
  for (const [key, cssVar] of Object.entries(mapVars)) {
    if (theme[key]) document.documentElement.style.setProperty(cssVar, theme[key]);
  }
}

function resetAreaTransientState() {
  state.limit = PAGE_SIZE;
  state.filters = { craving: null, price: null, vibe: null, openNow: false, openLate: false, query: "" };
  state.ask = { query: "", result: null };
  state.surprise = { craving: null, budget: null, vibe: null, pickId: null, relaxed: false, spinning: false };
}

function setArea(areaId) {
  if (!state.model) return;
  const area = getArea(areaId);
  if (!area || areaId === state.areaId) return;
  state.areaId = areaId;
  setDistances(areaId);
  resetAreaTransientState();
  closeDetail();
  renderRoute();
}

function renderRoute({ keepScroll = false } = {}) {
  const path = normalizePath(window.location.pathname);
  state.route = path;

  if (spinTimer) {
    clearTimeout(spinTimer);
    spinTimer = null;
    state.surprise.spinning = false;
  }
  if (map) {
    map.remove();
    map = null;
  }

  document.documentElement.lang = state.lang;
  const meta = ROUTE_META[path];
  document.title = meta ? meta.title() : `${t("notFoundTitle")} · ${config.brand.name}`;

  let viewHtml;
  if (!state.catalog) {
    viewHtml = state.loadError
      ? `<div class="panel empty-panel"><p>${esc(t("loadError"))}</p><button type="button" class="btn" data-act="reload">${esc(t("tryAgain"))}</button></div>`
      : `<div class="panel loading-panel" role="status"><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div><p>${esc(t("loadingSpots"))}</p></div>`;
  } else if (meta) {
    viewHtml = meta.render();
  } else {
    viewHtml = `${pageHead(t("notFoundTitle"), t("notFoundLede"))}
      <p><a class="btn btn-primary" href="/" data-link>${esc(t("backToExplore"))}</a></p>`;
  }

  app.innerHTML = shellHtml(viewHtml, path);
  applyConfigTheme();
  if (!keepScroll) window.scrollTo({ top: 0 });
  if (path === "/map" && state.catalog) initMap();
}

function navigate(path) {
  const next = normalizePath(path);
  if (next === state.route) {
    window.scrollTo({ top: 0, behavior: "smooth" });
    return;
  }
  if (next === "/share" || next.startsWith("/share?")) state.share.presetPending = true;
  try {
    window.history.pushState({}, "", next);
  } catch {
    window.location.href = next;
    return;
  }
  renderRoute();
}

function setLang(lang) {
  if (lang !== "en" && lang !== "es") return;
  if (lang === state.lang) return;
  if (state.route === "/join") {
    const draft = readJoinForm();
    if (draft) state.join.values = draft;
  }
  if (state.route === "/deal") {
    const draft = readDealForm();
    if (draft) state.deal.values = draft;
  }
  if (state.route === "/share") captureShareDraft();
  state.lang = lang;
  try { localStorage.setItem(LANG_KEY, lang); } catch { /* ignore */ }
  renderRoute({ keepScroll: true });
}

async function loadCatalog() {
  state.loadError = false;
  try {
    const res = await fetch("/api/catalog");
    if (!res.ok) throw new Error("load failed");
    const catalog = await res.json();
    state.catalog = catalog;
    state.model = buildModel(catalog);
    const areaIds = new Set(state.model.areas.map((a) => a.id));
    if (!state.areaId || !areaIds.has(state.areaId)) {
      state.areaId = areaIds.has(DEFAULT_AREA_ID) ? DEFAULT_AREA_ID : state.model.areas[0].id;
    }
    setDistances(state.areaId);
    state.loadError = false;
  } catch {
    state.loadError = true;
  }
  renderRoute({ keepScroll: true });
}

// ── Events ──────────────────────────────────────────────────────────────────

function onFilterClick(btn) {
  const kind = btn.dataset.filter;
  const raw = btn.dataset.value ?? "";
  const f = state.filters;
  if (kind === "craving") f.craving = f.craving === raw ? null : raw;
  else if (kind === "price") f.price = raw === "any" ? null : (f.price === Number(raw) ? null : Number(raw));
  else if (kind === "vibe") f.vibe = raw === "any" ? null : (f.vibe === raw ? null : raw);
  else if (kind === "openNow") f.openNow = !f.openNow;
  else if (kind === "openLate") f.openLate = !f.openLate;
  state.limit = PAGE_SIZE;
  syncFilterButtons();
  updateExploreResults();
}

function handleAction(action, el) {
  if (action === "clear-filters") {
    state.limit = PAGE_SIZE;
    state.filters = { craving: null, price: null, vibe: null, openNow: false, openLate: false, query: "" };
    const input = document.getElementById("search-input");
    if (input) input.value = "";
    syncFilterButtons();
    updateExploreResults();
  } else if (action === "show-more") {
    state.limit += PAGE_SIZE;
    updateExploreResults();
  } else if (action === "reload") {
    renderRoute({ keepScroll: true });
    loadCatalog();
  } else if (action === "close-sheet") {
    closeDetail();
  } else if (action === "directions") {
    const listing = byId(el.dataset.id || "");
    if (listing) openDirectionsChooser(listing);
  } else if (action === "close-directions") {
    closeDirectionsChooser();
  } else if (action === "switch-area") {
    setArea(el.dataset.value || "");
  } else if (action === "ask-try") {
    const q = el.dataset.q || "";
    const input = document.getElementById("ask-input");
    if (input) input.value = q;
    state.ask.query = q;
    state.ask.result = runAskQuery(q);
    if (state.ask.result?.surprise) {
      state.ask.result = null;
      navigate("/surprise");
      return;
    }
    updateExploreResults();
  } else if (action === "surprise-spin") {
    runSurprise();
  } else if (action === "join-reset") {
    state.join = { errors: {}, values: null, done: false, formError: false };
    renderRoute();
    window.scrollTo({ top: 0 });
  } else if (action === "deal-reset") {
    state.deal = { errors: {}, values: null, done: false, formError: false };
    renderRoute();
    window.scrollTo({ top: 0 });
  } else if (action === "share-tab") {
    captureShareDraft();
    const next = el.dataset.value === "business" ? "business" : "experience";
    if (state.share.tab !== next) {
      // Old errors belong to fields the person may have fixed since.
      const current = state.share.tab === "business" ? state.share.biz : state.share.exp;
      current.errors = {};
      current.formError = false;
      state.share.tab = next;
      renderRoute({ keepScroll: true });
    }
  } else if (action === "share-exp-reset") {
    state.share.exp = { errors: {}, values: null, done: false, formError: false };
    state.share.tab = "experience";
    renderRoute();
    window.scrollTo({ top: 0 });
  } else if (action === "share-biz-reset") {
    state.share.biz = { errors: {}, values: null, done: false, formError: false };
    state.share.tab = "business";
    renderRoute();
    window.scrollTo({ top: 0 });
  } else if (action === "report-open") {
    const kind = el.dataset.kind === "experience" ? "experience" : "place";
    state.report = {
      open: true, kind, listingId: el.dataset.id || "", experienceId: el.dataset.exp || "",
      reason: "", details: "", errors: {}, formError: false, sent: false,
    };
    renderReportPanel();
    const select = document.getElementById("report-reason");
    if (select) {
      select.focus();
      select.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  } else if (action === "report-close") {
    state.report.open = false;
    renderReportPanel();
    sheetRoot.querySelector('[data-act="report-open"]')?.focus();
  } else if (action === "install-app") {
    promptInstall();
  } else if (action === "contact-reset") {
    state.contact = { errors: {}, values: null, done: false, formError: false };
    renderRoute();
    window.scrollTo({ top: 0 });
  }
}

document.addEventListener("change", (event) => {
  const el = event.target;
  if (el instanceof HTMLSelectElement && el.id === "area-select") {
    setArea(el.value);
    return;
  }
  if (el instanceof HTMLSelectElement && el.id === "deal-area") {
    const place = document.getElementById("deal-place");
    if (place) place.innerHTML = dealPlaceOptions(el.value, "");
    if (state.deal.values) {
      state.deal.values.area = el.value;
      state.deal.values.listingId = "";
    }
  }
  if (el instanceof HTMLSelectElement && el.id === "se-area") {
    const place = document.getElementById("se-place");
    if (place) place.innerHTML = dealPlaceOptions(el.value, "", "chooseSharePlace");
    if (state.share.exp.values) {
      state.share.exp.values.area = el.value;
      state.share.exp.values.listingId = "";
    }
  }
});

document.addEventListener("click", (event) => {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;

  const link = target.closest("a[data-link]");
  if (link && !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0)) {
    event.preventDefault();
    closeDetail();
    navigate(link.getAttribute("href"));
    return;
  }

  const langBtn = target.closest("[data-lang]");
  if (langBtn) {
    setLang(langBtn.dataset.lang);
    return;
  }

  const openBtn = target.closest("[data-open]");
  if (openBtn) {
    openDetail(openBtn.dataset.open);
    return;
  }

  const modeBtn = target.closest("[data-mode]");
  if (modeBtn) {
    const next = modeBtn.dataset.mode;
    if (state.mode !== next) {
      state.mode = next;
      state.limit = PAGE_SIZE;
      refreshExploreAfterAreaChange();
      if (next === "ask") document.getElementById("ask-input")?.focus();
    }
    return;
  }

  const filterBtn = target.closest("[data-filter]");
  if (filterBtn) {
    onFilterClick(filterBtn);
    return;
  }

  const surBtn = target.closest("[data-surprise]");
  if (surBtn) {
    const kind = surBtn.dataset.surprise;
    const raw = surBtn.dataset.value ?? "";
    const value = kind === "budget" ? (raw === "" ? null : Number(raw)) : (raw === "" ? null : raw);
    const current = state.surprise[kind];
    state.surprise[kind] = current === value ? null : value;
    state.surprise.pickId = null;
    state.surprise.relaxed = false;
    renderRoute({ keepScroll: true });
    return;
  }

  const actBtn = target.closest("[data-act]");
  if (actBtn) {
    handleAction(actBtn.dataset.act, actBtn);
  }
});

document.addEventListener("submit", (event) => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  if (form.matches('[data-form="ask"]')) {
    event.preventDefault();
    const input = form.querySelector("#ask-input");
    const q = (input?.value || "").trim();
    state.ask.query = input?.value || "";
    state.ask.result = q ? runAskQuery(q) : null;
    if (state.ask.result?.surprise) {
      state.ask.result = null;
      navigate("/surprise");
      return;
    }
    updateExploreResults();
  } else if (form.id === "join-form") {
    event.preventDefault();
    submitJoin(form);
  } else if (form.id === "deal-form") {
    event.preventDefault();
    submitDeal(form);
  } else if (form.id === "share-exp-form") {
    event.preventDefault();
    submitShare(form, "experience");
  } else if (form.id === "share-biz-form") {
    event.preventDefault();
    submitShare(form, "business");
  } else if (form.id === "report-form") {
    event.preventDefault();
    submitReport(form);
  } else if (form.id === "contact-form") {
    event.preventDefault();
    submitContact(form);
  }
});

document.addEventListener("input", (event) => {
  const el = event.target;
  if (!(el instanceof HTMLElement)) return;
  if (el.id === "search-input") {
    state.filters.query = el.value;
    state.limit = PAGE_SIZE;
    updateExploreResults();
  } else if (el.id === "ask-input") {
    state.ask.query = el.value;
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !closeDirectionsChooser()) closeDetail();
});

window.addEventListener("popstate", () => {
  closeDetail();
  if (normalizePath(window.location.pathname) === "/share") state.share.presetPending = true;
  renderRoute();
});

// ── Install app (shown when the browser offers it) ──────────────────────────

function promptInstall() {
  const promptEvent = state.installPrompt;
  if (!promptEvent) return;
  state.installPrompt = null;
  try {
    promptEvent.prompt();
  } catch { /* ignore */ }
  Promise.resolve(promptEvent.userChoice).catch(() => {}).finally(() => {
    if (state.catalog) renderRoute({ keepScroll: true });
  });
}

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  state.installPrompt = event;
  if (state.catalog) renderRoute({ keepScroll: true });
});

window.addEventListener("appinstalled", () => {
  state.installPrompt = null;
  if (state.catalog) renderRoute({ keepScroll: true });
});

// ── Start ───────────────────────────────────────────────────────────────────

applyConfigTheme();
renderRoute();
loadCatalog();

// Offline files and faster loads. No action when service workers are not supported.
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  });
}
