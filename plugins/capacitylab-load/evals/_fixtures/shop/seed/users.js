// Creates test users on staging: loadtest-001@shop.example ... loadtest-050@shop.example,
// all with the password from SHOP_TEST_PASSWORD.
import pg from "pg";

const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const password = process.env.SHOP_TEST_PASSWORD;
for (let i = 1; i <= 50; i++) {
  const email = `loadtest-${String(i).padStart(3, "0")}@shop.example`;
  await db.query("insert into users(email, password_hash) values ($1, crypt($2, gen_salt('bf'))) on conflict do nothing", [email, password]);
}
await db.end();
