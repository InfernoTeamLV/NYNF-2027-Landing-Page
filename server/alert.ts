import type { Settings } from "./settings";

/**
 * Tells staff that something happened. `details` can say who it was. They go in the email only, never to the
 * webhook or the log, and Netlify keeps a copy with the form until someone deletes it.
 */
export const sendAlert = async (
  { settings, siteUrl }: { settings: Pick<Settings, "alertWebhook">; siteUrl?: string },
  message: string,
  details?: string,
): Promise<void> => {
  const post = async (name: string, url: string, type: string, body: string) => {
    try {
      const headers = { "content-type": type };
      const answer = await fetch(url, { method: "POST", headers, body, signal: AbortSignal.timeout(5_000) });
      if (!answer.ok) console.error(`${name} answered ${answer.status}`);
    } catch {
      // Leave the error out of the log, because its text can include a private link.
      console.error(`${name} did not answer`);
    }
  };
  const work: Array<Promise<void>> = [];
  if (siteUrl) {
    // Netlify Forms emails this to staff. The form itself is in public/staff-alert.html.
    const body = new URLSearchParams({
      "form-name": "staff-alert",
      subject: "New Year New Fire: staff alert",
      message: [message, details, `${siteUrl}/login`].filter(Boolean).join("\n"),
    }).toString();
    work.push(post("The alert form", `${siteUrl}/staff-alert.html`, "application/x-www-form-urlencoded", body));
  }
  if (settings.alertWebhook) {
    work.push(post("The alert webhook", settings.alertWebhook, "application/json", JSON.stringify({ message })));
  }
  await Promise.all(work);
};
