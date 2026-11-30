# Vendors & purchases

> Buying stock from suppliers: vendor profiles, each vendor's catalogue (photos, rates, rate history), purchases,
> deliveries that can come in parts, and payments that can be made in parts. Backend:
> `src/application/features/purchasing`. Frontend: `/vendors`, `/purchases` (`components/vendors`,
> `hooks/useVendors.ts`).

## 1. Kept apart from inventory

The area has its own tables, services and screens. It touches inventory in exactly one place, the
`VENDOR_STOCK_PORT` (`IVendorStockPort`, implemented by `src/infrastructure/purchasing/vendor-inventory-stock.adapter.ts`):

| Call | What it does |
| --- | --- |
| `findItems(shopId, ids)` | Reads id, SKU, name, stock and status of stock items, to show a catalogue entry's link. |
| `addStock(shopId, itemId, qty)` | `stock_quantity += qty` for a received delivery. A `SOLD` item becomes `AVAILABLE`; reserved / damaged / in-repair items keep their status. Runs in the delivery's transaction; the inventory reports cache is refreshed after commit. |

No inventory service, model or table was changed. A catalogue entry's `inventory_item_id` is a plain foreign key
(`ON DELETE SET NULL`): deleting the stock item turns the entry into a standalone one.

Permissions: `vendors/*` and `purchases/*` follow the shop's **inventory** permission (view to read, edit to change),
in `shop-permissions.ts` and the frontend's `NAV_MODULE`. The plan paywall applies as for other features.

## 2. Data

| Table | Holds |
| --- | --- |
| `vendors` | Profile: name, contact, phone, GSTIN, PAN, address, tags ("what they supply"), bank / UPI, notes, active. |
| `vendor_catalogue_entries` | What a vendor supplies: name, vendor's code, metal, purity, priced per piece or per gram, rate, making (same basis), approx. weight per piece, minimum order, delivery days, photos (`image_refs`, cover first, max 8), optional stock link. |
| `vendor_catalogue_rates` | Rate history: a row when an entry is created and whenever its rate, making or basis changes. |
| `purchases` | Header (dates, vendor bill no., notes, discount, tax, other charges) plus the stored figures lists filter on: subtotal, total, paid, total / received pieces, `status`, `payment_status`. Numbered per shop: `PO-000001` … |
| `purchase_lines` | Copied from the catalogue when ordered (description, code, rate, basis, stock link) — later rate changes do not touch old purchases. `received_quantity` per line. |
| `purchase_receipts` | One row per delivery; `lines` (JSON) = pieces per line and whether they were added to stock. |
| `purchase_payments` | Amount, date, method (cash / UPI / bank transfer / cheque / card / other), UTR or cheque no., note. |

Migration: `1795200000000-CreateVendorsAndPurchases.ts` (idempotent; inventory tables untouched).

## 3. Rules

- **Line amount** = rate × pieces (per piece) or rate × weight (per gram), plus the line's making charges.
  **Total** = Σ lines − discount + tax + other charges. Money is rounded to paise.
- **Status** comes from deliveries: `ordered` → `partially_received` → `received`; `cancelled` is set by hand.
- **Deliveries:** each line can receive at most what is still pending; linked lines add exactly the pieces received
  to stock. A delivery is one transaction with the purchase row locked — a refused line rolls back the whole delivery.
- **Payments:** never more than the balance; `payment_status` is `unpaid` / `partial` / `paid`. A payment entered by
  mistake can be removed (the balance goes back up).
- **Editing:** the header (dates, bill no., notes, charges) can always change; the lines only until the first
  delivery. The total can't drop below what was already paid.
- **Cancelling:** only when nothing was received or paid. A cancelled purchase owes nothing and takes no deliveries
  or payments.
- **Vendors:** an inactive vendor stays in history but gets no new purchases. Only a vendor without purchases can be
  deleted (it takes its catalogue with it).
- **Vendor balance** = Σ (total − paid) over its non-cancelled purchases.

## 4. API (`/api/v1`)

| Method & path | |
| --- | --- |
| `GET vendors/overview` | Outstanding, open / late purchases, bought & paid this month, tag and city values for filters. |
| `GET vendors` | `search` (name, contact, phone, GSTIN, city, or a catalogue item's name / code), `isActive`, `tag`, `city`, `hasOutstanding`, `sortField` (`name`, `outstanding`, `totalPurchased`, `lastPurchaseAt`, `createdAt`), `sortOrder`, `page`, `limit`. |
| `POST vendors` · `GET/PATCH/DELETE vendors/:id` | |
| `GET vendors/:id/catalogue` | `search`, `link` (`linked` / `standalone`), `isActive`, `metalType`, `rateBasis`, `sortField` (`name`, `rate`, `rateUpdatedAt`, `createdAt`). |
| `POST vendors/:id/catalogue` · `GET/PATCH/DELETE …/catalogue/:entryId` | `rateNote` is stored with a rate change. |
| `GET …/catalogue/:entryId/rates` | Rate history, newest first. |
| `POST …/images` (multipart `image`, `asCover`) · `DELETE …/images/:imageId` · `PUT …/images/order` | Photos. |
| `GET purchases` | `search` (PO no., vendor bill no., vendor name, line description / code), `vendorId`, `status`, `paymentStatus`, `dateFrom` / `dateTo` (order date), `overdue`, `hasBalance`, `sortField` (`orderDate`, `expectedDate`, `totalAmount`, `balance`, `createdAt`). List items have no lines / receipts / payments. |
| `POST purchases` | Lines from the catalogue (`catalogueEntryId`, `quantity`, optional rate / weight / making overrides) or custom (`description`, `rate`, …). Optional `receiveAll` and `payment` record a delivery and a payment in the same step. |
| `GET/PATCH purchases/:id` · `POST purchases/:id/cancel` | |
| `POST purchases/:id/receipts` | `{ lines: [{ lineId, quantity }] }` or `{ receiveAll: true }`, optional `receivedAt`, `note`. |
| `POST purchases/:id/payments` · `DELETE purchases/:id/payments/:paymentId` | |

## 5. Tests

`test/purchasing/purchasing.test.ts` (in `yarn test`) covers the money, partial deliveries and payments, edit and
cancel rules and the permission mapping, with in-memory ports. The repositories, the migration and the HTTP layer were
also checked against real Postgres (PGlite) while building this.

## 6. Not done yet

- Undoing a delivery (taking received pieces back out of stock) — not supported; correct stock in inventory.
- Screens are in English; Hindi / Gujarati have only the menu label.
- Not available to ByajBazaar AI / the ChatGPT plugin yet (no assistant tools for vendors or purchases).
