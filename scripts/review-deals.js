#!/usr/bin/env node
// Bite Near Me deal review.
//
// Lists deal submissions from /deal (data/deal-submissions.json) and lets you
// approve or reject them. Nothing is public until you approve it.
//
// Usage:
//   node scripts/review-deals.js                 List deals waiting for review
//   node scripts/review-deals.js approve 1       Approve pending deal #1
//   node scripts/review-deals.js reject 1        Reject pending deal #1
//   node scripts/review-deals.js approve <id>    Use the record id instead of a number
//   npm run review-deals -- approve 1
//
// Options:
//   --keep-samples   Do not remove the sample deals when approving a real deal.
//                    (By default the first approved real deal removes all
//                    sample deals, because the real deal replaces them.)
//   --data <dir>     Use another data folder (default: data/ or DATA_DIR).
//   --help           Show this text.
//
// When you approve a deal:
//   - The deal is added to data/places.json with source "business".
//   - All sample deals (source "sample") are removed, unless --keep-samples.
//   - The submission is marked "approved" (kept in deal-submissions.json).
//   - The server picks up the new places.json on the next request because it
//     checks the file time. No restart is needed.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function printHelp() {
  console.log(`Bite Near Me deal review

  node scripts/review-deals.js                    List pending deals
  node scripts/review-deals.js approve <n|id>     Approve a pending deal (goes live)
  node scripts/review-deals.js reject <n|id>      Reject a pending deal
  npm run review-deals -- approve 1

Options:
  --keep-samples    Keep the sample deals when you approve a real deal
  --data <dir>      Data folder (default: data/ or DATA_DIR)
  --help            Show this text`);
}

function parseArgs(argv) {
  const args = { cmd: "list", ref: "", dataDir: process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, "data"), keepSamples: false, help: false };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") args.help = true;
    else if (a === "--keep-samples") args.keepSamples = true;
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

function fmtDate(iso) {
  return iso || "—";
}

function pendingList(submissions) {
  return submissions.filter((s) => s && s.status === "pending");
}

function printPending(pending) {
  if (!pending.length) {
    console.log("No deals are waiting for review.");
    return;
  }
  console.log(`${pending.length} deal${pending.length === 1 ? "" : "s"} waiting for review:\n`);
  pending.forEach((s, i) => {
    console.log(`  [${i + 1}] ${s.price} — ${s.item}`);
    console.log(`      Business: ${s.listingName || "(unknown)"} (${s.area || "?"})  id: ${s.listingId}`);
    if (s.details) console.log(`      Details: ${s.details}`);
    console.log(`      Dates: ${fmtDate(s.starts)} to ${fmtDate(s.ends)}`);
    console.log(`      Contact: ${s.contactName || "?"} <${s.email || "?"}>`);
    console.log(`      Sent: ${s.submittedAt}  record: ${s.id}\n`);
  });
  console.log("Approve one with: npm run review-deals -- approve <number>");
}

function findPending(pending, ref) {
  if (!ref) throw new Error("Give a pending deal number or id. Run: node scripts/review-deals.js");
  if (/^\d+$/.test(ref)) {
    const i = Number(ref) - 1;
    if (i < 0 || i >= pending.length) throw new Error(`There is no pending deal number ${ref}.`);
    return pending[i];
  }
  const hit = pending.find((s) => s.id === ref || String(s.id).startsWith(ref));
  if (!hit) throw new Error(`No pending deal matches "${ref}".`);
  return hit;
}

function makeDealId(places, listingId) {
  const used = new Set((places.deals || []).map((d) => d.id));
  for (let n = 0; n < 50; n++) {
    const id = `deal-real-${listingId}-${crypto.randomBytes(2).toString("hex")}`;
    if (!used.has(id)) return id;
  }
  return `deal-real-${listingId}-${Date.now().toString(36)}`;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    return;
  }
  const submissionsFile = path.join(args.dataDir, "deal-submissions.json");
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
    console.log(`Rejected ${sub.price} — ${sub.item} at ${sub.listingName || sub.listingId}. It will not be shown.`);
    return;
  }

  // Approve: put the real deal into places.json and replace the sample deals.
  const places = readJson(placesFile, null);
  if (!places || !Array.isArray(places.listings)) throw new Error(`Could not read places from ${placesFile}.`);
  const listing = places.listings.find((l) => l.id === sub.listingId);
  if (!listing) throw new Error(`The business "${sub.listingId}" is not in places.json. Cannot approve this deal.`);
  if (!sub.price || !sub.item || !sub.starts || !sub.ends) throw new Error("This submission is missing price, item, or dates.");
  if (sub.starts > sub.ends) throw new Error("This submission ends before it starts.");

  places.deals = Array.isArray(places.deals) ? places.deals : [];
  let removedSamples = 0;
  if (!args.keepSamples) {
    const before = places.deals.length;
    places.deals = places.deals.filter((d) => d.source !== "sample");
    removedSamples = before - places.deals.length;
  }
  const deal = {
    id: makeDealId(places, listing.id),
    listing_id: listing.id,
    title: `${sub.price} ${sub.item}`,
    price: sub.price,
    item: sub.item,
    details: sub.details || "",
    starts: sub.starts,
    ends: sub.ends,
    active: true,
    source: "business",
    submittedAt: sub.submittedAt,
  };
  places.deals.push(deal);
  writeJsonAtomic(placesFile, places);

  sub.status = "approved";
  sub.reviewedAt = now;
  sub.dealId = deal.id;
  writeJsonAtomic(submissionsFile, submissions);

  const activeCount = places.deals.filter((d) => d.active !== false).length;
  console.log(`Approved: ${deal.price} — ${deal.item} at ${listing.name} (${listing.area || "?"}).`);
  console.log(`Live dates: ${deal.starts} to ${deal.ends}. Deal id: ${deal.id}`);
  if (removedSamples) console.log(`Removed ${removedSamples} sample deal${removedSamples === 1 ? "" : "s"}.`);
  if (args.keepSamples && places.deals.some((d) => d.source === "sample")) console.log("Sample deals were kept (--keep-samples).");
  console.log(`${activeCount} active deal${activeCount === 1 ? "" : "s"} now in places.json. Reload the app to see it.`);
}

try {
  main();
} catch (err) {
  console.error(`Error: ${err.message}`);
  process.exit(1);
}
