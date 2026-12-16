
require("dotenv").config();

const express = require("express");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const cookieParser = require("cookie-parser");
const bcrypt = require("bcryptjs");
const multer = require("multer");
const crypto = require("crypto");
const Razorpay = require("razorpay");
const { createClient } = require("@supabase/supabase-js");

const app = express();
const PORT = process.env.PORT || 3000;

if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
  throw new Error("Supabase environment variables are missing");
}

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

const BUCKET = "pharmacy-pdfs";
const SIGNED_URL_SECONDS = 300;

app.use(helmet({ contentSecurityPolicy: false }));
app.use(cookieParser());
app.use(express.json({ limit: "100kb" }));
app.use(express.urlencoded({ extended: false }));
app.use(rateLimit({ windowMs: 15 * 60 * 1000, limit: 250 }));
app.use(express.static("public"));

const sessions = new Map();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 50 * 1024 * 1024,
    files: 1
  },
  fileFilter: (_req, file, cb) => {
    if (
      file.mimetype !== "application/pdf" ||
      !file.originalname.toLowerCase().endsWith(".pdf")
    ) {
      return cb(new Error("PDF files only"));
    }
    cb(null, true);
  }
});

function requireAdmin(req, res, next) {
  const token = req.cookies.admin_session;
  if (!token || !sessions.has(token)) {
    return res.status(401).json({ error: "Admin login required" });
  }
  next();
}

function getAdminPasswordHash() {
  if (!process.env.ADMIN_PASSWORD) return null;
  return bcrypt.hashSync(process.env.ADMIN_PASSWORD, 12);
}

const adminPasswordHash = getAdminPasswordHash();

async function getProduct(id) {
  const { data, error } = await supabase
    .from("products")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (error) throw error;
  return data;
}

async function makeDownloadUrl(storagePath) {
  const { data, error } = await supabase.storage
    .from(BUCKET)
    .createSignedUrl(storagePath, SIGNED_URL_SECONDS);

  if (error) throw error;
  return data.signedUrl;
}

// Student product list
app.get("/api/products", async (_req, res) => {
  try {
    const { data, error } = await supabase
      .from("products")
      .select("id,title,description,price_paise,category,course,semester,subject,unit")
      .order("id", { ascending: false });

    if (error) throw error;
    res.json(data || []);
  } catch (error) {
    console.error("Products error:", error.message);
    res.status(500).json({ error: "Could not load products" });
  }
});

// Admin login
app.post(
  "/api/admin/login",
  rateLimit({ windowMs: 15 * 60 * 1000, limit: 10 }),
  (req, res) => {
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");

    const adminEmail = String(process.env.ADMIN_EMAIL || "")
      .trim()
      .toLowerCase();

    if (
      !adminEmail ||
      !adminPasswordHash ||
      email !== adminEmail ||
      !bcrypt.compareSync(password, adminPasswordHash)
    ) {
      return res.status(401).json({ error: "Invalid login" });
    }

    const token = crypto.randomBytes(32).toString("hex");
    sessions.set(token, true);

    res.cookie("admin_session", token, {
      httpOnly: true,
      sameSite: "strict",
      secure: process.env.NODE_ENV === "production",
      maxAge: 8 * 60 * 60 * 1000
    });

    res.json({ ok: true });
  }
);

// Admin logout
app.post("/api/admin/logout", requireAdmin, (req, res) => {
  sessions.delete(req.cookies.admin_session);
  res.clearCookie("admin_session");
  res.json({ ok: true });
});

// Admin PDF upload to Supabase
app.post(
  "/api/admin/products",
  requireAdmin,
  upload.single("pdf"),
  async (req, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({ error: "Upload a PDF" });
      }

      if (req.file.buffer.subarray(0, 5).toString() !== "%PDF-") {
        return res.status(400).json({ error: "Invalid PDF file" });
      }

      const title = String(req.body.title || "").trim().slice(0, 120);
      const description = String(req.body.description || "")
        .trim()
        .slice(0, 1000);
      const price = Number(req.body.price);

      if (
        !title ||
        !Number.isFinite(price) ||
        price < 0 ||
        price > 100000
      ) {
        return res.status(400).json({
          error: "Enter a title and a valid price in rupees"
        });
      }

      const storagePath = crypto.randomUUID() + ".pdf";

      const { error: uploadError } = await supabase.storage
        .from(BUCKET)
        .upload(storagePath, req.file.buffer, {
          contentType: "application/pdf",
          upsert: false
        });

      if (uploadError) throw uploadError;

      const productData = {
        title,
        description,
        price_paise: Math.round(price * 100),
        storage_path: storagePath,
        category: String(req.body.category || "").trim(),
        course: String(req.body.course || "").trim(),
        semester: String(req.body.semester || "").trim(),
        subject: String(req.body.subject || "").trim(),
        unit: String(req.body.unit || "").trim()
      };

      const { data, error } = await supabase
        .from("products")
        .insert(productData)
        .select("id")
        .single();

      if (error) {
        await supabase.storage.from(BUCKET).remove([storagePath]);
        throw error;
      }

      res.json({ ok: true, id: data.id });
    } catch (error) {
      console.error("Upload error:", error.message);
      res.status(500).json({ error: "PDF upload failed" });
    }
  }
);

// Create Razorpay order
app.post("/api/create-order", async (req, res) => {
  try {
    const productId = Number(req.body.productId);

    if (!Number.isSafeInteger(productId) || productId <= 0) {
      return res.status(400).json({ error: "Invalid product" });
    }

    const product = await getProduct(productId);

    if (!product) {
      return res.status(404).json({ error: "Product not found" });
    }

    if (product.price_paise <= 0) {
      return res.status(400).json({ error: "This PDF is free" });
    }

    if (
      !process.env.RAZORPAY_KEY_ID ||
      !process.env.RAZORPAY_KEY_SECRET
    ) {
      return res.status(503).json({
        error: "Payment gateway is not configured yet"
      });
    }

    const razorpay = new Razorpay({
      key_id: process.env.RAZORPAY_KEY_ID,
      key_secret: process.env.RAZORPAY_KEY_SECRET
    });

    const order = await razorpay.orders.create({
      amount: product.price_paise,
      currency: "INR",
      receipt: "mt-" + Date.now()
    });

    const { error } = await supabase.from("orders").insert({
      product_id: product.id,
      razorpay_order_id: order.id,
      status: "created"
    });

    if (error) throw error;

    res.json({
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      keyId: process.env.RAZORPAY_KEY_ID,
      productTitle: product.title
    });
  } catch (error) {
    console.error("Create order error:", error.message);
    res.status(500).json({ error: "Could not create payment order" });
  }
});

// Verify Razorpay payment
app.post("/api/verify-payment", async (req, res) => {
  try {
    const {
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature
    } = req.body || {};

    if (
      !razorpay_order_id ||
      !razorpay_payment_id ||
      !razorpay_signature ||
      !process.env.RAZORPAY_KEY_SECRET
    ) {
      return res.status(400).json({ error: "Invalid payment details" });
    }

    const { data: order, error: orderError } = await supabase
      .from("orders")
      .select("*")
      .eq("razorpay_order_id", razorpay_order_id)
      .maybeSingle();

    if (orderError) throw orderError;

    if (!order) {
      return res.status(400).json({ error: "Order not found" });
    }

    const expected = crypto
      .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
      .update(razorpay_order_id + "|" + razorpay_payment_id)
      .digest();

    const received = Buffer.from(String(razorpay_signature), "hex");

    if (
      received.length !== expected.length ||
      !crypto.timingSafeEqual(expected, received)
    ) {
      return res.status(400).json({
        error: "Payment verification failed"
      });
    }

    const { error: updateError } = await supabase
      .from("orders")
      .update({
        payment_id: razorpay_payment_id,
        status: "paid"
      })
      .eq("id", order.id);

    if (updateError) throw updateError;

    res.json({
      ok: true,
      downloadUrl: "/api/download/" + order.id
    });
  } catch (error) {
    console.error("Payment verification error:", error.message);
    res.status(500).json({ error: "Payment verification failed" });
  }
});

// Free PDF download
app.get("/api/free-download/:productId", async (req, res) => {
  try {
    const productId = Number(req.params.productId);

    if (!Number.isSafeInteger(productId) || productId <= 0) {
      return res.status(400).send("Invalid product.");
    }

    const product = await getProduct(productId);

    if (!product || product.price_paise !== 0) {
      return res.status(404).send("Free product not found.");
    }

    const signedUrl = await makeDownloadUrl(product.storage_path);
    res.redirect(signedUrl);
  } catch (error) {
    console.error("Free download error:", error.message);
    res.status(404).send("PDF file not found.");
  }
});

// Paid PDF download
app.get("/api/download/:orderId", async (req, res) => {
  try {
    const orderId = Number(req.params.orderId);

    if (!Number.isSafeInteger(orderId) || orderId <= 0) {
      return res.status(400).send("Invalid order.");
    }

    const { data: order, error: orderError } = await supabase
      .from("orders")
      .select("*")
      .eq("id", orderId)
      .eq("status", "paid")
      .maybeSingle();

    if (orderError) throw orderError;

    if (!order) {
      return res.status(403).send("Payment not verified.");
    }

    const product = await getProduct(order.product_id);

    if (!product) {
      return res.status(404).send("Product not found.");
    }

    const signedUrl = await makeDownloadUrl(product.storage_path);
    res.redirect(signedUrl);
  } catch (error) {
    console.error("Paid download error:", error.message);
    res.status(404).send("PDF file not found.");
  }
});

app.get("/health", (_req, res) => res.json({ ok: true }));

app.use((err, _req, res, _next) => {
  console.error("Server error:", err.message);
  res.status(400).json({ error: err.message || "Request failed" });
});

app.listen(PORT, () => {
  console.log("Meditalk Tamil store running on port " + PORT);
});
