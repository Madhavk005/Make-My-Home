import { readFileSync, writeFileSync } from "node:fs";
import { parse } from "csv-parse/sync";

const dir = "/Users/madhavkohli/Desktop";
const configs = [
  { file: "home-run-co-2026-11-24-8.csv", kind: "cables", price: "data", mrp: "data4", highlight: "data2" },
  { file: "home-run-co-2026-11-24-9.csv", kind: "general", price: "data", mrp: "data4", fallbackMrp: "data9", highlight: "data2" },
];

const existingQuery = `*[_type=="product" && sku match "MMH-*"].name`;
const existing = new Set(
  (
    await (
      await fetch(
        "https://tv554ewm.api.sanity.io/v2025-01-01/data/query/production?query=" +
          encodeURIComponent(existingQuery),
      )
    ).json()
  ).result,
);

const money = (s) => (s || "").replace(/[₹,\s]/g, "");
const csvEscape = (v) => {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s;
};

const PIC = "piece";

function route(name, kind) {
  if (kind === "cables") {
    const path = "Electrical > Wires & Cables > LAN, AV & Networking";
    if (/RJ45 Jack/i.test(name)) return { path, type: "RJ45 jack", sku: "ELE", unit: "pack" };
    if (/Speaker Cable/i.test(name)) return { path, type: "Speaker cable", sku: "ELE", unit: "roll" };
    if (/RG-?6|Coaxial/i.test(name)) return { path, type: "Coaxial cable", sku: "ELE", unit: "roll" };
    if (/CCTV/i.test(name)) return { path, type: "CCTV cable", sku: "ELE", unit: "roll" };
    if (/CAT ?6|LAN Cable/i.test(name)) return { path, type: "CAT6 LAN cable", sku: "ELE", unit: "roll" };
    return { path, type: "LAN / AV cable", sku: "ELE", unit: "roll" };
  }
  if (kind === "general") {
    if (/Ladder/i.test(name))
      return { path: "Tools & Hardware > Site Supplies > Ladders", type: "Aluminium step ladder", sku: "TLS", unit: PIC };
    if (/Tarpaulin|Tirpal/i.test(name))
      return { path: "Tools & Hardware > Site Supplies > Tarpaulins & Sheets", type: "Tarpaulin sheet", sku: "TLS", unit: PIC };
    if (/Floor Protection/i.test(name))
      return { path: "Tools & Hardware > Site Supplies > Tarpaulins & Sheets", type: "Floor protection sheet", sku: "TLS", unit: "roll" };
    if (/Shade Net/i.test(name))
      return { path: "Tools & Hardware > Site Supplies > Tarpaulins & Sheets", type: "Shade net", sku: "TLS", unit: "roll" };
    if (/Nails/i.test(name))
      return { path: "Tools & Hardware > Site Supplies > Nails & Fixings", type: "SS nails", sku: "TLS", unit: "kg" };
    if (/Wire Mesh/i.test(name))
      return { path: "Tools & Hardware > Site Supplies > Nails & Fixings", type: "Wire mesh", sku: "TLS", unit: "kg" };
    if (/WD ?40/i.test(name))
      return { path: "Tools & Hardware > Site Supplies > Lubricants & Sprays", type: "Multi-purpose spray", sku: "TLS", unit: PIC };
    if (/Floating Trowel|Plasterer'?s Float/i.test(name))
      return { path: "Tools & Hardware > Site Supplies > Masonry Tools", type: "Plastering float", sku: "TLS", unit: PIC };
    if (/Trowel/i.test(name))
      return { path: "Tools & Hardware > Site Supplies > Masonry Tools", type: "Masonry trowel", sku: "TLS", unit: PIC };
    if (/Khurpi|Scraper/i.test(name))
      return { path: "Tools & Hardware > Site Supplies > Masonry Tools", type: "Scraper / khurpi", sku: "TLS", unit: PIC };
    if (/Drum/i.test(name))
      return { path: "Tools & Hardware > Site Supplies > Pans, Drums & Buckets", type: "Storage drum", sku: "TLS", unit: PIC };
    if (/Tasla|Bandli|Ghamela/i.test(name))
      return { path: "Tools & Hardware > Site Supplies > Pans, Drums & Buckets", type: "Mortar pan", sku: "TLS", unit: PIC };
    if (/Gloves/i.test(name))
      return { path: "Tools & Hardware > Site Supplies > Safety & Gloves", type: "Rubber gloves", sku: "TLS", unit: "pair" };
    if (/Sealant Gun|Caulking Gun/i.test(name))
      return {
        path: "Construction > Other Construction Materials > Sealants & Applicators",
        type: "Sealant gun",
        sku: "CON",
        unit: PIC,
      };
    throw new Error("unrouted general product: " + name);
  }
  throw new Error("unknown kind " + kind);
}

function brandOf(name) {
  const checks = [
    ["Finolex", "Finolex"],
    ["Havells", "Havells"],
    ["D-Link", "D-Link"],
    ["Allfold", "Allfold"],
    ["Supreme", "Supreme"],
    ["King Cobra", "King Cobra"],
    ["WD 40", "WD-40"],
    ["WD-40", "WD-40"],
    ["Karni", "Karni"],
  ];
  for (const [needle, brand] of checks) if (name.startsWith(needle)) return brand;
  return "";
}

function specsOf(name, highlight, kind) {
  const specs = [];
  if (kind === "cables") {
    const length = name.match(/(\d+)\s*m\b/i);
    if (length) specs.push(`Length: ${length[1]} m`);
    if (/CAT ?6/i.test(name)) specs.push("Category: CAT6");
  }
  const pack = name.match(/(\d+(?:\.\d+)?)\s*(kg|L|ml|gm|g)\b/i);
  if (pack) specs.push(`Pack size: ${pack[1]} ${pack[2]}`);
  if (/Ladder/i.test(name)) {
    const cap = name.match(/(\d+)\s*kg/i);
    if (cap) specs.push(`Capacity: ${cap[1]} kg`);
  }
  if (/Floor Protection/i.test(name)) specs.push("Thickness: 2 mm");
  if (/Wire Mesh/i.test(name)) specs.push("Gauge: 20");
  if (/Drum/i.test(name)) specs.push("Capacity: 90-100 L");
  if (/Shade Net/i.test(name)) specs.push("Size: 2 x 50 m");
  if (/Tarpaulin/i.test(name)) specs.push("GSM: 110");
  if (highlight) specs.push(`Highlight: ${highlight}`);
  return specs;
}

const headers = ["sku", "name", "slug", "category", "brand", "shortDescription", "description", "unit", "priceStatus", "price", "originalPrice", "availability", "featured", "keywords", "imageUrls", "specifications", "isDemo"];
const out = [headers.join(",")];
const seen = new Set();
const usedSkus = new Map();
let skipped = 0;
const skippedNames = [];

for (const cfg of configs) {
  const rows = parse(readFileSync(`${dir}/${cfg.file}`, "utf8"), {
    columns: true,
    skip_empty_lines: true,
    trim: true,
    bom: true,
  });
  for (const r of rows) {
    const rawName = (r.name || "").trim();
    const name = rawName.replace(/\s*\|\s*/g, ", ").replace(/\s{2,}/g, " ").trim();
    if (existing.has(rawName) || existing.has(name) || seen.has(name)) {
      skipped += 1;
      skippedNames.push(name);
      continue;
    }
    seen.add(name);
    const price = Math.round(Number(money(r[cfg.price])));
    const mrpRaw = r[cfg.mrp] || (cfg.fallbackMrp ? r[cfg.fallbackMrp] : "");
    const mrp = mrpRaw && /₹/.test(mrpRaw) ? Math.round(Number(money(mrpRaw))) : null;
    const highlight = (cfg.highlight ? r[cfg.highlight] : "").trim();
    const { path, type, sku: prefix, unit } = route(name, cfg.kind);
    const specs = specsOf(name, highlight, cfg.kind);
    const base = name
      .replace(
        /^(Finolex|Havells|D-Link|Allfold|Supreme|King Cobra|WD 40|WD-40|Karni)\s+/i,
        "",
      )
      .replace(/[^A-Za-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .toUpperCase()
      .slice(0, 71);
    let sku = `MMH-${prefix}-${base}`;
    const count = (usedSkus.get(sku) || 0) + 1;
    usedSkus.set(sku, count);
    if (count > 1) sku = `${sku}-${count}`;
    const slug = name
      .toLowerCase()
      .replace(/,/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    const packSize = specs.find((s) => s.startsWith("Pack size"))?.split(": ")[1] || "";
    const short = `${type}${packSize ? `, ${packSize}` : ""}.${highlight ? ` ${highlight}.` : ""}`;
    const desc = `${name}.${highlight ? ` ${highlight}.` : ""} Confirm the current rate and stock with the shop before ordering.`;
    const brand = brandOf(rawName);
    const keywords = [brand.toLowerCase(), type.toLowerCase(), packSize].filter(Boolean).join("|");
    const images = [r.image, r.image2, r.image3, r.image4, r.image5].filter(Boolean).join("|");
    const row = [
      sku,
      name,
      slug,
      path,
      brand,
      short,
      desc,
      unit,
      "fixed",
      price,
      mrp && mrp > price ? mrp : "",
      "available",
      "false",
      keywords,
      images,
      specs.join("|"),
      "false",
    ];
    out.push(row.map(csvEscape).join(","));
  }
}

writeFileSync("batch5-products.csv", out.join("\n") + "\n");
console.log("to import:", out.length - 1, "skipped existing/duplicate:", skipped);
for (const n of skippedNames) console.log("  skipped:", n);
