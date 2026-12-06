# Editing and moderation

Like Wikipedia: adding is easy, undoing a bad edit is cheaper than making one. Unlike Wikipedia,
anonymous editors' IPs are never shown or stored in the clear (tenants fear landlord retaliation).

- [x] **Never delete or overwrite.** Every write is logged in `edits` (entity, action, before/after
      JSON, note, HMAC of the IP, time). Deletes only set `hidden`; hidden rows are left out of
      every read.
- [x] **Adding stays easy, removing gets hard.** Rents and units older than 24 hours, or added by
      someone else, can't be deleted, but anyone can edit them (pencil) with a required note.
      Edited rows show a history button listing every change and note.
- [x] **Flagging removed, for now.** Edit history replaced the 3-flags-hide system. Rows it
      already hid stay hidden; their history shows the `hide` but not the individual flags.
- [x] **Let people fix their own mistakes.** Each browser keeps a random token in localStorage
      (`src/api.ts`); its creator may edit or delete a row for 24 hours.
- [x] **Sanity filters.** Rents must be $300–$15,000 a month and start no more than a year out.
- [ ] **Flag rents far from the local median.** Wait until there is enough data per block group.
- [x] **Rate limiting.** Writes are limited to 30 a minute per IP hash (`WRITE_LIMIT` binding).
      `/admin` can revert everything from one IP hash.
- [ ] **Bot check.** Cloudflare Turnstile on writes, once spam comes from many IPs.
- [x] **"Recent changes" admin page.** `/admin`, behind the `ADMIN_TOKEN` secret: lists `edits`
      (filter by IP hash) with a revert button. Can't undo adding a company yet (no `hidden`).
- [ ] **A rent is a report, not a fact.** Drop `unique(unitId, date)`, keep every report, and show
      the median or latest. Disagreements become more data instead of edit wars. Decide before
      there is much data.
