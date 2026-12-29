#!/usr/bin/env node
// Bite Near Me community review.
//
// Lists experiences and business suggestions from /share
// (data/community-submissions.json) and lets you approve or reject them.
// Nothing is public until you approve it.
//
// Usage:
//   node scripts/review-community.js                 List posts waiting for review
//   node scripts/review-community.js approve 1       Approve pending post #1
//   node scripts/review-community.js reject 1        Reject pending post #1
//   node scripts/review-community.js approve <id>    Use the record id instead of a number
//   npm run review-community -- approve 1
//
// Options:
//   --data <dir>     Use another data folder (default: data/ or DATA_DIR).
//   --help           Show this text.
//
// When you approve an experience:
//   - It is added to data/experiences.json and shows on that place's page
//     under "What people say". No restart is needed.
//
// When you approve a business suggestion:
//   - A new listing is added to data/places.json with source "community".
//   - It has no map coordinates, so it shows no distance and no map pin.
//     Add lat and lng to the listing in data/places.json to fix that.
//   - A suggestion with the same name as a place already in that area is
//     refused, so the list never has the same place twice.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const JOIN_CATEGORIES = [
  "Mexican", "Filipino", "Seafood", "Bakery", "Coffee", "Food trucks",
  "Vietnamese", "Burgers", "Pizza", "Japanese", "Chicken", "Breakfast",
  "Dessert", "Chinese", "Korean", "Cambodian", "Puerto Rican",
];

function printHelp() {
  console.log(`Bite Near Me community review

  node scripts/review-community.js                    List posts waiting for review
  node scripts/review-community.js approve <n|id>     Approve a post
  node scripts/review-community.js reject <n|id>      Reject a post
  npm run review-community -- approve 1

Options:
  --data <dir>      Data folder (default: data/ or DATA_DIR)
  --help            Show this text`);
}

function parseArgs(argv) {
  const args = {
    cmd: "list",
    ref: "",
    dataDir: process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, "data"),
    help: false,
  };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") args.help = true;
    else if (a === "--data") {
      const next = argv[++i];
      if (!next) throw new Error("--data needs a folder");
      args.dataDir = path.resolve(next);
    } else rest.push(a);
  }
  if (rest[0]) args.cmd = rest[0].toLowerCase();
  if (rest[1]) args.ref = rest[1];
  return args;
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    if (err.code === "ENOENT") return fallback;
    throw new Error(`Could not read ${file}: ${err.message}`);
  }
}

function writeJsonAtomic(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

function pacificDateOf(iso) {
  const date = iso ? new Date(iso) : new Date();
  if (Number.isNaN(date.getTime())) return new Date().toISOString().slice(0, 10);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(date);
}

function normalizeName(text) {
  return String(text ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function pendingList(submissions) {
  return submissions.filter((s) => s && s.status === "pending" && (s.kind === "experience" || s.kind === "business"));
}

function printPending(pending) {
  if (!pending.length) {
    console.log("No experiences or business suggestions are waiting for review.");
    return;
  }
  console.log(`${pending.length} post${pending.length === 1 ? "" : "s"} waiting for review:\n`);
  pending.forEach((s, i) => {
    if (s.kind === "experience") {
      console.log(`  [${i + 1}] Experience — ${s.listingName || s.listingId || "(unknown place)"} (${s.area || "?"})`);
      console.log(`      Text: ${s.text || "(empty)"}`);
      console.log(`      By: ${s.name || "(no name)"}`);
      console.log(`      Sent: ${s.submittedAt}  record: ${s.id}\n`);
    } else {
      console.log(`  [${i + 1}] Business suggestion — ${s.businessName || "(no name)"}`);
      console.log(`      Category: ${s.category || "?"}   Area: ${s.areaName || s.area || "?"} (${s.area || "?"})`);
      console.log(`      Address: ${s.address || "?"}`);
      console.log(`      Note: ${s.note || "(empty)"}`);
      console.log(`      Suggested by: ${s.name || "(no name)"}`);
      console.log(`      Sent: ${s.submittedAt}  record: ${s.id}\n`);
    }
  });
  console.log("Approve one with: npm run review-community -- approve <number>");
}

function findPending(pending, ref) {
  if (!ref) throw new Error("Give a pending post number or id. Run: node scripts/review-community.js");
  if (/^\d+$/.test(ref)) {
    const i = Number(ref) - 1;
    if (i < 0 || i >= pending.length) throw new Error(`There is no pending post number ${ref}.`);
    return pending[i];
  }
  const hit = pending.find((s) => s.id === ref || String(s.id).startsWith(ref));
  if (!hit) throw new Error(`No pending post matches "${ref}".`);
  return hit;
}

function slugify(text) {
  const slug = normalizeName(text).replace(/\s+/g, "-").slice(0, 40).replace(/^-+|-+$/g, "");
  return slug || "place";
}

function makeListingId(places, name, areaId) {
  const used = new Set((places.listings || []).map((l) => l.id));
  const base = `${slugify(name)}-${slugify(areaId)}`;
  if (!used.has(base)) return base;
  for (let n = 2; n < 200; n++) {
    const id = `${base}-${n}`;
    if (!used.has(id)) return id;
  }
  return `${base}-${Date.now().toString(36)}`;
}

// Areas come from data/areas.json; older data files keep them inside places.json.
function areasOf(dataDir, places) {
  try {
    const areas = JSON.parse(fs.readFileSync(path.join(dataDir, "areas.json"), "utf8"));
    if (Array.isArray(areas) && areas.length) return areas;
  } catch {
    /* fall back to the areas saved in places.json */
  }
  return Array.isArray(places?.areas) ? places.areas : [];
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    return;
  }
  const submissionsFile = path.join(args.dataDir, "community-submissions.json");
  const experiencesFile = path.join(args.dataDir, "experiences.json");
  const placesFile = path.join(args.dataDir, "places.json");
  const submissions = readJson(submissionsFile, []);
  if (!Array.isArray(submissions)) throw new Error(`${submissionsFile} must contain a list.`);

  if (args.cmd === "list") {
    printPending(pendingList(submissions));
    return;
  }
  if (args.cmd !== "approve" && args.cmd !== "reject") {
    throw new Error(`Unknown command "${args.cmd}". Use list, approve, or reject.`);
  }

  const pending = pendingList(submissions);
  const sub = findPending(pending, args.ref);
  const now = new Date().toISOString();

  if (args.cmd === "reject") {
    sub.status = "rejected";
    sub.reviewedAt = now;
    writeJsonAtomic(submissionsFile, submissions);
    const label = sub.kind === "experience" ? `experience for ${sub.listingName || sub.listingId}` : `business suggestion ${sub.businessName}`;
    console.log(`Rejected ${label}. It will not be shown.`);
    return;
  }

  if (sub.kind === "experience") {
    const places = readJson(placesFile, null);
    if (!places || !Array.isArray(places.listings)) throw new Error(`Could not read places from ${placesFile}.`);
    const listing = places.listings.find((l) => l.id === sub.listingId);
    if (!listing) throw new Error(`The place "${sub.listingId}" is not in places.json. Cannot approve this experience.`);
    if (!sub.text || sub.text.trim().length < 10) throw new Error("This experience has no text. Cannot approve it.");

    const experiences = readJson(experiencesFile, []);
    if (!Array.isArray(experiences)) throw new Error(`${experiencesFile} must contain a list.`);
    const entry = {
      id: crypto.randomUUID(),
      listing_id: listing.id,
      listing_name: listing.name,
      area: listing.area || sub.area || "",
      author: sub.name || "",
      text: sub.text.trim(),
      date: pacificDateOf(sub.submittedAt || now),
      submittedAt: sub.submittedAt || now,
      approvedAt: now,
    };
    experiences.push(entry);
    writeJsonAtomic(experiencesFile, experiences);

    sub.status = "approved";
    sub.reviewedAt = now;
    sub.experienceId = entry.id;
    writeJsonAtomic(submissionsFile, submissions);
    console.log(`Approved experience for ${listing.name} (${listing.area || "?"}).`);
    console.log(`It now shows under "What people say" on that place's page. ${experiences.length} experience${experiences.length === 1 ? "" : "s"} in experiences.json. No restart needed.`);
    return;
  }

  if (sub.kind === "business") {
    const places = readJson(placesFile, null);
    if (!places || !Array.isArray(places.listings)) throw new Error(`Could not read places from ${placesFile}.`);
    if (!sub.businessName || !sub.area || !sub.category || !sub.address || !sub.note) {
      throw new Error("This suggestion is missing a name, category, area, address, or note. Cannot approve it.");
    }
    if (!JOIN_CATEGORIES.includes(sub.category)) throw new Error(`"${sub.category}" is not a form category. Edit the record or reject it.`);

    const areas = areasOf(args.dataDir, places);
    const areaHit = areas.find((a) => a && a.id === sub.area);
    if (areas.length && !areaHit) {
      throw new Error(`The area "${sub.area}" is not in areas.json. Edit the record or reject it.`);
    }

    const dup = places.listings.find((l) => l.area === sub.area && normalizeName(l.name) === normalizeName(sub.businessName));
    if (dup) {
      throw new Error(`"${dup.name}" is already in that area (id: ${dup.id}). Reject this suggestion, or edit it by hand if it is a different business.`);
    }

    const areaName = areaHit?.name || sub.areaName || sub.area;
    const id = makeListingId(places, sub.businessName, sub.area);
    const listing = {
      id,
      name: sub.businessName,
      category: sub.category,
      address: sub.address,
      phone: "",
      website: "",
      instagram: "",
      hours: "",
      price_level: null,
      description: sub.note,
      description_es: "",
      photo: "",
      photo_credit: "",
      photo_source: "",
      tags: [],
      craving_ids: [],
      vibe_tags: [],
      area: sub.area,
      city: "",
      neighborhood: "",
      cuisine: "",
      source: "community",
    };
    places.listings.push(listing);
    writeJsonAtomic(placesFile, places);

    sub.status = "approved";
    sub.reviewedAt = now;
    sub.listingId = id;
    writeJsonAtomic(submissionsFile, submissions);
    console.log(`Approved: added ${listing.name} to ${areaName} (${sub.area}). New id: ${id}`);
    console.log("It has no map pin or distance yet. Add lat and lng to this listing in data/places.json when you know them.");
    console.log(`${places.listings.length} places now in places.json. Reload the app to see it. No restart needed.`);
    return;
  }

  throw new Error(`Unknown post kind "${sub.kind}".`);
}

try {
  main();
} catch (err) {
  console.error(`Error: ${err.message}`);
  process.exit(1);
}
