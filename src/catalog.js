// Product catalog and pricing rules for the Bảo Châu Coffee phone line.
// Prices are in Vietnamese dong (VND). Everything is sold in 500 g bags.

export const PRODUCTS = {
  robusta_clc: {
    name_en: "High-grade Robusta",
    name_vi: "Robusta chất lượng cao",
    price: 450000,
    taste_en: "deep, bold aroma, sweet finish",
    taste_vi: "đậm sâu, thơm nồng, ngọt hậu",
    best_for_en: "classic Vietnamese phin coffee, black or with condensed milk",
    best_for_vi: "pha phin kiểu truyền thống, uống đen hoặc sữa",
  },
  robusta_honey: {
    name_en: "Honey-process Robusta",
    name_vi: "Robusta Honey",
    price: 690000,
    taste_en: "rich and sweet, light clean acidity, long sweet finish",
    taste_vi: "ngọt đậm đà, chua thanh nhẹ, hậu ngọt kéo dài",
    best_for_en: "people who want Robusta strength without harshness",
    best_for_vi: "người thích Robusta đậm mà không gắt",
  },
  honey_blend: {
    name_en: "Honey Blend (Arabica and Robusta)",
    name_vi: "Honey Blend Arabica",
    price: 550000,
    taste_en: "deep yet gentle aroma, a hint of fruit, strong but never harsh",
    taste_vi: "đậm sâu, thơm dịu, thoảng hoa quả, đậm mà không gắt",
    best_for_en: "espresso machines and milk coffee",
    best_for_vi: "pha máy và cà phê sữa",
  },
  arabica_cau_dat: {
    name_en: "Cau Dat Arabica",
    name_vi: "Arabica Cầu Đất",
    price: 690000,
    taste_en: "bright and aromatic with a honey-like sweet finish",
    taste_vi: "thơm, chua thanh, hậu ngọt mật ong",
    best_for_en: "black coffee, pour-over and machine",
    best_for_vi: "uống đen, pha pour-over hoặc pha máy",
  },
};

export const GRINDS = {
  phin: { en: "ground for phin filter", vi: "xay pha phin" },
  machine: { en: "ground for espresso machine", vi: "xay pha máy" },
  whole: { en: "whole bean", vi: "nguyên hạt" },
};

// Store promotion: for every 2 paid bags of the same product, the third bag is free.
export function quote(items) {
  const lines = [];
  let total = 0;
  let paidBags = 0;
  let freeBags = 0;
  for (const it of items || []) {
    const p = PRODUCTS[it.product];
    if (!p) return { error: `Unknown product "${it.product}". Valid: ${Object.keys(PRODUCTS).join(", ")}` };
    const bags = Math.max(1, Math.floor(Number(it.bags) || 1));
    const grind = GRINDS[it.grind] ? it.grind : "phin";
    const free = Math.floor(bags / 2);
    const subtotal = bags * p.price;
    lines.push({ product: it.product, name_en: p.name_en, name_vi: p.name_vi, bags, free_bags: free, grind, unit_price: p.price, subtotal });
    total += subtotal;
    paidBags += bags;
    freeBags += free;
  }
  if (!lines.length) return { error: "No items." };
  return {
    lines,
    paid_bags: paidBags,
    free_bags: freeBags,
    shipping: 0,
    total_vnd: total,
    payment: "cash on delivery, customer may open and check the package before paying",
  };
}

export function menuText() {
  return Object.entries(PRODUCTS)
    .map(([id, p]) => `- ${id}: ${p.name_en} / ${p.name_vi}. ${p.price.toLocaleString("en-US")} VND per 500 g bag. Taste: ${p.taste_en} (${p.taste_vi}). Best for: ${p.best_for_en}.`)
    .join("\n");
}
