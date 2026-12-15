/** Reference vocabularies for the synthetic Kestrel Outdoor dataset. All names are generic. */

export const FIRST_NAMES: Record<string, string[]> = {
  // canonical name -> nicknames that appear in messy sources
  Robert: ["Bob", "Rob", "Bobby"],
  William: ["Will", "Bill", "Liam"],
  Elizabeth: ["Liz", "Beth", "Lizzie"],
  Katherine: ["Kate", "Kathy", "Katie"],
  Margaret: ["Maggie", "Peggy", "Meg"],
  James: ["Jim", "Jamie"],
  Thomas: ["Tom", "Tommy"],
  Christopher: ["Chris"],
  Jennifer: ["Jen", "Jenny"],
  Alexander: ["Alex", "Xander"],
  Samuel: ["Sam"],
  Samantha: ["Sam", "Sammy"],
  Michael: ["Mike", "Mick"],
  Daniel: ["Dan", "Danny"],
  Matthew: ["Matt"],
  Rebecca: ["Becky", "Becca"],
  Victoria: ["Vicky", "Tori"],
  Jonathan: ["Jon", "Jonny"],
  Nicholas: ["Nick"],
  Benjamin: ["Ben"],
  Charlotte: ["Lottie", "Charlie"],
  Edward: ["Ed", "Eddie", "Ted"],
  Stephanie: ["Steph"],
  Joseph: ["Joe"],
  Anthony: ["Tony"],
  Patricia: ["Pat", "Trish"],
  Olivia: ["Liv"],
  Amelia: ["Millie"],
  Oliver: ["Ollie"],
  Harry: [],
  Isla: [],
  Ava: [],
  Mia: [],
  Noah: [],
  George: [],
  Freya: [],
  Arthur: [],
  Grace: [],
  Leo: [],
  Priya: [],
  Aisha: [],
  Mohammed: [],
  Fatima: [],
  Wei: [],
  Chloe: [],
  Lucy: [],
  Ruby: [],
  Hannah: [],
  Emily: [],
  Jack: [],
  Oscar: [],
  Ethan: [],
  Sofia: [],
  Zara: [],
  Arjun: [],
  Niamh: [],
  Siobhan: [],
  Callum: [],
  Rhys: [],
  Eilidh: [],
  Ewan: [],
  Imogen: [], Tobias: [], Bethan: [], Seren: [], Dylan: [], Kieran: [], Rosie: [], Phoebe: [], Felix: [], Hugo: [],
  Esme: [], Theo: [], Ines: [], Mateo: [], Yusuf: [], Amara: [], Kofi: [], Ananya: [], Rohan: [], Mei: [],
  Lars: [], Ingrid: [], Tomasz: [], Zofia: [], Darragh: [], Aoife: [], Fraser: [], Iona: [], Nadia: [], Omar: [],
};

export const CANONICAL_FIRST = Object.keys(FIRST_NAMES);

export const LAST_NAMES = [
  "Smith", "Jones", "Taylor", "Brown", "Williams", "Wilson", "Johnson", "Davies", "Robinson", "Wright",
  "Thompson", "Evans", "Walker", "White", "Roberts", "Green", "Hall", "Wood", "Jackson", "Clarke",
  "Patel", "Khan", "Lewis", "James", "Phillips", "Mason", "Mitchell", "Rose", "Davis", "Rodriguez",
  "Cox", "Alexander", "Morgan", "Moore", "Hughes", "Turner", "Harris", "Cooper", "Ward", "King",
  "Baker", "Hill", "Murphy", "Campbell", "Kelly", "Shah", "Singh", "Begum", "Ali", "Chen",
  "Nguyen", "O'Brien", "McDonald", "Fraser", "MacLeod", "Pritchard", "Llewellyn", "Fitzgerald", "Okafor", "Mensah",
  "Kowalski", "Novak", "Rossi", "Fernandes", "Silva", "Hussain", "Ahmed", "Grant", "Stewart", "Reid",
  "Ashworth", "Bellamy", "Blackwood", "Calloway", "Carmichael", "Dunmore", "Ellison", "Fairbairn", "Garside", "Hargreaves",
  "Holloway", "Ingram", "Jardine", "Kirkland", "Lockhart", "Marsden", "Nightingale", "Ogilvie", "Pemberton", "Quinlan",
  "Radcliffe", "Sutherland", "Thornton", "Underwood", "Varga", "Whitfield", "Yardley", "Abernethy", "Bains", "Chowdhury",
  "Dhillon", "Eze", "Fong", "Gill", "Haddad", "Iqbal", "Jovanovic", "Kaur", "Lindqvist", "Mahmood",
  "Nakamura", "Oduya", "Petrova", "Qureshi", "Rahman", "Sato", "Tiwari", "Usman", "Virdee", "Wojcik",
  "Achterberg", "Brennan", "Costa", "Duffy", "Esposito", "Farrell", "Gallagher", "Hendry", "Iversen", "Keane",
];

export interface CityRef {
  city: string;
  region: string;
  postcodeAreas: string[];
  weight: number;
}

export const CITIES: CityRef[] = [
  { city: "London", region: "London", postcodeAreas: ["N1", "E8", "SW4", "SE15", "NW3", "W12"], weight: 22 },
  { city: "Manchester", region: "North West", postcodeAreas: ["M1", "M4", "M14", "M20"], weight: 9 },
  { city: "Bristol", region: "South West", postcodeAreas: ["BS1", "BS6", "BS7", "BS8"], weight: 8 },
  { city: "Edinburgh", region: "Scotland", postcodeAreas: ["EH1", "EH3", "EH6", "EH10"], weight: 7 },
  { city: "Leeds", region: "Yorkshire", postcodeAreas: ["LS1", "LS6", "LS8"], weight: 7 },
  { city: "Birmingham", region: "West Midlands", postcodeAreas: ["B1", "B13", "B15", "B30"], weight: 8 },
  { city: "Glasgow", region: "Scotland", postcodeAreas: ["G1", "G3", "G12", "G41"], weight: 6 },
  { city: "Cardiff", region: "Wales", postcodeAreas: ["CF10", "CF11", "CF14"], weight: 5 },
  { city: "Sheffield", region: "Yorkshire", postcodeAreas: ["S1", "S7", "S10", "S11"], weight: 5 },
  { city: "Newcastle", region: "North East", postcodeAreas: ["NE1", "NE2", "NE6"], weight: 5 },
  { city: "Keswick", region: "North West", postcodeAreas: ["CA12"], weight: 3 },
  { city: "Inverness", region: "Scotland", postcodeAreas: ["IV1", "IV2", "IV3"], weight: 3 },
  { city: "Brighton", region: "South East", postcodeAreas: ["BN1", "BN2", "BN3"], weight: 5 },
  { city: "Bath", region: "South West", postcodeAreas: ["BA1", "BA2"], weight: 3 },
  { city: "Nottingham", region: "East Midlands", postcodeAreas: ["NG1", "NG7", "NG5"], weight: 4 },
];

export const STREET_NAMES = [
  "High Street", "Station Road", "Church Lane", "Victoria Road", "Mill Lane", "Park Avenue", "Queens Road",
  "Kings Road", "Green Lane", "Manor Road", "Oak Drive", "Meadow Way", "Riverside", "The Crescent",
  "Hillside Road", "Albert Street", "Granby Row", "Fell View", "Heather Close", "Beacon Hill",
];

export const STREET_ABBREVIATIONS: Record<string, string> = {
  Street: "St",
  Road: "Rd",
  Lane: "Ln",
  Avenue: "Ave",
  Drive: "Dr",
  Close: "Cl",
};

export const EMAIL_DOMAINS = ["gmail.com", "outlook.com", "yahoo.co.uk", "icloud.com", "hotmail.co.uk", "btinternet.com", "proton.me"];

export interface CategoryRef {
  id: string;
  label: string;
  avgPrice: number;
}

export const CATEGORIES: CategoryRef[] = [
  { id: "tents", label: "Tents and shelters", avgPrice: 240 },
  { id: "footwear", label: "Hiking footwear", avgPrice: 130 },
  { id: "jackets", label: "Waterproof jackets", avgPrice: 180 },
  { id: "packs", label: "Rucksacks", avgPrice: 95 },
  { id: "sleep", label: "Sleeping bags and mats", avgPrice: 110 },
  { id: "climbing", label: "Climbing gear", avgPrice: 150 },
  { id: "cycling", label: "Cycling", avgPrice: 210 },
  { id: "cooking", label: "Camp cooking", avgPrice: 45 },
  { id: "kids", label: "Kids outdoor", avgPrice: 55 },
  { id: "accessories", label: "Accessories", avgPrice: 25 },
];

export const STORES = [
  { id: "ST01", name: "Kestrel London Covent Garden", city: "London" },
  { id: "ST02", name: "Kestrel London Westfield", city: "London" },
  { id: "ST03", name: "Kestrel Manchester", city: "Manchester" },
  { id: "ST04", name: "Kestrel Bristol", city: "Bristol" },
  { id: "ST05", name: "Kestrel Edinburgh", city: "Edinburgh" },
  { id: "ST06", name: "Kestrel Leeds", city: "Leeds" },
  { id: "ST07", name: "Kestrel Birmingham", city: "Birmingham" },
  { id: "ST08", name: "Kestrel Glasgow", city: "Glasgow" },
  { id: "ST09", name: "Kestrel Cardiff", city: "Cardiff" },
  { id: "ST10", name: "Kestrel Keswick", city: "Keswick" },
  { id: "ST11", name: "Kestrel Inverness", city: "Inverness" },
  { id: "ST12", name: "Kestrel Brighton", city: "Brighton" },
];

export const CAMPAIGNS = [
  { id: "CMP-SPRING-26", name: "Spring trail launch", date: "2026-03-12" },
  { id: "CMP-EASTER-26", name: "Easter camping weekend", date: "2026-04-02" },
  { id: "CMP-SUMMER-26", name: "Summer adventures", date: "2026-06-18" },
  { id: "CMP-FESTIVAL-26", name: "Festival kit", date: "2026-07-09" },
  { id: "CMP-AUTUMN-26", name: "Autumn layers", date: "2026-09-15" },
  { id: "CMP-WINBACK-26", name: "We miss you win-back", date: "2026-10-06" },
  { id: "CMP-BF-26", name: "Black Friday early access", date: "2026-11-20" },
];

export const TICKET_CATEGORIES = ["Delivery", "Returns", "Product fault", "Sizing advice", "Account", "Loyalty points", "Payment"];

export const LEAD_SOURCES = ["Website", "Store event", "Partner", "Referral", "Trade show"];
