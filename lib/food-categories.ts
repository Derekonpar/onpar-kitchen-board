/** GoTab menu departments treated as kitchen food on the guest board. */
export const FOOD_MENU_CATEGORIES = new Set([
  "Half Pound Burgers",
  "Chicken.",
  "Fry Platters",
  "Pizza and Flatbreads",
  "Pretzels",
  "Wraps",
  "Tacos",
  "Taco Tuesday Tacos",
  "Event Food",
  "Dessert",
  "Tater Kegs",
  "Extra Sauces and Cheese Dips",
  "Legacy menu Items",
  "Food",
]);

export function isFoodMenuCategory(category: string): boolean {
  return FOOD_MENU_CATEGORIES.has(String(category || "").trim());
}
