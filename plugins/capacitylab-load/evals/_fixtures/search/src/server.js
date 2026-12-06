import express from "express";
import jwt from "jsonwebtoken";
import pg from "pg";

const app = express();
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
app.use(express.json());

const auth = (req, res, next) => {
  try {
    req.user = jwt.verify((req.headers.authorization ?? "").replace("Bearer ", ""), process.env.JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: "unauthorized" });
  }
};

app.get("/health", (_req, res) => res.json({ ok: true }));

// Catalogue: Cloudflare caches these for 5 minutes in production.
app.get("/api/products", async (req, res) => {
  const page = Number(req.query.page ?? 1);
  const { rows } = await db.query("select id, name, price, category from products where ($1::text is null or category = $1) order by id limit 20 offset $2", [req.query.category ?? null, (page - 1) * 20]);
  res.set("cache-control", "public, max-age=300").json(rows);
});
app.get("/api/products/:id", async (req, res) => {
  const { rows } = await db.query("select * from products where id = $1", [req.params.id]);
  if (rows.length === 0) return res.status(404).end();
  res.set("cache-control", "public, max-age=300").json(rows[0]);
});

// Search (shipped 2026-10-06): full-text over the catalogue in Postgres, not cached.
app.get("/api/search", async (req, res) => {
  const page = Number(req.query.page ?? 1);
  const { rows } = await db.query("select id, name, price, category from products where search_vector @@ plainto_tsquery($1) order by ts_rank(search_vector, plainto_tsquery($1)) desc limit 20 offset $2", [req.query.q ?? "", (page - 1) * 20]);
  res.json(rows);
});

app.post("/api/auth/login", async (req, res) => {
  const { rows } = await db.query("select id from users where email = $1 and password_hash = crypt($2, password_hash)", [req.body.email, req.body.password]);
  if (rows.length === 0) return res.status(401).json({ error: "bad credentials" });
  res.json({ token: jwt.sign({ id: rows[0].id }, process.env.JWT_SECRET, { expiresIn: process.env.JWT_TTL ?? "15m" }) });
});

app.post("/api/cart/items", auth, async (req, res) => {
  const { rows } = await db.query("insert into cart_items(user_id, product_id, quantity) values ($1, $2, $3) returning cart_id", [req.user.id, req.body.productId, req.body.quantity ?? 1]);
  res.status(201).json({ cartId: rows[0].cart_id });
});

// Checkout charges the card through PAYMENTS_URL (a stub on staging) and writes the order.
app.post("/api/checkout", auth, async (req, res) => {
  const payment = await fetch(`${process.env.PAYMENTS_URL}/charges`, { method: "POST", body: JSON.stringify({ cartId: req.body.cartId }) });
  if (!payment.ok) return res.status(502).json({ error: "payment failed" });
  const { rows } = await db.query("insert into orders(cart_id, user_id) values ($1, $2) returning id", [req.body.cartId, req.user.id]);
  res.status(201).json({ orderId: rows[0].id, status: "confirmed" });
});

app.listen(process.env.PORT ?? 3000);
