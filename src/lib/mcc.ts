/** Plain names for common card-network merchant category codes (MCC). */
const NAMES: Record<string, string> = {
  "4111": "Commuter transport", "4121": "Taxis & rideshare", "4131": "Bus lines", "4511": "Airlines", "4722": "Travel agencies",
  "4789": "Transportation", "4814": "Phone service", "4899": "Cable & streaming", "4900": "Utilities", "5200": "Home supply stores",
  "5311": "Department stores", "5331": "Variety stores", "5399": "General merchandise", "5411": "Grocery stores & supermarkets",
  "5422": "Meat & seafood markets", "5441": "Candy stores", "5451": "Dairy stores", "5462": "Bakeries", "5499": "Food stores",
  "5541": "Gas stations", "5542": "Fuel dispensers", "5651": "Clothing stores", "5691": "Clothing stores", "5732": "Electronics stores",
  "5812": "Restaurants", "5813": "Bars", "5814": "Fast food", "5815": "Digital media", "5816": "Digital games", "5817": "Apps & software",
  "5818": "Digital goods", "5912": "Pharmacies", "5942": "Book stores", "5968": "Subscriptions", "5999": "Retail stores",
  "6011": "ATM cash", "6513": "Rent & real estate", "7011": "Hotels", "7832": "Movie theaters", "7997": "Gyms & clubs",
  "8011": "Doctors", "8021": "Dentists", "8062": "Hospitals", "8099": "Health services",
};

export const mccName = (code: string) => NAMES[code] ?? `merchant type ${code}`;
