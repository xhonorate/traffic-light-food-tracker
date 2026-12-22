// Runs every USDA food through the app's own pipeline and writes what it
// decided, so a person can look for foods that landed in the wrong group.
//
//   npm run audit:foods      generic foods, about 13,600, in under a minute
//   npm run audit:branded    the same, then every branded product (about
//                            434,000) as well: a few minutes
//
// "Generic" is what name search offers before branded products: Foundation,
// SR Legacy and Survey (FNDDS). Each food goes the way a picked one does: the
// server's mapping (functions/src/usda.ts), the household portion the app
// fetches for a generic food, then group detection and the default rules
// table. Colors use the default table, not one an admin has edited; the group
// does not depend on the table.
//
// USDA's bulk files are downloaded once into node_modules/.cache/usda: about
// 18 MB for generic foods, 196 MB for branded. The branded file is 3 GB
// unzipped, so it is read straight out of the zip and never unpacked.
// Results go to reports/, which git ignores. For each of food-audit (generic)
// and food-audit-branded:
//
//   <name>.csv           every food, its group, color and reason
//   <name>-outliers.csv  foods whose group differs from most foods in the
//                        same USDA category: the first place to look
//   <name>-summary.txt   counts per color and group, and each USDA
//                        category's split across groups
//
// Needs network on the first run only. Not part of `npm test`: it pins
// nothing, it is for reading.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { foodFromFDC, portionFromDetail, withPortion } from "../functions/src/usda";
import { classify } from "../src/lib/rules";
import { DEFAULT_RULE_SET } from "../src/lib/defaultRules";
import { cell } from "../src/lib/csv";

const CACHE = "node_modules/.cache/usda";
const OUT = "reports";
const BASE = "https://fdc.nal.usda.gov/fdc-datasets";
const WITH_BRANDED = process.argv.includes("--branded");

/** The newest bulk file of each type on USDA's download page, December 2026.
 *  `json` is the file inside the zip, `key` the array in it. */
const GENERIC = [
  { zip: "FoodData_Central_foundation_food_json_2026-10-29.zip", json: "FoodData_Central_foundation_food_json_2026-10-29.json", key: "FoundationFoods" },
  { zip: "FoodData_Central_sr_legacy_food_json_2018-04.zip", json: "FoodData_Central_sr_legacy_food_json_2018-04.json", key: "SRLegacyFoods" },
  { zip: "FoodData_Central_survey_food_json_2024-10-31.zip", json: "surveyDownload.json", key: "SurveyFoods" },
];
const BRANDED_ZIP = "FoodData_Central_branded_food_json_2026-10-29.zip";

async function download(zip: string): Promise<string> {
  const path = join(CACHE, zip);
  if (existsSync(path)) return path;
  mkdirSync(CACHE, { recursive: true });
  console.log(`Downloading ${zip} ...`);
  const r = await fetch(`${BASE}/${zip}`);
  if (!r.ok) throw new Error(`USDA ${r.status} for ${zip}: check ${BASE.replace("/fdc-datasets", "/download-datasets")} for a newer file name`);
  writeFileSync(path, Buffer.from(await r.arrayBuffer()));
  return path;
}

// unzip where it exists; otherwise tar, which reads zips on Windows 10+ and macOS.
const HAS_UNZIP = spawnSync("unzip", ["-v"], { stdio: "ignore" }).status === 0;

async function extracted(d: (typeof GENERIC)[number]): Promise<string> {
  const json = join(CACHE, d.json);
  if (existsSync(json)) return json;
  await download(d.zip);
  if (HAS_UNZIP) execFileSync("unzip", ["-o", "-q", d.zip], { cwd: CACHE, stdio: "ignore" });
  else execFileSync("tar", ["-xf", d.zip], { cwd: CACHE, stdio: "ignore" });
  if (!existsSync(json)) throw new Error(`${d.zip} did not contain ${d.json}`);
  return json;
}

/** USDA writes one food per line, so a 3 GB file can be read a food at a time
 *  straight out of its zip. */
async function* zippedRecords(zip: string): AsyncGenerator<Record<string, any>> {
  const p = HAS_UNZIP
    ? spawn("unzip", ["-p", zip], { stdio: ["ignore", "pipe", "inherit"] })
    : spawn("tar", ["-xOf", zip], { stdio: ["ignore", "pipe", "inherit"] });
  for await (const line of createInterface({ input: p.stdout, crlfDelay: Infinity })) {
    const t = line.trim();
    if (!t.startsWith('{"foodClass"')) continue;   // the opening and closing lines of the array
    yield JSON.parse(t.replace(/\]\}$/, "").replace(/,$/, ""));
  }
}

/** A bulk-file record, reshaped as a search hit: what foodFromFDC reads. */
function asSearchHit(r: Record<string, any>): Record<string, any> {
  return {
    fdcId: r.fdcId,
    description: r.description,
    dataType: r.dataType,
    // Search hits carry the WWEIA category as foodCategory for FNDDS foods,
    // and the branded category for branded ones.
    foodCategory: r.foodCategory?.description ?? r.wweiaFoodCategory?.wweiaFoodCategoryDescription ?? r.brandedFoodCategory ?? "",
    foodNutrients: (r.foodNutrients ?? []).map((n: Record<string, any>) => ({ nutrientId: n.nutrient?.id, value: n.amount })),
    brandOwner: r.brandOwner, brandName: r.brandName, gtinUpc: r.gtinUpc, ingredients: r.ingredients,
    servingSize: r.servingSize, servingSizeUnit: r.servingSizeUnit, householdServingFullText: r.householdServingFullText,
  };
}

interface Row {
  dataType: string; fdcId: number; usdaCategory: string; name: string; brand: string;
  drink: boolean; tags: string; group: string; color: string;
  kcal100: number | null; servG: number | null; kcalServ: number | null; reason: string;
}

function toRow(r: Record<string, any>): Row {
  let food = foodFromFDC(asSearchHit(r));
  // The app fetches a household portion for a generic food when it is picked.
  const portion = portionFromDetail(r);
  if (portion && food.serv.kcal === null && food.per100.kcal !== null) food = withPortion(food, portion);
  const c = classify(food, DEFAULT_RULE_SET);
  return {
    dataType: String(r.dataType), fdcId: r.fdcId, usdaCategory: food.usdaCategory, name: food.name,
    brand: r.dataType === "Branded" ? food.brand : "",
    drink: food.isBeverage, tags: food.cats.join(" "),
    group: c.group ?? "(none)",
    color: c.color === null ? "(no verdict)" : c.color,
    kcal100: food.per100.kcal, servG: c.servG,
    kcalServ: c.kcalServ == null ? null : Math.round(c.kcalServ),
    reason: c.reasons.join(" | "),
  };
}

const HEAD = ["USDA data type", "fdcId", "USDA category", "Name", "Brand", "Drink", "Tags", "Group", "Color",
  "Cal per 100 g", "Guide serving (g)", "Cal per guide serving", "Reasons"];
const cells = (r: Row) => [r.dataType, r.fdcId, r.usdaCategory, r.name, r.brand, r.drink ? "yes" : "", r.tags,
  r.group, r.color, r.kcal100, r.servG, r.kcalServ, r.reason];
const collator = new Intl.Collator("en");
const byCategoryGroupName = (a: Row, b: Row) =>
  collator.compare(a.usdaCategory, b.usdaCategory) || collator.compare(a.group, b.group) || collator.compare(a.name, b.name);

/** Written a chunk at a time: the branded file runs to hundreds of MB. A
 *  leading BOM makes Excel open UTF-8 correctly on Windows. */
function writeCsv(path: string, head: string[], rows: (string | number | null)[][]) {
  const fd = openSync(path, "w");
  writeSync(fd, "﻿" + head.map(cell).join(",") + "\r\n");
  for (let i = 0; i < rows.length; i += 5000) {
    writeSync(fd, rows.slice(i, i + 5000).map((r) => r.map(cell).join(",") + "\r\n").join(""));
  }
  closeSync(fd);
}

/** Writes the three files for one set of foods and returns its headline numbers. */
function report(rows: Row[], name: string, what: string) {
  // Outliers: a group most of the food's USDA category does not share.
  const byCat = new Map<string, Map<string, Row[]>>();
  for (const r of rows) {
    const cat = byCat.get(r.usdaCategory) ?? new Map<string, Row[]>();
    const list = cat.get(r.group) ?? [];
    list.push(r);
    cat.set(r.group, list);
    byCat.set(r.usdaCategory, cat);
  }
  const outliers: (Row & { usual: string; usualShare: number })[] = [];
  const split: string[] = [];
  for (const [cat, groups] of [...byCat].sort((a, b) => collator.compare(a[0], b[0]))) {
    const sorted = [...groups].sort((a, b) => b[1].length - a[1].length);
    const total = sorted.reduce((n, [, rs]) => n + rs.length, 0);
    const [usual, usualRows] = sorted[0];
    const share = Math.round(usualRows.length / total * 100);
    split.push(`${cat || "(no category)"}  [${total}]\n    ` +
      sorted.map(([g, rs]) => `${g} ${rs.length}`).join(", "));
    // A category with no clear majority says nothing about which group is odd.
    if (share < 60) continue;
    for (const [, rs] of sorted.slice(1)) for (const r of rs) outliers.push({ ...r, usual, usualShare: share });
  }

  mkdirSync(OUT, { recursive: true });
  writeCsv(join(OUT, `${name}.csv`), HEAD, [...rows].sort(byCategoryGroupName).map(cells));
  writeCsv(join(OUT, `${name}-outliers.csv`), ["Usual group for the category", "Share with usual group (%)", ...HEAD],
    outliers.sort(byCategoryGroupName).map((r) => [r.usual, r.usualShare, ...cells(r)]));

  const count = (key: (r: Row) => string) => {
    const m = new Map<string, number>();
    for (const r of rows) m.set(key(r), (m.get(key(r)) ?? 0) + 1);
    return [...m].sort((a, b) => b[1] - a[1]).map(([k, n]) => `  ${k.padEnd(14)} ${String(n).padStart(7)}`).join("\n");
  };
  writeFileSync(join(OUT, `${name}-summary.txt`), [
    `${rows.length} ${what} through the app's pipeline, default rules table`,
    "",
    "By color", count((r) => r.color), "",
    "By group", count((r) => r.group), "",
    `Outliers: ${outliers.length} foods whose group differs from 60%+ of their USDA category (${name}-outliers.csv)`,
    "",
    "Each USDA category's split across groups", ...split,
  ].join("\n") + "\n");

  const noGroup = rows.filter((r) => r.group === "(none)").length;
  console.log(`\n${what}: ${rows.length} classified.`);
  console.log(`  No group detected: ${noGroup}`);
  console.log(`  Outliers to check: ${outliers.length}`);
  console.log(`  Wrote ${OUT}/${name}.csv, ${OUT}/${name}-outliers.csv, ${OUT}/${name}-summary.txt`);
}

// --- Generic foods -------------------------------------------------------------
const generic: Row[] = [];
for (const d of GENERIC) {
  const records = JSON.parse(readFileSync(await extracted(d), "utf8"))[d.key] as Record<string, any>[];
  for (const r of records) generic.push(toRow(r));
  console.log(`${d.key}: ${records.length} foods`);
}
report(generic, "food-audit", "generic USDA foods");

// --- Branded products ----------------------------------------------------------
if (WITH_BRANDED) {
  const zip = await download(BRANDED_ZIP);
  const branded: Row[] = [];
  const started = Date.now();
  for await (const r of zippedRecords(zip)) {
    branded.push(toRow(r));
    if (branded.length % 50000 === 0) console.log(`BrandedFoods: ${branded.length} so far (${Math.round((Date.now() - started) / 1000)} s)`);
  }
  console.log(`BrandedFoods: ${branded.length} foods`);
  report(branded, "food-audit-branded", "branded USDA products");
}
