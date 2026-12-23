import type { MindbodySettings } from "./settings";

const api = "https://api.mindbodyonline.com/public/v6";

/** The parts of Mindbody's GET Sales and GET Clients answers that we check. */
export interface Sale {
  Id: number;
  SaleDateTime?: string | null;
  ClientId?: string | null;
  PurchasedItems?: Array<{
    Id?: number | null;
    IsService?: boolean | null;
    UnitPrice?: number | null;
    Quantity?: number | null;
    DiscountAmount?: number | null;
    TotalAmount?: number | null;
    Returned?: boolean | null;
    RecipientClientId?: number | string | null;
  }> | null;
  Payments?: Array<{ Amount?: number | null; Type?: string | null }> | null;
}

export interface Client {
  Id: string;
  UniqueId?: number | null;
  FirstName?: string | null;
  LastName?: string | null;
  Email?: string | null;
  MobilePhone?: string | null;
  HomePhone?: string | null;
}

export interface Mindbody {
  getSale(id: number): Promise<Sale | undefined>;
  getClient(id: string): Promise<Client | undefined>;
  /** Sales since a moment, for catching up when a notification got lost. */
  listSales(since: Date): Promise<Sale[]>;
}

/** Mindbody signs the exact bytes it sends: "sha256=" plus the base64 HMAC-SHA-256 of the body. */
export const isSignedByMindbody = async (body: string, signature: string | null, signatureKey: string) => {
  const match = /^sha256=([A-Za-z0-9+/]{43}=)$/.exec(signature ?? "");
  if (!match?.[1]) return false;
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(signatureKey),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  return crypto.subtle.verify("HMAC", key, Buffer.from(match[1], "base64"), encoder.encode(body));
};

/** Mindbody reads and writes times without an offset, in the studio's own time zone. */
export const studioTime = (date: Date) =>
  date.toLocaleString("sv-SE", { timeZone: "America/Los_Angeles" }).replace(" ", "T");

export const mindbodyApi = (settings: MindbodySettings): Mindbody => {
  let token: Promise<string> | undefined;

  const call = async (path: string, init: RequestInit = {}, authorization?: string) => {
    const response = await fetch(`${api}${path}`, {
      ...init,
      headers: {
        "Api-Key": settings.apiKey,
        SiteId: String(settings.siteId),
        "User-Agent": "campaign-signup",
        "content-type": "application/json",
        ...(authorization && { Authorization: authorization }),
      },
      signal: AbortSignal.timeout(8_000),
    });
    // The path can hold a client's ID, so log only the kind of request.
    if (!response.ok) throw new Error(`Mindbody answered ${response.status} to ${path.split("?")[0]}`);
    return response.json() as Promise<Record<string, unknown>>;
  };

  const signIn = () =>
    (token ??= call("/usertoken/issue", {
      method: "POST",
      body: JSON.stringify({ Username: settings.staffUsername, Password: settings.staffPassword }),
    }).then(({ AccessToken }) => {
      if (typeof AccessToken !== "string") throw new Error("Mindbody issued no staff token");
      return AccessToken;
    }));

  const read = async (path: string, query: Record<string, string>) =>
    call(`${path}?${new URLSearchParams(query)}`, {}, await signIn());

  return {
    async getSale(id) {
      const { Sales } = await read("/sale/sales", { "request.saleId": String(id) });
      return (Sales as Sale[] | undefined)?.find((sale) => sale.Id === id);
    },
    async getClient(id) {
      const { Clients } = await read("/client/clients", { "request.clientIDs": id });
      return (Clients as Client[] | undefined)?.find((client) => String(client.Id) === id);
    },
    async listSales(since) {
      const sales: Sale[] = [];
      for (let offset = 0; offset < 1_000; offset += 100) {
        const { Sales } = await read("/sale/sales", {
          "request.startSaleDateTime": studioTime(since),
          "request.limit": "100",
          "request.offset": String(offset),
        });
        const page = (Sales as Sale[] | undefined) ?? [];
        sales.push(...page);
        if (page.length < 100) break;
      }
      return sales;
    },
  };
};
