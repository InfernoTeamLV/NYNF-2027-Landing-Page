import signup from "../netlify/functions/signup";

// Only allow the loopback stand-in, even if the machine has production settings.
export const runSignup = async (request: Request, port?: number) => {
  const get = (key: string) =>
    key === "SIGNUP_WEBHOOK" && port ? `http://127.0.0.1:${port}` : undefined;
  Object.assign(globalThis, { Netlify: { env: { get } } });
  try {
    return await signup(request);
  } finally {
    Reflect.deleteProperty(globalThis, "Netlify");
  }
};
