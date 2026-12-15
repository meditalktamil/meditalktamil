const $ = s => document.querySelector(s);
$("#year").textContent = new Date().getFullYear();
async function loadProducts(){
 const box=$("#products");
 try{
  const res=await fetch("/api/products"); const items=await res.json();
  if(!items.length){box.textContent="இன்னும் Notes சேர்க்கப்படவில்லை. விரைவில் PDF குறிப்புகள் சேர்க்கப்படும்.";return;}
  box.innerHTML=items.map(p=>`<article class="product"><h3>${escapeHtml(p.title)}</h3><p>${escapeHtml(p.description||"")}</p><p class="price">₹${(p.price_paise/100).toFixed(0)}</p><button data-id="${p.id}">Buy PDF</button></article>`).join("");
  box.querySelectorAll("button").forEach(b=>b.addEventListener("click",()=>buy(b.dataset.id)));
 }catch(e){box.textContent="Products load ஆகவில்லை."}
}
function escapeHtml(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
async function buy(id){
 alert("Online payment அமைக்கப்பட்ட பிறகே வாங்கும் வசதி செயல்படும். இப்போது Admin setup/test மட்டும் செய்யவும்.");
}
$("#login").addEventListener("submit",async e=>{
 e.preventDefault(); const data=Object.fromEntries(new FormData(e.target));
 const r=await fetch("/api/admin/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)});
 const j=await r.json(); $("#status").textContent=j.ok?"Login successful":"Login failed: "+(j.error||"Try again");
 if(j.ok){$("#login").hidden=true;$("#addProduct").hidden=false;}
});
$("#addProduct").addEventListener("submit",async e=>{
 e.preventDefault(); const r=await fetch("/api/admin/products",{method:"POST",body:new FormData(e.target)});
 const j=await r.json(); $("#status").textContent=j.ok?"PDF uploaded.":"Upload failed: "+(j.error||"Try again");
 if(j.ok){e.target.reset();loadProducts();}
});
$("#logout").addEventListener("click",async()=>{
 await fetch("/api/admin/logout",{method:"POST"}); $("#login").hidden=false;$("#addProduct").hidden=true;$("#status").textContent="Logged out";
});
loadProducts();
