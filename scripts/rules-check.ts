// Checks for the traffic-light engine. Run with `npm run test:rules`. Pure, no
// network.
//
// Each food goes the whole way a real one does: a USDA or Open Food Facts
// record through the server's mapping (functions/src/usda.ts), then group
// detection and the default rules table. Expected results are the client's
// own: the worked examples and lines in "Traffic light logic" (the PDF), and
// the guide's page numbers where the prototype cites them.
import { foodFromFDC, foodFromOFF } from "../functions/src/usda";
import { classify } from "../src/lib/rules";
import { DEFAULT_RULE_SET, normaliseRuleSet } from "../src/lib/defaultRules";
import { customFoodTags } from "../src/lib/foodTags";
import type { FoodGroup } from "../src/lib/foodGroups";
import { EMPTY_NUTRIENTS, type EntryColor, type FoodFacts } from "../src/lib/types";

const failures: string[] = [];
let checks = 0;

function check(label: string, actual: unknown, expected: unknown) {
  checks += 1;
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a !== e) failures.push(`  ${label}: got ${a}, expected ${e}`);
}

/** A USDA search hit, as the API returns it. */
function usda(description: string, foodCategory: string, kcal: number | null, sugars: number | null = null,
  extra: Record<string, unknown> = {}): FoodFacts {
  const foodNutrients = [];
  if (kcal != null) foodNutrients.push({ nutrientId: 1008, value: kcal });
  if (sugars != null) foodNutrients.push({ nutrientId: 2000, value: sugars });
  return foodFromFDC({ description, foodCategory, dataType: "SR Legacy", foodNutrients, ...extra }) as FoodFacts;
}

/** [group, color, calories in the guide's serving] */
function verdict(f: FoodFacts): [FoodGroup | null, EntryColor | null, number | null] {
  const r = classify(f, DEFAULT_RULE_SET);
  return [r.group, r.color, r.kcalServ == null ? null : Math.round(r.kcalServ)];
}

// --- The PDF's worked example (slide 5) -------------------------------------
check("cheddar: cheese, 1 oz, 113 cal, red", verdict(usda("Cheese, cheddar", "Dairy and Egg Products", 403, 0.5)), ["cheese", "red", 113]);
check("carrots: vegetables, 1/2 cup, 27 cal, green", verdict(usda("Carrots, raw", "Vegetables and Vegetable Products", 41, 4.7)), ["veg", "green", 27]);

// --- One food per row of the table (slide 4) --------------------------------
check("vegetables: yellow band", verdict(usda("Peas, green, frozen, unprepared", "Vegetables and Vegetable Products", 77)), ["starchy", "yellow", 62]);
check("vegetables: red above 45", verdict(usda("Avocados, raw, California", "Vegetables and Vegetable Products", 167)), ["veg", "red", 109]);
check("starchy vegetables", verdict(usda("Potatoes, baked, flesh and skin", "Vegetables and Vegetable Products", 93)), ["starchy", "yellow", 74]);
check("fruit", verdict(usda("Apples, raw, with skin", "Fruits and Fruit Juices", 52, 10.4)), ["fruit", "yellow", 47]);
check("fruit juice is always red", verdict(usda("Orange juice, raw", "Fruits and Fruit Juices", 45, 8.4))[1], "red");
check("dried fruit is always red", verdict(usda("Raisins, seedless", "Fruits and Fruit Juices", 299, 59))[1], "red");
check("grains", verdict(usda("Bread, whole-wheat, commercially prepared", "Baked Products", 252)), ["grain", "yellow", 71]);
check("cold cereal within both lines", verdict(usda("Cereals ready-to-eat, GENERAL MILLS, CHEERIOS", "Breakfast Cereals", 376, 4.4)), ["cereal", "yellow", 113]);
check("cold cereal: red above 25% sugar", verdict(usda("Cereals ready-to-eat, KELLOGG, KELLOGG'S FROSTED FLAKES", "Breakfast Cereals", 369, 35)), ["cereal", "red", 111]);
check("milk", verdict(usda("Milk, nonfat, fluid, with added vitamin A and vitamin D", "Dairy and Egg Products", 34, 5)), ["dairy", "yellow", 83]);
check("whole milk is red", verdict(usda("Milk, whole, 3.25% milkfat, with added vitamin D", "Dairy and Egg Products", 61, 5))[1], "red");
check("meat", verdict(usda("Chicken, broilers or fryers, breast, meat only, cooked, roasted", "Poultry Products", 165)), ["meat", "yellow", 140]);
check("meat: red above 158", verdict(usda("Beef, ground, 80% lean meat / 20% fat, pan-browned", "Beef Products", 272)), ["meat", "red", 231]);
check("eggs, at 1 egg", verdict(usda("Egg, whole, cooked, hard-boiled", "Dairy and Egg Products", 155)), ["protein", "yellow", 78]);
check("beans", verdict(usda("Beans, black, mature seeds, cooked, boiled, without salt", "Legumes and Legume Products", 132)), ["protein", "yellow", 119]);
check("nuts", verdict(usda("Nuts, almonds", "Nut and Seed Products", 579)), ["nuts", "red", 162]);
check("fats and oils are always red", verdict(usda("Oil, olive, salad or cooking", "Fats and Oils", 884))[1], "red");
check("sweets are always red", verdict(usda("Cookies, chocolate chip, commercially prepared", "Baked Products", 488))[1], "red");
check("broth soup", verdict(usda("Soup, chicken noodle, canned, prepared with equal volume water", "Soups, Sauces, and Gravies", 25)), ["soupBroth", "yellow", 61]);
check("chili", verdict(usda("Chili con carne with beans, canned entree", "Meals, Entrees, and Side Dishes", 105)), ["soupChili", "red", 257]);
check("lentil soup", verdict(usda("Soup, lentil, canned, ready-to-serve", "Soups, Sauces, and Gravies", 56)), ["soupChili", "yellow", 137]);
check("condiment", verdict(usda("Catsup", "Soups, Sauces, and Gravies", 101)), ["condiment", "yellow", 15]);
check("combination food: no verdict", verdict(usda("Pizza, pepperoni topping, regular crust, frozen, cooked", "Fast Foods", 270)), ["combo", null, null]);
check("water has no color", verdict(usda("Beverages, water, tap, drinking", "Beverages", 0, 0)), ["free", "none", null]);
check("plain coffee has no color", verdict(usda("Beverages, coffee, brewed, prepared with tap water", "Beverages", 1, 0))[1], "none");
check("salt has no color", verdict(usda("Salt, table", "Spices and Herbs", 0))[1], "none");

// --- The special rules (slide 6) --------------------------------------------
check("soda is red", verdict(usda("Beverages, carbonated, cola, contains caffeine", "Beverages", 37, 9))[1], "red");
check("diet soda is red at zero calories", verdict(usda("Beverages, carbonated, cola, without caffeine, sugar free", "Beverages", 0, 0))[1], "red");
check("an artificial sweetener in the ingredients makes a drink red",
  verdict(usda("SPARKLING FLAVORED WATER", "Beverages", 0, 0, { dataType: "Branded", ingredients: "CARBONATED WATER, NATURAL FLAVOR, SUCRALOSE" }))[1], "red");

// --- Program feedback, December 2026: live USDA records that came out wrong --
// Branded sodas filed under USDA's "Soda" category were read as foods: "pepper"
// made Diet Dr Pepper a green vegetable, "lime" made a Diet Coke a yellow fruit.
const branded = { dataType: "Branded", ingredients: "CARBONATED WATER, CARAMEL COLOR, ASPARTAME" };
check("Diet Dr Pepper (USDA category Soda) is red", verdict(usda("Diet Dr Pepper", "Soda", 0, 0, branded))[1], "red");
check("Dr Pepper (USDA category Soda) is red", verdict(usda("Dr Pepper", "Soda", 41, 11, { dataType: "Branded" }))[1], "red");
check("Diet Coke With Lime Flavor (Soda) is red", verdict(usda("Diet Coke With Lime Flavor, Lime", "Soda", 0, 0, branded))[1], "red");
check("Diet Coke as a ready-to-drink beverage is red",
  verdict(usda("Diet Coke Bottle, 12 fl oz", "Non Alcoholic Beverages - Ready to Drink", 0, 0, branded))[1], "red");
// Packaged fruit filed under "Pre-Packaged Fruit & Vegetables" was read as a vegetable, and green.
// --- Food audit, December 2026 (npm run audit:foods): every generic USDA food run through ------
// A word in the name read as another group.
const gc = (f: FoodFacts) => verdict(f).slice(0, 2);
check("Swiss chard is a vegetable, not Swiss cheese", gc(usda("Chard, swiss, raw", "Vegetables and Vegetable Products", 19, 1.1)), ["veg", "green"]);
check("Swiss cheese is still cheese", gc(usda("Cheese, swiss", "Dairy and Egg Products", 393, 0)), ["cheese", "red"]);
check("oyster mushrooms are a vegetable, not oysters", gc(usda("Mushrooms, oyster, raw", "Vegetables and Vegetable Products", 33, 1.1)), ["veg", "green"]);
check("oysters are still seafood", gc(usda("Mollusks, oyster, eastern, wild, raw", "Finfish and Shellfish Products", 51)), ["meat", "yellow"]);
check("scallop squash is a vegetable", gc(usda("Squash, summer, scallop, raw", "Vegetables and Vegetable Products", 18, 1)), ["veg", "green"]);
check("beet greens are leafy greens, not beets", gc(usda("Beet greens, raw", "Vegetables and Vegetable Products", 22, 0.5)), ["veg", "green"]);
check("danish cabbage is not a danish", gc(usda("Cabbage, common (danish, domestic, and pointed types), freshly harvest, raw", "Vegetables and Vegetable Products", 24, 3)), ["veg", "green"]);
check("pumpkin pie is still pie", gc(usda("Pie, pumpkin", "Cakes and pies", 204, 13)), ["sweets", "red"]);
check("edible-podded peas are pea pods", gc(usda("Peas, edible-podded, raw", "Vegetables and Vegetable Products", 42, 4)), ["veg", "green"]);
check("stir fry vegetables are not fries", gc(usda("Asian stir fry vegetables, cooked, no added fat", "Other vegetables and combinations", 30, 2)), ["veg", "green"]);
check("Flor de Mayo beans are not mayo", verdict(usda("Beans, Dry, Flor de Mayo (0% moisture)", "Legumes and Legume Products", 340))[0], "protein");
check("ham with natural juices is ham, not juice", verdict(usda("Pork, cured, ham with natural juices, slice, boneless, separable lean only, unheated", "Pork Products", 124))[0], "meat");
check("honey ham is ham", verdict(usda("Ham, honey, smoked, cooked", "Sausages and Luncheon Meats", 122))[0], "meat");
check("canned chicken with broth is chicken, not 1 cup of broth", gc(usda("Chicken, canned, meat only, with broth", "Poultry Products", 165)), ["meat", "yellow"]);
check("chicken wings with hot sauce are chicken, not 1 Tbsp of sauce", verdict(usda("Chicken \"wings\" with hot sauce, from other sources", "Chicken, whole pieces", 267))[0], "meat");
check("pancake syrup is a sweet, not a grain", gc(usda("Syrups, table blends, pancake", "Sweets", 234, 33)), ["sweets", "red"]);
check("carrot juice is vegetable juice", verdict(usda("Carrot juice, canned", "Vegetables and Vegetable Products", 40, 3.9))[0], "veg");
check("bean sprouts are a vegetable", verdict(usda("Bean sprouts, raw", "Other vegetables and combinations", 30, 4))[0], "veg");
check("Irish soda bread is bread, not soda", verdict(usda("Bread, Irish soda", "Biscuits, muffins, quick breads", 290, 15))[0], "grain");
check("red wine vinegar is not wine", verdict(usda("Vinegar, red wine", "Spices and Herbs", 19, 0))[1], "none");
check("baked beans with pork are beans", verdict(usda("Beans, baked, canned, with pork", "Legumes and Legume Products", 106))[0], "protein");
check("an omelet with cheese is a combination food", verdict(usda("Egg omelet or scrambled egg, with cheese, made with oil", "Eggs and omelets", 199))[0], "combo");
// Survey (FNDDS) drinks are filed under "Coffee", "Tea", "Tap water", which never say "beverages".
check("tap water (FNDDS) has no color", verdict(usda("Water, tap", "Tap water", 0, 0))[1], "none");
check("brewed coffee (FNDDS) has no color", verdict(usda("Coffee, brewed", "Coffee", 1, 0))[1], "none");
check("espresso (FNDDS) has no color", verdict(usda("Coffee, espresso", "Coffee", 9, 0))[1], "none");
check("hot black tea (FNDDS) has no color", verdict(usda("Tea, hot, leaf, black", "Tea", 1, 0))[1], "none");
check("green tea is not a green vegetable", verdict(usda("Tea, hot, leaf, green", "Tea", 1, 0))[1], "none");
check("coffee with a low calorie sweetener is red", verdict(usda("Coffee, pre-sweetened with low calorie sweetener", "Coffee", 2, 0))[1], "red");
check("a plain latte is judged as milk", gc(usda("Coffee, Latte, nonfat", "Coffee", 35, 5)), ["dairy", "yellow"]);
check("a cocktail is red, whatever its name (Cape Cod is not cod)", gc(usda("Cape Cod", "Liquor and cocktails", 90, 6)), ["sweets", "red"]);
// No word decides these, so USDA's own (FNDDS) category does.
check("baklava, by its category", gc(usda("Baklava", "Cakes and pies", 428, 25)), ["sweets", "red"]);
check("sweetbreads, by their category", verdict(usda("Sweetbreads", "Liver and organ meats", 200))[0], "meat");
check("cornbread, by its category", verdict(usda("Cornbread, made from home recipe", "Biscuits, muffins, quick breads", 330))[0], "grain");
check("a fast-food cheeseburger is a combination food", verdict(usda("Cheeseburger, from fast food, 1 small patty", "Burgers", 266))[0], "combo");
check("nutmeg is a spice", verdict(usda("Spices, nutmeg, ground", "Spices and Herbs", 525, 3))[1], "none");
// Infant formula is outside the guide; stray words must not place it.
check("infant formula gets no group", verdict(usda("Infant formula, store brand, advantage or tender, powder, made with tap water", "Formula, prepared from powder", 66)), [null, null, null]);

check("packaged watermelon is fruit, not a green vegetable",
  verdict(usda("Watermelon", "Pre-Packaged Fruit & Vegetables", 30, 6, { dataType: "Branded" })), ["fruit", "yellow", 27]);
check("packaged strawberries are fruit",
  verdict(usda("Strawberries", "Pre-Packaged Fruit & Vegetables", 32, 4.9, { dataType: "Branded" }))[0], "fruit");
check("packaged fruit salad is fruit", verdict(usda("Fruit Salad", "Pre-Packaged Fruit & Vegetables", 50, 10, { dataType: "Branded" }))[0], "fruit");
check("a packaged vegetable in the same category stays a vegetable",
  verdict(usda("Broccoli Florets", "Pre-Packaged Fruit & Vegetables", 34, 1.7, { dataType: "Branded" })), ["veg", "green", 22]);
check("a packaged salad mix in the same category stays a vegetable",
  verdict(usda("Spring Mix", "Pre-Packaged Fruit & Vegetables", 20, 1, { dataType: "Branded" }))[0], "veg");
check("an orange bell pepper is still a vegetable",
  verdict(usda("Peppers, bell, orange, raw", "Vegetables and Vegetable Products", 26, 4)), ["veg", "green", 17]);
check("a fruit drink filed under juices and nectars is juice, red",
  verdict(usda("Apple", "Fruit & Vegetable Juice, Nectars & Fruit Drinks", 46, 10, { dataType: "Branded" })), ["juice", "red", 110]);

// --- The guide's serving, not the package's ---------------------------------
check("a yogurt cup is judged as the cup (label serving 150 g)",
  verdict(usda("GREEK YOGURT, PLAIN, NONFAT", "Dairy and Egg Products", 59, 3.2, { dataType: "Branded", servingSize: 150, servingSizeUnit: "g" })), ["dairy", "yellow", 89]);
check("cottage cheese at 1/2 cup", verdict(usda("COTTAGE CHEESE, LOWFAT", "Dairy and Egg Products", 81))[2], 92);
// The prototype's serving overrides read words in order, and USDA's reference
// rows invert the name, so "Cheese, cottage" is judged at the 1 oz cheese
// serving. Pinned so a change to that is deliberate.
check("USDA's inverted \"Cheese, cottage\" gets the 1 oz serving", verdict(usda("Cheese, cottage, lowfat, 2% milkfat", "Dairy and Egg Products", 81))[2], 23);
check("Foundation foods report energy as 2047",
  verdict(foodFromFDC({ description: "Carrots, baby, raw", foodCategory: "Vegetables and Vegetable Products", dataType: "Foundation", foodNutrients: [{ nutrientId: 2047, value: 35 }] }) as FoodFacts),
  ["veg", "green", 23]);
check("calories are compared as whole numbers (120.4 is 120, yellow)",
  verdict(usda("Bread, white, commercially prepared", "Baked Products", 430))[1], "yellow");

// --- No verdict where the guide gives none ----------------------------------
check("no calorie data: no verdict", verdict(usda("Cheese, cheddar", "Dairy and Egg Products", null))[1], null);
check("undetected group: no verdict", verdict(usda("Xyzzy", "", 100)), [null, null, null]);

// --- Other routes in -------------------------------------------------------
const off = foodFromOFF({
  product_name: "Greek Yogurt Plain", categories_tags: ["en:dairies", "en:fermented-milk-products", "en:yogurts"],
  nutriments: { "energy-kcal_100g": 59, "sugars_100g": 3.2 }, serving_quantity: 170, serving_size: "170 g",
}) as FoodFacts;
check("barcode (Open Food Facts) yogurt", verdict(off), ["dairy", "yellow", 100]);
// Shaped as customFood() in src/lib/foodApi.ts builds it (that module needs a
// browser Firebase config, so it cannot load here): per-serving figures only.
const custom = (name: string, kcal: number, isBeverage = false): FoodFacts => ({
  name, brand: "Custom entry", cats: customFoodTags(name, isBeverage), isBeverage,
  per100: { ...EMPTY_NUTRIENTS }, serv: { ...EMPTY_NUTRIENTS, kcal, sugars: 0 },
  servingLabel: "1 serving", source: "Custom entry", code: "", usdaCategory: "", sweetened: false, servQtyG: null,
});
check("hand-entered: per-serving calories stand in", verdict(custom("Grilled chicken", 200)), ["meat", "red", 200]);
check("hand-entered sweet is red", verdict(custom("Homemade cookie", 150))[1], "red");
check("hand-entered water has no color", verdict(custom("Water", 0, true))[1], "none");
// A typed-in soda is a soda even when "This is a drink" is not ticked.
for (const name of ["Diet Coke", "Coke Zero", "Diet Pepsi", "Sprite Zero", "Diet Dr Pepper", "Zevia"]) {
  check(`hand-entered "${name}", not ticked as a drink, is red`, verdict(custom(name, 0))[1], "red");
}

// --- Stored rule sets ----------------------------------------------------
check("the retired rule list reads as the defaults",
  normaliseRuleSet({ rules: [], defaultColor: "yellow" }) === DEFAULT_RULE_SET, true);
check("a retuned line is kept",
  normaliseRuleSet({ version: 2, groups: { cheese: { ...DEFAULT_RULE_SET.groups.cheese, yellow: 120 } } }).groups.cheese.yellow, 120);
check("a group missing from a stored table is filled in",
  normaliseRuleSet({ version: 2, groups: {} }).groups.veg.green, 30);
check("a retuned line changes the verdict",
  classify(usda("Cheese, cheddar", "Dairy and Egg Products", 403),
    normaliseRuleSet({ version: 2, groups: { cheese: { ...DEFAULT_RULE_SET.groups.cheese, yellow: 120 } } })).color, "yellow");

if (failures.length) {
  console.log(`Rules: ${failures.length} check(s) FAILED`);
  failures.forEach((f) => console.log(f));
  process.exit(1);
}
console.log(`Rules: all ${checks} checks pass`);
