// src/app/lib/waspakamify.js
import { to91 } from "./phone";
import { safeDiagnosticText } from "./diagnostics";

const WASPAKAMIFY_DEBUG = process.env.WASPAKAMIFY_DEBUG === "true";

export function isWhatsAppSendingEnabled() {
  return process.env.WHATSAPP_SENDING_ENABLED !== "false";
}

function maskValue(value) {
  const str = String(value ?? "");
  if (!str) return "";
  if (str.includes("@")) {
    const [user, domain] = str.split("@");
    const safeUser = user.length <= 2 ? `${user[0] || ""}*` : `${user[0]}***${user[user.length - 1]}`;
    return `${safeUser}@${domain}`;
  }
  if (/^\d{6,}$/.test(str)) {
    return `${str.slice(0, 2)}******${str.slice(-2)}`;
  }
  return str.length > 8 ? `${str.slice(0, 4)}****${str.slice(-2)}` : `${str[0]}***`;
}

function requireEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function buildCampaignSendUrl() {
  const baseUrl = requireEnv("WASPAKAMIFY_BASE_URL").replace(/\/+$/, "");
  return `${baseUrl}/integrations/campaigns/send`;
}

async function callWaspAkamify({ campaignName, destination, variables, headerVariables }) {
  if (!isWhatsAppSendingEnabled()) {
    console.log("WaspAkamify send skipped: WHATSAPP_SENDING_ENABLED=false", {
      campaignName,
      destination: maskValue(destination),
    });
    return { status: "skipped", reason: "disabled" };
  }

  const apiKey = requireEnv("WASPAKAMIFY_API_KEY");
  const payload = {
    campaignName,
    recipients: [
      {
        to: destination,
        variables: variables.map((value) => String(value ?? "")),
        ...(headerVariables && { headerVariables }),
      },
    ],
  };

  if (WASPAKAMIFY_DEBUG) {
    console.log("WaspAkamify DEBUG:", {
      campaignName,
      destination: maskValue(destination),
      variablesCount: payload.recipients[0].variables.length,
      variables: payload.recipients[0].variables.map(maskValue),
    });
  }

  const context = { campaignName, destination: maskValue(destination), variablesCount: variables.length, headerVariablesCount: headerVariables?.length || 0 };
  const startedAt = Date.now();
  let response;
  let text;
  try {
    response = await fetch(buildCampaignSendUrl(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-API-KEY": apiKey,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10000),
    });
    text = await response.text();
  } catch (error) {
    console.error("WhatsApp provider request failed", { ...context, durationMs: Date.now() - startedAt, name: error.name, message: safeDiagnosticText(error.message, [destination, ...variables, ...(headerVariables || [])]) });
    throw new Error(`WhatsApp provider request failed: ${safeDiagnosticText(error.message, [destination, ...variables, ...(headerVariables || [])])}`);
  }
  if (WASPAKAMIFY_DEBUG) console.log("WhatsApp provider HTTP status", response.status);

  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = null;
  }

  if (response.ok && data?.success !== false && (data?.success === true || data?.status === "success" || data?.status === "queued")) {
    console.info("WhatsApp provider accepted", { ...context, httpStatus: response.status, durationMs: Date.now() - startedAt, requestId: safeDiagnosticText(data?.requestId || data?.messageId || response.headers.get("x-request-id") || "") });
    return { status: "success", data };
  }

  const providerResponse = safeDiagnosticText(text, [destination, ...variables, ...(headerVariables || [])]);
  console.error("WhatsApp provider rejected", { ...context, httpStatus: response.status, durationMs: Date.now() - startedAt, providerResponse });
  throw Object.assign(new Error(`WaspAkamify failed (${response.status}): ${providerResponse}`), { code: "WHATSAPP_PROVIDER_REJECTED" });
}

function getConfirmationVideoUrl() {
  const siteUrl =
    process.env.NEXT_PUBLIC_SITE_URL ||
    process.env.QSTASH_TARGET_URL ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL &&
      `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`);
  const origin = URL.canParse(siteUrl) ? new URL(siteUrl) : null;

  if (origin?.protocol !== "https:") {
    throw new Error("WhatsApp confirmation video requires a public HTTPS site URL");
  }

  return new URL("/confirmation-template.mp4", origin).href;
}

export async function sendConfirmation({ name, email, phone10, webinarMeta }) {
  return callWaspAkamify({
    campaignName: requireEnv("WASPAKAMIFY_CAMPAIGN_CONFIRM"),
    destination: to91(phone10),
    headerVariables: [getConfirmationVideoUrl()],
    // TEMPLATE: {{1}} name, {{2}} webinar name, {{3}} email, {{4}} phone, {{5}} date, {{6}} day, {{7}} time, {{8}} community URL
    variables: [
      name,
      requireEnv("WEBINAR_EVENT_NAME"),
      email,
      phone10,
      webinarMeta.webinarDate,
      webinarMeta.webinarDay,
      webinarMeta.webinarTime,
      requireEnv("WHATSAPP_COMMUNITY_URL"),
    ],
  });
}

export async function sendCoursePurchaseWhatsApp({
  name,
  email,
  phone10,
  courseName,
  whatsappCommunityUrl,
}) {
  return callWaspAkamify({
    campaignName: requireEnv("WASPAKAMIFY_CAMPAIGN_COURSE_PURCHASE"),
    destination: to91(phone10),
    // TEMPLATE: {{1}} name, {{2}} email, {{3}} course name, {{4}} WhatsApp community URL
    variables: [name, email, courseName, whatsappCommunityUrl],
  });
}

export async function send1DayReminder({ name, phone10, webinarDate, webinarDay, webinarTime }) {
  return callWaspAkamify({
    campaignName: requireEnv("WASPAKAMIFY_CAMPAIGN_1DAY"),
    destination: to91(phone10),
    // TEMPLATE: {{1}} name, {{2}} webinar name, {{3}} date, {{4}} day, {{5}} time, {{6}} community URL
    variables: [
      name,
      requireEnv("WEBINAR_EVENT_NAME"),
      webinarDate,
      webinarDay,
      webinarTime,
      requireEnv("WHATSAPP_COMMUNITY_URL"),
    ],
  });
}

export async function sendMorningReminder({ name, phone10, webinarDate, webinarDay, webinarTime }) {
  return callWaspAkamify({
    campaignName: requireEnv("WASPAKAMIFY_CAMPAIGN_MORNING"),
    destination: to91(phone10),
    // TEMPLATE: {{1}} name, {{2}} webinar name, {{3}} date, {{4}} day, {{5}} time, {{6}} webinar link, {{7}} community URL
    variables: [
      name,
      requireEnv("WEBINAR_EVENT_NAME"),
      webinarDate,
      webinarDay,
      webinarTime,
      requireEnv("WEBINAR_LINK"),
      requireEnv("WHATSAPP_COMMUNITY_URL"),
    ],
  });
}

export async function send10MinReminder({ name, phone10, webinarDate, webinarDay, webinarTime }) {
  return callWaspAkamify({
    campaignName: requireEnv("WASPAKAMIFY_CAMPAIGN_10MIN"),
    destination: to91(phone10),
    // TEMPLATE: {{1}} name, {{2}} webinar name, {{3}} date, {{4}} day, {{5}} time, {{6}} webinar link, {{7}} community URL
    variables: [
      name,
      requireEnv("WEBINAR_EVENT_NAME"),
      webinarDate,
      webinarDay,
      webinarTime,
      requireEnv("WEBINAR_LINK"),
      requireEnv("WHATSAPP_COMMUNITY_URL"),
    ],
  });
}

export async function sendLiveNow({ name, phone10, webinarDate, webinarDay, webinarTime }) {
  return callWaspAkamify({
    campaignName: requireEnv("WASPAKAMIFY_CAMPAIGN_LIVE"),
    destination: to91(phone10),
    // TEMPLATE: {{1}} name, {{2}} webinar name, {{3}} date, {{4}} day, {{5}} time, {{6}} webinar link
    variables: [
      name,
      requireEnv("WEBINAR_EVENT_NAME"),
      webinarDate,
      webinarDay,
      webinarTime,
      requireEnv("WEBINAR_LINK"),
    ],
  });
}
