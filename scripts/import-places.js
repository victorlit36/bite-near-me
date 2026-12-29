#!/usr/bin/env node
// Bite Near Me place importer.
//
// Reads a CSV of places and writes the app's places data file (data/places.json).
// No packages needed. Node 18+.
//
// CSV columns:
//   name, category, cuisine, neighborhood, address, city, latitude, longitude,
//   opening_hours, website, phone, source
//
// Usage:
//   node scripts/import-places.js path/to/places.csv            (replace all places)
//   node scripts/import-places.js path/to/places.csv --merge    (add to current places)
//   node scripts/import-places.js path/to/places.csv --merge --dry-run
//   npm run import -- path/to/places.csv --merge
//
// Options:
//   --merge            Keep the places that are already in the output file.
//                      Deals that point to kept places stay active.
//   --out <file>       Write to another file (default: data/places.json).
//   --areas <file>     Area list to use (default: data/areas.json).
//   --dry-run          Read the CSV and print the summary. Write nothing.
//   --help             Show this text.
//
// What it does:
//   - Skips rows with a blank name.
//   - Cleans text (trims spaces, collapses repeated spaces).
//   - Removes duplicates (same name + address, or same name + city + close
//     coordinates, or same name + phone). When duplicates differ, blank fields
//     are filled from the later row.
//   - Assigns each place to an area (zone) using neighborhood, then city, then
//     the nearest area center. Rows that cannot be placed are skipped.
//   - Keeps only real coordinates (numbers inside San Diego County). A place
//     with missing coordinates is kept, but it gets no distance and no map pin.
//   - Never invents prices, hours, photos, ratings, or deals.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_OUT = path.join(ROOT, "data", "places.json");
const DEFAULT_AREAS = path.join(ROOT, "data", "areas.json");

const CSV_COLUMNS = [
  "name", "category", "cuisine", "neighborhood", "address", "city",
  "latitude", "longitude", "opening_hours", "website", "phone", "source",
];
const REQUIRED_COLUMNS = ["name", "category", "address", "city", "latitude", "longitude"];

// San Diego County bounding box (a little loose on purpose).
const COUNTY_BOX = { minLat: 32.45, maxLat: 33.6, minLng: -117.75, maxLng: -116.0 };

// ── Small helpers ───────────────────────────────────────────────────────────

function parseArgs(argv) {
  const args = { csv: null, out: DEFAULT_OUT, areas: DEFAULT_AREAS, merge: false, dryRun: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--merge") args.merge = true;
    else if (a === "--dry-run") args.dryRun = true;
    else if (a === "--help" || a === "-h") args.help = true;
    else if (a === "--out") args.out = path.resolve(argv[++i] || "");
    else if (a === "--areas") args.areas = path.resolve(argv[++i] || "");
    else if (a.startsWith("--")) throw new Error(`Unknown option: ${a}`);
    else if (!args.csv) args.csv = path.resolve(a);
    else throw new Error(`Unexpected extra argument: ${a}`);
  }
  return args;
}

function cleanText(value) {
  return String(value ?? "")
    .replace(/^\uFEFF/, "")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function norm(value) {
  return cleanText(value)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normAddress(value) {
  // Drop a trailing ", City, CA 91950" so a guide address matches the same
  // street address from OpenStreetMap (for example "1635 Sweetwater Rd").
  const street = cleanText(value).replace(/,\s*[^,]+,\s*CA\s+\d{5}(?:-\d{4})?\s*$/i, "");
  return norm(street)
    .replace(/\bstreet\b/g, "st")
    .replace(/\bavenue\b/g, "ave")
    .replace(/\bboulevard\b/g, "blvd")
    .replace(/\broad\b/g, "rd")
    .replace(/\bdrive\b/g, "dr")
    .replace(/\blane\b/g, "ln")
    .replace(/\bsuite\b/g, "ste")
    .replace(/\bunit\b/g, "ste");
}

function slugify(value) {
  return norm(value).replace(/\s+/g, "-") || "place";
}

function haversineMiles(lat1, lng1, lat2, lng2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const R = 3958.8;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

// ── CSV reader (handles quotes, commas and new lines inside quotes) ─────────

function parseCsv(text) {
  const src = String(text ?? "").replace(/^\uFEFF/, "");
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }
  // Drop rows that are completely empty.
  return rows.filter((r) => r.some((c) => cleanText(c) !== ""));
}

function rowsToObjects(rows) {
  if (!rows.length) return { headers: [], objects: [] };
  const headers = rows[0].map((h) => cleanText(h).toLowerCase().replace(/[\s-]+/g, "_"));
  const objects = rows.slice(1).map((r) => {
    const obj = {};
    headers.forEach((h, i) => {
      if (h) obj[h] = r[i] ?? "";
    });
    return obj;
  });
  return { headers, objects };
}

// ── Data cleanup ────────────────────────────────────────────────────────────

function parseCoordinate(value, kind) {
  const text = cleanText(value);
  if (!text) return null;
  const n = Number(text);
  if (!Number.isFinite(n)) return null;
  if (kind === "lat" && (n < COUNTY_BOX.minLat || n > COUNTY_BOX.maxLat)) return null;
  if (kind === "lng" && (n < COUNTY_BOX.minLng || n > COUNTY_BOX.maxLng)) return null;
  return n;
}

function cleanWebsite(value) {
  const text = cleanText(value);
  if (!text) return "";
  if (/^https?:\/\/\S+$/i.test(text)) return text;
  if (/^[\w.-]+\.[a-z]{2,}(?:\/\S*)?$/i.test(text)) return `https://${text}`;
  return "";
}

function splitTags(value) {
  return cleanText(value)
    .split(/[,/;|]+/)
    .map((s) => slugify(s))
    .filter((s) => s && s !== "place");
}

const CRAVING_RULES = [
  ["tacos", /taco|taqueria|birria|adobada|carnitas|carne asada/],
  ["burritos", /burrito|torta\b/],
  ["burgers", /burger|hamburgues/],
  ["mariscos", /marisco|seafood|ceviche|oyster|ostion|shrimp|camarones|crab|cangrejo|fish\b|pescado|marlin|tostada de/],
  ["pho", /\bpho\b|vietnamese|noodle soup/],
  ["filipino", /filipino|filipina|lumpia|adobo|lechon|pancit|sinigang|sisig|kare|halo.?halo|silog|tinola|dinuguan/],
  ["pizza", /pizza|pizzeria/],
  ["wings", /\bwings?\b|fried chicken|pollo frito|alitas|hot chicken/],
  ["sushi", /sushi|sashimi|omakase|izakaya|japanese|ramen|teriyaki|hand roll/],
  ["breakfast", /breakfast|brunch|pancake|waffle|bagel|desayuno|chilaquiles|omelet/],
  ["coffee-boba", /coffee|\bcafe\b|espresso|latte|boba|milk tea|tea house|roaster/],
  ["bakery-desserts", /bakery|bakehouse|bakeshop|panaderia|pastry|pastries|dessert|ice cream|gelato|donut|cupcake|\bcake\b|churro|sweet shop/],
];

const CATEGORY_RULES = [
  [/mexican|mexicana|taqueria/, ["tacos", "burritos"]],
  [/seafood|marisco/, ["mariscos"]],
  [/vietnamese/, ["pho"]],
  [/filipino/, ["filipino"]],
  [/pizza/, ["pizza"]],
  [/japanese|sushi/, ["sushi"]],
  [/burger/, ["burgers"]],
  [/chicken|wing/, ["wings"]],
  [/breakfast/, ["breakfast"]],
  [/coffee|cafe/, ["coffee-boba"]],
  [/bakery|dessert|ice cream/, ["bakery-desserts"]],
];

function deriveCravings(name, category, cuisine) {
  const ids = new Set();
  const cat = norm(category);
  for (const [pattern, add] of CATEGORY_RULES) {
    if (pattern.test(cat)) add.forEach((id) => ids.add(id));
  }
  const text = norm(`${name} ${cuisine}`);
  for (const [id, pattern] of CRAVING_RULES) {
    if (pattern.test(text)) ids.add(id);
  }
  return [...ids];
}

function isTruck(name, category, cuisine) {
  return /food\s*truck|\btruck\b|lonchera/i.test(`${name} ${category} ${cuisine}`);
}

function nearestArea(lat, lng, areas) {
  let best = null;
  for (const a of areas) {
    const d = haversineMiles(lat, lng, a.lat, a.lng);
    if (!best || d < best.dist) best = { area: a, dist: d };
  }
  return best;
}

function assignArea(row, areas) {
  const city = norm(row.city);
  const hood = norm(row.neighborhood);
  const lat = parseCoordinate(row.latitude, "lat");
  const lng = parseCoordinate(row.longitude, "lng");

  // 1. Neighborhood word. Only areas that list this city (or all areas when no city is given).
  //    The longest matching keyword wins, so every place lands in exactly one area.
  if (hood) {
    let best = null;
    let bestLen = 0;
    for (const a of areas) {
      const cityOk = !city || (a.cities || []).some((c) => norm(c) === city);
      if (!cityOk) continue;
      for (const kw of a.neighborhoods || []) {
        const k = norm(kw);
        if (!k) continue;
        if ((hood === k || hood.includes(k) || k.includes(hood)) && k.length > bestLen) {
          best = a;
          bestLen = k.length;
        }
      }
    }
    if (best) return { areaId: best.id, how: "neighborhood" };
  }

  // 2. City name that is exactly an area name (San Diego, Chula Vista, La Mesa, Vista, ...).
  if (city) {
    const exact = areas.filter((a) => norm(a.name) === city);
    if (exact.length) return { areaId: exact[0].id, how: "city" };
  }

  // 3. A city value that is really a neighborhood name (for example "La Jolla" or "Pacific Beach").
  //    Only whole-word happens: the city must equal or contain the keyword.
  if (city && city !== "san diego") {
    let best = null;
    let bestLen = 0;
    for (const a of areas) {
      for (const kw of a.neighborhoods || []) {
        const k = norm(kw);
        if (!k) continue;
        if ((city === k || city.includes(k)) && k.length > bestLen) {
          best = a;
          bestLen = k.length;
        }
      }
    }
    if (best) return { areaId: best.id, how: "city-hood" };
  }

  // 4. Area whose cities list has this city, when only one area lists it.
  if (city && city !== "san diego") {
    const cityMatches = areas.filter((a) => (a.cities || []).some((c) => norm(c) === city));
    if (cityMatches.length === 1) return { areaId: cityMatches[0].id, how: "city" };
  }

  // 5. Other San Diego city places (no listed neighborhood): the general San Diego area.
  if (city === "san diego") {
    const generic = areas.find((a) => a.id === "san-diego") || areas.find((a) => norm(a.name) === "san diego");
    if (generic) return { areaId: generic.id, how: "city" };
  }

  // 6. Unknown or missing city: the nearest area center.
  if (lat !== null && lng !== null) {
    const near = nearestArea(lat, lng, areas);
    if (near) return { areaId: near.area.id, how: "nearest" };
  }

  return null;
}

function makeListing(row, areaId, usedIds) {
  const name = cleanText(row.name);
  const category = cleanText(row.category) || "Restaurant";
  const cuisine = cleanText(row.cuisine);
  const neighborhood = cleanText(row.neighborhood);
  const city = cleanText(row.city);
  const address = cleanText(row.address);
  const lat = parseCoordinate(row.latitude, "lat");
  const lng = parseCoordinate(row.longitude, "lng");
  const hours = cleanText(row.opening_hours);
  const website = cleanWebsite(row.website);
  const phone = cleanText(row.phone);
  const source = cleanText(row.source);
  const truck = isTruck(name, category, cuisine);

  const base = `${slugify(name)}-${slugify(neighborhood || city || areaId)}`;
  let id = base;
  let n = 2;
  while (usedIds.has(id)) {
    id = `${base}-${n}`;
    n++;
  }
  usedIds.add(id);

  const tags = new Set(splitTags(category));
  splitTags(cuisine).forEach((tag) => tags.add(tag));
  if (truck) tags.add("food-truck");

  return {
    id,
    name,
    category,
    cuisine,
    neighborhood,
    city,
    address,
    lat,
    lng,
    area: areaId,
    hours,
    website,
    phone,
    instagram: "",
    description: "",
    description_es: "",
    price_level: null,
    photo: "",
    photo_credit: "",
    photo_source: "",
    source,
    tags: [...tags],
    craving_ids: deriveCravings(name, category, cuisine),
    vibe_tags: [],
  };
}

// Keys used to find duplicates.
function dedupeKeys(listing) {
  const keys = [];
  const name = norm(listing.name);
  const address = normAddress(listing.address);
  const city = norm(listing.city);
  if (name && address) keys.push(`addr|${name}|${address}`);
  if (name && Number.isFinite(listing.lat) && Number.isFinite(listing.lng)) {
    // Keep the key even when the city is blank, so a re-import of the same
    // OpenStreetMap list matches these places instead of adding them again.
    keys.push(`geo|${name}|${city}|${listing.lat.toFixed(3)}|${listing.lng.toFixed(3)}`);
  }
  const phone = String(listing.phone || "").replace(/\D/g, "");
  if (name && phone.length >= 7) keys.push(`phone|${name}|${phone.slice(-10)}`);
  return keys;
}

function mergeBlanks(target, extra) {
  let changed = false;
  for (const field of ["category", "cuisine", "neighborhood", "address", "city", "hours", "website", "phone", "source", "area"]) {
    const cur = cleanText(target[field]);
    const next = cleanText(extra[field]);
    const emptyCur = !cur || cur === "Restaurant";
    if (next && emptyCur && next !== cur) {
      target[field] = next;
      changed = true;
    } else if (field === "hours" && next && next.length > cur.length && cur) {
      // Keep the longer hours text when one row has more detail.
      target.hours = next;
      changed = true;
    }
  }
  if ((!Number.isFinite(target.lat) || !Number.isFinite(target.lng)) && Number.isFinite(extra.lat) && Number.isFinite(extra.lng)) {
    target.lat = extra.lat;
    target.lng = extra.lng;
    changed = true;
  }
  return changed;
}

// ── Main ────────────────────────────────────────────────────────────────────

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.csv) {
    const text = fs.readFileSync(fileURLToPath(import.meta.url), "utf8");
    const header = text.split("\n").filter((line) => line.startsWith("//")).map((line) => line.replace(/^\/\/ ?/, ""));
    console.log(header.join("\n"));
    process.exit(args.help ? 0 : 1);
  }
  if (!fs.existsSync(args.csv)) throw new Error(`CSV file not found: ${args.csv}`);
  if (!fs.existsSync(args.areas)) throw new Error(`Areas file not found: ${args.areas}`);

  const areas = JSON.parse(fs.readFileSync(args.areas, "utf8"));
  if (!Array.isArray(areas) || !areas.length) throw new Error(`No areas found in ${args.areas}`);
  const areaIds = new Set(areas.map((a) => a.id));

  // Base file: the output file if it exists, otherwise the current app data file.
  const baseFile = fs.existsSync(args.out) ? args.out : DEFAULT_OUT;
  const base = fs.existsSync(baseFile) ? JSON.parse(fs.readFileSync(baseFile, "utf8")) : {};

  const raw = fs.readFileSync(args.csv, "utf8");
  const rows = parseCsv(raw);
  const { headers, objects } = rowsToObjects(rows);
  const missingRequired = REQUIRED_COLUMNS.filter((c) => !headers.includes(c));
  if (missingRequired.length) {
    throw new Error(`CSV is missing required columns: ${missingRequired.join(", ")}. Found: ${headers.join(", ") || "(none)"}`);
  }
  const missingOptional = CSV_COLUMNS.filter((c) => !REQUIRED_COLUMNS.includes(c) && !headers.includes(c));

  const stats = {
    csvRows: objects.length,
    imported: 0,
    blankName: 0,
    duplicates: 0,
    duplicatesMerged: 0,
    skippedNoArea: 0,
    skippedNoCoords: 0,
    byArea: {},
    byHow: { neighborhood: 0, city: 0, "city-hood": 0, nearest: 0 },
  };

  const listings = [];
  const byKey = new Map();
  const usedIds = new Set();

  function indexListing(listing) {
    for (const key of dedupeKeys(listing)) byKey.set(key, listing);
  }

  if (args.merge) {
    for (const l of Array.isArray(base.listings) ? base.listings : []) {
      const kept = { ...l };
      if (!areaIds.has(kept.area)) {
        const guess = assignArea({ city: kept.city || "", neighborhood: kept.neighborhood || "", latitude: kept.lat, longitude: kept.lng }, areas);
        if (guess) kept.area = guess.areaId;
      }
      listings.push(kept);
      usedIds.add(kept.id);
      indexListing(kept);
    }
  }

  for (const row of objects) {
    const name = cleanText(row.name);
    if (!name || !/[a-z0-9]/i.test(name)) {
      stats.blankName++;
      continue;
    }
    const placed = assignArea(row, areas);
    if (!placed) {
      stats.skippedNoArea++;
      continue;
    }
    const listing = makeListing(row, placed.areaId, usedIds);
    const keys = dedupeKeys(listing);
    const existing = keys.map((k) => byKey.get(k)).find(Boolean);

    if (existing) {
      stats.duplicates++;
      if (mergeBlanks(existing, listing)) stats.duplicatesMerged++;
      indexListing(existing);
      continue;
    }

    if (!Number.isFinite(listing.lat) || !Number.isFinite(listing.lng)) stats.skippedNoCoords++;
    listings.push(listing);
    indexListing(listing);
    stats.byArea[listing.area] = (stats.byArea[listing.area] || 0) + 1;
    stats.byHow[placed.how] = (stats.byHow[placed.how] || 0) + 1;
    stats.imported++;
  }

  // Keep only deals that still point at a place in the new list.
  const keptIds = new Set(listings.map((l) => l.id));
  const existingDeals = Array.isArray(base.deals) ? base.deals : [];
  const deals = args.merge
    ? existingDeals
    : existingDeals.filter((d) => keptIds.has(d.listing_id) && d.source !== "sample");

  const output = {
    listings,
    deals,
    cravings: base.cravings || [],
    phrases: base.phrases || { entries: [], ambiguous: [] },
  };
  // Keep any extra top-level keys from the base file (for example "origin").
  for (const key of Object.keys(base)) {
    if (!(key in output)) output[key] = base[key];
  }

  const perArea = areas.map((a) => `${a.name}: ${listings.filter((l) => l.area === a.id).length}`);

  console.log("Bite Near Me importer");
  console.log(`  CSV:            ${args.csv}`);
  console.log(`  Output:         ${args.out}${args.dryRun ? " (dry run, nothing written)" : ""}`);
  console.log(`  Mode:           ${args.merge ? "merge with existing places" : "replace all places"}`);
  if (missingOptional.length) console.log(`  Missing optional columns (treated as blank): ${missingOptional.join(", ")}`);
  console.log(`  CSV rows:       ${stats.csvRows}`);
  console.log(`  Added:          ${stats.imported}`);
  console.log(`  Deals kept:     ${deals.filter((d) => d.active).length} active`);
  console.log(`  Blank name:     ${stats.blankName} skipped`);
  console.log(`  Duplicates:     ${stats.duplicates} removed (${stats.duplicatesMerged} filled in missing fields)`);
  console.log(`  No area match:  ${stats.skippedNoArea} skipped`);
  console.log(`  No coordinates: ${stats.skippedNoCoords} kept without distance or map pin`);
  console.log(`  Area match by:  neighborhood ${stats.byHow.neighborhood}, city ${stats.byHow.city}, city-as-neighborhood ${stats.byHow["city-hood"] || 0}, nearest ${stats.byHow.nearest}`);
  if (args.merge) console.log(`  Kept existing:  ${listings.length - stats.imported}`);
  console.log(`  Places per area: ${perArea.join(" | ")}`);
  console.log(`  Total places:   ${listings.length}`);

  if (args.dryRun) return;

  fs.mkdirSync(path.dirname(args.out), { recursive: true });
  if (fs.existsSync(args.out)) {
    const backup = args.out.replace(/\.json$/i, "") + ".backup.json";
    fs.copyFileSync(args.out, backup);
    console.log(`  Backup:         ${backup}`);
  }
  const tmp = `${args.out}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(output, null, 1));
  fs.renameSync(tmp, args.out);
  console.log("  Done. Restart the server if it is running.");
}

try {
  main();
} catch (err) {
  console.error(`Import failed: ${err.message}`);
  process.exit(1);
}
