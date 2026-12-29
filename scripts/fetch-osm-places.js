#!/usr/bin/env node
// Build a CSV of food places in San Diego County from OpenStreetMap (Overpass API).
// No packages needed. Node 18+.
//
// Output CSV columns (same shape as the app importer):
//   name, category, cuisine, neighborhood, address, city, latitude, longitude,
//   opening_hours, website, phone, source
//
// Usage:
//   node scripts/fetch-osm-places.js                 (fetch live, write data/osm-places.csv)
//   node scripts/fetch-osm-places.js --out data/osm-places.csv
//   node scripts/fetch-osm-places.js --raw-dir /tmp  (reuse cached Overpass JSON in that folder)
//   npm run fetch-osm -- --out data/osm-places.csv
//
// What it does:
//   1. Asks the free Overpass API for food and drink places inside the
//      San Diego County boundary (restaurant, cafe, fast_food, bakery, bar, pub,
//      ice_cream, food_court, food truck / street vendor, plus food shops such as
//      bakery, deli, coffee, tea, pastry, confectionery and ice cream shops).
//   2. Drops places with a blank name.
//   3. Drops bars and pubs that have no food tag (no "cuisine" and no "food" tag).
//   4. Fills a missing city from the OSM city boundary that contains the place.
//   5. Fills a missing neighborhood from the nearest OSM suburb or quarter name (within 2.5 km).
//   6. Drops exact duplicates (same name + same address/city, same phone, or the
//      same spot within 75 m when their addresses do not conflict).
//   7. Writes the CSV. Source is the OpenStreetMap element link.
//
// Data © OpenStreetMap contributors, ODbL 1.0. https://www.openstreetmap.org/copyright
// The script uses only free public services. No API key.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_OUT = path.join(ROOT, "data", "osm-places.csv");
const UA = "BiteNearMeDataBuild/1.0 (San Diego food guide; local script)";
const OVERPASS_URLS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];

const COUNTY_AREA = 'area["boundary"="administrative"]["admin_level"="6"]["name"="San Diego County"]->.c;';

const QUERIES = {
  "places.json": `[out:json][timeout:300];${COUNTY_AREA}
(
  nwr["amenity"~"^(restaurant|cafe|fast_food|bakery|bar|pub|ice_cream|food_court|food_truck|street_vendor)$"](area.c);
  nwr["shop"~"^(bakery|ice_cream|pastry|coffee|tea|food|deli|confectionery|frozen_yogurt)$"](area.c);
);
out center tags;`,
  "cities.json": `[out:json][timeout:240];${COUNTY_AREA}
rel["boundary"="administrative"]["admin_level"="8"](area.c);
out geom;`,
  "suburbs.json": `[out:json][timeout:180];${COUNTY_AREA}
nwr["place"~"^(suburb|quarter)$"](area.c);
out center tags;`,
};

// ── Helpers ─────────────────────────────────────────────────────────────────

function parseArgs(argv) {
  const args = { out: DEFAULT_OUT, rawDir: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") args.help = true;
    else if (a === "--out") args.out = path.resolve(argv[++i] || "");
    else if (a === "--raw-dir") args.rawDir = path.resolve(argv[++i] || "");
    else throw new Error(`Unknown option: ${a}`);
  }
  return args;
}

function cleanText(value) {
  return String(value ?? "")
    .replace(/^[\uFEFF]/, "")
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
  return norm(value)
    .replace(/\bstreet\b/g, "st")
    .replace(/\bavenue\b/g, "ave")
    .replace(/\bboulevard\b/g, "blvd")
    .replace(/\broad\b/g, "rd")
    .replace(/\bdrive\b/g, "dr")
    .replace(/\blane\b/g, "ln")
    .replace(/\bsuite\b/g, "ste")
    .replace(/\bunit\b/g, "ste");
}

function titleCase(value) {
  const s = cleanText(value).replace(/_/g, " ");
  if (!s) return "";
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function haversineKm(lat1, lng1, lat2, lng2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const R = 6371.0;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function overpass(query, cacheFile) {
  if (cacheFile && fs.existsSync(cacheFile) && fs.statSync(cacheFile).size > 100) {
    return JSON.parse(fs.readFileSync(cacheFile, "utf8"));
  }
  let lastErr = null;
  for (let attempt = 0; attempt < 8; attempt++) {
    const url = OVERPASS_URLS[attempt % OVERPASS_URLS.length];
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "User-Agent": UA, Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ data: query }).toString(),
        signal: AbortSignal.timeout(240000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      const data = JSON.parse(text);
      if (!Array.isArray(data.elements)) throw new Error("no elements in response");
      if (cacheFile) {
        fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
        fs.writeFileSync(cacheFile, text);
      }
      return data;
    } catch (err) {
      lastErr = err;
      const wait = 6 + attempt * 6;
      console.error(`  Overpass try ${attempt + 1} failed (${err.message}). Waiting ${wait}s...`);
      await sleep(wait * 1000);
    }
  }
  throw new Error(`Overpass API failed: ${lastErr ? lastErr.message : "unknown error"}`);
}

// ── City boundary polygons ──────────────────────────────────────────────────

// Join way segments into closed rings.
function ringsOf(rel) {
  const segs = [];
  for (const m of rel.members || []) {
    if (m.type !== "way" || !Array.isArray(m.geometry)) continue;
    const pts = m.geometry.filter(Boolean).map((p) => [p.lat, p.lon]);
    if (pts.length >= 2) segs.push(pts);
  }
  const rings = [];
  while (segs.length) {
    let cur = segs.shift();
    let joined = true;
    while (joined && cur[0][0] !== cur[cur.length - 1][0] || cur[0][1] !== cur[cur.length - 1][1]) {
      joined = false;
      for (let i = 0; i < segs.length; i++) {
        const s = segs[i];
        const a = cur[0];
        const b = cur[cur.length - 1];
        const s0 = s[0];
        const s1 = s[s.length - 1];
        if (s0[0] === b[0] && s0[1] === b[1]) { cur = cur.concat(s.slice(1)); segs.splice(i, 1); joined = true; break; }
        if (s1[0] === b[0] && s1[1] === b[1]) { cur = cur.concat(s.slice(0, -1).reverse()); segs.splice(i, 1); joined = true; break; }
        if (s1[0] === a[0] && s1[1] === a[1]) { cur = s.concat(cur.slice(1)); segs.splice(i, 1); joined = true; break; }
        if (s0[0] === a[0] && s0[1] === a[1]) { cur = s.slice().reverse().concat(cur.slice(1)); segs.splice(i, 1); joined = true; break; }
      }
    }
    rings.push(cur);
  }
  return rings;
}

function buildCityPolys(cityEls) {
  const polys = [];
  for (const rel of cityEls) {
    const name = cleanText(rel.tags?.name);
    if (!name) continue;
    const rings = ringsOf(rel);
    if (!rings.length) continue;
    let minLat = 90, maxLat = -90, minLng = 180, maxLng = -180;
    for (const ring of rings) {
      for (const [la, lo] of ring) {
        if (la < minLat) minLat = la;
        if (la > maxLat) maxLat = la;
        if (lo < minLng) minLng = lo;
        if (lo > maxLng) maxLng = lo;
      }
    }
    polys.push({ name, rings, bbox: [minLat, maxLat, minLng, maxLng] });
  }
  return polys;
}

function pointInPoly(lat, lng, poly) {
  const [minLat, maxLat, minLng, maxLng] = poly.bbox;
  if (lat < minLat || lat > maxLat || lng < minLng || lng > maxLng) return false;
  let inside = false;
  for (const ring of poly.rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [yi, xi] = ring[i];
      const [yj, xj] = ring[j];
      if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

// ── OpenStreetMap element → CSV row ─────────────────────────────────────────

const AMENITY_CATEGORY = {
  restaurant: "Restaurant",
  cafe: "Cafe",
  fast_food: "Fast food",
  bakery: "Bakery",
  bar: "Bar",
  pub: "Pub",
  ice_cream: "Ice cream",
  food_court: "Food court",
  food_truck: "Food trucks",
  street_vendor: "Food trucks",
};

const SHOP_CATEGORY = {
  bakery: "Bakery",
  pastry: "Bakery",
  confectionery: "Dessert",
  ice_cream: "Ice cream",
  frozen_yogurt: "Ice cream",
  coffee: "Cafe",
  tea: "Cafe",
  smoothie: "Cafe",
  deli: "Deli",
  food: "Deli",
};

function coordsOf(el) {
  if (Number.isFinite(el.lat) && Number.isFinite(el.lon)) return [el.lat, el.lon];
  const c = el.center || {};
  if (Number.isFinite(c.lat) && Number.isFinite(c.lon)) return [c.lat, c.lon];
  return [null, null];
}

function categoryOf(tags) {
  const amenity = cleanText(tags.amenity);
  if (AMENITY_CATEGORY[amenity]) return AMENITY_CATEGORY[amenity];
  const shop = cleanText(tags.shop);
  if (SHOP_CATEGORY[shop]) return SHOP_CATEGORY[shop];
  return "";
}

function hasFoodTag(tags) {
  const cuisine = cleanText(tags.cuisine);
  const food = cleanText(tags.food).toLowerCase();
  return Boolean(cuisine) || (Boolean(food) && !["no", "none", "false"].includes(food));
}

function formatCuisine(tags) {
  let raw = cleanText(tags.cuisine);
  if (!raw) return "";
  raw = raw.split(";").map(cleanText).filter((v) => v && !/^(yes|no|none|unknown)$/i.test(v));
  const out = [];
  for (const part of raw) {
    const t = titleCase(part);
    if (t && !out.includes(t)) out.push(t);
    if (out.length >= 5) break;
  }
  return out.join(", ").slice(0, 90);
}

function formatAddress(tags) {
  const num = cleanText(tags["addr:housenumber"]);
  const street = cleanText(tags["addr:street"]);
  if (street && num && !street.startsWith(num)) return `${num} ${street}`;
  if (street) return street;
  if (num && tags["addr:place"]) return `${num} ${cleanText(tags["addr:place"])}`;
  return "";
}

function firstValue(value) {
  const text = cleanText(value);
  if (!text) return "";
  return cleanText(text.split(";")[0]);
}

function formatWebsite(tags) {
  let raw = firstValue(tags.website || tags["contact:website"] || tags.url || "");
  if (!raw) return "";
  raw = raw.replace(/^\/\//, "https://");
  if (/^https?:\/\/\S+$/i.test(raw)) return raw;
  if (/^[\w.-]+\.[a-z]{2,}(?:\/\S*)?$/i.test(raw)) return `https://${raw}`;
  return "";
}

function formatPhone(tags) {
  const raw = firstValue(tags.phone || tags["contact:phone"] || tags["contact:mobile"] || "");
  if (!raw) return "";
  if (raw.replace(/\D/g, "").length < 7) return "";
  return raw.slice(0, 40);
}

function csvField(value) {
  const s = String(value ?? "");
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

// ── Main ────────────────────────────────────────────────────────────────────

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    const text = fs.readFileSync(fileURLToPath(import.meta.url), "utf8");
    console.log(text.split("\n").filter((l) => l.startsWith("//")).map((l) => l.replace(/^\/\/ ?/, "")).join("\n"));
    return;
  }

  const cache = (name) => (args.rawDir ? path.join(args.rawDir, `osm-${name}`) : null);

  console.log("Fetching OpenStreetMap data for San Diego County food places...");
  const placesData = await overpass(QUERIES["places.json"], cache("raw.json"));
  const citiesData = await overpass(QUERIES["cities.json"], cache("cities.json"));
  const suburbsData = await overpass(QUERIES["suburbs.json"], cache("places.json"));
  console.log(`  Raw places: ${placesData.elements.length} | city boundaries: ${citiesData.elements.length} | suburb names: ${suburbsData.elements.length}`);

  const cityPolys = buildCityPolys(citiesData.elements);
  const cityNames = new Map(cityPolys.map((p) => [norm(p.name), p.name]));

  const suburbNodes = [];
  for (const el of suburbsData.elements) {
    if (!["suburb", "quarter"].includes(el.tags?.place)) continue;
    const name = cleanText(el.tags?.name);
    const [lat, lng] = coordsOf(el);
    if (name && lat !== null) suburbNodes.push({ name, lat, lng });
  }

  const NEIGHBORHOOD_MAX_KM = 2.5;

  function resolveCityAndNeighborhood(tags, lat, lng) {
    const rawCity = cleanText(tags["addr:city"]);
    let neighborhood = cleanText(tags["addr:neighbourhood"] || tags["addr:suburb"] || tags["addr:quarter"] || tags["addr:district"] || "");
    let city = "";
    let polyCity = "";
    if (lat !== null) {
      for (const poly of cityPolys) {
        if (pointInPoly(lat, lng, poly)) { polyCity = poly.name; break; }
      }
    }
    if (rawCity) {
      const known = cityNames.get(norm(rawCity));
      if (known) city = known;
      else if (polyCity) {
        city = polyCity;
        if (!neighborhood) neighborhood = rawCity;
      } else {
        city = rawCity;
      }
    } else {
      city = polyCity;
    }
    if (!neighborhood && lat !== null) {
      let best = null;
      for (const node of suburbNodes) {
        const d = haversineKm(lat, lng, node.lat, node.lng);
        if (!best || d < best.d) best = { name: node.name, d };
      }
      if (best && best.d <= NEIGHBORHOOD_MAX_KM && norm(best.name) !== norm(city)) {
        neighborhood = best.name;
      }
    }
    return { city, neighborhood };
  }

  const stats = {
    raw: placesData.elements.length,
    blankName: 0,
    barPubNoFood: 0,
    otherCategory: 0,
    missingCoords: 0,
    duplicates: 0,
    kept: 0,
    byCategory: {},
    noHours: 0,
    noCuisine: 0,
    noAddress: 0,
    cityFromPolygon: 0,
    neighborhoodAdded: 0,
  };

  const rows = [];
  const seenAddr = new Map();
  const seenPhone = new Map();
  const seenCoord = [];

  for (const el of placesData.elements) {
    const tags = el.tags || {};
    const name = cleanText(tags.name);
    if (!name || !/[a-z0-9]/i.test(name)) { stats.blankName++; continue; }

    const category = categoryOf(tags);
    if (!category) { stats.otherCategory++; continue; }

    const isBarPub = tags.amenity === "bar" || tags.amenity === "pub";
    if (isBarPub && !hasFoodTag(tags)) { stats.barPubNoFood++; continue; }

    const [lat, lng] = coordsOf(el);
    if (lat === null) { stats.missingCoords++; continue; }

    if (!cleanText(tags["addr:city"])) {
      // Count how often the city came from the boundary polygon below.
      const probe = resolveCityAndNeighborhood(tags, lat, lng);
      if (probe.city) stats.cityFromPolygon++;
    }
    const { city, neighborhood } = resolveCityAndNeighborhood(tags, lat, lng);
    if (!cleanText(tags["addr:neighbourhood"] || tags["addr:suburb"] || tags["addr:quarter"] || tags["addr:district"]) && neighborhood) {
      stats.neighborhoodAdded++;
    }

    const address = formatAddress(tags);
    const phone = formatPhone(tags);
    const hourRaw = cleanText(tags.opening_hours);
    const hours = hourRaw.length > 300 ? hourRaw.slice(0, 300) : hourRaw;
    const cuisine = formatCuisine(tags);
    const website = formatWebsite(tags);
    const source = `https://www.openstreetmap.org/${el.type}/${el.id}`;

    // Exact duplicates: same name + (address in same city, same phone, or same
    // spot within 75 m when the addresses agree or one is blank).
    const nName = norm(name);
    const nCity = norm(city);
    const nAddr = normAddress(address);
    const nPhone = phone.replace(/\D/g, "");
    let dup = false;
    if (nAddr) {
      const key = `${nName}|${nCity}|${nAddr}`;
      if (seenAddr.has(key)) dup = true;
    }
    if (!dup && nPhone.length >= 7) {
      const key = `${nName}|${nPhone.slice(-10)}`;
      if (seenPhone.has(key)) dup = true;
    }
    if (!dup) {
      for (const prev of seenCoord) {
        if (prev.name !== nName) continue;
        if (prev.city && nCity && prev.city !== nCity) continue;
        // Two different street addresses mean two shops (for example two
        // Starbucks on the same road). A blank address does not conflict.
        if (nAddr && prev.addr && nAddr !== prev.addr) continue;
        if (haversineKm(lat, lng, prev.lat, prev.lng) <= 0.075) { dup = true; break; }
      }
    }
    if (dup) { stats.duplicates++; continue; }

    if (nAddr) seenAddr.set(`${nName}|${nCity}|${nAddr}`, true);
    if (nPhone.length >= 7) seenPhone.set(`${nName}|${nPhone.slice(-10)}`, true);
    seenCoord.push({ name: nName, city: nCity, addr: nAddr, lat, lng });

    if (!hours) stats.noHours++;
    if (!cuisine) stats.noCuisine++;
    if (!address) stats.noAddress++;
    stats.byCategory[category] = (stats.byCategory[category] || 0) + 1;
    stats.kept++;

    rows.push({
      name, category, cuisine, neighborhood, address, city,
      latitude: lat.toFixed(7), longitude: lng.toFixed(7),
      opening_hours: hours, website, phone, source,
    });
  }

  const columns = ["name", "category", "cuisine", "neighborhood", "address", "city", "latitude", "longitude", "opening_hours", "website", "phone", "source"];
  const lines = [columns.join(",")];
  for (const r of rows) lines.push(columns.map((c) => csvField(r[c])).join(","));
  fs.mkdirSync(path.dirname(args.out), { recursive: true });
  fs.writeFileSync(args.out, `${lines.join("\n")}\n`);

  const pct = (n) => `${Math.round((n / Math.max(1, stats.kept)) * 100)}%`;
  const cityCount = new Map();
  for (const r of rows) {
    const key = r.city || "(no city)";
    cityCount.set(key, (cityCount.get(key) || 0) + 1);
  }
  const topCities = [...cityCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12);

  console.log("OpenStreetMap San Diego County food places");
  console.log(`  Raw elements:        ${stats.raw}`);
  console.log(`  Blank name:          ${stats.blankName} skipped`);
  console.log(`  Bar/pub with no food:${String(stats.barPubNoFood).padStart(4)} skipped`);
  console.log(`  Other category:      ${stats.otherCategory} skipped`);
  console.log(`  Exact duplicates:    ${stats.duplicates} removed`);
  console.log(`  Written:             ${stats.kept} places -> ${args.out}`);
  console.log(`  Categories:          ${Object.entries(stats.byCategory).map(([k, v]) => `${k} ${v}`).join(" | ")}`);
  console.log(`  Missing hours:       ${stats.noHours} (${pct(stats.noHours)})`);
  console.log(`  Missing cuisine:     ${stats.noCuisine} (${pct(stats.noCuisine)})`);
  console.log(`  Missing street:      ${stats.noAddress} (${pct(stats.noAddress)})`);
  console.log(`  City from boundary:  ${stats.cityFromPolygon}`);
  console.log(`  Neighborhood added:  ${stats.neighborhoodAdded}`);
  console.log(`  Top cities:          ${topCities.map(([k, v]) => `${k} ${v}`).join(" | ")}`);
}

main().catch((err) => {
  console.error(`Fetch failed: ${err.message}`);
  process.exit(1);
});
