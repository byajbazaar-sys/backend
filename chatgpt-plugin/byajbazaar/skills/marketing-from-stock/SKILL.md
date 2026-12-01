---
name: marketing-from-stock
description: Create AI marketing photos or reels of a jewellery shop's stock items in ByajBazaar (photoshoots and reel campaigns), follow their progress, and hand off to scheduling once they are ready.
---

Use this skill when the user wants new marketing content of a piece in their ByajBazaar stock, e.g. "make photos of AB-0012", "make a reel of the new kundan set", "marketing for today's new items".

1. **Identify the items.** Use the SKU or item the user names. If they describe items in words ("today's new bangles"), call `inventory_search` first (it needs the stock permission) and confirm which items they mean. At most 5 items at a time; each becomes its own photoshoot or reel.
2. **Choose what to make.**
   - Photos: `marketing_photoshoot_create` — 4 catalogue photos per item (gift box, close-up, display, flat lay), jewellery only. Optional `setting`: showroom, studio, wedding, festive; `aspect`: 4:5 for Instagram (default), 1:1, 3:4, 9:16. Ready in a few minutes.
   - Video: `marketing_reel_create` — 5 scene photos and short 9:16 videos per item. Optional `style`: studio, festive, luxury, minimal; `fast` for a quicker, simpler video. Takes 30–90 minutes.
   If the user did not say, ask whether they want photos, a reel, or both. Do not pick settings they did not ask for beyond the defaults.
3. **Preview and confirm.** Show the preview (items, settings, how long it takes). Only after a clear yes, call `confirm_action` with its `actionId` and `payloadHash`; otherwise `cancel_action`.
4. **Progress.** `marketing_library` lists finished media and `inProgress` work. Tell the user it continues in the background and they can ask later; do not poll repeatedly.
5. **Next step.** When media is ready, offer to schedule it with the schedule-instagram-posts skill.

If a tool says an item has no photo, tell the user to add a photo to the item in ByajBazaar first. Never create content for items from another shop or invent item details.

The user's own instructions take priority over this skill.
