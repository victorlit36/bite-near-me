// Bite Near Me deal alerts: free phone push with ntfy.sh. No packages.
//
// When a business sends a deal from /deal, server.js calls notifyNewDeal().
// Big Vic installs the free ntfy app (Android / iOS) or opens https://ntfy.sh/app
// and subscribes to the topic. The topic name works like a password, so it is
// long and random. Set NTFY_TOPIC to use your own topic, or let the server
// create one in data/notify-topic.txt.
//
// Optional environment variables:
//   NTFY_TOPIC   Your own topic (8 to 64 letters, digits, _ or -)
//   NTFY_SERVER  Another ntfy server (default https://ntfy.sh)
//   NTFY_TOKEN   Access token for a protected topic (sent as a Bearer token)
//   DEAL_ALERTS  Set to "off" to turn deal alerts off

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const DEFAULT_SERVER = "https://ntfy.sh";
const TOPIC_FILE = "notify-topic.txt";
const TOPIC_RE = /^[A-Za-z0-9_-]{8,64}$/;

function makeTopic() {
  return `bnm-bigvic-${crypto.randomBytes(12).toString("hex")}`;
}

function cleanServer(value) {
  const raw = String(value ?? "").trim().replace(/\/+$/, "");
  if (!/^https?:\/\/[^\s/]+/i.test(raw)) return "";
  return raw;
}

// Finds the topic and server to use. Creates data/notify-topic.txt on first run.
export function getAlertConfig(dataDir) {
  const off = /^(off|0|false|no)$/i.test(String(process.env.DEAL_ALERTS ?? "").trim());
  const server = cleanServer(process.env.NTFY_SERVER) || DEFAULT_SERVER;
  const token = String(process.env.NTFY_TOKEN ?? "").trim();
  const base = { enabled: false, topic: "", source: "", server, token, subscribeUrl: "", error: "" };

  if (off) return { ...base, error: "phone alerts are off (DEAL_ALERTS)" };

  let topic = String(process.env.NTFY_TOPIC ?? "").trim();
  let source = topic ? "NTFY_TOPIC" : "";
  if (topic && !TOPIC_RE.test(topic)) {
    return { ...base, error: "NTFY_TOPIC must be 8 to 64 letters, digits, _ or -" };
  }

  if (!topic) {
    const file = path.join(dataDir, TOPIC_FILE);
    try {
      const saved = fs.readFileSync(file, "utf8").trim();
      if (TOPIC_RE.test(saved)) {
        topic = saved;
        source = TOPIC_FILE;
      }
    } catch (err) {
      if (err.code !== "ENOENT") {
        return { ...base, error: `could not read ${file}: ${err.message}` };
      }
    }
  }

  if (!topic) {
    topic = makeTopic();
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(path.join(dataDir, TOPIC_FILE), `${topic}\n`, { mode: 0o600 });
      source = TOPIC_FILE;
    } catch (err) {
      return { ...base, error: `could not save ${TOPIC_FILE}: ${err.message}` };
    }
  }

  return { ...base, enabled: true, topic, source, subscribeUrl: `${server}/${topic}` };
}

// One line for the server startup log.
export function alertStartupLine(dataDir) {
  const cfg = getAlertConfig(dataDir);
  if (!cfg.enabled) return `Deal phone alerts are OFF: ${cfg.error}.`;
  return `Deal phone alerts ON. Subscribe in the free ntfy app: ${cfg.subscribeUrl}`;
}

// The alert text: who, price and item, details, dates, contact, and how to review.
export function dealAlertMessage(record) {
  const title = `New deal: ${record.price} ${record.item}`;
  const lines = [
    `${record.listingName || record.listingId}${record.area ? ` (${record.area})` : ""}`,
    `${record.price} - ${record.item}`,
  ];
  if (record.details) lines.push(record.details);
  lines.push(`Dates: ${record.starts} to ${record.ends}`);
  lines.push(`From: ${record.contactName} <${record.email}>`);
  lines.push("");
  lines.push("Review: npm run review-deals");
  lines.push(`Record: ${record.id}`);
  return { title, message: lines.join("\n") };
}

// Sends the phone alert. Never throws: returns { sent, reason } so the deal is
// still saved even when the phone alert fails.
export async function notifyNewDeal(record, { dataDir, fetchImpl = fetch } = {}) {
  const cfg = getAlertConfig(dataDir);
  if (!cfg.enabled) return { sent: false, reason: cfg.error };
  const { title, message } = dealAlertMessage(record);
  const headers = { "Content-Type": "application/json" };
  if (cfg.token) headers.Authorization = `Bearer ${cfg.token}`;
  try {
    const res = await fetchImpl(cfg.server, {
      method: "POST",
      headers,
      body: JSON.stringify({ topic: cfg.topic, title, message, priority: 4, tags: ["bell"] }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      return { sent: false, reason: `ntfy returned ${res.status}${text ? `: ${text.slice(0, 160)}` : ""}` };
    }
    return { sent: true, topic: cfg.topic };
  } catch (err) {
    return { sent: false, reason: err?.message || "network error" };
  }
}
