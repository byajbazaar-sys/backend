---
name: girvi-dues-check
description: Review a jewellery shop's girvi (gold and silver loan) dues in ByajBazaar — who owes interest or principal, how much, and since when — and help record a payment the customer made, with confirmation.
---

Use this skill when the user asks about pending dues, overdue girvi loans, who to call for interest, or wants to record a loan payment.

1. **Dues.** Call `dues_list` (narrow by `customer` name, or `type`: OVERDUE, UPCOMING or PAST_DUE, if the user says). Report each loan's customer, amount due and how long it has been due, exactly as returned — never estimate interest yourself. Share the links so the user can open the loans in ByajBazaar.
2. **One customer.** For a named customer, call `customers_search`, then `loans_search` for their loans. If several customers match, list them and ask which one.
3. **Recording a payment.** Only when the user says a customer paid: ask for anything missing (amount, interest or principal, payment mode) instead of guessing, then call `payments_record`. Show the preview and any duplicate-payment warning, and call `confirm_action` only after a clear yes; otherwise `cancel_action`.
4. **Summary.** For an overview of money due and deposits held, `reports_overview` gives the shop totals.

Money is serious: never round, assume or infer amounts, dates, weights or purity. If the request is unclear, ask one short question.

The user's own instructions take priority over this skill.
