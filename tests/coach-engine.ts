import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export type Answer = number | "none";

/** A stand-in for the Coach Engine webhooks. `answer` can change during a test; "none" drops the connection. */
export const coachEngine = async () => {
  const received: Array<Record<string, string>> = [];
  const paths: string[] = [];
  const standIn = { received, paths, answer: 200 as Answer, port: 0, close: () => void server.close() };
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const { answer } = standIn;
    if (answer === "none") return void request.socket.destroy();
    if (answer === 200) {
      received.push(JSON.parse(Buffer.concat(chunks).toString()));
      paths.push(request.url ?? "");
    }
    response.writeHead(answer).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  server.unref();
  standIn.port = (server.address() as AddressInfo).port;
  return standIn;
};
