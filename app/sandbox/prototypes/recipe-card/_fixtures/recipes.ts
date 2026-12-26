import type { RecipeCardNextBlock } from "../_components/recipe-card-format";

/** Synthetic recipes for the recipe card lab. No real user content. */

export const TARTE_SOLEIL: RecipeCardNextBlock = {
  type: "recipe-card",
  version: 1,
  title: "Pesto & Parmesan Tarte Soleil",
  servings: "12–16 appetizer pieces",
  complexity: "medium",
  duration: "~1 hr 45 min incl. cooling",
  prepTime: "45 min (incl. chill)",
  cookTime: "20–25 min",
  mainCarbs: "Homemade puff pastry",
  cuisine: "French-inspired",
  equipment: [
    "Rolling pin",
    "Sheet pan + parchment",
    "Microplane",
    "Offset spatula",
    "Small glass or cup (3 in)",
    "Pastry brush",
    "Sharp knife or bench scraper",
    "Cooling rack",
  ],
  ingredients: [
    {
      quantity: "~600",
      unit: "g",
      name: "Homemade puff pastry",
      note: "two rounds, 10–11 in, rolled 3–4 mm",
    },
    { quantity: "⅓–½", unit: "cup", name: "Basil pesto", note: "thin layer only" },
    { quantity: "30–40", unit: "g", name: "Parmesan", note: "finely grated, microplaned" },
    { quantity: "to taste", name: "Black pepper", note: "freshly cracked" },
    { quantity: "1", name: "Egg", note: "beaten with 1 tbsp water or milk" },
    { quantity: "1–2", unit: "tbsp", name: "Sesame seeds" },
    { quantity: "a pinch", name: "Smoked flaky salt", note: "after baking, go light" },
  ],
  stepSummaries: [
    "Roll & cut rounds",
    "Pesto & Parmesan",
    "Seal the top",
    "Cut 16 strips",
    "Twist & chill",
    "Egg wash & sesame",
    "Bake",
    "Finish with salt",
    "Cool uncovered",
  ],
  steps: [
    "Roll the puff pastry to 3–4 mm and cut two 10–11 in rounds. Put one round on a parchment-lined sheet pan.",
    "Spread pesto thinly over the base round and leave a ½ in bare border. Microplane the Parmesan evenly over the pesto, then crack black pepper on top.",
    "Brush the bare border lightly with water. Lay the second round on top and press the edges to seal.",
    "Center a 3 in glass on top as a guide without pressing through. Cut 16 even strips from the glass out to the edge.",
    "Twist each strip twice, all in the same direction. Remove the glass. Chill the tart for 15 minutes.",
    "Preheat the oven to 400°F. Brush the tart all over with egg wash and sprinkle with sesame seeds.",
    "Bake for 20–25 minutes, until deep golden and crisp, including the center.",
    "Finish right away with a light pinch of smoked flaky salt.",
    "Cool uncovered on a rack for 30 minutes. Covering it while warm will steam the layers soft.",
  ],
  notes:
    "Salt: pesto and Parmesan are both salty, so put the smoked salt mostly on the outer tips. Best served the same day, warm or at room temperature. Storage: keep leftovers loosely covered at room temperature for up to 1 day, or refrigerate for 3 days. Re-crisp at 375°F for 5–7 minutes, not in the microwave. Make-ahead: you can assemble it and hold it unbaked in the fridge for up to 4 hours, then egg wash just before baking.",
};

/** Sparse: no times, tools, tips or step summaries. Exercises every fallback. */
export const WHITE_BEAN_TOAST: RecipeCardNextBlock = {
  type: "recipe-card",
  version: 1,
  title: "Lemony white bean toast",
  servings: "2",
  complexity: "easy",
  ingredients: [
    { quantity: "1", unit: "can", name: "Cannellini beans", note: "drained" },
    { quantity: "2", unit: "slices", name: "Sourdough" },
    { quantity: "1", name: "Lemon", note: "zest and juice" },
    { quantity: "2", unit: "tbsp", name: "Olive oil" },
    { quantity: "to taste", name: "Chili flakes" },
  ],
  steps: [
    "Toast the sourdough until deeply golden.",
    "Warm the beans in olive oil and lightly crush half of them with a fork.",
    "Season with lemon zest, juice, salt and chili flakes.",
    "Pile onto the toast and finish with more oil.",
  ],
};

/** Long: many ingredients and long prep notes. Ingredients carry model-style `group` tags. */
export const PAELLA: RecipeCardNextBlock = {
  type: "recipe-card",
  version: 1,
  title: "Chicken & chorizo paella for a crowd",
  servings: "8",
  complexity: "hard",
  duration: "1 hr 30 min",
  prepTime: "30 min",
  cookTime: "1 hr",
  mainProtein: "Chicken thighs & chorizo",
  mainCarbs: "Bomba rice",
  cuisine: "Spanish",
  equipment: ["Paella pan (15 in)", "Wide burner or grill", "Foil"],
  ingredients: [
    { quantity: "8", name: "Chicken thighs", group: "Protein", note: "bone-in, skin on, halved" },
    {
      quantity: "200",
      unit: "g",
      name: "Cured chorizo",
      group: "Protein",
      note: "sliced into thin coins",
    },
    { quantity: "3", unit: "tbsp", name: "Olive oil", group: "Pantry" },
    { quantity: "1", name: "Onion", group: "Produce", note: "finely diced" },
    { quantity: "1", name: "Red pepper", group: "Produce", note: "cut into strips" },
    { quantity: "4", unit: "cloves", name: "Garlic", group: "Produce", note: "grated" },
    { quantity: "1", unit: "cup", name: "Crushed tomatoes", group: "Pantry" },
    { quantity: "2", unit: "tsp", name: "Smoked paprika", group: "Spices & seasoning" },
    {
      quantity: "a large pinch",
      name: "Saffron",
      group: "Spices & seasoning",
      note: "steeped in 2 tbsp warm water",
    },
    { quantity: "450", unit: "g", name: "Bomba rice", group: "Pantry", note: "do not rinse" },
    { quantity: "1.5", unit: "L", name: "Chicken stock", group: "Pantry", note: "hot" },
    {
      quantity: "150",
      unit: "g",
      name: "Green beans",
      group: "Produce",
      note: "trimmed, cut in thirds",
    },
    { quantity: "1", unit: "cup", name: "Peas", group: "Produce", note: "frozen is fine" },
    { quantity: "16", name: "Mussels", group: "Protein", note: "scrubbed, beards removed" },
    { quantity: "2", name: "Lemons", group: "Produce", note: "cut into wedges" },
    { quantity: "a handful", name: "Flat-leaf parsley", group: "Produce", note: "roughly chopped" },
  ],
  stepSummaries: [
    "Brown the chicken",
    "Render the chorizo",
    "Build the sofrito",
    "Toast the rice",
    "Add stock, don’t stir",
    "Vegetables & mussels",
    "Make the socarrat",
    "Rest & serve",
  ],
  steps: [
    "Season the chicken and brown it skin-side down in the oil over medium-high heat, about 8 minutes. Set aside.",
    "Add the chorizo and cook until it releases its red oil, 2–3 minutes.",
    "Cook the onion and pepper until soft, then the garlic, tomatoes and paprika until thick and jammy.",
    "Add the rice and stir for a minute to coat every grain.",
    "Pour in the hot stock and saffron, nestle the chicken back in, and simmer without stirring for 15 minutes.",
    "Scatter the green beans and peas over the top and press in the mussels, hinge down. Cook 8–10 minutes more.",
    "Turn up the heat for the last 1–2 minutes until the bottom crackles and smells toasty.",
    "Cover loosely with foil and rest 5 minutes. Serve with lemon wedges and parsley.",
  ],
  notes:
    "Socarrat: listen for crackling rather than smelling burning, and rotate the pan over the flame so it crisps evenly. Make-ahead: the sofrito keeps for 2 days in the fridge.",
};

/** Mid-stream: a few ingredients and steps have arrived. Render with `partial`. */
export const TARTE_STREAMING: RecipeCardNextBlock = {
  ...TARTE_SOLEIL,
  equipment: undefined,
  notes: undefined,
  ingredients: TARTE_SOLEIL.ingredients.slice(0, 3),
  steps: TARTE_SOLEIL.steps.slice(0, 2),
  stepSummaries: TARTE_SOLEIL.stepSummaries?.slice(0, 2),
};

export const RECIPE_LAB_FIXTURES = [
  { id: "tarte", label: "Tarte soleil", block: TARTE_SOLEIL, partial: false },
  { id: "sparse", label: "Sparse", block: WHITE_BEAN_TOAST, partial: false },
  { id: "long", label: "Long", block: PAELLA, partial: false },
  { id: "streaming", label: "Streaming", block: TARTE_STREAMING, partial: true },
] as const;

export type RecipeLabFixtureId = (typeof RECIPE_LAB_FIXTURES)[number]["id"];
