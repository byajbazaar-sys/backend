---
name: make-sales-bill
description: Make, edit and share a jewellery shop's sales bills in ByajBazaar — price stock items at the rate the user gives (like the POS), add GST, confirm, then give print / PDF / WhatsApp links. Also find and correct existing bills.
---

Use this skill when the user wants to bill a customer, make an invoice or estimate, change a bill, or print or share a bill.

## Making a bill

1. **Items.** Use the SKUs or items the user names. If they describe items in words, call `inventory_search` first and confirm which items they mean. Each stock item goes on the bill once (use `quantity` for pieces).
2. **Price — never guess.** For each item use exactly one of:
   - `ratePerGram`: the rate per gram the user gives for that item's metal and purity (e.g. "22K aaj 7,200"). The price is net weight × rate + the item's own making charge, as the POS computes it;
   - `price`: a final price the user gives for one piece;
   - `useTagPrice: true`: only if the user says to use the tag / stored price.
   If the user gave none of these, ask (the tool's question names the metal, purity and tag price). Only pass `making` if the user changes the making charge.
3. **Customer.** For a saved customer, find them with `customers_search` and pass `customerId`; otherwise pass the name and mobile the user gives, or leave it out for a walk-in. A GSTIN only if the user gives one.
4. **Bill type and payment.** `billType` is `gst` (tax invoice with 3% GST, default) unless the user asks for an estimate / kachha / informal bill. Ask for the payment mode if they did not say. Pass `discount` and `amountReceived` only if the user gave them.
5. **Preview.** Call `bills_create` and show the preview: each item's working (weight × rate + making), subtotal, discount, CGST, SGST, round off, grand total, payment and the warning that the items are marked sold. Ask the user to confirm.
6. **Confirm.** Only after a clear yes, call `confirm_action` with its `actionId` and `payloadHash`; on no, `cancel_action`. Never confirm on your own.
7. **Share.** Give the bill number and the links: `printUrl` (prints), `pdfUrl` (downloads the PDF), `whatsappUrl` (opens WhatsApp sharing). They open ByajBazaar; the user may need to sign in.

## Finding and editing a bill

- Find bills with `bills_search` (customer name, mobile, bill number or dates); open one with `bills_get` for its lines and links.
- To change a bill, call `bills_update` with only what changes: customer details, payment mode, amount received, discount, or a line's new price / rate per gram / quantity (lines by their `lineId` or SKU). Show the from → to changes and the new total, and confirm only after a clear yes.
- Lines can't be added or removed, and bills can't be cancelled or deleted here — tell the user to do that in ByajBazaar → Bills.

Money is serious: never round, assume or infer a rate, price, weight, purity, discount or payment mode. If anything is unclear, ask one short question.

The user's own instructions take priority over this skill.
