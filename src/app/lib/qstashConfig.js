export function readQstashValue(name) {
  return String(process.env[name] || "").trim().replace(/^(["'])(.*)\1$/, "$2").trim();
}

export function requireQstashValue(name) {
  const value = readQstashValue(name);
  if (!value) throw new Error(`${name} is required`);
  if (/\s|\\/.test(value)) throw new Error(`${name} contains whitespace or backslashes; paste the plain value from Quickstart`);
  return value;
}

export function normalizeQstashOrigin(raw, name) {
  let value = String(raw || "").trim().replace(/^(["'])(.*)\1$/, "$2").trim();
  if (!value || /\s|\\|\[|\]/.test(value)) throw new Error(`${name} must be a plain URL without Markdown, spaces or backslashes`);
  if (!/^https?:\/\//i.test(value)) value = `${/^(localhost|127\.0\.0\.1)(:|\/|$)/.test(value) ? "http" : "https"}://${value}`;
  let url;
  try { url = new URL(value); } catch { throw new Error(`${name} is not a valid URL`); }
  const local = ["localhost", "127.0.0.1"].includes(url.hostname);
  if ((url.protocol !== "https:" && !(local && process.env.NODE_ENV !== "production" && url.protocol === "http:")) || url.username || url.password || url.search || url.hash || url.pathname !== "/") {
    throw new Error(`${name} must be an HTTPS origin only, without a path, query or credentials`);
  }
  return url.origin;
}

export function getQstashBaseUrl() {
  const legacy = readQstashValue("QSTASH_BASE_URL");
  const quickstart = readQstashValue("QSTASH_URL");
  const base = normalizeQstashOrigin(legacy || quickstart || "https://qstash-eu-central-1.upstash.io", legacy ? "QSTASH_BASE_URL" : "QSTASH_URL");
  if (legacy && quickstart) {
    const alias = normalizeQstashOrigin(quickstart, "QSTASH_URL");
    const canonical = value => value.replace("https://qstash.upstash.io", "https://qstash-eu-central-1.upstash.io");
    if (canonical(base) !== canonical(alias)) throw new Error("QSTASH_BASE_URL and QSTASH_URL point to different regions; remove the stale value or make both match");
  }
  return base;
}
