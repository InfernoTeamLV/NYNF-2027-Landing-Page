import { createHmac, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { Settings } from "./settings";
import type { Store } from "./store";

type Logins = Settings["staffLogins"];

/** A password that someone chose. It replaces the temporary one in STAFF_LOGINS. */
interface ChosenPassword {
  salt: string;
  hash: string;
  /** Which temporary password it replaced. A new one in STAFF_LOGINS resets the login. */
  replaces: string;
}

export interface Session {
  name: string;
  /** Still on the temporary password, so all they can do is choose their own. */
  isTemporary: boolean;
}

const cookieName = "__Host-staff";
const lifetime = 12 * 60 * 60;
export const minChosenLength = 12;

const hmac = (key: string, text: string) => createHmac("sha256", key).update(text).digest("base64url");
const slowHash = async (password: string, salt: string) =>
  ((await promisify(scrypt)(password, salt, 32)) as Buffer).toString("base64url");
const isSame = (a: string, b: string) => {
  // Hashing first makes both the same length, and the time doesn't tell how much was right.
  const [x, y] = [a, b].map((text) => createHmac("sha256", "compare").update(text).digest());
  return timingSafeEqual(x!, y!);
};

const passwordKey = (name: string) => `staff/${name}`;
const fingerprint = (temporary: string) => hmac(temporary, "temporary-password");

const readChosen = async (store: Store, name: string, temporary: string) => {
  const chosen = (await store.get<ChosenPassword>(passwordKey(name)))?.data;
  return chosen?.replaces === fingerprint(temporary) ? chosen : undefined;
};

/** Returns who it is when both are right. A username that doesn't exist takes as long as a wrong password. */
export const checkLogin = async (
  store: Store,
  logins: Logins,
  username: string,
  password: string,
): Promise<Session | undefined> => {
  const name = username.trim().toLowerCase();
  const temporary = logins.get(name);
  const chosen = temporary === undefined ? undefined : await readChosen(store, name, temporary);
  const hash = await slowHash(password, chosen?.salt ?? "none");
  if (temporary === undefined) return;
  const isRight = chosen ? isSame(hash, chosen.hash) : isSame(password, temporary);
  return isRight ? { name, isTemporary: !chosen } : undefined;
};

/** Saves the password that someone chose. False means that it was changed somewhere else meanwhile. */
export const choosePassword = async (store: Store, logins: Logins, name: string, password: string) => {
  const temporary = logins.get(name);
  if (temporary === undefined || (await readChosen(store, name, temporary))) return false;
  const salt = randomBytes(16).toString("base64url");
  const chosen: ChosenPassword = { salt, hash: await slowHash(password, salt), replaces: fingerprint(temporary) };
  const old = await store.get(passwordKey(name));
  return old ? store.replace(passwordKey(name), chosen, old.etag) : store.create(passwordKey(name), chosen);
};

const cookie = (value: string, maxAge: number) =>
  `${cookieName}=${value}; Path=/; Max-Age=${maxAge}; Secure; HttpOnly; SameSite=Lax`;
export const endSession = cookie("", 0);

/** Signed with what the password is stored as, so a new password or a removed login ends the session. */
const sign = async (store: Store, logins: Logins, name: string, expires: string) => {
  const temporary = logins.get(name);
  if (temporary === undefined) return;
  const chosen = await readChosen(store, name, temporary);
  const signature = hmac(chosen?.hash ?? temporary, `staff-session.${name}.${expires}`);
  return { signature, isTemporary: !chosen };
};

export const startSession = async (store: Store, logins: Logins, name: string) => {
  const expires = String(Date.now() + lifetime * 1000);
  const signed = await sign(store, logins, name, expires);
  return signed ? cookie(`${name}.${expires}.${signed.signature}`, lifetime) : endSession;
};

export const readSession = async (
  store: Store,
  logins: Logins,
  cookies: string | null,
): Promise<Session | undefined> => {
  const value = cookies
    ?.split(/;\s*/)
    .find((part) => part.startsWith(`${cookieName}=`))
    ?.slice(cookieName.length + 1);
  const [name = "", expires = "", signature = ""] = value?.split(".") ?? [];
  if (!(Number(expires) > Date.now())) return;
  const expected = await sign(store, logins, name, expires);
  return expected && isSame(signature, expected.signature) ? { name, isTemporary: expected.isTemporary } : undefined;
};
