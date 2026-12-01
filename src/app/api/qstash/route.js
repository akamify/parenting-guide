import { NextResponse } from "next/server";
import { verifyQstashRequest } from "../../lib/qstash";
import { findRowByLeadId } from "../../lib/googleSheet";
import { deliverReminder, reminderTypes } from "../../lib/reminders";
import { readLimitedText } from "../../lib/requestGuard";
import { describeError } from "../../lib/diagnostics";

export async function POST(req) {
  let context = {};
  try {
    const signature = req.headers.get("upstash-signature");
    if (!signature) {
      console.warn("WhatsApp callback rejected", { reason: "missing-signature" });
      return NextResponse.json({ ok: false, message: "Unauthorized" }, { status: 401 });
    }
    const body = await readLimitedText(req);
    if (!await verifyQstashRequest({ body, signature, reqUrl: req.url })) {
      console.warn("WhatsApp callback rejected", { reason: "invalid-signature", path: new URL(req.url).pathname });
      return NextResponse.json({ ok: false, message: "Invalid signature" }, { status: 401 });
    }
    const data = JSON.parse(body);
    if (!reminderTypes.includes(data?.type) || typeof data?.leadId !== "string") return NextResponse.json({ ok: false, message: "Invalid reminder" }, { status: 400 });
    context = { leadId: data.leadId, type: data.type };
    console.info("WhatsApp reminder callback received", context);
    const rowNumber = await findRowByLeadId(data.leadId);
    if (!rowNumber) {
      console.warn("WhatsApp reminder callback skipped", { ...context, reason: "lead-not-found" });
      return NextResponse.json({ ok: true, skipped: true, reason: "lead-not-found" });
    }
    const result = await deliverReminder(rowNumber, data.type, data.leadId);
    // An early callback must be retried instead of acknowledged and lost.
    if (result.reason === "not-due") return NextResponse.json({ ok: false, ...result }, { status: 503 });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    if (error instanceof SyntaxError) return NextResponse.json({ ok: false }, { status: 400 });
    console.error("Reminder processing failed", { ...context, error: describeError(error) });
    return NextResponse.json({ ok: false, message: "Reminder processing failed" }, { status: error.status || 500 });
  }
}
