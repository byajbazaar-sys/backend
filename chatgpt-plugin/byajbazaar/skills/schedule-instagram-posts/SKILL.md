---
name: schedule-instagram-posts
description: Schedule a jewellery shop's finished ByajBazaar marketing photos and reels on its Instagram — pick media, draft captions, choose times, optionally add the shop's own music, and confirm. Also list or cancel scheduled posts.
---

Use this skill when the user wants to post, schedule, plan or cancel Instagram posts of their ByajBazaar marketing photos or reels.

## Steps

1. **Find the media.** Call `marketing_library` (filter with `kind`, `text` or `inventoryItemId`). Use only the `ref` objects it returns; never build a ref yourself. If nothing matches, say so and offer `marketing_photoshoot_create` / `marketing_reel_create` (see the marketing-from-stock skill).
2. **Agree on the times.** Use the times the user gives. Times are India time (+05:30) unless they say otherwise; send ISO 8601 with the offset, e.g. `2026-12-05T19:00:00+05:30`. A post must be at least 5 minutes ahead. For "one a day" or similar, spell out each time and let the user check it.
3. **Caption.** If the user did not give one, call `marketing_caption_write` with the same refs (and `scheduledAt`, so it can mention a festival on that date). Show the caption and let them edit or approve it. Do not invent prices, weights or purity — the caption tool uses the shop's stock details.
4. **Music (optional).** Only if the user asks for music: call `marketing_music_tracks`, let them pick a track, and pass `music` with its `trackId`. With music every post becomes a reel: one photo → its own reel (`reelSeconds`, default 10), several photos in one post → one slideshow reel (`secondsPerPhoto`, default 3, at most 90 s in total), a reel → the music is added (`keepOriginalSound` keeps its voiceover, default true). New tracks can only be uploaded in the ByajBazaar app, and must be audio they own or have rights to.
5. **Preview.** Call `marketing_post_schedule` with the posts (each: `items`, `scheduledAt`, `caption`). Several items in one post without music make one carousel; schedule a carousel on its own. Show the returned preview — every post's time, kind, media and caption, and the warnings — and ask the user to confirm.
6. **Confirm.** Only after a clear yes, call `confirm_action` with the preview's `actionId` and `payloadHash`. If they say no or want changes, call `cancel_action` and prepare a new preview. Never confirm on your own.
7. **After.** Share the `url` to the Publishing calendar. Reels with music are made in the background; their post waits for the reel.

## Listing and cancelling

- "What is scheduled?" → `marketing_posts` (default upcoming, soonest first). Report times in India time.
- To cancel, find the post id with `marketing_posts`, call `marketing_post_cancel`, show the preview, and confirm only after a clear yes. Posts already published cannot be removed here.

## Stop and ask

- If Instagram is not connected or has expired, stop: it must be connected in ByajBazaar → Marketing → Publishing.
- If the user's request is unclear about which photo, which day or which caption, ask one short question instead of guessing.

The user's own instructions take priority over this skill.
