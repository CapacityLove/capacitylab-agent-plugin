# Shop

A small online shop: product catalogue, cart and checkout (Express + PostgreSQL).

- Staging: https://staging.shop.example (deployed from `main`, see `deploy/staging.env`)
- Production: https://shop.example (deployed from tags)
- Test users for staging: `npm run seed` (see `seed/users.js`)

Payments go through `PAYMENTS_URL`; on staging it points at our stub.
