// Read-only preflight: never publishes a reminder, changes keys or prints secrets.
const { readFileSync } = require("node:fs");
const { join } = require("node:path");

async function main() {
  try { process.loadEnvFile(".env.local"); } catch (error) { if (error.code !== "ENOENT") throw error; }
  const readModule = name => import(`data:text/javascript;base64,${readFileSync(join(__dirname, "../src/app/lib", name)).toString("base64")}`);
  const { getQstashBaseUrl, normalizeQstashOrigin, requireQstashValue } = await readModule("qstashConfig.js");
  const { safeDiagnosticText } = await readModule("diagnostics.js");
  const baseUrl = getQstashBaseUrl();
  const token = requireQstashValue("QSTASH_TOKEN");
  const current = requireQstashValue("QSTASH_CURRENT_SIGNING_KEY");
  const next = requireQstashValue("QSTASH_NEXT_SIGNING_KEY");
  const target = normalizeQstashOrigin(process.env.QSTASH_TARGET_URL || process.env.NEXT_PUBLIC_SITE_URL, "QSTASH_TARGET_URL");
  console.log(`QStash API: ${baseUrl}`);
  console.log(`Callback: ${target}/api/qstash/`);
  const response = await fetch(`${baseUrl}/v2/keys`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10000) });
  if (!response.ok) {
    console.error(`QStash authentication/configuration check failed (${response.status}): ${safeDiagnosticText(await response.text())}`);
    process.exitCode = 1;
    return;
  }
  const data = await response.json();
  const currentMatches = data.current === current;
  const nextMatches = data.next === next;
  console.log(`Token accepted by selected API: YES`);
  console.log(`Current signing key matches: ${currentMatches ? "YES" : "NO"}`);
  console.log(`Next signing key matches: ${nextMatches ? "YES" : "NO"}`);
  if (!currentMatches || !nextMatches) process.exitCode = 1;
  console.log("This read-only check does not prove publish permission, callback reachability or WhatsApp delivery. Check a test registration's publish result and callback separately.");
}

if (require.main === module) {
  main().catch(error => {
    // Configuration exceptions contain variable names, never their values.
    console.error(`QStash preflight failed: ${error.name}: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { main };
