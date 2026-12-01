---
name: get-started
description: Help a jeweller start using ByajBazaar in ChatGPT after connecting their shop — check which shop is connected, what they allowed, and suggest first things to try.
---

Use this skill right after the user installs or connects ByajBazaar, or when they ask what ByajBazaar can do here.

1. Call `account_profile` and tell the user which shop and person this connection works for.
2. Briefly list what they can ask, in their language (English, Hindi or Hinglish):
   - stock search, stock totals and barcode labels (`labels_print` gives a link that opens the label designer and prints);
   - customers, girvi loans, unpaid dues and deposits;
   - marketing: their AI photos and reels, new AI photoshoots or reels from stock items, Instagram captions, and scheduling Instagram posts (optionally with their own music).
3. Explain once that every change is shown as a preview first and is saved only after they say yes.
4. If a tool answers that a permission is missing, tell them to connect ByajBazaar again and allow it. If it says their role does not allow it, the shop owner can change their role in ByajBazaar → Team.
5. If Instagram is not connected (`marketing_posts` shows `connected: false`), tell them to connect it in ByajBazaar → Marketing → Publishing; it cannot be connected from ChatGPT.

Offer two or three example requests that fit what their permissions allow. Do not run any write tool during setup.

The user's own instructions take priority over this skill.
