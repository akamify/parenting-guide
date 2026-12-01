import { LEAD_STATUS_COLUMNS, markCell, readLead, readLeadStatus } from "./googleSheet";
import { cleanPhone10 } from "./phone";
import { getWebinarReminderTimes } from "./webinar";
import { withLock } from "./requestGuard";
import { describeError } from "./diagnostics";
import { isWhatsAppSendingEnabled, send1DayReminder, sendMorningReminder, send10MinReminder, sendLiveNow } from "./waspakamify";

export const reminderTypes = ["1day", "morning", "10min", "live"];
const senders = { "1day": send1DayReminder, morning: sendMorningReminder, "10min": send10MinReminder, live: sendLiveNow };
export function getReminderWindowMs() {
  const configured = Number(process.env.CRON_WINDOW_MINUTES || 30);
  return (Number.isFinite(configured) && configured > 0 ? Math.min(configured, 30) : 30) * 60_000;
}

export async function deliverReminder(rowNumber, type, expectedLeadId) {
  const context = { leadId: expectedLeadId, rowNumber, type };
  const skip = reason => {
    console.info("WhatsApp reminder skipped", { ...context, reason });
    return { skipped: true, reason };
  };
  if (!Object.hasOwn(senders, type)) return skip("unknown-type");
  let stage = "lock";
  try {
    return await withLock(`reminder:${rowNumber}:${type}`, async () => {
      stage = "read-lead";
      const row = await readLead(rowNumber);
      if (!row || (expectedLeadId && row[14] !== expectedLeadId)) return skip("lead-not-found");
      if (["yes", "skipped", "disabled"].includes(readLeadStatus(row, type))) return skip("already-processed");
      if (row[15] && row[15] !== "yes") return skip("no-consent");
      const webinar = new Date(row[8]);
      if (!Number.isFinite(webinar.getTime())) return skip("invalid-date");
      const scheduledAt = getWebinarReminderTimes(webinar)[type];
      const now = Date.now();
      const windowMs = getReminderWindowMs();
      Object.assign(context, { scheduledAt: new Date(scheduledAt).toISOString(), latenessSeconds: Math.floor((now - scheduledAt) / 1000), windowMinutes: windowMs / 60_000 });
      if (now < scheduledAt) return skip("not-due");
      if (now >= scheduledAt + windowMs || (type !== "live" && now >= webinar.getTime())) return skip("expired");
      if (!isWhatsAppSendingEnabled()) return skip("disabled");
      stage = "provider-send";
      console.info("WhatsApp reminder sending", context);
      await senders[type]({ name: String(row[1] || ""), phone10: cleanPhone10(row[3]), webinarDay: row[5], webinarDate: row[6], webinarTime: row[7] });
      stage = "record-acceptance";
      await markCell(rowNumber, LEAD_STATUS_COLUMNS[type], "yes");
      console.info("WhatsApp reminder accepted", context);
      return { skipped: false };
    });
  } catch (error) {
    console.error("WhatsApp reminder failed", { ...context, stage, error: describeError(error) });
    throw error;
  }
}
