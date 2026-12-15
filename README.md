# Meditalk Tamil Pharmacy Notes Store — Starter

இந்த project ஒரு ஆரம்பகட்ட website template. இது இன்னும் live website அல்ல.

## Android-ல் GitHub upload
1. ZIP-ஐ extract செய்யவும்.
2. GitHub repository-ல் **Add file → Upload files** தேர்வு செய்யவும்.
3. ZIP-க்குள் உள்ள `package.json`, `server.js`, `.env.example`, `.gitignore`, `README.md`, `public` மற்றும் `uploads` ஆகியவற்றை upload செய்யவும்.
4. `.env` கோப்பை ஒருபோதும் GitHub-ல் upload செய்ய வேண்டாம்.

## Local run (Node.js தேவை)
- `npm install`
- `.env.example`-ஐ `.env` என copy செய்து secret values மாற்றவும்.
- `npm start`

## முக்கியமான பாதுகாப்பு / production குறிப்புகள்
- இந்த starter production-ready அல்ல. நேரடியாக வாடிக்கையாளர் பணம் பெறத் தொடங்க வேண்டாம்.
- Hosting-ல் persistent disk/database அமைக்க வேண்டும்; temporary/free filesystem-ல் uploads மற்றும் SQLite தரவு அழியலாம்.
- Admin sessions இப்போது memory-ல் உள்ளன; persistent secure session store, CSRF protection, admin MFA, audit logs, secure account recovery சேர்க்க வேண்டும்.
- PDF upload-க்கு file signature validation, malware scanning, storage isolation சேர்க்க வேண்டும்.
- Payment flow-ஐ Razorpay test mode-ல் முழுமையாகச் சோதிக்கவும். Production-க்கு முன் signed webhook verification மற்றும் payment reconciliation கட்டாயம் சேர்க்கவும்.
- Customer authentication / email verification / purchase history தற்போது இல்லை. Download link-ஐ order ID அடிப்படையில் பாதுகாக்க கூடுதல் customer access controls தேவை.
- Privacy policy, terms, refund policy, contact details, GST/tax compliance ஆகியவற்றை சட்ட/கணக்கியல் ஆலோசனையுடன் அமைக்கவும்.
- `.env` secrets, Razorpay keys, passwords ஆகியவற்றை GitHub-ல் ஒருபோதும் commit செய்ய வேண்டாம்.
- Educational pharmacy notes-ஐ விற்பனைக்கு முன் பாடத்திட்டம் மற்றும் மருந்தியல் துல்லியத்திற்காக நிபுணரால் சரிபார்க்கவும்.

## தற்போதைய அம்சங்கள்
- Responsive Tamil storefront
- Admin login and PDF upload starter
- Product list
- Razorpay order creation and signature verification backend scaffold
- Paid order download route

**Payment checkout button intentionally disabled** until a safe customer checkout flow and production validation are completed.
