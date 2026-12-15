import type { EvidenceSilo, HardwareCategory } from "../types.ts";

export interface SiloIntent {
  silo: EvidenceSilo;
  label: string;
  discoverQuery: string;
  purpose: string;
  preferredProviders: readonly string[];
  fallbackProviders: readonly string[];
  maxCallMicroUsd: number;
  required: boolean;
}

const CATEGORY_PATTERNS: Array<{ category: HardwareCategory; regex: RegExp }> = [
  {
    category: "audio",
    regex: /(wh-?1000xm\d|wf-?1000xm\d|\bxm[3456]\b|\bbose\b|quietcomfort|qc\s*ultra|airpods|sennheiser|momentum\s*\d|sony\s+ult|headphone|earbud|\banc\b|sonos|marshall)/i,
  },
  {
    category: "robot-vacuum",
    regex: /\b(roborock|qrevo|s8\s*max|dreame|roomba|irobot|ecovacs|deebot|eufy\s+x10|narwal|dyson\s+v\d+|shark\s+stratos|vacuum)\b/i,
  },
  {
    category: "3d-printer",
    regex: /\b(bambu|p1s|x1c|a1\s*mini|prusa|mk4|creality|k1c|ender|elegoo|anycubic|voron|3d\s*printer)\b/i,
  },
  {
    category: "kitchen-appliance",
    regex: /\b(breville|barista|espresso|gaggia|fellow\s+ode|kitchenaid|vitamix|ninja\s+creami|nespresso|keurig|air\s*fryer|coffee|grinder)\b/i,
  },
  {
    category: "power-tool",
    regex: /\b(dewalt|milwaukee|makita|ryobi|bosch|ridgid|dcd\d+|m18|m12|xph\d+|drill|driver|impact|saw|chainsaw|mower)\b/i,
  },
  {
    category: "computing",
    regex: /\b(thinkpad|macbook|steam\s*deck|rog\s*ally|legion\s*go|framework|dell\s+xps|oled\s+monitor|lg\s+c\d+|rtx|nas|synology|mx\s*master)\b/i,
  },
];

export function classifyHardwareCategory(sku: string): HardwareCategory {
  for (const rule of CATEGORY_PATTERNS) {
    if (rule.regex.test(sku)) return rule.category;
  }
  return "general";
}

export function categoryLabel(category: HardwareCategory): string {
  switch (category) {
    case "audio":
      return "Personal Audio & ANC";
    case "robot-vacuum":
      return "Home Robotics & Floorcare";
    case "3d-printer":
      return "Desktop 3D Fabrication";
    case "kitchen-appliance":
      return "Kitchen & Espresso Hardware";
    case "power-tool":
      return "Cordless Power Tools";
    case "computing":
      return "Computing & Handhelds";
    default:
      return "Consumer Hardware";
  }
}

/**
 * Category-driven Monid discovery plan:
 * Different hardware categories require genuinely different external evidence silos.
 * Each intent drives POST /v1/discover -> POST /v1/inspect -> route selection -> POST /v1/run.
 */
export function buildSiloIntents(sku: string, category: HardwareCategory): SiloIntent[] {
  const cleanSku = sku.trim();

  const base: SiloIntent[] = [
    {
      silo: "ebay_parts",
      label: "eBay Sold (For Parts)",
      discoverQuery: "ebay sold listings condition",
      purpose: `Actuarial broken-unit sold comps for ${cleanSku}`,
      preferredProviders: ["anyapi", "litescrape"],
      fallbackProviders: ["serpapi"],
      maxCallMicroUsd: 15_000,
      required: true,
    },
    {
      silo: "ebay_working",
      label: "eBay Sold (Working Used)",
      discoverQuery: "ebay sold listings",
      purpose: `Working used resale floor for ${cleanSku}`,
      preferredProviders: ["anyapi", "litescrape"],
      fallbackProviders: ["serpapi"],
      maxCallMicroUsd: 15_000,
      required: true,
    },
    {
      silo: "reddit",
      label: "Reddit Ownership Threads",
      discoverQuery: "reddit search posts",
      purpose: `12-to-24 month owner failure reports for ${cleanSku}`,
      preferredProviders: ["litescrape", "anyapi"],
      fallbackProviders: ["tikhub", "search1api"],
      maxCallMicroUsd: 3_000,
      required: true,
    },
  ];

  if (
    category === "audio" ||
    category === "robot-vacuum" ||
    category === "3d-printer" ||
    category === "computing"
  ) {
    base.push(
      {
        silo: "bilibili",
        label: "Bilibili Teardowns (CN)",
        discoverQuery: "bilibili search video",
        purpose: `Early Chinese teardown & repair videos for ${cleanSku}`,
        preferredProviders: ["tikhub"],
        fallbackProviders: ["search1api"],
        maxCallMicroUsd: 3_000,
        required: true,
      },
      {
        silo: "spare_1688",
        label: "1688 Spare Parts (CN)",
        discoverQuery: "1688 product search",
        purpose: `Factory/third-party spare part unit pricing for ${cleanSku}`,
        preferredProviders: ["mrscraper", "anyapi"],
        fallbackProviders: ["litescrape"],
        maxCallMicroUsd: 3_000,
        required: true,
      },
      {
        silo: "app_store",
        label: "Companion App Reviews",
        discoverQuery: "app store reviews",
        purpose: `Firmware bricking & companion-app regressions for ${cleanSku}`,
        preferredProviders: ["litescrape", "dataforseo"],
        fallbackProviders: ["serpapi"],
        maxCallMicroUsd: 3_000,
        required: false,
      },
      {
        silo: "xiaohongshu",
        label: "Xiaohongshu Notes (CN)",
        discoverQuery: "xiaohongshu search notes",
        purpose: `Long-term Chinese consumer defect notes for ${cleanSku}`,
        preferredProviders: ["tikhub", "anyapi"],
        fallbackProviders: [],
        maxCallMicroUsd: 12_000,
        required: false,
      },
    );
  } else if (category === "power-tool" || category === "kitchen-appliance") {
    base.push(
      {
        silo: "spare_retail",
        label: "Home Depot / Retail Parts",
        discoverQuery: "home depot product search",
        purpose: `Retail replacement batteries, seals & parts for ${cleanSku}`,
        preferredProviders: ["litescrape"],
        fallbackProviders: ["serpapi"],
        maxCallMicroUsd: 3_000,
        required: true,
      },
      {
        silo: "youtube",
        label: "YouTube Long-Term Reviews",
        discoverQuery: "youtube search",
        purpose: `1-year follow-up & teardown discussions for ${cleanSku}`,
        preferredProviders: ["litescrape", "dataforseo"],
        fallbackProviders: ["serpapi"],
        maxCallMicroUsd: 4_000,
        required: true,
      },
      {
        silo: "spare_1688",
        label: "1688 Replacement Parts",
        discoverQuery: "1688 product search",
        purpose: `Aftermarket switch/pump/gasket wholesale price for ${cleanSku}`,
        preferredProviders: ["mrscraper"],
        fallbackProviders: ["litescrape"],
        maxCallMicroUsd: 3_000,
        required: false,
      },
    );
  } else {
    base.push(
      {
        silo: "bilibili",
        label: "Bilibili Teardowns (CN)",
        discoverQuery: "bilibili search video",
        purpose: `Chinese teardown & durability coverage for ${cleanSku}`,
        preferredProviders: ["tikhub"],
        fallbackProviders: ["search1api"],
        maxCallMicroUsd: 3_000,
        required: false,
      },
      {
        silo: "spare_1688",
        label: "1688 Spare Parts",
        discoverQuery: "1688 product search",
        purpose: `Aftermarket replacement parts for ${cleanSku}`,
        preferredProviders: ["mrscraper"],
        fallbackProviders: ["litescrape"],
        maxCallMicroUsd: 3_000,
        required: false,
      },
      {
        silo: "youtube",
        label: "YouTube Teardowns",
        discoverQuery: "youtube search",
        purpose: `Long-term failure & teardown videos for ${cleanSku}`,
        preferredProviders: ["litescrape"],
        fallbackProviders: ["serpapi"],
        maxCallMicroUsd: 3_000,
        required: false,
      },
    );
  }

  return base;
}

/** Suggest natural head-to-head rivals for "+ Pit Against Rival". */
export function suggestRivals(sku: string, category: HardwareCategory): string[] {
  const low = sku.toLowerCase();
  if (low.includes("wh-1000xm5") || low.includes("xm5")) {
    return ["Bose QuietComfort Ultra", "Sennheiser Momentum 4"];
  }
  if (low.includes("quietcomfort") || low.includes("bose")) {
    return ["Sony WH-1000XM5", "Sennheiser Momentum 4"];
  }
  if (low.includes("roborock") || low.includes("qrevo")) {
    return ["Dreame L20 Ultra", "Dyson V15 Detect"];
  }
  if (low.includes("dyson")) {
    return ["Roborock Qrevo S", "Shark Stratos"];
  }
  if (low.includes("bambu")) {
    return ["Prusa MK4S", "Creality K1C"];
  }
  if (low.includes("breville") || low.includes("barista")) {
    return ["Gaggia Classic Evo Pro", "DeLonghi La Specialista"];
  }
  if (category === "audio") return ["Bose QuietComfort Ultra", "Sony WH-1000XM5"];
  if (category === "robot-vacuum") return ["Roborock Qrevo S", "Dyson V15 Detect"];
  if (category === "3d-printer") return ["Bambu Lab A1", "Prusa MK4S"];
  if (category === "kitchen-appliance") return ["Breville Barista Express", "Gaggia Classic Pro"];
  if (category === "power-tool") return ["DeWalt DCD791", "Milwaukee M18 Fuel"];
  return ["Sony WH-1000XM5", "Roborock Qrevo S"];
}
