require("dotenv").config();
const express = require("express");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const cookieParser = require("cookie-parser");
const bcrypt = require("bcryptjs");
const Database = require("better-sqlite3");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const Razorpay = require("razorpay");

const app = express();
const PORT = process.env.PORT || 3000;
const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, "data");
const UPLOAD_DIR = path.join(ROOT, "uploads");
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

app.use(helmet({ contentSecurityPolicy: false }));
app.use(cookieParser());
app.use(express.json({ limit: "100kb" }));
app.use(express.urlencoded({ extended: false }));
app.use(rateLimit({ windowMs: 15 * 60 * 1000, limit: 250 }));
const db = new Database(path.join(DATA_DIR, "store.sqlite"));
db.pragma("journal_mode = WAL");
db.exec(`
CREATE TABLE IF NOT EXISTS products (
 id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, description TEXT DEFAULT '',
 price_paise INTEGER NOT NULL, file_name TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS orders (
 id INTEGER PRIMARY KEY AUTOINCREMENT, product_id INTEGER NOT NULL, razorpay_order_id TEXT UNIQUE,
 payment_id TEXT, status TEXT NOT NULL DEFAULT 'created', created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS admins (id INTEGER PRIMARY KEY CHECK(id=1), email TEXT NOT NULL, password_hash TEXT NOT NULL);
`);

if (process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD && !db.prepare("SELECT id FROM admins WHERE id=1").get()) {
  db.prepare("INSERT INTO admins(id,email,password_hash) VALUES(1,?,?)")
    .run(process.env.ADMIN_EMAIL.toLowerCase(), bcrypt.hashSync(process.env.ADMIN_PASSWORD, 12));
}

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
    filename: (_req, file, cb) => cb(null, crypto.randomUUID() + ".pdf")
  }),
  limits: { fileSize: 20 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype !== "application/pdf" || !file.originalname.toLowerCase().endsWith(".pdf")) return cb(new Error("PDF files only"));
    cb(null, true);
  }
});
const sessions = new Map(); // Replace with persistent secure session store before production.
function requireAdmin(req, res, next) {
  const token = req.cookies.admin_session;
  if (!token || !sessions.has(token)) return res.status(401).json({ error: "Admin login required" });
  next();
}
app.use(express.static(path.join(ROOT, "public")));

app.get("/api/products", (_req, res) => {
  const rows = db.prepare("SELECT id,title,description,price_paise FROM products ORDER BY id DESC").all();
  res.json(rows);
});
app.post("/api/admin/login", rateLimit({ windowMs: 15*60*1000, limit: 10 }), (req, res) => {
  const email = String(req.body.email || "").toLowerCase();
  const password = String(req.body.password || "");
  const admin = db.prepare("SELECT * FROM admins WHERE id=1").get();
  if (!admin || email !== admin.email || !bcrypt.compareSync(password, admin.password_hash)) return res.status(401).json({error:"Invalid login"});
  const token = crypto.randomBytes(32).toString("hex");
  sessions.set(token, true);
  res.cookie("admin_session", token, { httpOnly:true, sameSite:"strict", secure:process.env.NODE_ENV==="production", maxAge: 8*60*60*1000 });
  res.json({ok:true});
});
app.post("/api/admin/logout", requireAdmin, (req,res) => {
  sessions.delete(req.cookies.admin_session);
  res.clearCookie("admin_session");
  res.json({ok:true});
});
app.post("/api/admin/products", requireAdmin, upload.single("pdf"), (req,res) => {
  if (!req.file) return res.status(400).json({error:"Upload a PDF"});
  const title = String(req.body.title || "").trim().slice(0,120);
  const description = String(req.body.description || "").trim().slice(0,1000);
  const price = Number(req.body.price);
  if (!title || !Number.isFinite(price) || price < 0 || price > 100000) {
    fs.unlinkSync(req.file.path);
    return res.status(400).json({error:"Enter a title and a valid price in rupees"});
  }
  const result = db.prepare("INSERT INTO products(title,description,price_paise,file_name) VALUES(?,?,?,?)")
    .run(title, description, Math.round(price*100), req.file.filename);
  res.json({ok:true,id:result.lastInsertRowid});
});
app.post("/api/create-order", async (req,res) => {
  try {
    const product = db.prepare("SELECT * FROM products WHERE id=?").get(Number(req.body.productId));
    if (!product) return res.status(404).json({error:"Product not found"});
    if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET) return res.status(503).json({error:"Payment gateway is not configured yet"});
    const rz = new Razorpay({key_id:process.env.RAZORPAY_KEY_ID,key_secret:process.env.RAZORPAY_KEY_SECRET});
    const order = await rz.orders.create({amount:product.price_paise,currency:"INR",receipt:"mt-"+Date.now()});
    db.prepare("INSERT INTO orders(product_id,razorpay_order_id,status) VALUES(?,?,?)").run(product.id,order.id,"created");
    res.json({orderId:order.id,amount:order.amount,currency:order.currency,keyId:process.env.RAZORPAY_KEY_ID,productTitle:product.title});
  } catch(e) { res.status(500).json({error:"Could not create payment order"}); }
});
app.post("/api/verify-payment", (req,res) => {
  const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body || {};
  const order = db.prepare("SELECT * FROM orders WHERE razorpay_order_id=?").get(razorpay_order_id);
  if (!order || !process.env.RAZORPAY_KEY_SECRET) return res.status(400).json({error:"Order not found"});
  const expected = crypto.createHmac("sha256",process.env.RAZORPAY_KEY_SECRET).update(razorpay_order_id+"|"+razorpay_payment_id).digest("hex");
  if (!razorpay_signature || !crypto.timingSafeEqual(Buffer.from(expected),Buffer.from(String(razorpay_signature)))) return res.status(400).json({error:"Payment verification failed"});
  db.prepare("UPDATE orders SET payment_id=?,status='paid' WHERE razorpay_order_id=?").run(razorpay_payment_id,razorpay_order_id);
  res.json({ok:true,downloadUrl:"/api/download/"+order.id});
});

app.get("/api/free-download/:productId", (req, res) => {
  const product = db.prepare(
    "SELECT * FROM products WHERE id=? AND price_paise=0"
  ).get(Number(req.params.productId));

  if (!product) {
    return res.status(404).send("Free product not found.");
  }

  const file = path.join(UPLOAD_DIR, product.file_name);

  if (!fs.existsSync(file)) {
    return res.status(404).send("File not found.");
  }

  res.download(file, path.basename(file, ".pdf") + ".pdf");
});

app.get("/api/download/:orderId", (req,res) => {
  const order = db.prepare("SELECT * FROM orders WHERE id=? AND status='paid'").get(Number(req.params.orderId));
  if (!order) return res.status(403).send("Payment not verified.");
  const product = db.prepare("SELECT * FROM products WHERE id=?").get(order.product_id);
  const file = path.join(UPLOAD_DIR,product.file_name);
  if (!fs.existsSync(file)) return res.status(404).send("File not found.");
  res.download(file, path.basename(file, ".pdf")+".pdf");
});
app.get("/health", (_req,res) => res.json({ok:true}));
app.use((err,_req,res,_next) => res.status(400).json({error:err.message || "Request failed"}));
app.listen(PORT, () => console.log("Meditalk Tamil store running on port "+PORT));
