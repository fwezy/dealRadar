import React, { useEffect, useMemo, useState } from "react";

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

const CATEGORIES = ["All", "Electronics", "Home Appliances", "Kitchen", "Fashion", "Shoes", "Gaming", "Fitness", "Beauty", "Home"];
const RETAILERS = ["Amazon", "Walmart", "Nike", "Best Buy", "GameStop", "Target", "Adidas", "Foot Locker", "Macy's", "Kohl's", "Old Navy", "Other"];
const SORT_OPTIONS = [
  { value: "discount", label: "Biggest discount" },
  { value: "price-low", label: "Price: low to high" },
  { value: "price-high", label: "Price: high to low" },
  { value: "newest", label: "Newest first" },
];
const REFRESH_OPTIONS = [
  { value: 0, label: "Off" },
  { value: 60_000, label: "1 min" },
  { value: 5 * 60_000, label: "5 min" },
  { value: 15 * 60_000, label: "15 min" },
  { value: 60 * 60_000, label: "1 hour" },
];

const STORES = {
  Amazon: { domain: "amazon.com", search: (q) => `https://www.amazon.com/s?k=${q}&rh=p_n_deal_type%3A23566065011` },
  Walmart: { domain: "walmart.com", search: (q) => `https://www.walmart.com/search?q=${q}&facet=special_offers%3ARollback` },
  Nike: { domain: "nike.com", search: (q) => `https://www.nike.com/w?q=${q}&vst=${q}` },
  "Best Buy": { domain: "bestbuy.com", search: (q) => `https://www.bestbuy.com/site/searchpage.jsp?st=${q}` },
  GameStop: { domain: "gamestop.com", search: (q) => `https://www.gamestop.com/search/?q=${q}` },
  Target: { domain: "target.com", search: (q) => `https://www.target.com/s?searchTerm=${q}` },
  Adidas: { domain: "adidas.com", search: (q) => `https://www.adidas.com/us/search?q=${q}` },
  "Foot Locker": { domain: "footlocker.com", search: (q) => `https://www.footlocker.com/search?query=${q}` },
  "Macy's": { domain: "macys.com", search: (q) => `https://www.macys.com/shop/featured/${q}` },
  "Kohl's": { domain: "kohls.com", search: (q) => `https://www.kohls.com/search.jsp?search=${q}` },
  "Old Navy": { domain: "oldnavy.gap.com", search: (q) => `https://oldnavy.gap.com/browse/search.do?searchText=${q}` },
};

const FEEDS = [
  { name: "Frontpage", url: "https://slickdeals.net/newsearch.php?mode=frontpage&searcharea=deals&searchin=first&rss=1" },
  { name: "Popular", url: "https://slickdeals.net/newsearch.php?mode=popdeals&searcharea=deals&searchin=first&rss=1" },
  { name: "Trending", url: "https://slickdeals.net/newsearch.php?mode=trending&searcharea=deals&searchin=first&rss=1" },
];

const BLOCKED = ["ammo", "ammunition", "beer", "cbd", "cigar", "cigarette", "casino", "gambling", "gun", "knife", "liquor", "nicotine", "pistol", "rifle", "thc", "tobacco", "vape", "vodka", "whiskey", "wine"];

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function stripHtml(value = "") {
  const clean = String(value).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  if (typeof document === "undefined") return clean;
  const el = document.createElement("textarea");
  el.innerHTML = clean;
  return el.value;
}

// Pull the first <img src="..."> URL out of a raw HTML description.
// DealNews RSS embeds product thumbnails directly in <description> HTML.
function extractImageFromHtml(html = "") {
  if (!html) return null;
  const match = String(html).match(/<img[^>]+src=['"]([^'"]+)['"]/i);
  if (!match) return null;
  let url = match[1].trim();
  // Strip resize params if present so the image is full quality
  url = url.replace(/[?&](h|w|width|height)=\d+/g, "").replace(/[?&]+$/, "");
  return url || null;
}

function extractPrices(text) {
  const found = [];
  const re = /\$\s?([0-9]{1,4}(?:,[0-9]{3})*(?:\.[0-9]{2})?)/g;
  let m;
  while ((m = re.exec(String(text))) !== null) {
    const n = Number(m[1].replace(/,/g, ""));
    if (Number.isFinite(n)) found.push(n);
  }
  return [...new Set(found)].slice(0, 4);
}

function extractPercent(text) {
  const m = String(text).match(/([0-9]{1,2})\s?%\s?(off|discount|savings|less)/i);
  return m ? Math.min(Number(m[1]), 95) : null;
}

// Parse a dollar amount from a captured regex group (handles commas, decimals)
function parseDollarAmount(str) {
  if (!str) return null;
  const n = Number(String(str).replace(/[$,\s]/g, ""));
  return Number.isFinite(n) && n > 0 && n < 100000 ? n : null;
}

// Extract sale price + original price from deal text intelligently.
// Slickdeals titles typically look like one of:
//   "Amazon has X for $69.99 (was $99.99)"
//   "$199 Sony X at Best Buy (orig $299)"
//   "X Headphones $89.99 (50% off MSRP $179.99)"
//   "X for $50 down from $80"
// We look for explicit "was/orig/list/MSRP/retail/down from" markers first,
// then fall back to taking the two most prominent prices and assuming
// the lower is the sale.
function extractPriceStructure(text) {
  const str = String(text || "");

  // First pass: look for an explicit was/orig/MSRP/list/retail/down-from price.
  // The number tied to that marker is the ORIGINAL price.
  const origPatterns = [
    /\b(?:was|orig(?:inally)?|list(?:ed)?|msrp|retail|reg(?:ular(?:ly)?)?|normally|down\s+from|reduced\s+from)\s*[:.]?\s*\$?\s*([0-9]{1,4}(?:,[0-9]{3})*(?:\.[0-9]{2})?)/i,
    /\$\s*([0-9]{1,4}(?:,[0-9]{3})*(?:\.[0-9]{2})?)\s*\b(?:msrp|list|retail|orig(?:inal)?)\b/i,
  ];

  let originalPrice = null;
  for (const pat of origPatterns) {
    const m = str.match(pat);
    if (m) {
      const n = parseDollarAmount(m[1]);
      if (n) { originalPrice = n; break; }
    }
  }

  // Find all dollar amounts in the text
  const all = [];
  const re = /\$\s?([0-9]{1,4}(?:,[0-9]{3})*(?:\.[0-9]{2})?)/g;
  let m;
  while ((m = re.exec(str)) !== null) {
    const n = parseDollarAmount(m[1]);
    if (n !== null) all.push(n);
  }

  if (all.length === 0) return { salePrice: null, originalPrice: null };

  // If we identified an original price via a marker, the sale price is the
  // FIRST price in the text that isn't that original (usually appears before).
  if (originalPrice !== null) {
    const sale = all.find((p) => p !== originalPrice && p < originalPrice);
    if (sale) return { salePrice: sale, originalPrice };
    // Sale appears after original or wasn't isolatable — use lowest price
    const sorted = [...new Set(all)].sort((a, b) => a - b);
    return { salePrice: sorted[0], originalPrice };
  }

  // No marker found. Use heuristic:
  // - If 2+ distinct prices and the highest > 1.2x the lowest, treat
  //   lowest as sale, highest as original (typical deal pattern).
  // - Otherwise just take the first price as the sale, no original.
  const unique = [...new Set(all)].sort((a, b) => a - b);
  if (unique.length >= 2 && unique[unique.length - 1] >= unique[0] * 1.2) {
    return { salePrice: unique[0], originalPrice: unique[unique.length - 1] };
  }
  return { salePrice: all[0], originalPrice: null };
}

function formatMoney(value) {
  if (!Number.isFinite(value)) return "Sale";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: value >= 100 ? 0 : 2,
  }).format(value);
}

function hashString(text) {
  let h = 0;
  for (let i = 0; i < text.length; i += 1) h = ((h << 5) - h + text.charCodeAt(i)) | 0;
  return Math.abs(h).toString(36);
}

function detectRetailer(text) {
  const s = String(text).toLowerCase();
  const rules = [
    ["Amazon", ["amazon", "woot"]], ["Walmart", ["walmart"]], ["Best Buy", ["best buy", "bestbuy"]],
    ["GameStop", ["gamestop", "game stop"]], ["Target", ["target"]],
    ["Nike", ["nike", "jordan", "air max"]], ["Adidas", ["adidas", "yeezy"]],
    ["Foot Locker", ["foot locker", "footlocker"]], ["Macy's", ["macy's", "macys"]],
    ["Kohl's", ["kohl's", "kohls"]], ["Old Navy", ["old navy", "oldnavy"]],
  ];
  return rules.find(([, keys]) => keys.some((k) => s.includes(k)))?.[0] || "Other";
}

function detectCategory(text) {
  const s = String(text).toLowerCase();
  const rules = [
    ["Electronics", ["tv", "headphone", "earbud", "speaker", "tablet", "iphone", "laptop", "monitor", "camera", "phone", "soundbar", "charger"]],
    ["Home Appliances", ["vacuum", "washer", "dryer", "fridge", "freezer", "dishwasher", "air conditioner", "heater"]],
    ["Kitchen", ["air fryer", "coffee", "keurig", "blender", "cookware", "pan", "mixer", "toaster", "kitchen"]],
    ["Fashion", ["hoodie", "shirt", "jacket", "jeans", "shorts", "sweater", "socks", "dress", "coat", "pants", "fleece"]],
    ["Shoes", ["shoe", "sneaker", "jordan", "air max", "boots", "sandals", "cleats", "adidas"]],
    ["Gaming", ["playstation", "xbox", "nintendo", "gaming", "controller", "mouse", "keyboard", "steam", "switch", "ps5"]],
    ["Fitness", ["fitness", "workout", "training", "treadmill", "dumbbell", "bike", "yoga", "tracker"]],
    ["Beauty", ["skincare", "cleanser", "beauty", "makeup", "serum", "lotion", "shampoo"]],
  ];
  return rules.find(([, keys]) => keys.some((k) => s.includes(k)))?.[0] || "Home";
}

// Category-themed gradient palettes (foreground, background) — gives each category its own color identity
const CATEGORY_PALETTES = {
  Electronics:     { bg: ["#0f172a", "#1e293b"], fg: "#38bdf8", accent: "#fbbf24" },
  "Home Appliances": { bg: ["#1e3a5f", "#0f172a"], fg: "#94a3b8", accent: "#22d3ee" },
  Kitchen:         { bg: ["#7c2d12", "#431407"], fg: "#fed7aa", accent: "#fbbf24" },
  Fashion:         { bg: ["#581c87", "#3b0764"], fg: "#f9a8d4", accent: "#fcd34d" },
  Shoes:           { bg: ["#1e293b", "#020617"], fg: "#fb923c", accent: "#f87171" },
  Gaming:          { bg: ["#312e81", "#1e1b4b"], fg: "#a78bfa", accent: "#34d399" },
  Fitness:         { bg: ["#064e3b", "#022c22"], fg: "#6ee7b7", accent: "#fbbf24" },
  Beauty:          { bg: ["#831843", "#500724"], fg: "#fbcfe8", accent: "#fde68a" },
  Home:            { bg: ["#1e293b", "#0f172a"], fg: "#cbd5e1", accent: "#fb923c" },
};

// Product silhouettes drawn as SVG paths, picked by keyword matching
const PRODUCT_SHAPES = {
  headphones: '<path d="M50 130 Q50 50 150 50 Q250 50 250 130" stroke="currentColor" stroke-width="14" fill="none" stroke-linecap="round"/><rect x="30" y="120" width="40" height="70" rx="14" fill="currentColor"/><rect x="230" y="120" width="40" height="70" rx="14" fill="currentColor"/>',
  speaker: '<rect x="100" y="50" width="100" height="200" rx="14" fill="currentColor"/><circle cx="150" cy="110" r="22" fill="none" stroke="#000" stroke-width="4" opacity="0.3"/><circle cx="150" cy="180" r="34" fill="none" stroke="#000" stroke-width="4" opacity="0.3"/>',
  tv: '<rect x="40" y="60" width="220" height="140" rx="8" fill="currentColor"/><rect x="55" y="75" width="190" height="110" rx="3" fill="#000" opacity="0.4"/><rect x="120" y="210" width="60" height="6" rx="2" fill="currentColor"/><rect x="80" y="220" width="140" height="6" rx="2" fill="currentColor"/>',
  laptop: '<rect x="50" y="70" width="200" height="130" rx="10" fill="currentColor"/><rect x="62" y="82" width="176" height="106" rx="3" fill="#000" opacity="0.4"/><rect x="30" y="200" width="240" height="14" rx="4" fill="currentColor"/>',
  monitor: '<rect x="40" y="50" width="220" height="140" rx="8" fill="currentColor"/><rect x="52" y="62" width="196" height="116" rx="3" fill="#000" opacity="0.4"/><rect x="130" y="190" width="40" height="30" fill="currentColor"/><rect x="100" y="218" width="100" height="8" rx="3" fill="currentColor"/>',
  earbuds: '<circle cx="100" cy="120" r="36" fill="currentColor"/><circle cx="200" cy="120" r="36" fill="currentColor"/><path d="M100 156 Q100 200 88 220" stroke="currentColor" stroke-width="14" fill="none" stroke-linecap="round"/><path d="M200 156 Q200 200 212 220" stroke="currentColor" stroke-width="14" fill="none" stroke-linecap="round"/>',
  phone: '<rect x="110" y="40" width="80" height="220" rx="14" fill="currentColor"/><rect x="118" y="55" width="64" height="180" rx="3" fill="#000" opacity="0.4"/><circle cx="150" cy="250" r="4" fill="#000" opacity="0.3"/>',
  tablet: '<rect x="70" y="50" width="160" height="200" rx="14" fill="currentColor"/><rect x="80" y="62" width="140" height="170" rx="3" fill="#000" opacity="0.4"/><circle cx="150" cy="244" r="4" fill="#000" opacity="0.3"/>',
  reader: '<rect x="70" y="50" width="160" height="200" rx="10" fill="currentColor"/><rect x="80" y="62" width="140" height="160" rx="3" fill="#000" opacity="0.4"/><rect x="100" y="234" width="100" height="6" rx="2" fill="#000" opacity="0.3"/>',
  controller: '<path d="M70 130 Q70 90 110 90 L190 90 Q230 90 230 130 L240 200 Q240 230 210 230 Q190 230 180 210 L120 210 Q110 230 90 230 Q60 230 60 200 Z" fill="currentColor"/><circle cx="110" cy="140" r="8" fill="#000" opacity="0.4"/><circle cx="190" cy="140" r="8" fill="#000" opacity="0.4"/><circle cx="190" cy="170" r="8" fill="#000" opacity="0.4"/><circle cx="170" cy="150" r="8" fill="#000" opacity="0.4"/>',
  sneaker: '<path d="M40 200 Q40 170 70 165 L120 155 Q140 130 175 140 Q220 152 245 180 Q265 200 265 220 L265 230 Q265 240 255 240 L50 240 Q40 240 40 230 Z" fill="currentColor"/><path d="M120 155 L130 180 L160 175" stroke="#000" stroke-width="3" fill="none" opacity="0.3"/><path d="M155 162 L165 188 L195 183" stroke="#000" stroke-width="3" fill="none" opacity="0.3"/>',
  shirt: '<path d="M80 80 L120 50 L180 50 L220 80 L240 110 L210 140 L200 130 L200 240 L100 240 L100 130 L90 140 L60 110 Z" fill="currentColor"/><path d="M120 50 Q150 80 180 50" stroke="#000" stroke-width="3" fill="none" opacity="0.3"/>',
  pants: '<path d="M100 60 L200 60 L210 130 L200 240 L160 240 L150 140 L140 240 L100 240 L90 130 Z" fill="currentColor"/><line x1="150" y1="60" x2="150" y2="140" stroke="#000" stroke-width="2" opacity="0.3"/>',
  jacket: '<path d="M70 80 L100 60 L140 70 L160 60 L200 70 L230 80 L240 240 L160 240 L150 100 L140 240 L60 240 Z" fill="currentColor"/><line x1="150" y1="100" x2="150" y2="240" stroke="#000" stroke-width="2" opacity="0.3"/>',
  pajama: '<path d="M80 70 L100 50 L200 50 L220 70 L230 240 L170 240 L165 130 L135 130 L130 240 L70 240 Z" fill="currentColor"/>',
  coffee: '<path d="M80 100 L80 200 Q80 240 130 240 L180 240 Q220 240 220 200 L220 100 Z" fill="currentColor"/><path d="M220 130 Q260 130 260 170 Q260 200 220 200" stroke="currentColor" stroke-width="14" fill="none"/><path d="M120 60 Q120 90 140 90 Q140 60 120 60" stroke="#fff" stroke-width="3" fill="none" opacity="0.5"/><path d="M160 60 Q160 90 180 90 Q180 60 160 60" stroke="#fff" stroke-width="3" fill="none" opacity="0.5"/>',
  mixer: '<path d="M90 100 L210 100 L210 130 L200 240 L100 240 L90 130 Z" fill="currentColor"/><rect x="100" y="60" width="100" height="40" rx="6" fill="currentColor"/><rect x="135" y="70" width="30" height="20" rx="3" fill="#000" opacity="0.3"/>',
  fryer: '<rect x="60" y="80" width="180" height="160" rx="14" fill="currentColor"/><rect x="80" y="110" width="140" height="80" rx="6" fill="#000" opacity="0.3"/><circle cx="100" cy="100" r="6" fill="#000" opacity="0.4"/><circle cx="200" cy="100" r="6" fill="#000" opacity="0.4"/>',
  vacuum: '<rect x="120" y="60" width="60" height="120" rx="8" fill="currentColor"/><circle cx="150" cy="220" r="40" fill="currentColor"/><circle cx="150" cy="220" r="20" fill="#000" opacity="0.3"/><rect x="140" y="40" width="20" height="30" rx="6" fill="currentColor"/>',
  towel: '<rect x="60" y="70" width="180" height="180" rx="10" fill="currentColor"/><line x1="80" y1="100" x2="220" y2="100" stroke="#000" stroke-width="2" opacity="0.3"/><line x1="80" y1="130" x2="220" y2="130" stroke="#000" stroke-width="2" opacity="0.3"/><line x1="80" y1="160" x2="220" y2="160" stroke="#000" stroke-width="2" opacity="0.3"/><line x1="80" y1="190" x2="220" y2="190" stroke="#000" stroke-width="2" opacity="0.3"/><line x1="80" y1="220" x2="220" y2="220" stroke="#000" stroke-width="2" opacity="0.3"/>',
  bed: '<rect x="40" y="120" width="220" height="120" rx="14" fill="currentColor"/><rect x="60" y="100" width="80" height="40" rx="10" fill="currentColor" opacity="0.7"/><rect x="160" y="100" width="80" height="40" rx="10" fill="currentColor" opacity="0.7"/>',
  watch: '<circle cx="150" cy="150" r="60" fill="currentColor"/><circle cx="150" cy="150" r="48" fill="#000" opacity="0.4"/><rect x="135" y="40" width="30" height="50" rx="6" fill="currentColor"/><rect x="135" y="210" width="30" height="50" rx="6" fill="currentColor"/><line x1="150" y1="150" x2="150" y2="120" stroke="#fff" stroke-width="3" opacity="0.8"/><line x1="150" y1="150" x2="175" y2="150" stroke="#fff" stroke-width="3" opacity="0.8"/>',
  bottle: '<path d="M130 50 L170 50 L170 90 L185 110 L185 240 Q185 250 175 250 L125 250 Q115 250 115 240 L115 110 L130 90 Z" fill="currentColor"/><rect x="125" y="130" width="50" height="30" rx="3" fill="#000" opacity="0.3"/>',
  package: '<rect x="60" y="100" width="180" height="140" rx="6" fill="currentColor"/><path d="M60 130 L240 130" stroke="#000" stroke-width="3" opacity="0.3"/><path d="M150 100 L150 240" stroke="#000" stroke-width="3" opacity="0.3"/>',
};

// Pick a product shape from the title — fall back to a generic package
function pickProductShape(title) {
  const s = title.toLowerCase();
  const rules = [
    ["headphones", ["headphone", "headset"]],
    ["earbuds", ["earbud", "airpod"]],
    ["speaker", ["speaker", "echo", "alexa"]],
    ["tv", ["tv", "television", "qled", "oled"]],
    ["monitor", ["monitor", "display"]],
    ["laptop", ["laptop", "macbook", "chromebook"]],
    ["phone", ["iphone", "phone", "pixel"]],
    ["tablet", ["tablet", "ipad"]],
    ["reader", ["kindle", "ereader", "e-reader"]],
    ["controller", ["controller", "gamepad", "dualsense", "xbox"]],
    ["sneaker", ["sneaker", "shoe", "jordan", "samba", "ultraboost", "pegasus", "air max", "990"]],
    ["jacket", ["jacket", "coat", "parka", "hoodie", "pullover", "sherpa", "fleece", "down"]],
    ["pants", ["jeans", "pants", "trousers", "trackpants", "track pants"]],
    ["shirt", ["shirt", "tee", "polo", "suit"]],
    ["pajama", ["pajama", "pj", "sleepwear"]],
    ["mixer", ["mixer", "blender"]],
    ["coffee", ["coffee", "keurig", "espresso"]],
    ["fryer", ["fryer", "oven", "toaster"]],
    ["vacuum", ["vacuum"]],
    ["towel", ["towel", "linen", "sheet", "blanket"]],
    ["bed", ["comforter", "duvet", "bedding", "pillow"]],
    ["watch", ["watch", "tracker", "fitbit"]],
    ["bottle", ["bottle", "tumbler", "shampoo", "serum", "lotion", "cleanser", "skincare"]],
  ];
  return rules.find(([, keys]) => keys.some((k) => s.includes(k)))?.[0] || "package";
}

// Build a data: URL containing a themed SVG illustration of the product.
// This is rendered as an <img src> just like any other photo would be.
function buildProductImage(title, category) {
  const palette = CATEGORY_PALETTES[category] || CATEGORY_PALETTES.Home;
  const shapeKey = pickProductShape(title);
  const shape = PRODUCT_SHAPES[shapeKey] || PRODUCT_SHAPES.package;
  const seed = hashString(`${title}-${category}`);
  // Rotate hue subtly per product so identical category items don't look identical
  const hueRotate = (parseInt(seed.slice(0, 4), 36) % 30) - 15;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 300" width="600" height="600">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="${palette.bg[0]}"/>
        <stop offset="1" stop-color="${palette.bg[1]}"/>
      </linearGradient>
      <radialGradient id="glow" cx="0.5" cy="0.5" r="0.6">
        <stop offset="0" stop-color="${palette.accent}" stop-opacity="0.18"/>
        <stop offset="1" stop-color="${palette.accent}" stop-opacity="0"/>
      </radialGradient>
    </defs>
    <rect width="300" height="300" fill="url(#bg)"/>
    <circle cx="150" cy="150" r="120" fill="url(#glow)"/>
    <g style="color:${palette.fg};filter:hue-rotate(${hueRotate}deg)">${shape}</g>
  </svg>`;

  // Encode as data: URL so it works completely offline, no network needed
  const encoded = encodeURIComponent(svg).replace(/'/g, "%27").replace(/"/g, "%22");
  return `data:image/svg+xml;charset=utf-8,${encoded}`;
}

function cleanTitle(title) {
  const banned = new Set(["deal", "sale", "rollback", "clearance", "markdown", "doorbuster", "coupon", "promo", "discount", "save", "off"]);
  return String(title)
    .replace(/\$[\d,.]+/g, "")
    .replace(/\d+%/g, "")
    .split(/\s+/)
    .filter((w) => w && !banned.has(w.toLowerCase()))
    .join(" ")
    .slice(0, 90)
    .trim();
}

function sellerLinkFor(deal) {
  const store = STORES[deal.retailer];
  const rawLink = String(deal.link || "");
  const lowerLink = rawLink.toLowerCase();

  // If the link is a direct retailer URL (amazon.com, target.com, etc.), use it as-is.
  if (store && lowerLink.includes(store.domain)) {
    return { url: rawLink, type: "Direct product page" };
  }

  // Slickdeals deal page links — the deal page has a prominent "Visit Retailer"
  // button that goes to the actual product. Trust these.
  if (lowerLink.includes("slickdeals.net/f/") || lowerLink.includes("slickdeals.net/?sdtid")) {
    return { url: rawLink, type: "Slickdeals" };
  }

  // DealNews links — same pattern, deal page with retailer button.
  if (lowerLink.includes("dealnews.com") && lowerLink !== "https://www.dealnews.com/") {
    return { url: rawLink, type: "DealNews" };
  }

  // No usable direct link — fall back to a search at the right retailer (or Amazon if unknown).
  if (store) {
    return {
      url: store.search(encodeURIComponent(cleanTitle(deal.title) || deal.category || "sale")),
      type: "Seller search",
    };
  }
  return {
    url: `https://www.amazon.com/s?k=${encodeURIComponent(cleanTitle(deal.title) || deal.category || "")}`,
    type: "Amazon search",
  };
}

function isSafe(deal) {
  const text = `${deal.title} ${deal.description} ${deal.category}`.toLowerCase();
  return !BLOCKED.some((word) => text.includes(word));
}

// ─────────────────────────────────────────────────────────────────────────────
// Penny items
// ─────────────────────────────────────────────────────────────────────────────
//
// What are "penny items"? When a retailer (mostly Dollar General) decides to
// pull a discontinued, seasonal, or recalled product from shelves, their POS
// system marks the SKU down to $0.01 as an internal flag for employees. If a
// customer finds the item still on the shelf and brings it to the register, it
// rings up for a penny — and per store policy, the cashier is supposed to
// sell it. The "price error" framing is loose: the penny price isn't a bug, it
// is intentional, but the *outcome* (a customer getting a $10 item for 1¢) is
// effectively a price-error opportunity if the item slipped through.
//
// Sources researched: TheFreebieGuy, Krazy Coupon Lady, Penny Pinchin' Mom,
// Crazy For Couponing. All confirm: weekly cadence, Tuesday markdowns at DG,
// scan with the official store app to verify, don't ask employees.

const PENNY_STORES = ["Dollar General", "Dollar Tree", "Walmart"];

const PENNY_REASONS = {
  discontinued: { label: "Discontinued", color: "bg-purple-100 text-purple-700 dark:bg-purple-500/15 dark:text-purple-300" },
  seasonal:     { label: "Seasonal end", color: "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300" },
  reset:        { label: "Section reset", color: "bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300" },
  recalled:     { label: "Recalled", color: "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300" },
  remodel:      { label: "Store remodel", color: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300" },
  cycled:       { label: "Markdown cycle complete", color: "bg-slate-100 text-slate-700 dark:bg-slate-500/15 dark:text-slate-300" },
};

// Try to fetch a current penny list from public sources. If all proxies are
// blocked, we show an empty state — no fake data.
async function fetchPennyItems() {
  const feedUrls = [
    "https://thefreebieguy.com/category/clearance-shopping/feed/",
    "https://pennypinchinmom.com/category/dollar-general/feed/",
  ];
  const requests = feedUrls.map(async (feed) => {
    const items = await fetchFeedViaProxies(feed);
    return items
      .filter((item) => /penny/i.test(item.title || ""))
      .slice(0, 8)
      .map((item, idx) => ({
        id: `live-penny-${hashString(item.link || item.title)}-${idx}`,
        store: /tree/i.test(item.title) ? "Dollar Tree" : /walmart/i.test(item.title) ? "Walmart" : "Dollar General",
        title: stripHtml(item.title),
        category: "Live update",
        upc: "—",
        originalPrice: null,
        pennyPrice: 0.01,
        savings: null,
        discount: 99,
        reason: "cycled",
        why: stripHtml(item.description || "").slice(0, 200) || "Latest weekly penny list update from a community deal source.",
        image: extractImageFromHtml(item.description) || buildProductImage(stripHtml(item.title), "Home"),
        posted: item.pubDate ? new Date(item.pubDate).toLocaleDateString() : "Recent",
        link: item.link,
        live: true,
      }));
  });
  const settled = await Promise.allSettled(requests);
  const all = settled.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
  if (all.length < 1) throw new Error("no live penny data");
  return all;
}

function normalizeFeedItem(item, source) {
  const title = stripHtml(item.title || "Untitled deal");
  const description = stripHtml(item.description || item.content || "");
  const text = `${title} ${description}`;
  const { salePrice, originalPrice } = extractPriceStructure(text);
  const price = salePrice;
  const oldPrice = originalPrice;
  // Compute the discount percent. Prefer a calculated value from the two prices.
  // Fall back to an explicit "X% off" mentioned in the text.
  const discount = price && oldPrice && oldPrice > price
    ? Math.round(((oldPrice - price) / oldPrice) * 100)
    : extractPercent(text) || 0;
  const link = item.link || `https://www.amazon.com/s?k=${encodeURIComponent(title)}`;
  const id = `${source}-${hashString(title + link)}`;
  // Image priority: explicit thumbnail field > enclosure > <img> inside description HTML > generated SVG
  const rawDescription = item.description || item.content || "";
  const feedImage = item.thumbnail
    || item.enclosure?.link
    || extractImageFromHtml(rawDescription)
    || "";
  const retailer = detectRetailer(text);
  const category = detectCategory(text);
  const base = {
    id, title,
    description: description || "Live deal pulled from a public deal feed.",
    retailer, category, price, oldPrice, discount, link,
    image: feedImage || buildProductImage(title, category),
    source,
    published: item.pubDate ? new Date(item.pubDate).toLocaleDateString() : "Live feed",
    live: true,
  };
  const seller = sellerLinkFor(base);
  return { ...base, sellerUrl: seller.url, linkType: seller.type };
}

// Try multiple public RSS-to-JSON proxies. If one is rate-limited or blocked,
// fall through to the next. Returns parsed items in the rss2json shape.
const RSS_PROXIES = [
  (feedUrl) => `https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent(feedUrl)}`,
  (feedUrl) => `https://api.allorigins.win/get?url=${encodeURIComponent(feedUrl)}`,
];

// Parse raw RSS XML (used when a proxy returns the original XML instead of JSON)
function parseRssXml(xmlText) {
  if (typeof DOMParser === "undefined") return null;
  try {
    const doc = new DOMParser().parseFromString(xmlText, "text/xml");
    const items = Array.from(doc.querySelectorAll("item")).map((node) => ({
      title: node.querySelector("title")?.textContent || "",
      link: node.querySelector("link")?.textContent || "",
      description: node.querySelector("description")?.textContent || "",
      pubDate: node.querySelector("pubDate")?.textContent || "",
    }));
    return items.length > 0 ? items : null;
  } catch {
    return null;
  }
}

async function fetchFeedViaProxies(feedUrl) {
  for (const buildUrl of RSS_PROXIES) {
    try {
      const res = await fetch(buildUrl(feedUrl));
      if (!res.ok) continue;
      const text = await res.text();
      // Try parsing as JSON first (rss2json shape)
      try {
        const data = JSON.parse(text);
        if (Array.isArray(data.items)) return data.items;
        // allorigins wraps response in { contents: "..." }
        if (typeof data.contents === "string") {
          const items = parseRssXml(data.contents);
          if (items) return items;
        }
      } catch {
        // Not JSON — maybe raw XML
        const items = parseRssXml(text);
        if (items) return items;
      }
    } catch {
      // proxy unreachable, try next
    }
  }
  throw new Error("all proxies failed");
}

async function fetchLiveDeals() {
  const requests = FEEDS.map(async (feed) => {
    const items = await fetchFeedViaProxies(feed.url);
    return items.map((item) => normalizeFeedItem(item, feed.name));
  });
  const settled = await Promise.allSettled(requests);
  const all = settled.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
  return [...new Map(all.map((d) => [d.title.toLowerCase(), d])).values()]
    .filter(isSafe)
    .slice(0, 90);
}

const memStore = new Map();
const loadFromStore = (key, fallback) => (memStore.has(key) ? memStore.get(key) : fallback);
const saveToStore = (key, value) => memStore.set(key, value);

// ─────────────────────────────────────────────────────────────────────────────
// Theme tokens — clean shopping app aesthetic
// ─────────────────────────────────────────────────────────────────────────────

const themes = {
  light: {
    page: "bg-slate-50 text-slate-900",
    chrome: "border-slate-200 bg-white",
    chromeMuted: "bg-slate-100",
    card: "border-slate-200 bg-white",
    cardHover: "hover:shadow-lg hover:border-slate-300",
    muted: "text-slate-500",
    subtle: "text-slate-600",
    strong: "text-slate-900",
    input: "border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 focus:border-orange-500 focus:ring-2 focus:ring-orange-100",
    chip: "border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:border-slate-300",
    chipActive: "border-slate-900 bg-slate-900 text-white",
    primary: "bg-orange-500 text-white hover:bg-orange-600 shadow-sm shadow-orange-500/20",
    secondary: "border border-slate-300 bg-white text-slate-900 hover:bg-slate-50",
    ghost: "text-slate-700 hover:bg-slate-100",
    accent: "text-orange-600",
    accentBg: "bg-orange-50",
    discount: "bg-rose-600 text-white",
    placeholder: "bg-slate-100",
    divider: "border-slate-200",
    savePrice: "text-emerald-600",
    tabActive: "border-orange-500 text-orange-600",
    tabIdle: "border-transparent text-slate-500 hover:text-slate-900",
    overlay: "bg-slate-900/60",
    surface: "bg-white",
  },
  dark: {
    page: "bg-slate-950 text-slate-100",
    chrome: "border-slate-800 bg-slate-900",
    chromeMuted: "bg-slate-800/50",
    card: "border-slate-800 bg-slate-900",
    cardHover: "hover:border-slate-700 hover:bg-slate-900/80",
    muted: "text-slate-400",
    subtle: "text-slate-300",
    strong: "text-white",
    input: "border-slate-700 bg-slate-800 text-slate-100 placeholder:text-slate-500 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/20",
    chip: "border-slate-700 bg-slate-800/50 text-slate-300 hover:bg-slate-800",
    chipActive: "border-orange-500 bg-orange-500 text-white",
    primary: "bg-orange-500 text-white hover:bg-orange-600 shadow-sm shadow-orange-500/30",
    secondary: "border border-slate-700 bg-slate-800 text-slate-100 hover:bg-slate-700",
    ghost: "text-slate-300 hover:bg-slate-800",
    accent: "text-orange-400",
    accentBg: "bg-orange-500/10",
    discount: "bg-rose-600 text-white",
    placeholder: "bg-slate-800",
    divider: "border-slate-800",
    savePrice: "text-emerald-400",
    tabActive: "border-orange-500 text-orange-400",
    tabIdle: "border-transparent text-slate-400 hover:text-slate-100",
    overlay: "bg-black/70",
    surface: "bg-slate-900",
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// Icons
// ─────────────────────────────────────────────────────────────────────────────

function Icon({ name, className = "h-5 w-5", filled = false }) {
  const props = {
    className, viewBox: "0 0 24 24",
    fill: filled ? "currentColor" : "none",
    stroke: "currentColor", strokeWidth: 2,
    strokeLinecap: "round", strokeLinejoin: "round",
    "aria-hidden": true,
  };
  const paths = {
    bell: (<><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/></>),
    check: <path d="M20 6 9 17l-5-5"/>,
    external: (<><path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></>),
    heart: <path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.6l-1-1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z"/>,
    refresh: (<><path d="M21 12a9 9 0 0 1-15.4 6.4L3 16"/><path d="M3 21v-5h5"/><path d="M3 12A9 9 0 0 1 18.4 5.6L21 8"/><path d="M21 3v5h-5"/></>),
    search: (<><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></>),
    bag: (<><path d="M6 7h12l1 14H5L6 7Z"/><path d="M9 7a3 3 0 0 1 6 0"/></>),
    sliders: (<><path d="M4 21v-7"/><path d="M4 10V3"/><path d="M12 21v-9"/><path d="M12 8V3"/><path d="M20 21v-5"/><path d="M20 12V3"/><path d="M2 14h4"/><path d="M10 8h4"/><path d="M18 16h4"/></>),
    sun: (<><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></>),
    moon: <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z"/>,
    settings: (<><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/></>),
    flame: <path d="M8.5 14.5A2.5 2.5 0 0 0 11 17c0-1.5.5-2.5 2-3.5 1.5 1 2.5 2.6 2.5 4.3A5.5 5.5 0 0 1 4.5 18c0-3.5 2-5.5 3.5-7 1-1 1.5-2.5 1-5 3 1 5 3.5 5 6.5"/>,
    radar: (<><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/><path d="M12 3v3"/><path d="M21 12h-3"/></>),
    trash: (<><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="m5 6 1 14a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-14"/></>),
    x: (<><path d="M18 6 6 18"/><path d="m6 6 12 12"/></>),
    arrowRight: (<><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></>),
    wifiOff: (<><path d="m2 2 20 20"/><path d="M5 13a10 10 0 0 1 5.2-2.8"/><path d="M18.9 12.3A10 10 0 0 0 7.1 7.4"/><path d="M12 20h.01"/></>),
    penny: (<><circle cx="12" cy="12" r="9"/><path d="M9 8h3.5a2.5 2.5 0 0 1 0 5H9V8z"/><path d="M9 13v4"/></>),
  };
  return <svg {...props}>{paths[name] || null}</svg>;
}

// ─────────────────────────────────────────────────────────────────────────────
// Self-tests
// ─────────────────────────────────────────────────────────────────────────────

function runSelfTests() {
  const tests = [
    detectRetailer("Best Buy laptop") === "Best Buy",
    detectRetailer("GameStop controller") === "GameStop",
    detectCategory("PS5 wireless controller") === "Gaming",
    extractPercent("60% off") === 60,
    sellerLinkFor({ retailer: "Amazon", title: "Echo Dot sale", link: "https://slickdeals.net/f/12345-echo" }).type === "Slickdeals",
    sellerLinkFor({ retailer: "Amazon", title: "Echo Dot sale", link: "https://dealnews.com/products/echo-dot" }).type === "DealNews",
    sellerLinkFor({ retailer: "Best Buy", title: "Laptop", link: "https://www.bestbuy.com/site/x" }).type === "Direct product page",
    sellerLinkFor({ retailer: "Amazon", title: "Headphones", link: "https://www.amazon.com/dp/B123" }).type === "Direct product page",
    sellerLinkFor({ retailer: "Target", title: "Air Fryer" }).type === "Seller search",
    isSafe({ title: "wine opener", description: "", category: "Home" }) === false,
    // Price extraction tests
    extractPriceStructure("Amazon has X for $69.99 (was $99.99)").salePrice === 69.99,
    extractPriceStructure("Amazon has X for $69.99 (was $99.99)").originalPrice === 99.99,
    extractPriceStructure("X for $50 down from $80").salePrice === 50,
    extractPriceStructure("X for $50 down from $80").originalPrice === 80,
    extractPriceStructure("Just $29 Free Shipping").salePrice === 29,
    extractPriceStructure("Just $29 Free Shipping").originalPrice === null,
  ];
  if (tests.some((x) => !x)) console.warn("DealRadar self-tests failed", tests);
}

// ─────────────────────────────────────────────────────────────────────────────
// Reusable UI bits
// ─────────────────────────────────────────────────────────────────────────────

function Chip({ label, active, onClick, t }) {
  return (
    <button
      onClick={onClick}
      className={`whitespace-nowrap rounded-full border px-3 py-1.5 text-xs font-medium transition active:scale-95 ${active ? t.chipActive : t.chip}`}
    >
      {label}
    </button>
  );
}

function ProductImage({ src, alt = "", aspectClass = "aspect-[4/3]", t }) {
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);

  return (
    <div className={`relative ${aspectClass} w-full overflow-hidden rounded-xl ${t.placeholder}`}>
      {!src || failed ? (
        <div className="absolute inset-0 grid place-items-center">
          <Icon name="bag" className={`h-12 w-12 opacity-40 ${t.muted}`} />
        </div>
      ) : (
        <>
          {!loaded && (
            <div className="absolute inset-0 grid place-items-center">
              <Icon name="bag" className={`h-10 w-10 opacity-30 ${t.muted}`} />
            </div>
          )}
          <img
            src={src}
            alt={alt}
            loading="lazy"
            onLoad={() => setLoaded(true)}
            onError={() => setFailed(true)}
            className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-500 ${loaded ? "opacity-100" : "opacity-0"}`}
          />
        </>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Deal card — shopping app style, clean hierarchy
// ─────────────────────────────────────────────────────────────────────────────

function DealCard({ deal, saved, tracked, onSave, onTrack, onDetails, t }) {
  const savings = Number.isFinite(deal.oldPrice) && Number.isFinite(deal.price)
    ? deal.oldPrice - deal.price : null;

  return (
    <article
      className={`group relative flex h-full flex-col overflow-hidden rounded-2xl border transition ${t.card} ${t.cardHover}`}
    >
      {/* Top: image with floating badges */}
      <div className="relative p-3 pb-0">
        {deal.discount > 0 && (
          <span className={`absolute left-5 top-5 z-10 inline-flex items-center rounded-md px-2 py-1 text-xs font-bold ${t.discount}`}>
            -{deal.discount}%
          </span>
        )}
        <button
          onClick={(e) => { e.stopPropagation(); onSave(deal.id); }}
          className={`absolute right-5 top-5 z-10 grid h-9 w-9 place-items-center rounded-full shadow-md backdrop-blur-sm transition active:scale-90 ${saved ? "bg-rose-600 text-white" : "bg-white/95 text-slate-700 hover:bg-white"}`}
          aria-label={saved ? "Unsave" : "Save"}
        >
          <Icon name="heart" className="h-4 w-4" filled={saved} />
        </button>

        <button onClick={() => onDetails(deal)} className="block w-full text-left">
          <ProductImage src={deal.image} alt={deal.title} aspectClass="aspect-square" t={t} />
        </button>
      </div>

      {/* Body */}
      <button onClick={() => onDetails(deal)} className="flex flex-1 flex-col px-4 pt-3 pb-3 text-left">
        <p className={`mb-1 text-[11px] font-semibold uppercase tracking-wide ${t.muted}`}>
          {deal.retailer} · {deal.category}
        </p>

        <h3 className={`mb-2.5 line-clamp-2 min-h-[2.5rem] text-sm font-semibold leading-snug ${t.strong}`}>
          {deal.title}
        </h3>

        <div className="mt-auto space-y-0.5">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className={`text-2xl font-black tracking-tight ${t.strong}`}>{formatMoney(deal.price)}</span>
            {Number.isFinite(deal.oldPrice) && (
              <span className={`text-sm font-medium line-through ${t.muted}`}>{formatMoney(deal.oldPrice)}</span>
            )}
          </div>
          {savings !== null && savings > 0 && (
            <p className={`text-xs font-bold ${t.savePrice}`}>Save {formatMoney(savings)} ({deal.discount}% off)</p>
          )}
        </div>
      </button>

      {/* Actions footer */}
      <div className={`flex items-center gap-2 border-t px-4 py-3 ${t.divider}`}>
        <a
          href={deal.sellerUrl}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition active:scale-95 ${t.primary}`}
        >
          View deal
          <Icon name="external" className="h-3.5 w-3.5" />
        </a>
        <button
          onClick={(e) => { e.stopPropagation(); onTrack(deal.id); }}
          className={`grid h-9 w-9 place-items-center rounded-lg transition active:scale-95 ${tracked ? "border border-emerald-500 bg-emerald-500 text-white" : t.secondary}`}
          aria-label={tracked ? "Stop tracking" : "Track price"}
          title={tracked ? "Tracking — tap to stop" : "Track price"}
        >
          <Icon name={tracked ? "check" : "bell"} className="h-4 w-4" />
        </button>
      </div>
    </article>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Filters — collapsible on mobile, inline on desktop
// ─────────────────────────────────────────────────────────────────────────────

function FiltersBar({
  query, setQuery,
  category, setCategory,
  retailers, toggleRetailer,
  minDiscount, setMinDiscount,
  sort, setSort,
  onReset, resultCount, t,
}) {
  const [open, setOpen] = useState(false);
  const activeCount =
    (category !== "All" ? 1 : 0) +
    (retailers.length !== RETAILERS.length ? 1 : 0) +
    (minDiscount > 0 ? 1 : 0);

  return (
    <div className="space-y-3">
      {/* Search + filter trigger row */}
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Icon name="search" className={`pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 ${t.muted}`} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search deals…"
            className={`w-full rounded-xl border py-2.5 pl-10 pr-3 text-sm transition focus:outline-none ${t.input}`}
          />
        </div>
        <button
          onClick={() => setOpen((o) => !o)}
          className={`relative inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-sm font-semibold transition active:scale-95 ${t.secondary} lg:hidden`}
        >
          <Icon name="sliders" className="h-4 w-4" />
          Filters
          {activeCount > 0 && (
            <span className="absolute -right-1 -top-1 grid h-5 min-w-[20px] place-items-center rounded-full bg-orange-500 px-1 text-[10px] font-bold text-white">
              {activeCount}
            </span>
          )}
        </button>
        <select
          value={sort}
          onChange={(e) => setSort(e.target.value)}
          className={`hidden rounded-xl border px-3 py-2.5 text-sm font-medium focus:outline-none lg:block ${t.input}`}
        >
          {SORT_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
      </div>

      {/* Expanded filter panel */}
      <div className={`${open ? "block" : "hidden"} lg:block`}>
        <div className={`space-y-5 rounded-2xl border p-4 sm:p-5 ${t.card}`}>
          {/* Mobile-only sort */}
          <div className="lg:hidden">
            <label className={`mb-1.5 block text-[11px] font-bold uppercase tracking-wider ${t.muted}`}>Sort by</label>
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value)}
              className={`w-full rounded-xl border px-3 py-2 text-sm focus:outline-none ${t.input}`}
            >
              {SORT_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          </div>

          <div>
            <label className={`mb-2 block text-[11px] font-bold uppercase tracking-wider ${t.muted}`}>Category</label>
            <div className="flex flex-wrap gap-1.5">
              {CATEGORIES.map((c) => (
                <Chip key={c} label={c} active={category === c} onClick={() => setCategory(c)} t={t} />
              ))}
            </div>
          </div>

          <div>
            <label className={`mb-2 block text-[11px] font-bold uppercase tracking-wider ${t.muted}`}>Retailers</label>
            <div className="flex flex-wrap gap-1.5">
              {RETAILERS.map((r) => (
                <Chip key={r} label={r} active={retailers.includes(r)} onClick={() => toggleRetailer(r)} t={t} />
              ))}
            </div>
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <label className={`text-[11px] font-bold uppercase tracking-wider ${t.muted}`}>Minimum discount</label>
              <span className={`text-xs font-bold ${t.accent}`}>{minDiscount}%</span>
            </div>
            <input
              type="range"
              min="0" max="80" step="5"
              value={minDiscount}
              onChange={(e) => setMinDiscount(Number(e.target.value))}
              className="w-full accent-orange-500"
            />
          </div>

          <div className={`flex items-center justify-between border-t pt-4 ${t.divider}`}>
            <p className={`text-xs ${t.muted}`}>
              <span className={`font-bold ${t.strong}`}>{resultCount}</span> deals match
            </p>
            <button onClick={onReset} className={`text-xs font-bold underline-offset-2 hover:underline ${t.accent}`}>
              Reset all
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Detail modal — roomy, no overlapping buttons
// ─────────────────────────────────────────────────────────────────────────────

function DealModal({ deal, onClose, saved, tracked, onSave, onTrack, t }) {
  useEffect(() => {
    if (!deal) return undefined;
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [deal, onClose]);

  if (!deal) return null;
  const savings = Number.isFinite(deal.oldPrice) && Number.isFinite(deal.price)
    ? deal.oldPrice - deal.price : null;

  return (
    <div
      className={`fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-6 ${t.overlay}`}
      onClick={onClose}
    >
      <div
        className={`relative flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-t-3xl border sm:rounded-2xl ${t.card}`}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          onClick={onClose}
          className={`absolute right-4 top-4 z-20 grid h-9 w-9 place-items-center rounded-full shadow-md transition active:scale-95 ${t.surface} ${t.ghost}`}
          aria-label="Close"
        >
          <Icon name="x" className="h-4 w-4" />
        </button>

        <div className="overflow-y-auto">
          <div className="grid grid-cols-1 gap-0 sm:grid-cols-5">
            <div className="sm:col-span-2">
              <div className="p-4 sm:p-6 sm:pr-3">
                <ProductImage src={deal.image} alt={deal.title} aspectClass="aspect-square" t={t} />
              </div>
            </div>

            <div className="sm:col-span-3 sm:py-6 sm:pr-6 sm:pl-3">
              <div className="px-4 pb-4 sm:px-0 sm:pb-0">
                <p className={`mb-2 text-xs font-semibold uppercase tracking-wide ${t.muted}`}>
                  {deal.retailer} · {deal.category}
                </p>

                <h2 className={`text-xl font-bold leading-tight sm:text-2xl ${t.strong}`}>{deal.title}</h2>

                <p className={`mt-3 text-sm leading-relaxed ${t.subtle}`}>{deal.description}</p>

                <div className={`mt-5 rounded-xl border p-4 ${t.divider} ${t.chromeMuted}`}>
                  <div className="flex flex-wrap items-baseline gap-x-3">
                    <span className={`text-4xl font-black tracking-tight ${t.strong}`}>{formatMoney(deal.price)}</span>
                    {Number.isFinite(deal.oldPrice) && (
                      <span className={`text-lg font-medium line-through ${t.muted}`}>{formatMoney(deal.oldPrice)}</span>
                    )}
                  </div>
                  {(savings !== null && savings > 0) && (
                    <p className={`mt-2 text-sm font-bold ${t.savePrice}`}>
                      You save {formatMoney(savings)} ({deal.discount}% off)
                    </p>
                  )}
                </div>

                <div className={`mt-4 flex flex-wrap gap-x-4 gap-y-1 text-xs ${t.muted}`}>
                  <span>Source: <span className={`font-semibold ${t.subtle}`}>{deal.source}</span></span>
                  <span>Posted: <span className={`font-semibold ${t.subtle}`}>{deal.published}</span></span>
                  <span>Link: <span className={`font-semibold ${t.subtle}`}>{deal.linkType}</span></span>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className={`flex gap-2 border-t p-4 ${t.divider} ${t.surface}`}>
          <button
            onClick={() => onSave(deal.id)}
            className={`inline-flex items-center justify-center gap-1.5 rounded-xl px-4 py-3 text-sm font-bold transition active:scale-95 ${saved ? "border border-rose-600 bg-rose-50 text-rose-600" : t.secondary}`}
          >
            <Icon name="heart" className="h-4 w-4" filled={saved} />
            <span className="hidden sm:inline">{saved ? "Saved" : "Save"}</span>
          </button>
          <button
            onClick={() => onTrack(deal.id)}
            className={`inline-flex items-center justify-center gap-1.5 rounded-xl px-4 py-3 text-sm font-bold transition active:scale-95 ${tracked ? "border border-emerald-500 bg-emerald-50 text-emerald-600" : t.secondary}`}
          >
            <Icon name={tracked ? "check" : "bell"} className="h-4 w-4" />
            <span className="hidden sm:inline">{tracked ? "Tracking" : "Track"}</span>
          </button>
          <a
            href={deal.sellerUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={`inline-flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-bold transition active:scale-95 ${t.primary}`}
          >
            Visit seller
            <Icon name="arrowRight" className="h-4 w-4" />
          </a>
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Collection tab
// ─────────────────────────────────────────────────────────────────────────────

function CollectionTab({ deals, saved, tracked, onSave, onTrack, onDetails, onClear, t }) {
  const savedDeals = deals.filter((d) => saved.includes(d.id));
  const trackedDeals = deals.filter((d) => tracked.includes(d.id));

  const Section = ({ id, title, items, emptyText, emptyIcon }) => (
    <section>
      <div className="mb-4 flex items-end justify-between">
        <div>
          <h2 className={`text-2xl font-bold tracking-tight ${t.strong}`}>{title}</h2>
          <p className={`mt-0.5 text-sm ${t.muted}`}>{items.length} {items.length === 1 ? "item" : "items"}</p>
        </div>
        {items.length > 0 && (
          <button
            onClick={() => onClear(id)}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${t.ghost}`}
          >
            <Icon name="trash" className="h-3.5 w-3.5" /> Clear
          </button>
        )}
      </div>
      {items.length === 0 ? (
        <div className={`flex flex-col items-center rounded-2xl border border-dashed py-16 px-6 text-center ${t.divider}`}>
          <Icon name={emptyIcon} className={`mb-3 h-10 w-10 ${t.muted}`} />
          <p className={`text-sm font-semibold ${t.subtle}`}>{emptyText}</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((d) => (
            <DealCard
              key={d.id} deal={d}
              saved={saved.includes(d.id)} tracked={tracked.includes(d.id)}
              onSave={onSave} onTrack={onTrack} onDetails={onDetails}
              t={t}
            />
          ))}
        </div>
      )}
    </section>
  );

  return (
    <div className="space-y-12">
      <div>
        <h1 className={`text-3xl font-bold tracking-tight ${t.strong}`}>Your collection</h1>
        <p className={`mt-1 text-sm ${t.muted}`}>Saved deals and price drops you're watching.</p>
      </div>
      <Section id="saved" title="Saved" items={savedDeals} emptyText="Tap the heart on any deal to save it here." emptyIcon="heart" />
      <Section id="tracked" title="Tracking" items={trackedDeals} emptyText="Tap the bell to track price drops." emptyIcon="bell" />
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Settings tab
// ─────────────────────────────────────────────────────────────────────────────

function SettingsSection({ title, description, children, t }) {
  return (
    <section className={`rounded-2xl border p-5 sm:p-6 ${t.card}`}>
      <h3 className={`text-base font-bold ${t.strong}`}>{title}</h3>
      {description && <p className={`mt-1 text-sm ${t.muted}`}>{description}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

function Toggle({ on, onChange, label, description, t }) {
  return (
    <label className={`flex cursor-pointer items-center justify-between gap-4 py-3 ${t.divider}`}>
      <div>
        <p className={`text-sm font-medium ${t.strong}`}>{label}</p>
        {description && <p className={`mt-0.5 text-xs ${t.muted}`}>{description}</p>}
      </div>
      <button
        type="button"
        onClick={onChange}
        className={`relative h-6 w-11 shrink-0 rounded-full transition ${on ? "bg-orange-500" : t.chromeMuted}`}
        aria-pressed={on}
      >
        <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${on ? "left-[22px]" : "left-0.5"}`} />
      </button>
    </label>
  );
}

function SettingsTab({ settings, setSettings, onApply, t }) {
  const update = (patch) => setSettings({ ...settings, ...patch });
  const toggleRet = (r) => {
    const cur = settings.defaultRetailers;
    const next = cur.includes(r) ? (cur.length === 1 ? cur : cur.filter((x) => x !== r)) : [...cur, r];
    update({ defaultRetailers: next });
  };

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h1 className={`text-3xl font-bold tracking-tight ${t.strong}`}>Settings</h1>
        <p className={`mt-1 text-sm ${t.muted}`}>Customize how DealRadar looks and behaves.</p>
      </div>

      <SettingsSection title="Appearance" description="Pick your preferred theme." t={t}>
        <div className="grid grid-cols-2 gap-3">
          {[
            { value: "light", label: "Light", icon: "sun" },
            { value: "dark", label: "Dark", icon: "moon" },
          ].map((opt) => (
            <button
              key={opt.value}
              onClick={() => update({ theme: opt.value })}
              className={`flex items-center justify-center gap-2 rounded-xl border px-4 py-3 text-sm font-semibold transition active:scale-95 ${settings.theme === opt.value ? t.chipActive : t.chip}`}
            >
              <Icon name={opt.icon} className="h-4 w-4" /> {opt.label}
            </button>
          ))}
        </div>
      </SettingsSection>

      <SettingsSection title="Auto-refresh" description="How often DealRadar checks for new deals in the background." t={t}>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
          {REFRESH_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              onClick={() => update({ refreshInterval: opt.value })}
              className={`rounded-xl border px-3 py-2 text-xs font-semibold transition active:scale-95 ${settings.refreshInterval === opt.value ? t.chipActive : t.chip}`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </SettingsSection>

      <SettingsSection title="Default sort" description="Sort order applied when the app opens." t={t}>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {SORT_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              onClick={() => update({ defaultSort: opt.value })}
              className={`rounded-xl border px-4 py-2.5 text-sm font-semibold transition active:scale-95 ${settings.defaultSort === opt.value ? t.chipActive : t.chip}`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </SettingsSection>

      <SettingsSection title="Default category" t={t}>
        <div className="flex flex-wrap gap-1.5">
          {CATEGORIES.map((c) => (
            <Chip key={c} label={c} active={settings.defaultCategory === c} onClick={() => update({ defaultCategory: c })} t={t} />
          ))}
        </div>
      </SettingsSection>

      <SettingsSection title="Default retailers" description="Retailers checked when the app opens." t={t}>
        <div className="flex flex-wrap gap-1.5">
          {RETAILERS.map((r) => (
            <Chip key={r} label={r} active={settings.defaultRetailers.includes(r)} onClick={() => toggleRet(r)} t={t} />
          ))}
        </div>
      </SettingsSection>

      <SettingsSection title="Notifications" description="How you want to be alerted about tracked deals." t={t}>
        <div className={`divide-y ${t.divider}`}>
          <Toggle on={settings.notifyToast} onChange={() => update({ notifyToast: !settings.notifyToast })}
            label="In-app toasts" description="Brief banner notifications inside the app." t={t} />
          <Toggle on={settings.notifyBadge} onChange={() => update({ notifyBadge: !settings.notifyBadge })}
            label="Tab badges" description="Show counters on tabs for tracked items." t={t} />
          <Toggle on={settings.notifySound} onChange={() => update({ notifySound: !settings.notifySound })}
            label="Sound effects" description="Play a soft chime on tracked deal alerts." t={t} />
        </div>
      </SettingsSection>

      <div className="flex justify-end pt-2">
        <button onClick={onApply} className={`rounded-xl px-5 py-2.5 text-sm font-bold transition active:scale-95 ${t.primary}`}>
          Apply to current view
        </button>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Penny Items tab
// ─────────────────────────────────────────────────────────────────────────────

function PennyGuideCard({ t, dismissed, onDismiss }) {
  if (dismissed) return null;
  return (
    <section className={`relative overflow-hidden rounded-2xl border p-5 sm:p-6 ${t.card}`}>
      <div className="absolute inset-0 -z-10 bg-gradient-to-br from-orange-500/10 via-transparent to-rose-500/5" />
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="grid h-10 w-10 place-items-center rounded-xl bg-orange-500 text-white">
            <Icon name="penny" className="h-5 w-5" />
          </div>
          <div>
            <h2 className={`text-lg font-bold ${t.strong}`}>How penny shopping works</h2>
            <p className={`text-xs ${t.muted}`}>Read once. The hunt is yours.</p>
          </div>
        </div>
        <button
          onClick={onDismiss}
          className={`grid h-8 w-8 place-items-center rounded-lg transition ${t.ghost}`}
          aria-label="Dismiss guide"
        >
          <Icon name="x" className="h-4 w-4" />
        </button>
      </div>

      <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { n: "1", title: "What it is", text: "Retailers (mainly Dollar General) mark discontinued or seasonal items to $0.01 in their POS as a flag for staff to pull them. If it's still on the shelf, it rings up for a penny." },
          { n: "2", title: "When to go", text: "DG penny markdowns hit early Tuesday morning. The list refreshes weekly. Show up at opening for the best shot before staff pulls items." },
          { n: "3", title: "How to verify", text: "Use the official store app's barcode scanner. If it shows $0.01 (or $0.00), it's a penny. Some registers update late — be patient." },
          { n: "4", title: "Etiquette", text: "Don't ask employees about penny items — that prompts them to pull the items. If a manager refuses the sale, walk away politely. Don't call corporate." },
        ].map((step) => (
          <div key={step.n}>
            <div className={`mb-2 inline-flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold ${t.accentBg} ${t.accent}`}>
              {step.n}
            </div>
            <p className={`text-sm font-bold ${t.strong}`}>{step.title}</p>
            <p className={`mt-1 text-xs leading-relaxed ${t.subtle}`}>{step.text}</p>
          </div>
        ))}
      </div>

      <div className={`mt-5 rounded-xl border p-3 text-xs ${t.divider} ${t.chromeMuted}`}>
        <p className={`font-semibold ${t.strong}`}>Where to look in-store</p>
        <p className={`mt-1 ${t.subtle}`}>
          Clearance endcaps, seasonal sections, top and bottom shelves, areas near the register, and items pushed behind other products. Items sometimes get hidden by other shoppers waiting to come back.
        </p>
      </div>
    </section>
  );
}

function PennyItemCard({ item, saved, onSave, onDetails, t }) {
  const reason = PENNY_REASONS[item.reason] || PENNY_REASONS.cycled;
  return (
    <article
      className={`group relative flex h-full flex-col overflow-hidden rounded-2xl border transition ${t.card} ${t.cardHover}`}
    >
      <div className="relative p-3 pb-0">
        <span className="absolute left-5 top-5 z-10 inline-flex items-center gap-1 rounded-md bg-rose-600 px-2 py-1 text-xs font-bold text-white">
          <Icon name="penny" className="h-3 w-3" />
          $0.01
        </span>
        <button
          onClick={(e) => { e.stopPropagation(); onSave(item.id); }}
          className={`absolute right-5 top-5 z-10 grid h-9 w-9 place-items-center rounded-full shadow-md backdrop-blur-sm transition active:scale-90 ${saved ? "bg-rose-600 text-white" : "bg-white/95 text-slate-700 hover:bg-white"}`}
          aria-label={saved ? "Unsave" : "Save"}
        >
          <Icon name="heart" className="h-4 w-4" filled={saved} />
        </button>
        <button onClick={() => onDetails(item)} className="block w-full text-left">
          <ProductImage src={item.image} alt={item.title} aspectClass="aspect-square" t={t} />
        </button>
      </div>

      <button onClick={() => onDetails(item)} className="flex flex-1 flex-col px-4 pt-3 pb-3 text-left">
        <p className={`mb-1 text-[11px] font-semibold uppercase tracking-wide ${t.muted}`}>
          {item.store} · {item.category}
        </p>

        <h3 className={`mb-2.5 line-clamp-2 min-h-[2.5rem] text-sm font-semibold leading-snug ${t.strong}`}>
          {item.title}
        </h3>

        <div className="mb-3">
          <span className={`inline-block rounded-md px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${reason.color}`}>
            {reason.label}
          </span>
        </div>

        <div className="mt-auto space-y-0.5">
          <div className="flex items-baseline gap-2">
            <span className={`text-xl font-bold tracking-tight ${t.strong}`}>$0.01</span>
            {Number.isFinite(item.originalPrice) && (
              <span className={`text-sm line-through ${t.muted}`}>{formatMoney(item.originalPrice)}</span>
            )}
          </div>
          {Number.isFinite(item.savings) && (
            <p className={`text-xs font-semibold ${t.savePrice}`}>Save {formatMoney(item.savings)}</p>
          )}
        </div>
      </button>

      <div className={`flex items-center gap-2 border-t px-4 py-3 ${t.divider}`}>
        <button
          onClick={() => onDetails(item)}
          className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition active:scale-95 ${t.primary}`}
        >
          View details
          <Icon name="arrowRight" className="h-3.5 w-3.5" />
        </button>
      </div>
    </article>
  );
}

function PennyModal({ item, onClose, saved, onSave, t }) {
  useEffect(() => {
    if (!item) return undefined;
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [item, onClose]);

  if (!item) return null;
  const reason = PENNY_REASONS[item.reason] || PENNY_REASONS.cycled;

  return (
    <div
      className={`fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-6 ${t.overlay}`}
      onClick={onClose}
    >
      <div
        className={`relative flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-t-3xl border sm:rounded-2xl ${t.card}`}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          onClick={onClose}
          className={`absolute right-4 top-4 z-20 grid h-9 w-9 place-items-center rounded-full shadow-md transition active:scale-95 ${t.surface} ${t.ghost}`}
          aria-label="Close"
        >
          <Icon name="x" className="h-4 w-4" />
        </button>

        <div className="overflow-y-auto">
          <div className="grid grid-cols-1 sm:grid-cols-5">
            <div className="sm:col-span-2">
              <div className="p-4 sm:p-6 sm:pr-3">
                <ProductImage src={item.image} alt={item.title} aspectClass="aspect-square" t={t} />
              </div>
            </div>

            <div className="sm:col-span-3 sm:py-6 sm:pr-6 sm:pl-3">
              <div className="px-4 pb-4 sm:px-0 sm:pb-0">
                <p className={`mb-2 text-xs font-semibold uppercase tracking-wide ${t.muted}`}>
                  {item.store} · {item.category}
                </p>

                <h2 className={`text-xl font-bold leading-tight sm:text-2xl ${t.strong}`}>{item.title}</h2>

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <span className={`inline-flex items-center rounded-md px-2 py-1 text-xs font-bold uppercase tracking-wide ${reason.color}`}>
                    {reason.label}
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-md bg-rose-600 px-2 py-1 text-xs font-bold text-white">
                    <Icon name="penny" className="h-3 w-3" />
                    Penny price
                  </span>
                </div>

                <p className={`mt-4 text-sm leading-relaxed ${t.subtle}`}>
                  <span className={`font-bold ${t.strong}`}>Why it's a penny: </span>
                  {item.why}
                </p>

                <div className={`mt-5 rounded-xl border p-4 ${t.divider} ${t.chromeMuted}`}>
                  <div className="flex items-baseline gap-3">
                    <span className={`text-3xl font-bold tracking-tight ${t.strong}`}>$0.01</span>
                    {Number.isFinite(item.originalPrice) && (
                      <span className={`text-base line-through ${t.muted}`}>{formatMoney(item.originalPrice)}</span>
                    )}
                  </div>
                  {Number.isFinite(item.savings) && (
                    <p className={`mt-1 text-sm font-semibold ${t.savePrice}`}>
                      Save {formatMoney(item.savings)} if you find it
                    </p>
                  )}
                </div>

                <div className={`mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2`}>
                  <div className={`rounded-xl border p-3 ${t.divider}`}>
                    <p className={`text-[10px] font-bold uppercase tracking-wider ${t.muted}`}>UPC</p>
                    <p className={`mt-1 font-mono text-sm font-semibold ${t.strong}`}>{item.upc}</p>
                  </div>
                  <div className={`rounded-xl border p-3 ${t.divider}`}>
                    <p className={`text-[10px] font-bold uppercase tracking-wider ${t.muted}`}>Source</p>
                    <p className={`mt-1 text-sm font-semibold ${t.strong}`}>
                      {item.posted}{item.live ? " · Live" : ""}
                    </p>
                  </div>
                </div>

                <div className={`mt-4 rounded-xl border p-3 text-xs ${t.divider} ${t.accentBg}`}>
                  <p className={`font-bold ${t.strong}`}>💡 In-store tip</p>
                  <p className={`mt-1 ${t.subtle}`}>
                    Open your {item.store} app, scan this UPC ({item.upc}), and verify the price shows $0.01 before heading to the register. Don't ask employees about it.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className={`flex gap-2 border-t p-4 ${t.divider} ${t.surface}`}>
          <button
            onClick={() => onSave(item.id)}
            className={`inline-flex items-center justify-center gap-1.5 rounded-xl px-4 py-3 text-sm font-bold transition active:scale-95 ${saved ? "border border-rose-600 bg-rose-50 text-rose-600" : t.secondary}`}
          >
            <Icon name="heart" className="h-4 w-4" filled={saved} />
            <span className="hidden sm:inline">{saved ? "Saved" : "Save"}</span>
          </button>
          {item.link ? (
            <a
              href={item.link}
              target="_blank"
              rel="noopener noreferrer"
              className={`inline-flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-bold transition active:scale-95 ${t.primary}`}
            >
              Read full update
              <Icon name="external" className="h-4 w-4" />
            </a>
          ) : (
            <button
              onClick={() => navigator.clipboard?.writeText(item.upc).catch(() => {})}
              className={`inline-flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-bold transition active:scale-95 ${t.primary}`}
            >
              Copy UPC
              <Icon name="check" className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function PennyTab({
  items, saved, onSave, onDetails,
  guideDismissed, onDismissGuide,
  storeFilter, setStoreFilter,
  reasonFilter, setReasonFilter,
  mode, onRefresh, loading, lastUpdated,
  t,
}) {
  const filtered = items.filter((it) => {
    if (storeFilter !== "All" && it.store !== storeFilter) return false;
    if (reasonFilter !== "All" && it.reason !== reasonFilter) return false;
    return true;
  });

  const totalValue = filtered.reduce((sum, it) => sum + (Number.isFinite(it.savings) ? it.savings : 0), 0);

  return (
    <div className="space-y-6">
      <div>
        <h1 className={`text-3xl font-bold tracking-tight ${t.strong}`}>Penny items</h1>
        <p className={`mt-1 text-sm ${t.muted}`}>
          Items mistakenly left on shelves that ring up for $0.01. Hunt fast — they go quick.
        </p>
      </div>

      <PennyGuideCard t={t} dismissed={guideDismissed} onDismiss={onDismissGuide} />

      {/* Stat row */}
      <div className="grid grid-cols-3 gap-3">
        <div className={`rounded-xl border p-3 ${t.card}`}>
          <p className={`text-[10px] font-bold uppercase tracking-wider ${t.muted}`}>Listed</p>
          <p className={`mt-1 text-2xl font-bold ${t.strong}`}>{filtered.length}</p>
        </div>
        <div className={`rounded-xl border p-3 ${t.card}`}>
          <p className={`text-[10px] font-bold uppercase tracking-wider ${t.muted}`}>Total savings</p>
          <p className={`mt-1 text-2xl font-bold ${t.savePrice}`}>{formatMoney(totalValue)}</p>
        </div>
        <div className={`rounded-xl border p-3 ${t.card}`}>
          <p className={`text-[10px] font-bold uppercase tracking-wider ${t.muted}`}>Source</p>
          <p className={`mt-1 text-sm font-bold ${t.strong}`}>
            {mode === "live" ? "Live feed" : mode === "offline" ? "Offline" : "Loading"}
          </p>
          {lastUpdated && <p className={`text-[10px] ${t.muted}`}>{lastUpdated}</p>}
        </div>
      </div>

      {/* Filters */}
      <div className={`space-y-4 rounded-2xl border p-4 sm:p-5 ${t.card}`}>
        <div>
          <div className="mb-2 flex items-center justify-between">
            <label className={`text-[11px] font-bold uppercase tracking-wider ${t.muted}`}>Store</label>
            <button
              onClick={onRefresh}
              disabled={loading}
              className={`inline-flex items-center gap-1 text-xs font-bold transition disabled:opacity-50 ${t.accent}`}
            >
              <Icon name="refresh" className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
              Refresh list
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Chip label="All stores" active={storeFilter === "All"} onClick={() => setStoreFilter("All")} t={t} />
            {PENNY_STORES.map((s) => (
              <Chip key={s} label={s} active={storeFilter === s} onClick={() => setStoreFilter(s)} t={t} />
            ))}
          </div>
        </div>

        <div>
          <label className={`mb-2 block text-[11px] font-bold uppercase tracking-wider ${t.muted}`}>Reason</label>
          <div className="flex flex-wrap gap-1.5">
            <Chip label="All reasons" active={reasonFilter === "All"} onClick={() => setReasonFilter("All")} t={t} />
            {Object.entries(PENNY_REASONS).map(([key, val]) => (
              <Chip key={key} label={val.label} active={reasonFilter === key} onClick={() => setReasonFilter(key)} t={t} />
            ))}
          </div>
        </div>
      </div>

      {/* Items */}
      {filtered.length === 0 ? (
        items.length === 0 ? (
          <div className={`flex flex-col items-center rounded-2xl border border-dashed py-16 px-6 text-center ${t.divider}`}>
            <Icon name={loading ? "refresh" : "wifiOff"} className={`mb-3 h-12 w-12 ${loading ? "animate-spin " + t.accent : t.muted}`} />
            <p className={`text-base font-bold ${t.strong}`}>
              {loading ? "Loading penny list…" : "Couldn't reach penny list sources"}
            </p>
            <p className={`mt-1 max-w-md text-sm ${t.muted}`}>
              {loading
                ? "Pulling the latest weekly penny list updates from community sources."
                : "Penny list sites (The Freebie Guy, Penny Pinchin' Mom) aren't reachable from this environment. In a deployed app they'll connect normally — try refreshing or check your network."}
            </p>
            {!loading && (
              <button
                onClick={onRefresh}
                className={`mt-5 inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-bold transition active:scale-95 ${t.primary}`}
              >
                <Icon name="refresh" className="h-4 w-4" />
                Try again
              </button>
            )}
          </div>
        ) : (
          <div className={`flex flex-col items-center rounded-2xl border border-dashed py-16 px-6 text-center ${t.divider}`}>
            <Icon name="penny" className={`mb-3 h-12 w-12 ${t.muted}`} />
            <p className={`text-base font-bold ${t.strong}`}>No penny items match</p>
            <p className={`mt-1 text-sm ${t.muted}`}>Try a different store or reason filter.</p>
          </div>
        )
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {filtered.map((item) => (
            <PennyItemCard
              key={item.id}
              item={item}
              saved={saved.includes(item.id)}
              onSave={onSave}
              onDetails={onDetails}
              t={t}
            />
          ))}
        </div>
      )}

      <div className={`rounded-xl border p-4 text-xs ${t.divider} ${t.chromeMuted}`}>
        <p className={`font-bold ${t.strong}`}>⚠️ A note on accuracy</p>
        <p className={`mt-1 ${t.subtle}`}>
          Penny lists are crowd-sourced from communities like The Freebie Guy, Krazy Coupon Lady, and Penny Pinchin' Mom — not from retailers directly. Items vary by store, and what's a penny at one location may not be at another. Always scan with the official store app before checkout to confirm.
        </p>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Main app
// ─────────────────────────────────────────────────────────────────────────────

const DEFAULT_SETTINGS = {
  theme: "light",
  refreshInterval: 60_000,
  defaultSort: "newest",
  defaultCategory: "All",
  defaultRetailers: [...RETAILERS],
  notifyToast: true,
  notifyBadge: true,
  notifySound: false,
};

export default function DealRadarApp() {
  const [settings, setSettings] = useState(() => ({ ...DEFAULT_SETTINGS, ...loadFromStore("dealradar_settings", {}) }));
  const [deals, setDeals] = useState([]);
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState("loading");
  const [updated, setUpdated] = useState("");

  const [tab, setTab] = useState("browse");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState(settings.defaultCategory);
  const [retailers, setRetailers] = useState(settings.defaultRetailers);
  const [sort, setSort] = useState(settings.defaultSort);
  const [minDiscount, setMinDiscount] = useState(0);

  const [saved, setSaved] = useState(() => loadFromStore("dealradar_saved", []));
  const [tracked, setTracked] = useState(() => loadFromStore("dealradar_tracked", []));
  const [selected, setSelected] = useState(null);
  const [toast, setToast] = useState("");

  // Penny-shopping state
  const [pennyItems, setPennyItems] = useState([]);
  const [pennyMode, setPennyMode] = useState("loading");
  const [pennyLoading, setPennyLoading] = useState(false);
  const [pennyUpdated, setPennyUpdated] = useState("");
  const [pennySelected, setPennySelected] = useState(null);
  const [pennyStoreFilter, setPennyStoreFilter] = useState("All");
  const [pennyReasonFilter, setPennyReasonFilter] = useState("All");
  const [pennyGuideDismissed, setPennyGuideDismissed] = useState(() => loadFromStore("dealradar_penny_guide_dismissed", false));

  const t = themes[settings.theme] || themes.light;

  async function refreshPenny(showToast = true) {
    setPennyLoading(true);
    try {
      const live = await fetchPennyItems();
      setPennyItems(live);
      setPennyMode("live");
      if (showToast) setToast(`Loaded ${live.length} penny update${live.length === 1 ? "" : "s"}`);
    } catch {
      setPennyItems([]);
      setPennyMode("offline");
      if (showToast) setToast("Couldn't reach penny list sources");
    } finally {
      setPennyUpdated(new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }));
      setPennyLoading(false);
    }
  }

  async function refresh(showToast = true) {
    setLoading(true);
    try {
      const live = await fetchLiveDeals();
      if (live.length < 1) throw new Error("no deals");
      setDeals(live);
      setMode("live");
      if (showToast) setToast(`Refreshed · ${live.length} deals`);
    } catch {
      setDeals([]);
      setMode("offline");
      if (showToast) setToast("Couldn't reach deal feed");
    } finally {
      setUpdated(new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }));
      setLoading(false);
    }
  }

  useEffect(() => { runSelfTests(); refresh(false); refreshPenny(false); }, []);

  useEffect(() => {
    if (!settings.refreshInterval) return undefined;
    const id = window.setInterval(() => refresh(false), settings.refreshInterval);
    return () => window.clearInterval(id);
  }, [settings.refreshInterval]);

  useEffect(() => { saveToStore("dealradar_saved", saved); }, [saved]);
  useEffect(() => { saveToStore("dealradar_tracked", tracked); }, [tracked]);
  useEffect(() => { saveToStore("dealradar_settings", settings); }, [settings]);
  useEffect(() => { saveToStore("dealradar_penny_guide_dismissed", pennyGuideDismissed); }, [pennyGuideDismissed]);

  useEffect(() => {
    if (!toast) return undefined;
    const id = window.setTimeout(() => setToast(""), 2400);
    return () => window.clearTimeout(id);
  }, [toast]);

  const filtered = useMemo(() => {
    const q = query.toLowerCase().trim();
    const list = deals.filter((d) => {
      if (q && !`${d.title} ${d.retailer} ${d.category} ${d.description}`.toLowerCase().includes(q)) return false;
      if (category !== "All" && d.category !== category) return false;
      if (!retailers.includes(d.retailer)) return false;
      if ((d.discount || 0) < minDiscount) return false;
      return true;
    });
    return list.sort((a, b) => {
      if (sort === "price-low") return (a.price || 999_999) - (b.price || 999_999);
      if (sort === "price-high") return (b.price || 0) - (a.price || 0);
      if (sort === "newest") return String(b.published).localeCompare(String(a.published));
      return (b.discount || 0) - (a.discount || 0);
    });
  }, [deals, query, category, retailers, minDiscount, sort]);

  const toggleRetailer = (r) => {
    setRetailers((cur) => {
      if (cur.includes(r)) return cur.length === 1 ? cur : cur.filter((x) => x !== r);
      return [...cur, r];
    });
  };

  const toggleSaved = (id) => {
    setSaved((cur) => {
      const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
      if (settings.notifyToast) setToast(next.includes(id) ? "Saved" : "Removed");
      return next;
    });
  };

  const toggleTracked = (id) => {
    setTracked((cur) => {
      const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
      if (settings.notifyToast) setToast(next.includes(id) ? "Tracking price" : "Stopped tracking");
      return next;
    });
  };

  const resetFilters = () => {
    setQuery(""); setCategory("All"); setRetailers(RETAILERS);
    setMinDiscount(0); setSort("discount");
  };

  const applySettings = () => {
    setCategory(settings.defaultCategory);
    setRetailers(settings.defaultRetailers);
    setSort(settings.defaultSort);
    setToast("Settings applied");
    setTab("browse");
  };

  const clearCollection = (which) => {
    if (which === "saved") { setSaved([]); setToast("Cleared saved"); }
    else { setTracked([]); setToast("Cleared tracking"); }
  };

  const toggleTheme = () => setSettings({ ...settings, theme: settings.theme === "dark" ? "light" : "dark" });

  const collectionCount = saved.length + tracked.length;

  return (
    <div className={`min-h-screen font-sans antialiased ${t.page}`}>
      {/* Top bar */}
      <header className={`sticky top-0 z-30 border-b ${t.chrome}`}>
        <div className="mx-auto flex max-w-7xl items-center gap-3 px-4 py-3 sm:px-6 sm:py-4">
          <div className="flex items-center gap-2.5">
            <div className="grid h-9 w-9 place-items-center rounded-xl bg-orange-500 text-white">
              <Icon name="radar" className="h-5 w-5" />
            </div>
            <div className="leading-tight">
              <h1 className={`text-base font-bold tracking-tight sm:text-lg ${t.strong}`}>DealRadar</h1>
              <p className={`hidden text-[11px] font-medium sm:block ${t.muted}`}>
                <span className="text-emerald-500">●</span>
                {" "}{mode === "loading" ? "Loading deals" : updated ? `Updated ${updated}` : "Ready"}
              </p>
            </div>
          </div>

          <div className="ml-auto flex items-center gap-1">
            <button
              onClick={toggleTheme}
              className={`grid h-10 w-10 place-items-center rounded-xl transition active:scale-95 ${t.ghost}`}
              aria-label="Toggle theme"
              title="Toggle theme"
            >
              <Icon name={settings.theme === "dark" ? "sun" : "moon"} className="h-4 w-4" />
            </button>
            <button
              onClick={() => refresh(true)}
              disabled={loading}
              className={`grid h-10 w-10 place-items-center rounded-xl transition active:scale-95 disabled:opacity-50 ${t.ghost}`}
              aria-label="Refresh"
              title="Refresh"
            >
              <Icon name="refresh" className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            </button>
          </div>
        </div>

        <nav className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="flex gap-1 overflow-x-auto">
            {[
              { id: "browse", label: "Browse", icon: "flame" },
              { id: "penny", label: "Penny", icon: "penny" },
              { id: "saved", label: "Collection", icon: "heart", count: collectionCount },
              { id: "settings", label: "Settings", icon: "settings" },
            ].map((item) => {
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setTab(item.id)}
                  className={`flex shrink-0 items-center gap-2 border-b-2 px-3 py-3 text-sm font-semibold transition ${active ? t.tabActive : t.tabIdle}`}
                >
                  <Icon name={item.icon} className="h-4 w-4" />
                  {item.label}
                  {item.count > 0 && settings.notifyBadge && (
                    <span className={`grid h-5 min-w-[20px] place-items-center rounded-full px-1.5 text-[10px] font-bold ${active ? "bg-orange-500 text-white" : t.chromeMuted}`}>
                      {item.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </nav>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
        {tab === "browse" && (
          <div className="space-y-6">
            <FiltersBar
              query={query} setQuery={setQuery}
              category={category} setCategory={setCategory}
              retailers={retailers} toggleRetailer={toggleRetailer}
              minDiscount={minDiscount} setMinDiscount={setMinDiscount}
              sort={sort} setSort={setSort}
              onReset={resetFilters}
              resultCount={filtered.length}
              t={t}
            />

            {/* Prominent scan/refresh row */}
            <div className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 sm:px-5 ${t.card}`}>
              <div className="flex items-center gap-3">
                <div className={`grid h-10 w-10 place-items-center rounded-xl ${t.accentBg}`}>
                  <Icon name="radar" className={`h-5 w-5 ${t.accent}`} />
                </div>
                <div>
                  <p className={`text-sm font-bold ${t.strong}`}>
                    {loading ? "Scanning for deals…" : `${deals.length} deals loaded`}
                  </p>
                  <p className={`text-xs ${t.muted}`}>
                    {updated ? `Last scan: ${updated}` : "Tap scan to fetch the latest"}
                  </p>
                </div>
              </div>
              <button
                onClick={() => refresh(true)}
                disabled={loading}
                className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold transition active:scale-95 disabled:opacity-60 ${t.primary}`}
              >
                <Icon name="refresh" className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
                {loading ? "Scanning…" : "Scan for deals"}
              </button>
            </div>

            {filtered.length === 0 ? (
              deals.length === 0 ? (
                // No deals at all — feed couldn't connect or is still loading
                <div className={`flex flex-col items-center rounded-2xl border border-dashed py-20 px-6 text-center ${t.divider}`}>
                  <Icon name={loading ? "refresh" : "wifiOff"} className={`mb-3 h-12 w-12 ${loading ? "animate-spin " + t.accent : t.muted}`} />
                  <p className={`text-base font-bold ${t.strong}`}>
                    {loading ? "Loading deals…" : "Couldn't reach the deal feed"}
                  </p>
                  <p className={`mt-1 max-w-md text-sm ${t.muted}`}>
                    {loading
                      ? "Pulling the latest deals from Slickdeals."
                      : "The live RSS feed isn't reachable from this environment. In a deployed app it'll connect normally — try refreshing or check your network."}
                  </p>
                  {!loading && (
                    <button
                      onClick={() => refresh(true)}
                      className={`mt-5 inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-bold transition active:scale-95 ${t.primary}`}
                    >
                      <Icon name="refresh" className="h-4 w-4" />
                      Try again
                    </button>
                  )}
                </div>
              ) : (
                <div className={`flex flex-col items-center rounded-2xl border border-dashed py-20 px-6 text-center ${t.divider}`}>
                  <Icon name="search" className={`mb-3 h-12 w-12 ${t.muted}`} />
                  <p className={`text-base font-bold ${t.strong}`}>No deals match your filters</p>
                  <p className={`mt-1 text-sm ${t.muted}`}>Try lowering the minimum discount or clearing filters.</p>
                  <button
                    onClick={resetFilters}
                    className={`mt-5 inline-flex items-center gap-1 rounded-xl px-4 py-2 text-sm font-bold transition active:scale-95 ${t.primary}`}
                  >
                    Reset filters
                  </button>
                </div>
              )
            ) : (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {filtered.map((deal) => (
                  <DealCard
                    key={deal.id} deal={deal}
                    saved={saved.includes(deal.id)} tracked={tracked.includes(deal.id)}
                    onSave={toggleSaved} onTrack={toggleTracked} onDetails={setSelected}
                    t={t}
                  />
                ))}
              </div>
            )}
          </div>
        )}

        {tab === "penny" && (
          <PennyTab
            items={pennyItems}
            saved={saved}
            onSave={toggleSaved}
            onDetails={setPennySelected}
            guideDismissed={pennyGuideDismissed}
            onDismissGuide={() => setPennyGuideDismissed(true)}
            storeFilter={pennyStoreFilter}
            setStoreFilter={setPennyStoreFilter}
            reasonFilter={pennyReasonFilter}
            setReasonFilter={setPennyReasonFilter}
            mode={pennyMode}
            onRefresh={() => refreshPenny(true)}
            loading={pennyLoading}
            lastUpdated={pennyUpdated}
            t={t}
          />
        )}

        {tab === "saved" && (
          <CollectionTab
            deals={deals} saved={saved} tracked={tracked}
            onSave={toggleSaved} onTrack={toggleTracked} onDetails={setSelected}
            onClear={clearCollection} t={t}
          />
        )}

        {tab === "settings" && (
          <SettingsTab settings={settings} setSettings={setSettings} onApply={applySettings} t={t} />
        )}
      </main>

      {toast && (
        <div className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex justify-center px-4">
          <div className={`flex items-center gap-2 rounded-full border px-4 py-2.5 text-sm font-semibold shadow-2xl ${t.card}`}>
            <Icon name="check" className={`h-4 w-4 ${t.accent}`} />
            {toast}
          </div>
        </div>
      )}

      <DealModal
        deal={selected}
        onClose={() => setSelected(null)}
        saved={selected ? saved.includes(selected.id) : false}
        tracked={selected ? tracked.includes(selected.id) : false}
        onSave={toggleSaved}
        onTrack={toggleTracked}
        t={t}
      />

      <PennyModal
        item={pennySelected}
        onClose={() => setPennySelected(null)}
        saved={pennySelected ? saved.includes(pennySelected.id) : false}
        onSave={toggleSaved}
        t={t}
      />

      <footer className={`mx-auto max-w-7xl px-4 pb-8 pt-6 text-center text-xs sm:px-6 ${t.muted}`}>
        DealRadar · Aggregated from public deal feeds · Not affiliated with any retailer
      </footer>
    </div>
  );
}
