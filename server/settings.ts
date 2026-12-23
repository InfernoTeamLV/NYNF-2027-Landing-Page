/** Settings from the host. Secrets are read here only, and never reach the browser. */
export interface Settings {
  /** Challenge sign-ups: members, and non-members who paid in time. */
  signupWebhook?: string;
  /** Optional. Gets a note without personal details when a purchase needs a person to look at it. */
  alertWebhook?: string;
  reviewPassword?: string;
  /** Present only when payments are switched on and every Mindbody setting is filled in. */
  mindbody?: MindbodySettings;
}

export interface MindbodySettings {
  apiKey: string;
  siteId: number;
  /** The pricing option's ID in the Public API. It is not the "po_" part of the purchase link. */
  serviceId: number;
  staffUsername: string;
  staffPassword: string;
  signatureKey: string;
}

export const readSettings = (get: (name: string) => string | undefined): Settings => {
  const text = (name: string) => get(name)?.trim() || undefined;

  const apiKey = text("MINDBODY_API_KEY");
  const siteId = Number(text("MINDBODY_SITE_ID"));
  const serviceId = Number(text("MINDBODY_SERVICE_ID"));
  const staffUsername = text("MINDBODY_STAFF_USERNAME");
  const staffPassword = text("MINDBODY_STAFF_PASSWORD");
  const signatureKey = text("MINDBODY_WEBHOOK_SIGNATURE_KEY");
  const isReady = apiKey && siteId && serviceId && staffUsername && staffPassword && signatureKey;

  return {
    signupWebhook: text("SIGNUP_WEBHOOK"),
    alertWebhook: text("ALERT_WEBHOOK"),
    reviewPassword: text("REVIEW_PASSWORD"),
    mindbody:
      text("PAYMENTS_ENABLED") === "true" && isReady
        ? { apiKey, siteId, serviceId, staffUsername, staffPassword, signatureKey }
        : undefined,
  };
};
