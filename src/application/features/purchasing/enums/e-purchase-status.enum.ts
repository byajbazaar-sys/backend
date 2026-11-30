/** Where a purchase stands with delivery. Derived from what was received; `cancelled` is set by hand. */
export enum EPurchaseStatus {
  Ordered = 'ordered',
  PartiallyReceived = 'partially_received',
  Received = 'received',
  Cancelled = 'cancelled',
}
