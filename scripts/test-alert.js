#!/usr/bin/env node
// Send a test deal alert to Big Vic's phone (ntfy). No deal is saved.
//
// Usage:
//   npm run test-alert
//   DATA_DIR=/path/to/data npm run test-alert
//   NTFY_TOPIC=my-topic npm run test-alert
//
// Subscribe to the topic first (the server prints the link at startup, and the
// topic is saved in data/notify-topic.txt).

import path from "node:path";
import { fileURLToPath } from "node:url";
import { getAlertConfig, notifyNewDeal } from "../notify.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, "data");

const cfg = getAlertConfig(dataDir);
if (!cfg.enabled) {
  console.error(`Deal phone alerts are off: ${cfg.error}.`);
  process.exit(1);
}

const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date());
const record = {
  id: "test-alert",
  listingId: "villa-manila-8th",
  listingName: "Villa Manila",
  area: "national-city",
  price: "$8.50",
  item: "lumpia plate",
  details: "This is a test alert. No deal was submitted.",
  starts: today,
  ends: today,
  contactName: "Test",
  email: "test@example.com",
};

console.log(`Sending a test alert via ${cfg.server} (topic ${cfg.topic})…`);
const result = await notifyNewDeal(record, { dataDir });
if (!result.sent) {
  console.error(`Test alert was not sent: ${result.reason}`);
  process.exit(1);
}
console.log("Test alert sent. Check your phone or the ntfy web app.");
console.log(`Subscribe link (keep private): ${cfg.subscribeUrl}`);
