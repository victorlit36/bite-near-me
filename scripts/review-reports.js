#!/usr/bin/env node
// Bite Near Me report and message review.
//
// Lists problem reports (from the Report button on place pages) and contact
// messages (from /contact), saved in data/reports.json, and lets you mark them
// as handled. Nothing here is shown in the app.
//
// Usage:
//   node scripts/review-reports.js                 List new reports and messages
//   node scripts/review-reports.js done 1          Mark new report #1 as handled
//   node scripts/review-reports.js done <id>       Use the record id instead
//   npm run review-reports -- done 1
//
// Options:
//   --data <dir>     Use another data folder (default: data/ or DATA_DIR).
//   --help           Show this text.
//
// When you handle a report about a place: fix data/places.json or remove the
// bad experience from data/experiences.json. When you handle an experience
// report: remove that entry from data/experiences.json. No restart is needed.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const REASON_TEXT = {
  closed: "Place is closed",
  wrong_info: "Wrong info (hours, address, phone, website)",
  duplicate: "Duplicate place",
  offensive: "Offensive or harmful",
  spam: "Spam or fake",
  other: "Something else",
};

function printHelp() {
  console.log(`Bite Near Me report review

  node scripts/review-reports.js                List new reports and messages
  node scripts/review-reports.js done <n|id>    Mark a report as handled
  npm run review-reports -- done 1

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

function newReports(list) {
  return list.filter((r) => r && r.status === "new");
}

function printNew(list) {
  if (!list.length) {
    console.log("No new reports or contact messages.");
    return;
  }
  console.log(`${list.length} new report${list.length === 1 ? "" : "s"} or message${list.length === 1 ? "" : "s"}:\n`);
  list.forEach((r, i) => {
    if (r.kind === "contact") {
      console.log(`  [${i + 1}] Contact message`);
      console.log(`      From: ${r.email || "(no email given)"}`);
      console.log(`      Message: ${r.message || "(empty)"}`);
      console.log(`      Sent: ${r.submittedAt}  record: ${r.id}\n`);
    } else if (r.kind === "experience") {
      console.log(`  [${i + 1}] Experience report — ${r.listingName || r.listingId || "(unknown place)"} (${r.area || "?"})`);
      console.log(`      Reason: ${REASON_TEXT[r.reason] || r.reason || "?"}`);
      console.log(`      Details: ${r.details || "(none)"}`);
      console.log(`      Experience id: ${r.experienceId || "(none)"}`);
      console.log(`      Sent: ${r.submittedAt}  record: ${r.id}\n`);
    } else {
      console.log(`  [${i + 1}] Place report — ${r.listingName || r.listingId || "(unknown place)"} (${r.area || "?"})`);
      console.log(`      Reason: ${REASON_TEXT[r.reason] || r.reason || "?"}`);
      console.log(`      Details: ${r.details || "(none)"}`);
      console.log(`      Place id: ${r.listingId || "(none)"}`);
      console.log(`      Sent: ${r.submittedAt}  record: ${r.id}\n`);
    }
  });
  console.log("Mark one as handled with: npm run review-reports -- done <number>");
}

function findNew(list, ref) {
  if (!ref) throw new Error("Give a report number or id. Run: node scripts/review-reports.js");
  if (/^\d+$/.test(ref)) {
    const i = Number(ref) - 1;
    if (i < 0 || i >= list.length) throw new Error(`There is no new report number ${ref}.`);
    return list[i];
  }
  const hit = list.find((r) => r.id === ref || String(r.id).startsWith(ref));
  if (!hit) throw new Error(`No new report matches "${ref}".`);
  return hit;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    return;
  }
  const reportsFile = path.join(args.dataDir, "reports.json");
  const reports = readJson(reportsFile, []);
  if (!Array.isArray(reports)) throw new Error(`${reportsFile} must contain a list.`);

  if (args.cmd === "list") {
    printNew(newReports(reports));
    return;
  }
  if (args.cmd !== "done") {
    throw new Error(`Unknown command "${args.cmd}". Use list or done.`);
  }

  const hit = findNew(newReports(reports), args.ref);
  hit.status = "handled";
  hit.reviewedAt = new Date().toISOString();
  writeJsonAtomic(reportsFile, reports);
  const label = hit.kind === "contact"
    ? "contact message"
    : `${hit.kind} report for ${hit.listingName || hit.listingId || "a place"}`;
  console.log(`Marked ${label} as handled. It stays in reports.json with status "handled".`);
}

try {
  main();
} catch (err) {
  console.error(`Error: ${err.message}`);
  process.exit(1);
}
