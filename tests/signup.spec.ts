import { expect, test } from "@playwright/test";
import { onRequestPost } from "../functions/api/signup";

const site = "https://example.com";
const member = { type: "member", first_name: "Dana", last_name: "Reyes", email: "dana@example.com", phone: "7025550142" };

/** No webhook is set, so an entry that passes every check gets a 503 and nothing is sent. */
const post = async (body: unknown, headers: Record<string, string> = {}) => {
  const request = new Request(`${site}/api/signup`, {
    method: "POST",
    headers: { origin: site, "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  return (await onRequestPost({ request, env: {} })).status;
};

test.beforeEach(({}, { project }) => test.skip(project.name !== "desktop", "Needs no browser"));

test("accepts complete entries only", async () => {
  expect(await post(member)).toBe(503);
  expect(await post({ ...member, type: "non-member", lives_local_and_new: true, service_texts: true })).toBe(503);
  for (const wrong of [
    { type: "admin" },
    { first_name: " " },
    { last_name: 5 },
    { email: "dana@" },
    { phone: "555" },
    { first_name: "x".repeat(101) },
    { type: "non-member", service_texts: true },
    { type: "non-member", lives_local_and_new: true, service_texts: "yes" },
  ]) {
    expect(await post({ ...member, ...wrong }), JSON.stringify(wrong)).toBe(400);
  }
});

test("turns away other sites, other formats, junk and bots", async () => {
  expect(await post(member, { origin: "https://elsewhere.example" })).toBe(403);
  expect(await post(member, { "content-type": "text/plain" })).toBe(415);
  expect(await post("not json")).toBe(400);
  expect(await post("null")).toBe(400);
  expect(await post({ ...member, extra: "x".repeat(5_000) })).toBe(413);
  expect(await post({ ...member, company: "Bot Inc" })).toBe(204);
});
