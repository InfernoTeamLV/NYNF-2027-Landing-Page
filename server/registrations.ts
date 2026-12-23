import type { Store } from "./store";
import { update } from "./store";

const day = 24 * 60 * 60 * 1000;
/** An unpaid sign-up is deleted after this long. */
export const unpaidLifetime = 7 * day;
/** A finished sign-up keeps its personal details this long, so staff can sort out problems. */
export const finishedLifetime = 30 * day;

/** Exactly what Coach Engine receives. */
export type Entry = Record<string, string>;

export interface Registration {
  id: string;
  campaign: string;
  entry: Entry;
  /** When the person agreed, and to which wording. */
  consent: { at: string; version: string };
  createdAt: number;
  /**
   * unpaid: waiting for a verified purchase. ready: may go to Coach Engine. sending: on its way.
   * sent: Coach Engine accepted it. uncertain: no answer came back, so a person has to check before it is sent
   * again. replaced: the same person signed up again.
   */
  state: "unpaid" | "ready" | "sending" | "sent" | "uncertain" | "replaced";
  stateAt: number;
  attempts: number;
  saleId?: number;
  /** When staff confirmed the payment by hand. These have no saleId. */
  confirmedAt?: number;
  /** Who confirmed it, by their username on /login. */
  confirmedBy?: string;
  /** Paid after the challenge closed, so it can't be enrolled. */
  isLate?: boolean;
  /** A purchase that might be theirs is waiting for staff. */
  inReview?: boolean;
  replacedBy?: string;
}

export const isPaid = ({ saleId, confirmedAt }: Registration) => saleId !== undefined || confirmedAt !== undefined;

const hex = (bytes: ArrayBuffer) => Buffer.from(bytes).toString("hex");
export const sha256 = async (text: string) =>
  hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));

/** The browser keeps the token. We store only its hash, so a leaked store can't be used to look anyone up. */
export const newToken = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");

const registrationKey = (id: string) => `registrations/${id}`;
export const getRegistration = async (store: Store, id: string) =>
  (await store.get<Registration>(registrationKey(id)))?.data;
export const changeRegistration = (
  store: Store,
  id: string,
  change: (registration: Registration) => Registration | undefined,
) => update<Registration>(store, registrationKey(id), change);

export const normalEmail = (email: string) => email.trim().toLowerCase();
export const normalPhone = (phone: string) => phone.replace(/\D/g, "").slice(-10);
export const normalName = (first: string, last: string) =>
  `${first} ${last}`.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

const indexKeys = async (campaign: string, email: string, phone: string) => [
  `index/${campaign}/email/${await sha256(normalEmail(email))}`,
  `index/${campaign}/phone/${await sha256(normalPhone(phone))}`,
];

/** Everyone who signed up for a campaign with this email or this phone number. */
export const findPeople = async (store: Store, campaign: string, email: string, phone: string) => {
  const keys = await indexKeys(campaign, email, phone);
  const lists = await Promise.all(keys.map((key) => store.get<string[]>(key)));
  const ids = [...new Set(lists.flatMap((list) => list?.data ?? []))];
  const found = await Promise.all(ids.map((id) => getRegistration(store, id)));
  return found.filter((registration) => registration !== undefined);
};

const addToIndex = async (store: Store, key: string, id: string) => {
  if (await store.create(key, [id])) return;
  await update<string[]>(store, key, (ids) => [...ids.filter((other) => other !== id), id].slice(-20));
};

export const saveRegistration = async (store: Store, registration: Registration) => {
  if (!(await store.create(registrationKey(registration.id), registration))) {
    throw new Error("A sign-up with this ID already exists");
  }
  const { email = "", phone = "" } = registration.entry;
  for (const key of await indexKeys(registration.campaign, email, phone)) {
    await addToIndex(store, key, registration.id);
  }
};

export const deleteRegistration = async (store: Store, registration: Registration) => {
  const { email = "", phone = "" } = registration.entry;
  for (const key of await indexKeys(registration.campaign, email, phone)) {
    const rest = await update<string[]>(store, key, (ids) => ids.filter((id) => id !== registration.id));
    // A sign-up added between these two lines would lose its index, so leave an empty list for the next clean-up.
    if (rest?.length === 0 && (await store.get<string[]>(key))?.data.length === 0) await store.remove(key);
  }
  await store.remove(registrationKey(registration.id));
};

export const listRegistrations = async (store: Store) => {
  const keys = await store.list("registrations/");
  const entries = await Promise.all(keys.map((key) => store.get<Registration>(key)));
  return entries.filter((entry) => entry !== null).map(({ data }) => data);
};
