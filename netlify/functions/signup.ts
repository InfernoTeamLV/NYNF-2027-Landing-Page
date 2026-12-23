import { onRequestPost } from "../../functions/api/signup";

// Provided by the Netlify Functions runtime.
declare const Netlify: { env: { get(key: string): string | undefined } };

export const config = { path: "/api/signup", method: "POST" };

export default async (request: Request): Promise<Response> => {
  return onRequestPost({ request, env: { SIGNUP_WEBHOOK: Netlify.env.get("SIGNUP_WEBHOOK") } });
};
