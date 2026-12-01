// Keep provider error messages useful without logging credentials or recipient data.
export function safeDiagnosticText(value, sensitiveValues = []) {
  let text = String(value ?? "");
  const secrets = Object.entries(process.env)
    .filter(([key]) => /TOKEN|SECRET|API_KEY|PRIVATE_KEY|SIGNING_KEY/.test(key))
    .map(([, secret]) => secret);
  for (const secret of [...secrets, ...sensitiveValues].filter(value => String(value || "").length >= 3).sort((a, b) => String(b).length - String(a).length)) {
    text = text.split(String(secret)).join("[redacted]");
  }
  return text
    .replace(/Bearer\s+[^\s"',}]+/gi, "Bearer [redacted]")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]")
    .replace(/\+?\d[\d ()-]{8,}\d/g, "[number]")
    .slice(0, 2000);
}

export function describeError(error) {
  return {
    name: safeDiagnosticText(error?.name || "Error"),
    message: safeDiagnosticText(error?.message || error || "Unknown error"),
    ...(error?.status && { status: error.status }),
    ...(error?.code && { code: safeDiagnosticText(error.code) }),
  };
}
