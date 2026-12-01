// src/app/lib/qstash.js
import { createHash } from "node:crypto";
import { Receiver } from "@upstash/qstash";
import { getQstashBaseUrl, normalizeQstashOrigin, requireQstashValue } from "./qstashConfig";
import { describeError, safeDiagnosticText } from "./diagnostics";

export function getQstashTargetUrl(reqUrl) {
  if (process.env.QSTASH_TARGET_URL) return normalizeQstashOrigin(process.env.QSTASH_TARGET_URL, "QSTASH_TARGET_URL");
  if (process.env.NEXT_PUBLIC_SITE_URL) return normalizeQstashOrigin(process.env.NEXT_PUBLIC_SITE_URL, "NEXT_PUBLIC_SITE_URL");
  if (process.env.NODE_ENV === "production") throw new Error("QSTASH_TARGET_URL or NEXT_PUBLIC_SITE_URL is required");
  if (reqUrl) return new URL(reqUrl).origin;
  return "http://localhost:3000";
}

export async function publishScheduled({ url, body, notBeforeEpochSeconds }) {
  const context = { leadId: body.leadId, type: body.type, destination: url, scheduledAt: notBeforeEpochSeconds };
  let stage = "configuration";
  try {
    const token = requireQstashValue("QSTASH_TOKEN");
    const baseUrl = getQstashBaseUrl();
    context.baseUrl = baseUrl;
    const publishUrl = `${baseUrl}/v2/publish/${url}`;
    // QStash rejects ':' in deduplication IDs. Hash the tuple so retries share
    // a safe ID while different leads, reminder types and times stay distinct.
    const deduplicationId = createHash("sha256")
      .update(JSON.stringify([body.leadId, body.type, notBeforeEpochSeconds]))
      .digest("hex");
    stage = "publish";
    const res = await fetch(publishUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "Upstash-Deduplication-Id": deduplicationId,
        "Upstash-Retries": "3",
        ...(notBeforeEpochSeconds > toEpochSeconds(Date.now()) && {
          "Upstash-Not-Before": String(notBeforeEpochSeconds),
        }),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });

    const text = await res.text();
    if (!res.ok) {
      const code = [401, 403].includes(res.status) ? "QSTASH_AUTH_FAILED" : res.status === 429 ? "QSTASH_RATE_LIMITED" : "QSTASH_PUBLISH_REJECTED";
      throw Object.assign(new Error(`QStash publish failed (${res.status}): ${safeDiagnosticText(text)}`), { code, status: res.status });
    }
    let data;
    try { data = JSON.parse(text); } catch { /* The HTTP status is still logged. */ }
    console.info("QStash publish accepted", { ...context, httpStatus: res.status, messageId: data?.messageId });
    return text;
  } catch (error) {
    console.error("QStash publish failed", { ...context, stage, error: describeError(error), cause: error.cause?.code });
    throw error;
  }
}

export async function verifyQstashRequest({ body, signature, reqUrl }) {
  const receiver = new Receiver({
    currentSigningKey: requireQstashValue("QSTASH_CURRENT_SIGNING_KEY"),
    nextSigningKey: requireQstashValue("QSTASH_NEXT_SIGNING_KEY"),
  });

  const requestedPath = new URL(reqUrl).pathname;
  const base = getQstashTargetUrl(reqUrl);
  // Older queued jobs used the non-trailing-slash URL before Next.js redirected it.
  for (const path of new Set([requestedPath, "/api/qstash", "/api/qstash/"])) {
    try { if (await receiver.verify({ body, signature, url: `${base}${path}` })) return true; }
    catch { /* Try the other supported callback URL spelling. */ }
  }
  return false;
}

export function toEpochSeconds(timestamp) {
  return Math.floor(new Date(timestamp).getTime() / 1000);
}
