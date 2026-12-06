# Editing and moderation

Like Wikipedia: adding is easy, undoing a bad edit is cheaper than making one. Unlike Wikipedia,
anonymous editors' IPs are never shown or stored in the clear (tenants fear landlord retaliation).

- [x] **Never delete or overwrite.** Every write is logged in `edits` (entity, action, before/after
      JSON, note, HMAC of the IP, time). Deletes only set `hidden`; hidden rows are left out of
      every read.
- [x] **Adding stays easy, removing gets hard.** Rents and units older than 24 hours, or added by
      someone else, can't be deleted, but anyone can edit them (pencil) with a required note.
      Edited rows show a history button listing every change and note. (Replaced the earlier
      3-flags-hide system; rows it already hid stay hidden.)
- [x] **Let people fix their own mistakes.** Each browser keeps a random token in localStorage
      (`src/api.ts`); its creator may edit or delete a row for 24 hours.
- [ ] **Sanity filters.** Reject or flag amounts outside roughly $300–$15k, dates in the future, and
      amounts far from the block-group median.
- [ ] **Bot and spam control.** Cloudflare Turnstile on writes plus the Workers rate-limiting binding,
      keyed per IP hash.
- [ ] **"Recent changes" admin page.** Behind a secret or Cloudflare Access: lists `edits` with a
      revert button (unhide, restore `before`).
- [ ] **A rent is a report, not a fact.** Drop `unique(unitId, date)`, keep every report, and show
      the median or latest. Disagreements become more data instead of edit wars. Decide before
      there is much data.
