# Minal Gems — Invoice Print Route Hotfix

## Problem fixed

The canonical invoice print page used `searchParams` inside the component but did not destructure it from the page props. This caused a server-side `ReferenceError` when `/invoices/print/[id]` rendered, which is the URL opened by the Print / Save PDF button.

The page signature now destructures both `params` and `searchParams`:

```tsx
export default async function InvoicePrintPage({ params, searchParams }: Props) {
```

This preserves the existing invoice design, 55 mm letterhead space, and optional `?view=receipt` behavior.

## Apply

Copy this file into the same path in the repository, replacing the existing file:

`app/(print)/invoices/print/[id]/page.tsx`

Then commit, push, and let Vercel redeploy.

## Verification

- Confirmed TypeScript previously reported `Cannot find name 'searchParams'` at the exact failing line.
- Confirmed the patched file no longer reports that undefined-name error.
- The standalone workspace does not have the application's dependencies installed, so this is not a full Next.js production build or live Vercel test.

The `files.minalgem.com` `ERR_CONNECTION_REFUSED` requests visible in the screenshot are separate product-image/storage-host failures. They can cause missing thumbnails but are not the cause of this print-route ReferenceError.
