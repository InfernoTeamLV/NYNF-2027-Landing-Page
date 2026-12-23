/**
 * Everything that belongs to one campaign. For the next one, add an entry here and point
 * `current` at it. Payment checks, matching and delivery do not change.
 */
export interface Campaign {
  id: string;
  /** The `source` value that Coach Engine receives. */
  source: string;
  /** Sign-ups stop at this moment. A payment made later never enrolls anyone. */
  closesAt: number;
  offer: {
    name: string;
    /** What Mindbody charges, before any tax. */
    price: number;
    /** Mindbody's own purchase page, from "copy link" on the pricing option. */
    checkoutUrl: string;
  };
}

export const nynf2027: Campaign = {
  id: "nynf-2027",
  source: "New Year New Fire",
  // Midnight in Las Vegas, as Sunday, January 3rd ends.
  closesAt: Date.parse("2027-01-04T00:00:00-08:00"),
  offer: {
    name: "The Inferno 14 Day Experience",
    price: 98,
    checkoutUrl:
      "https://go.mindbodyonline.com/book/app/pricing/bus_11AXjPEx2ki2C6Zu1/po_11AXjPEx2ki2BzRmv?mbo_src=po-mgmt-copy-link",
  },
};

export const current = nynf2027;
