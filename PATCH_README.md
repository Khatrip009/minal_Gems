# Minal Gems Navigation 404 Hotfix

## Why these 404s occur

The original `lib/nav.ts` displayed sidebar links for `/bookings`, `/material/lots`, `/purchases`, and `/expenses`, but the uploaded repository has no corresponding App Router `page.tsx` files. The same problem existed for `/buyback` and `/schemes`; the craftsman bottom-nav helper also referenced `/issues`.

Next.js `<Link>` prefetches visible links. Therefore the browser can request the missing routes as RSC (`?_rsc=...`) payloads even before the user clicks them. These 404s are not caused by the Supabase `company_settings` PATCH shown in the browser console.

## Files in this overlay

- `lib/nav.ts`: removes navigation entries whose screens are not implemented and fixes dashboard home to `/dashboard`.
- `components/sidebar.tsx`: logo now returns to `/dashboard` instead of the public storefront `/`.
- `components/primitives/recent-activity.tsx`: purchase and buyback activity remains visible but is no longer linked to nonexistent detail screens.
- Dashboard error/not-found and `/403` back links now return to `/dashboard`.

## Apply

Copy the overlay files into the matching paths in the repository, replacing those files. No SQL migration is required.

## Important

This hotfix hides unfinished modules from navigation; it does not implement bookings, material-lot, purchase, expense, buyback, or gold-scheme screens. The underlying database tables may exist, but a functioning UI needs separate implementation. The real Material Lots module should be built around the appropriate material inventory schema rather than redirected to Metal Lots or Stone Lots.

After applying:

```bash
npm run build
git add .
git commit -m "Fix missing dashboard navigation routes"
git push origin main
```

After deployment, hard-refresh the dashboard. Missing-route RSC 404s for the removed links should stop. Other unrelated 404s should be investigated separately.
