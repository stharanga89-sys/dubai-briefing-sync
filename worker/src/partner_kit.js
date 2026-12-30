// Plug-and-play Pre-Arrival Email & Website Button Partner Kit for Dubai Guest Guide.
// Zero dependencies; strictly validates hex colors and uses textContent (no innerHTML).

const GUIDE_BASE_URL = "https://dubai-guest-guide.stharanga89.workers.dev/";
const DEFAULT_ACCENT = "#141E2B";

/**
 * Lightweight (<3 KB) Shadow-DOM-isolated floating launcher script served at GET /embed.js.
 * Attributes on <script>: data-hotel, data-label, data-accent, data-position="right|left", data-lang="en|ar|ru|fr|zh".
 */
export const EMBED_JS = `(()=>{if(typeof document==="undefined"||document.getElementById("dgg-concierge-launcher"))return;const s=document.currentScript||document.querySelector('script[src*="/embed.js"]');const attr=(k)=>s&&s.getAttribute?String(s.getAttribute(k)||"").trim():"";const L={en:"Live Concierge Guide",ar:"دليل الكونسيرج المباشر",ru:"Гид консьержа",fr:"Guide Conciergerie",zh:"礼宾实时指南"};const rawLang=attr("data-lang").toLowerCase().split(/[-_]/)[0];const lang=Object.prototype.hasOwnProperty.call(L,rawLang)?rawLang:"";const rawHotel=attr("data-hotel");const slug=rawHotel.toLowerCase().replace(/[^a-z0-9-]+/g,"-").replace(/^-+|-+$/g,"").slice(0,64);const label=(attr("data-label")||(lang?L[lang]:L.en)).slice(0,60);const rawAccent=attr("data-accent");const accent=/^#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/.test(rawAccent)?rawAccent:"${DEFAULT_ACCENT}";const pos=attr("data-position").toLowerCase()==="left"?"left":"right";const q=[];if(slug)q.push("hotel="+encodeURIComponent(slug));if(lang)q.push("lang="+lang);const href="${GUIDE_BASE_URL}"+(q.length?"?"+q.join("&"):"");const hex=accent.length===4?accent[1]+accent[1]+accent[2]+accent[2]+accent[3]+accent[3]:accent.slice(1);const r=parseInt(hex.slice(0,2),16),g=parseInt(hex.slice(2,4),16),b=parseInt(hex.slice(4,6),16);const fg=(0.299*r+0.587*g+0.114*b)>168?"#141E2B":"#FAF8F4";const mount=()=>{if(!document.body||document.getElementById("dgg-concierge-launcher"))return;const host=document.createElement("div");host.id="dgg-concierge-launcher";host.style.cssText="position:fixed;bottom:20px;"+pos+":20px;z-index:2147483000;";const shadow=host.attachShadow({mode:"open"});const style=document.createElement("style");style.textContent=":host{all:initial}a{display:inline-flex;align-items:center;gap:9px;padding:12px 18px;border-radius:3px;background:"+accent+";color:"+fg+";font:600 12.5px/1.2 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;letter-spacing:.08em;text-transform:uppercase;text-decoration:none;box-shadow:0 8px 24px rgba(20,30,43,.26);border:1px solid rgba(184,150,90,.48);cursor:pointer;transition:transform .16s ease,box-shadow .16s ease}a:hover{transform:translateY(-2px);box-shadow:0 12px 28px rgba(20,30,43,.32)}a:focus-visible{outline:2px solid #B8965A;outline-offset:3px}.dot{width:7px;height:7px;border-radius:50%;background:#B8965A;box-shadow:0 0 0 3px rgba(184,150,90,.28);flex-shrink:0}@media(max-width:480px){a{padding:11px 15px;font-size:12px}}";const link=document.createElement("a");link.href=href;link.target="_blank";link.rel="noopener noreferrer";if(lang==="ar")link.dir="rtl";link.setAttribute("aria-label",label);const dot=document.createElement("span");dot.className="dot";dot.setAttribute("aria-hidden","true");const txt=document.createElement("span");txt.textContent=label;link.appendChild(dot);link.appendChild(txt);shadow.appendChild(style);shadow.appendChild(link);document.body.appendChild(host);};if(document.body)mount();else document.addEventListener("DOMContentLoaded",mount,{once:true});})();\n`;

/**
 * Plain-language hospitality onboarding page served at GET /partner-kit.
 * Zero backend/technical jargon in visible copy; safe DOM updates via textContent.
 */
export const PARTNER_KIT_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="robots" content="noindex, nofollow" />
  <title>Hotel Partner Kit — Your Live Dubai Concierge Guide</title>
  <link rel="icon" type="image/svg+xml" href="/icon.svg" />
  <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@600;700&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap" rel="stylesheet" />
  <style>
    :root {
      --bg: #F4F1EA;
      --surface: #FFFFFF;
      --muted-surface: #FAF8F4;
      --border: #EAE4D7;
      --ink: #141E2B;
      --body: #343A42;
      --muted: #69645C;
      --gold: #B8965A;
      --emerald: #141E2B;
      --emerald-soft: #EEF1F5;
      --radius: 6px;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif;
      background: var(--bg);
      color: var(--ink);
      line-height: 1.55;
      padding: 28px 18px 64px;
      border-top: 4px solid var(--gold);
    }
    .wrap { max-width: 920px; margin: 0 auto; }
    .hero { margin-bottom: 24px; }
    .eyebrow {
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.16em;
      text-transform: uppercase;
      color: var(--emerald);
    }
    h1 {
      font-family: 'Cormorant Garamond', Georgia, serif;
      font-size: 36px;
      line-height: 1.12;
      margin-top: 4px;
      color: var(--ink);
    }
    .subtitle {
      color: var(--muted);
      font-size: 15px;
      margin-top: 8px;
      max-width: 680px;
    }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 22px 24px;
      margin-bottom: 20px;
      box-shadow: 0 2px 14px rgba(26, 25, 23, 0.04);
    }
    .card h2 {
      font-family: 'Cormorant Garamond', Georgia, serif;
      font-size: 25px;
      margin-bottom: 4px;
    }
    .card-lead {
      font-size: 14px;
      color: var(--muted);
      margin-bottom: 18px;
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
      gap: 14px;
    }
    label {
      display: block;
      font-size: 12px;
      font-weight: 600;
      color: var(--body);
      margin-bottom: 6px;
    }
    input[type="text"], select {
      width: 100%;
      padding: 10px 12px;
      border-radius: 10px;
      border: 1px solid var(--border);
      background: #FFFEFC;
      font: inherit;
      font-size: 14px;
      color: var(--ink);
    }
    input[type="text"]:focus, select:focus {
      outline: 2px solid var(--gold);
      outline-offset: 1px;
    }
    .color-row { display: flex; gap: 8px; align-items: center; }
    input[type="color"] {
      width: 44px;
      height: 40px;
      border: 1px solid var(--border);
      border-radius: 10px;
      background: #FFF;
      padding: 3px;
      cursor: pointer;
    }
    .swatches { display: flex; gap: 8px; margin-top: 10px; flex-wrap: wrap; }
    .swatch {
      width: 24px;
      height: 24px;
      border-radius: 999px;
      border: 2px solid #FFF;
      box-shadow: 0 0 0 1px rgba(26, 25, 23, 0.2);
      cursor: pointer;
    }
    .preview-shell {
      background: var(--muted-surface);
      border: 1px dashed #D6CBB8;
      border-radius: 12px;
      padding: 20px;
      margin-bottom: 16px;
    }
    .preview-caption {
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.1em;
      text-transform: uppercase;
      color: var(--muted);
      margin-bottom: 12px;
    }
    .email-card-preview {
      max-width: 560px;
      margin: 0 auto;
      background: #FFFFFF;
      border: 1px solid #EAE4D7;
      border-top: 4px solid #141E2B;
      border-radius: 4px;
      padding: 24px;
    }
    .email-kicker {
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.16em;
      text-transform: uppercase;
      color: #9A773E;
      margin-bottom: 6px;
    }
    .email-heading {
      font-family: Georgia, serif;
      font-size: 22px;
      color: #141E2B;
      margin-bottom: 10px;
    }
    .email-copy {
      font-size: 14px;
      color: #343A42;
      margin-bottom: 16px;
    }
    .email-cta {
      display: inline-block;
      padding: 12px 22px;
      border-radius: 3px;
      background: #141E2B;
      color: #FAF8F4;
      font-weight: 600;
      font-size: 12px;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      text-decoration: none;
    }
    .email-foot {
      font-size: 12px;
      color: #69645C;
      margin-top: 14px;
    }
    .snippet-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      margin: 14px 0 8px;
      flex-wrap: wrap;
    }
    .snippet-title { font-size: 13px; font-weight: 700; color: var(--ink); }
    .copy-btn {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 8px 15px;
      border-radius: 3px;
      border: 1px solid var(--emerald);
      background: var(--emerald);
      color: #FAF8F4;
      font: 600 12px/1 'Plus Jakarta Sans', sans-serif;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      cursor: pointer;
      transition: opacity 0.15s ease;
    }
    .copy-btn:hover { opacity: 0.9; }
    .copy-btn.copied {
      background: #B8965A;
      border-color: #B8965A;
      color: #141E2B;
    }
    pre {
      background: #141E2B;
      color: #F4F1EA;
      padding: 14px 16px;
      border-radius: 4px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 12px;
      line-height: 1.5;
      overflow-x: auto;
      white-space: pre-wrap;
      word-break: break-all;
    }
    .btn-preview-stage {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      flex-wrap: wrap;
    }
    .live-pill-preview {
      display: inline-flex;
      align-items: center;
      gap: 9px;
      padding: 12px 18px;
      border-radius: 3px;
      background: #141E2B;
      color: #FAF8F4;
      font-weight: 600;
      font-size: 12.5px;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      text-decoration: none;
      border: 1px solid rgba(184, 150, 90, 0.48);
      box-shadow: 0 8px 22px rgba(20, 30, 43, 0.24);
    }
    .live-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: #B8965A;
      box-shadow: 0 0 0 3px rgba(184, 150, 90, 0.28);
    }
    .footer-note {
      text-align: center;
      font-size: 13px;
      color: var(--muted);
      margin-top: 12px;
    }
    .footer-note a { color: var(--emerald); font-weight: 600; }
  </style>
</head>
<body>
  <main class="wrap">
    <header class="hero">
      <div class="eyebrow">Places of Authentic Culture &bull; Hospitality Partner Kit</div>
      <h1>Share Your Live Dubai Concierge Guide</h1>
      <p class="subtitle">
        Personalize your hotel name and signature brand color below, then copy a ready-made pre-arrival email block or website button featuring handpicked gastronomy, art &amp; culture, sunlit retreats, and gracious local guidance.
      </p>
    </header>

    <section class="card" aria-labelledby="setup-heading">
      <h2 id="setup-heading">1. Personalize for Your Property</h2>
      <p class="card-lead">Updates every preview and ready-to-paste snippet below automatically.</p>
      <div class="grid">
        <div>
          <label for="hotelName">Hotel Name</label>
          <input id="hotelName" type="text" maxlength="80" placeholder="e.g. Raffles Dubai" autocomplete="off" />
        </div>
        <div>
          <label for="buttonLabel">Button Text</label>
          <input id="buttonLabel" type="text" maxlength="60" value="Live Concierge Guide" autocomplete="off" />
        </div>
        <div>
          <label for="accentHex">Brand Accent Color</label>
          <div class="color-row">
            <input id="accentPicker" type="color" value="#141E2B" aria-label="Choose brand accent color" />
            <input id="accentHex" type="text" maxlength="7" value="#141E2B" aria-label="Brand accent color code" />
          </div>
          <div class="swatches" aria-label="Suggested luxury brand colors">
            <button type="button" class="swatch" data-color="#141E2B" style="background:#141E2B" title="Heritage Navy" aria-label="Heritage Navy"></button>
            <button type="button" class="swatch" data-color="#B8965A" style="background:#B8965A" title="Champagne Gold" aria-label="Champagne Gold"></button>
            <button type="button" class="swatch" data-color="#144236" style="background:#144236" title="Botanical Emerald" aria-label="Botanical Emerald"></button>
            <button type="button" class="swatch" data-color="#1F1D1A" style="background:#1F1D1A" title="Warm Espresso" aria-label="Warm Espresso"></button>
            <button type="button" class="swatch" data-color="#9C4A33" style="background:#9C4A33" title="Desert Terracotta" aria-label="Desert Terracotta"></button>
          </div>
        </div>
        <div>
          <label for="buttonPosition">Floating Button Corner</label>
          <select id="buttonPosition">
            <option value="right">Bottom Right</option>
            <option value="left">Bottom Left</option>
          </select>
        </div>
        <div>
          <label for="guestLang">Default Guest Language</label>
          <select id="guestLang">
            <option value="en">English (Default)</option>
            <option value="ar">العربية (Arabic — RTL)</option>
            <option value="ru">Русский (Russian)</option>
            <option value="fr">Français (French)</option>
            <option value="zh">中文 (Mandarin)</option>
          </select>
        </div>
      </div>
    </section>

    <section class="card" aria-labelledby="email-heading">
      <h2 id="email-heading">2. Pre-Arrival Email Block</h2>
      <p class="card-lead">
        Designed for Gmail, Outlook, and Apple Mail. Paste directly into your pre-arrival welcome email template so guests arrive informed on Dubai gastronomy, art &amp; culture, sunlit retreats, and gracious local guidance.
      </p>

      <div class="preview-shell">
        <div class="preview-caption">Live Email Preview</div>
        <div id="emailPreviewCard" class="email-card-preview">
          <div id="previewKicker" class="email-kicker">PLACES OF AUTHENTIC CULTURE</div>
          <div id="previewHeading" class="email-heading">Your Live Dubai Concierge Guide</div>
          <p id="previewCopy" class="email-copy">
            Ahead of your arrival in Dubai, discover handpicked gastronomy, art &amp; culture, sunlit retreats, and gracious local guidance crafted for the curious traveller.
          </p>
          <a id="previewEmailCta" class="email-cta" href="https://dubai-guest-guide.stharanga89.workers.dev/" target="_blank" rel="noopener noreferrer">Open Live Concierge Guide</a>
          <div id="previewFoot" class="email-foot">Updated every morning at 07:00 Dubai time &bull; Opens cleanly on mobile</div>
        </div>
      </div>

      <div class="snippet-header">
        <span class="snippet-title">Pre-Arrival Email HTML (Gmail &amp; Outlook Ready)</span>
        <button type="button" class="copy-btn" data-copy="emailCode">Copy Email Block</button>
      </div>
      <pre id="emailCode"></pre>
    </section>

    <section class="card" aria-labelledby="web-heading">
      <h2 id="web-heading">3. Website Button Snippets</h2>
      <p class="card-lead">
        Add a floating concierge button to your hotel website in one line without changing your existing site layout or styling, or use the simple link button anywhere on a page.
      </p>

      <div class="preview-shell">
        <div class="preview-caption">Live Button Preview</div>
        <div class="btn-preview-stage">
          <span style="font-size:13px;color:#625D56;">Opens your guest guide in a new browser tab so visitors stay on your hotel site.</span>
          <a id="previewFloatingBtn" class="live-pill-preview" href="https://dubai-guest-guide.stharanga89.workers.dev/" target="_blank" rel="noopener noreferrer">
            <span class="live-dot" aria-hidden="true"></span>
            <span id="previewBtnLabel">Live Concierge Guide</span>
          </a>
        </div>
      </div>

      <div class="snippet-header">
        <span class="snippet-title">Option A — 1-Line Floating Website Button</span>
        <button type="button" class="copy-btn" data-copy="scriptCode">Copy Floating Button</button>
      </div>
      <pre id="scriptCode"></pre>

      <div class="snippet-header">
        <span class="snippet-title">Option B — Plain HTML Button Fallback</span>
        <button type="button" class="copy-btn" data-copy="fallbackCode">Copy Plain Button</button>
      </div>
      <pre id="fallbackCode"></pre>
    </section>

    <p class="footer-note">
      Want to view today's guest briefing first? <a href="https://dubai-guest-guide.stharanga89.workers.dev/" target="_blank" rel="noopener noreferrer">Open the Live Dubai Concierge Guide</a>.
    </p>
  </main>

  <script>
    (function () {
      var BASE_URL = "https://dubai-guest-guide.stharanga89.workers.dev/";
      var EMBED_URL = "https://dubai-guest-guide.stharanga89.workers.dev/embed.js";
      var DEFAULT_COLOR = "#141E2B";

      var hotelInput = document.getElementById("hotelName");
      var labelInput = document.getElementById("buttonLabel");
      var accentPicker = document.getElementById("accentPicker");
      var accentHex = document.getElementById("accentHex");
      var posSelect = document.getElementById("buttonPosition");
      var langSelect = document.getElementById("guestLang");

      var emailPreviewCard = document.getElementById("emailPreviewCard");
      var previewKicker = document.getElementById("previewKicker");
      var previewHeading = document.getElementById("previewHeading");
      var previewCopy = document.getElementById("previewCopy");
      var previewEmailCta = document.getElementById("previewEmailCta");
      var previewFoot = document.getElementById("previewFoot");
      var previewFloatingBtn = document.getElementById("previewFloatingBtn");
      var previewBtnLabel = document.getElementById("previewBtnLabel");

      var emailCode = document.getElementById("emailCode");
      var scriptCode = document.getElementById("scriptCode");
      var fallbackCode = document.getElementById("fallbackCode");

      var LANG_COPY = {
        en: {
          dir: "ltr",
          defaultLabel: "Live Concierge Guide",
          kicker: "PLACES OF AUTHENTIC CULTURE",
          heading: "Your Live Dubai Concierge Guide",
          introGeneric: "Ahead of your arrival in Dubai, discover handpicked gastronomy, art & culture, sunlit retreats, and gracious local guidance crafted for the curious traveller.",
          introHotel: function (h) { return "Ahead of your stay at " + h + ", discover handpicked gastronomy, art & culture, sunlit retreats, and gracious local guidance crafted for the curious traveller."; },
          ctaPrefix: "Open ",
          foot: "Updated every morning at 07:00 Dubai time • Opens cleanly on mobile"
        },
        ar: {
          dir: "rtl",
          defaultLabel: "دليل الكونسيرج المباشر",
          kicker: "أماكن الثقافة الأصيلة",
          heading: "دليلك المباشر من الكونسيرج في دبي",
          introGeneric: "قبل وصولك إلى دبي، اكتشف فن الطهي المختار بعناية، الفن والثقافة، الملاذات المشمسة، وإرشادات محلية راقية صُممت للمسافر الشغوف بالاستكشاف.",
          introHotel: function (h) { return "قبل إقامتك في " + h + "، اكتشف فن الطهي المختار بعناية، الفن والثقافة، الملاذات المشمسة، وإرشادات محلية راقية صُممت للمسافر الشغوف بالاستكشاف."; },
          ctaPrefix: "افتح ",
          foot: "يتم التحديث يومياً الساعة 07:00 صباحاً بتوقيت دبي • يعمل بسلاسة على الجوال"
        },
        ru: {
          dir: "ltr",
          defaultLabel: "Гид консьержа",
          kicker: "МЕСТА ПОДЛИННОЙ КУЛЬТУРЫ",
          heading: "Ваш актуальный консьерж-гид по Дубаю",
          introGeneric: "Перед прибытием в Дубай откройте избранную гастрономию, искусство и культуру, солнечные курорты и чуткие местные рекомендации для любознательного путешественника.",
          introHotel: function (h) { return "В преддверии отдыха в " + h + " откройте избранную гастрономию, искусство и культуру, солнечные курорты и чуткие местные рекомендации по Дубаю."; },
          ctaPrefix: "Открыть ",
          foot: "Обновляется ежедневно в 07:00 по времени Дубая • Удобно на смартфоне"
        },
        fr: {
          dir: "ltr",
          defaultLabel: "Guide Conciergerie",
          kicker: "LIEUX DE CULTURE AUTHENTIQUE",
          heading: "Votre guide conciergerie en direct à Dubaï",
          introGeneric: "Avant votre arrivée à Dubaï, découvrez notre gastronomie choisie, l'art et la culture, nos retraites ensoleillées et nos conseils locaux attentifs pour le voyageur curieux.",
          introHotel: function (h) { return "Avant votre séjour à " + h + ", découvrez gastronomie choisie, art et culture, retraites ensoleillées et conseils locaux attentifs pensés pour le voyageur curieux."; },
          ctaPrefix: "Ouvrir ",
          foot: "Mis à jour chaque matin à 07h00 heure de Dubaï • Lecture fluide sur mobile"
        },
        zh: {
          dir: "ltr",
          defaultLabel: "礼宾实时指南",
          kicker: "纯正文化之地",
          heading: "您的迪拜礼宾实时指南",
          introGeneric: "在抵达迪拜前，探索甄选精致美食、艺术与文化、阳光隐逸之境与优雅当地礼宾指引，专为热衷探索的旅者匠心呈献。",
          introHotel: function (h) { return "在您下榻 " + h + " 之前，欢迎探索甄选精致美食、艺术与文化、阳光隐逸之境与专为热衷探索的旅者呈献的迪拜礼宾指引。"; },
          ctaPrefix: "打开",
          foot: "每日迪拜时间 07:00 更新 • 完美适配手机浏览"
        }
      };
      var customLabelEdited = false;

      function escapeHtml(str) {
        return String(str)
          .replace(/&/g, "&amp;")
          .replace(/"/g, "&quot;")
          .replace(/'/g, "&#39;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;");
      }

      function normalizeHex(val) {
        var cleaned = String(val || "").trim();
        if (/^#[0-9a-fA-F]{6}$/.test(cleaned)) return cleaned.toUpperCase();
        if (/^#[0-9a-fA-F]{3}$/.test(cleaned)) {
          return ("#" + cleaned[1] + cleaned[1] + cleaned[2] + cleaned[2] + cleaned[3] + cleaned[3]).toUpperCase();
        }
        return DEFAULT_COLOR;
      }

      function contrastColor(hex) {
        var r = parseInt(hex.slice(1, 3), 16);
        var g = parseInt(hex.slice(3, 5), 16);
        var b = parseInt(hex.slice(5, 7), 16);
        return (0.299 * r + 0.587 * g + 0.114 * b) > 168 ? "#1A1917" : "#FFFFFF";
      }

      function toSlug(name) {
        return String(name || "")
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-+|-+$/g, "")
          .slice(0, 64);
      }

      function render() {
        var lang = LANG_COPY[langSelect.value] ? langSelect.value : "en";
        var copy = LANG_COPY[lang];
        var isRtl = copy.dir === "rtl";
        var alignAttr = isRtl ? "right" : "left";
        var hotelName = String(hotelInput.value || "").trim().slice(0, 80);
        var slug = toSlug(hotelName);
        var label = String(labelInput.value || "").trim().slice(0, 60) || copy.defaultLabel;
        var accent = normalizeHex(accentHex.value);
        var fg = contrastColor(accent);
        var position = posSelect.value === "left" ? "left" : "right";
        var qParts = [];
        if (slug) qParts.push("hotel=" + encodeURIComponent(slug));
        if (lang !== "en") qParts.push("lang=" + lang);
        var guideUrl = qParts.length ? BASE_URL + "?" + qParts.join("&") : BASE_URL;

        var kickerText = hotelName
          ? (isRtl ? hotelName + " — " + copy.kicker : hotelName.toUpperCase() + " — " + copy.kicker)
          : copy.kicker;
        var introText = hotelName ? copy.introHotel(hotelName) : copy.introGeneric;
        var ctaLabel = copy.ctaPrefix + label;

        emailPreviewCard.style.borderTopColor = accent;
        emailPreviewCard.dir = copy.dir;
        emailPreviewCard.style.textAlign = alignAttr;
        previewKicker.style.color = accent;
        previewKicker.style.letterSpacing = isRtl ? "0" : "0.12em";
        previewKicker.textContent = kickerText;
        previewHeading.textContent = copy.heading;
        previewCopy.textContent = introText;
        previewEmailCta.href = guideUrl;
        previewEmailCta.style.backgroundColor = accent;
        previewEmailCta.style.color = fg;
        previewEmailCta.textContent = ctaLabel;
        previewFoot.textContent = copy.foot;

        previewFloatingBtn.href = guideUrl;
        previewFloatingBtn.dir = copy.dir;
        previewFloatingBtn.style.backgroundColor = accent;
        previewFloatingBtn.style.color = fg;
        previewBtnLabel.textContent = label;

        var emailHtml = [
          '<table role="presentation" dir="' + copy.dir + '" width="100%" cellpadding="0" cellspacing="0" border="0" style="mso-table-lspace:0pt;mso-table-rspace:0pt;background-color:#F4F1EA;padding:24px 12px;">',
          '  <tr>',
          '    <td align="center">',
          '      <table role="presentation" dir="' + copy.dir + '" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;background-color:#FFFFFF;border:1px solid #E4DACB;border-top:4px solid ' + accent + ';border-radius:12px;">',
          '        <tr>',
          '          <td align="' + alignAttr + '" style="padding:28px 26px;font-family:Arial,Helvetica,sans-serif;color:#1A1917;text-align:' + alignAttr + ';">',
          '            <div style="font-size:11px;font-weight:700;' + (isRtl ? '' : 'letter-spacing:1.4px;text-transform:uppercase;') + 'color:' + accent + ';margin-bottom:8px;">' + escapeHtml(kickerText) + '</div>',
          '            <div style="font-family:Georgia,serif;font-size:24px;line-height:1.25;font-weight:700;color:#1A1917;margin-bottom:12px;">' + escapeHtml(copy.heading) + '</div>',
          '            <p style="margin:0 0 20px 0;font-size:15px;line-height:1.6;color:#35322E;">' + escapeHtml(introText) + '</p>',
          '            <table role="presentation" align="' + alignAttr + '" cellpadding="0" cellspacing="0" border="0">',
          '              <tr>',
          '                <td align="center" bgcolor="' + accent + '" style="border-radius:999px;">',
          '                  <a href="' + escapeHtml(guideUrl) + '" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:13px 24px;font-family:Arial,Helvetica,sans-serif;font-size:14px;font-weight:700;color:' + fg + ';text-decoration:none;border-radius:999px;">' + escapeHtml(ctaLabel) + '</a>',
          '                </td>',
          '              </tr>',
          '            </table>',
          '            <p style="margin:16px 0 0 0;font-size:12px;line-height:1.5;color:#625D56;clear:both;">' + escapeHtml(copy.foot) + '</p>',
          '          </td>',
          '        </tr>',
          '      </table>',
          '    </td>',
          '  </tr>',
          '</table>'
        ].join("\\n");

        var attrs = ['src="' + EMBED_URL + '"'];
        if (slug) attrs.push('data-hotel="' + escapeHtml(slug) + '"');
        if (lang !== "en") attrs.push('data-lang="' + lang + '"');
        attrs.push('data-label="' + escapeHtml(label) + '"');
        attrs.push('data-accent="' + accent + '"');
        attrs.push('data-position="' + position + '"');
        var scriptSnippet = "<script " + attrs.join(" ") + " defer><" + "/script>";

        var fallbackSnippet = '<a href="' + escapeHtml(guideUrl) + '" target="_blank" rel="noopener noreferrer"' + (isRtl ? ' dir="rtl"' : '') + ' style="display:inline-block;padding:12px 22px;border-radius:999px;background-color:' + accent + ';color:' + fg + ';font-family:Arial,Helvetica,sans-serif;font-size:14px;font-weight:600;text-decoration:none;">' + escapeHtml(label) + '</a>';

        emailCode.textContent = emailHtml;
        scriptCode.textContent = scriptSnippet;
        fallbackCode.textContent = fallbackSnippet;
      }

      accentPicker.addEventListener("input", function () {
        accentHex.value = accentPicker.value.toUpperCase();
        render();
      });
      accentHex.addEventListener("input", function () {
        var norm = normalizeHex(accentHex.value);
        if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(accentHex.value.trim())) {
          accentPicker.value = norm;
        }
        render();
      });
      hotelInput.addEventListener("input", render);
      labelInput.addEventListener("input", function () {
        customLabelEdited = true;
        render();
      });
      posSelect.addEventListener("change", render);
      langSelect.addEventListener("change", function () {
        var copy = LANG_COPY[langSelect.value] || LANG_COPY.en;
        if (!customLabelEdited) {
          labelInput.value = copy.defaultLabel;
        }
        render();
      });

      var swatches = document.querySelectorAll(".swatch");
      for (var i = 0; i < swatches.length; i++) {
        swatches[i].addEventListener("click", function (ev) {
          var chosen = ev.currentTarget.getAttribute("data-color") || DEFAULT_COLOR;
          accentHex.value = chosen;
          accentPicker.value = chosen;
          render();
        });
      }

      var copyButtons = document.querySelectorAll(".copy-btn");
      for (var j = 0; j < copyButtons.length; j++) {
        copyButtons[j].addEventListener("click", function (ev) {
          var btn = ev.currentTarget;
          var targetId = btn.getAttribute("data-copy");
          var node = targetId ? document.getElementById(targetId) : null;
          var text = node ? node.textContent || "" : "";
          var original = btn.getAttribute("data-orig") || btn.textContent;
          btn.setAttribute("data-orig", original);

          function markCopied() {
            btn.textContent = "Copied!";
            btn.classList.add("copied");
            setTimeout(function () {
              btn.textContent = original;
              btn.classList.remove("copied");
            }, 1800);
          }

          function fallbackCopy() {
            var ta = document.createElement("textarea");
            ta.value = text;
            ta.setAttribute("readonly", "");
            ta.style.cssText = "position:fixed;opacity:0;pointer-events:none;top:0;left:0;";
            document.body.appendChild(ta);
            ta.select();
            document.execCommand("copy");
            document.body.removeChild(ta);
            markCopied();
          }

          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(markCopied).catch(fallbackCopy);
          } else {
            fallbackCopy();
          }
        });
      }

      render();
    })();
  </script>
</body>
</html>
`;
