
const $ = s => document.querySelector(s);

$("#year").textContent = new Date().getFullYear();

async function loadProducts() {
  const box = $("#products");

  try {
    const res = await fetch("/api/products");
    const items = await res.json();

    if (!res.ok) throw new Error("Products unavailable");

    if (!items.length) {
      box.textContent = "இன்னும் Notes சேர்க்கப்படவில்லை. விரைவில் PDF குறிப்புகள் சேர்க்கப்படும்.";
      return;
    }

    box.innerHTML = items.map(p => {
      const isFree = Number(p.price_paise) === 0;

      return `
        <article class="product">
          <h3>${escapeHtml(p.title)}</h3>
          <p>${escapeHtml(p.description || "")}</p>
          <p class="price">
            ${isFree ? "FREE" : "₹" + (p.price_paise / 100).toFixed(0)}
          </p>
          <button data-id="${Number(p.id)}" data-free="${isFree}">
            ${isFree ? "Download Free" : "Buy PDF"}
          </button>
        </article>
      `;
    }).join("");

    box.querySelectorAll("button").forEach(button => {
      button.addEventListener("click", () => {
        if (button.dataset.free === "true") {
          downloadFree(button.dataset.id);
        } else {
          buy(button.dataset.id);
        }
      });
    });

  } catch (e) {
    box.textContent = "Products load ஆகவில்லை. மீண்டும் முயற்சி செய்யவும்.";
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));
}

// FREE PDF DOWNLOAD
function downloadFree(id) {
  window.location.href = "/api/free-download/" + encodeURIComponent(id);
}

// Load Razorpay checkout
function loadRazorpay() {
  return new Promise((resolve, reject) => {
    if (window.Razorpay) return resolve();

    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.onload = resolve;
    script.onerror = () => reject(new Error("Payment system could not load"));
    document.head.appendChild(script);
  });
}

// PAID PDF PURCHASE
async function buy(id) {
  try {
    const res = await fetch("/api/create-order", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ productId: Number(id) })
    });

    const order = await res.json();

    if (!res.ok) {
      alert(order.error || "Payment order failed.");
      return;
    }

    await loadRazorpay();

    const options = {
      key: order.keyId,
      amount: order.amount,
      currency: order.currency,
      name: "Meditalk Tamil",
      description: order.productTitle,
      order_id: order.orderId,

      handler: async function (response) {
        try {
          const verifyRes = await fetch("/api/verify-payment", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(response)
          });

          const result = await verifyRes.json();

          if (verifyRes.ok && result.ok) {
            window.location.href = result.downloadUrl;
          } else {
            alert(result.error || "Payment verification failed.");
          }
        } catch (error) {
          alert("Payment verification error. Please contact admin.");
        }
      },

      theme: {
        color: "#2563eb"
      }
    };

    const payment = new window.Razorpay(options);

    payment.on("payment.failed", function () {
      alert("Payment failed. Please try again.");
    });

    payment.open();

  } catch (error) {
    alert(error.message || "Payment could not start.");
  }
}

// ADMIN LOGIN
$("#login").addEventListener("submit", async e => {
  e.preventDefault();

  const data = Object.fromEntries(new FormData(e.target));

  const r = await fetch("/api/admin/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data)
  });

  const j = await r.json();

  $("#status").textContent = j.ok
    ? "Login successful"
    : "Login failed: " + (j.error || "Try again");

  if (j.ok) {
    $("#login").hidden = true;
    $("#addProduct").hidden = false;
  }
});

// UPLOAD PDF
$("#addProduct").addEventListener("submit", async e => {
  e.preventDefault();

  const r = await fetch("/api/admin/products", {
    method: "POST",
    body: new FormData(e.target)
  });

  const j = await r.json();

  $("#status").textContent = j.ok
    ? "PDF uploaded successfully."
    : "Upload failed: " + (j.error || "Try again");

  if (j.ok) {
    e.target.reset();
    loadProducts();
  }
});

// ADMIN LOGOUT
$("#logout").addEventListener("click", async () => {
  await fetch("/api/admin/logout", { method: "POST" });

  $("#login").hidden = false;
  $("#addProduct").hidden = true;
  $("#status").textContent = "Logged out";
});

loadProducts();
