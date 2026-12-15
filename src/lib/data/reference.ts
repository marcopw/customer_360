/**
 * Reference vocabularies for the synthetic Kestrel Outdoor dataset: a Dutch outdoor retailer
 * selling in the Netherlands, Belgium and Germany, in euro. All names are generic.
 */

export type Country = "NL" | "BE" | "DE";

export const COUNTRY_NAMES: Record<Country, string> = { NL: "Netherlands", BE: "Belgium", DE: "Germany" };

/**
 * Canonical first name -> the short or call names that appear in messy sources. Dutch and
 * Flemish passports carry a formal name (Johannes, Cornelis) while people sign up with their
 * call name (Jan, Kees): the same problem as English nicknames, only more extreme.
 */
export const FIRST_NAMES: Record<string, string[]> = {
  Johannes: ["Jan", "Hans", "Johan"],
  Cornelis: ["Kees", "Cor"],
  Hendrik: ["Henk", "Rik"],
  Jacobus: ["Koos", "Jaap"],
  Petrus: ["Piet", "Peter"],
  Gerardus: ["Gerard", "Gert"],
  Wilhelmus: ["Wim", "Willem"],
  Nicolaas: ["Klaas", "Nico"],
  Theodorus: ["Theo", "Dorus"],
  Matthijs: ["Thijs"],
  Sebastiaan: ["Bas"],
  Alexander: ["Sander", "Lex", "Alex"],
  Johanna: ["Anja", "Hanneke", "Jo"],
  Catharina: ["Karin", "Ineke", "Toos"],
  Elisabeth: ["Els", "Liesbeth", "Lies"],
  Margaretha: ["Greet", "Margriet"],
  Maria: ["Marieke", "Mieke", "Ria"],
  Wilhelmina: ["Mien", "Wilma"],
  Adriana: ["Janny", "Adrie"],
  Maximilian: ["Max"],
  Friedrich: ["Fritz"],
  Katharina: ["Katja", "Kathi"],
  Franziska: ["Franzi"],
  Christoph: ["Chris"],
  Stefanie: ["Steffi"],
  Benedikt: ["Ben"],
  Emmanuel: ["Manu"],
  Frederik: ["Fred"],
  Daan: [], Sem: [], Lucas: [], Finn: [], Noah: [], Liam: [], Bram: [], Stijn: [], Ruben: [], Thomas: [],
  Emma: [], Julia: [], Sophie: [], Tess: [], Lotte: [], Fleur: [], Sanne: [], Eva: [], Anouk: [], Femke: [],
  Jeroen: [], Joost: [], Maarten: [], Rutger: [], Wouter: [], Ilse: [], Mirjam: [], Annemiek: [], Esther: [], Marloes: [],
  Lukas: [], Leon: [], Jonas: [], Elias: [], Paul: [], Mia: [], Hannah: [], Lena: [], Marie: [], Anna: [],
  Jürgen: [], Björn: [], Jörg: [], Sören: [], Uwe: [], Dirk: [], Heike: [], Sabine: [], Ute: [], Birgit: [],
  Louis: [], Arthur: [], Jules: [], Victor: [], Wout: [], Camille: [], Louise: [], Elise: [], Zoë: [], Chloé: [],
  Mohamed: [], Yusuf: [], Ayoub: [], Fatima: [], Ayşe: [], Emre: [], Priya: [], Rajesh: [], Mei: [], Tomasz: [],
};

export const CANONICAL_FIRST = Object.keys(FIRST_NAMES);

export const LAST_NAMES: Record<Country, string[]> = {
  NL: [
    "de Jong", "Jansen", "de Vries", "van den Berg", "van Dijk", "Bakker", "Janssen", "Visser", "Smit", "Meijer",
    "de Boer", "Mulder", "de Groot", "Bos", "Vos", "Peters", "Hendriks", "van Leeuwen", "Dekker", "Brouwer",
    "de Wit", "Dijkstra", "de Graaf", "van der Meer", "van der Linden", "Kok", "Jacobs", "de Haan", "Vermeulen", "van den Heuvel",
    "van der Veen", "van den Broek", "de Bruijn", "van der Heijden", "Schouten", "van Beek", "Willems", "van Vliet", "van de Ven", "Hoekstra",
    "Maas", "Verhoeven", "Koster", "van Dam", "van der Wal", "Prins", "Blom", "Huisman", "ter Horst", "Postma",
    "El Amrani", "Bouzid", "Yılmaz", "Kaya", "Ramdin", "Tjon", "Nguyen", "Kowalski", "Wijnaldum", "Oosterhuis",
    "Kuipers", "Veenstra", "Kramer", "van den Bosch", "Scholten", "Kuiper", "van Wijk", "Post", "Martens", "Bosman",
    "Timmermans", "Groen", "Gerritsen", "van Doorn", "Jonker", "van Rijn", "Smits", "de Ruiter", "Hermans", "Sanders",
    "Wolters", "Haverkamp", "Boersma", "Zwart", "van Loon", "Evers", "Hoogendoorn", "Molenaar", "Verbeek", "Brinkman",
  ],
  BE: [
    "Peeters", "Janssens", "Maes", "Jacobs", "Mertens", "Willems", "Claes", "Goossens", "Wouters", "De Smet",
    "Dubois", "Lambert", "Dupont", "Martin", "Lemaire", "Vandenberghe", "Van Damme", "De Clercq", "Desmet", "Verstraete",
    "Van de Velde", "Hermans", "Michiels", "Coppens", "Vermeersch", "De Backer", "Leclercq", "Simon", "Laurent", "Benali",
    "Pauwels", "Aerts", "Smets", "Lemmens", "Verhaegen", "Van den Broeck", "Cools", "Segers", "Martens", "Renard",
    "Dumont", "Leroy", "Declercq", "Vandamme", "Baert", "De Vos", "Bogaert", "Thys", "El Idrissi", "Moreau",
  ],
  DE: [
    "Müller", "Schmidt", "Schneider", "Fischer", "Weber", "Meyer", "Wagner", "Becker", "Schulz", "Hoffmann",
    "Koch", "Richter", "Klein", "Wolf", "Schröder", "Neumann", "Schwarz", "Braun", "Zimmermann", "Krüger",
    "Hartmann", "Lange", "Werner", "Krause", "Köhler", "von Arnim", "Öztürk", "Yıldız", "Nowak", "Weiß",
    "Lehmann", "Schmitt", "Schmid", "Schulze", "Maier", "Köhn", "Herrmann", "König", "Walter", "Mayer",
    "Huber", "Kaiser", "Fuchs", "Peters", "Lang", "Scholz", "Möller", "Seidel", "Jung", "Hahn",
    "Vogel", "Friedrich", "Keller", "Günther", "Frank", "Berger", "Winkler", "Roth", "Beck", "Lorenz",
  ],
};

/** Particles (tussenvoegsels) that can lead a Dutch, Flemish or German surname. */
export const NAME_PARTICLES = ["van", "de", "der", "den", "het", "ter", "ten", "te", "von", "vom", "zu", "op", "in", "'t", "vander", "vanden", "vande", "vd", "v.d.", "v/d"];

export interface CityRef {
  city: string;
  region: string;
  country: Country;
  /** Inclusive range of the numeric part of the postcode. */
  postcodeRange: [number, number];
  weight: number;
}

export const CITIES: CityRef[] = [
  { city: "Amsterdam", region: "Noord-Holland", country: "NL", postcodeRange: [1011, 1109], weight: 16 },
  { city: "Rotterdam", region: "Zuid-Holland", country: "NL", postcodeRange: [3011, 3089], weight: 9 },
  { city: "Den Haag", region: "Zuid-Holland", country: "NL", postcodeRange: [2491, 2597], weight: 7 },
  { city: "Utrecht", region: "Utrecht", country: "NL", postcodeRange: [3511, 3585], weight: 8 },
  { city: "Eindhoven", region: "Noord-Brabant", country: "NL", postcodeRange: [5611, 5658], weight: 5 },
  { city: "Groningen", region: "Groningen", country: "NL", postcodeRange: [9711, 9747], weight: 4 },
  { city: "Arnhem", region: "Gelderland", country: "NL", postcodeRange: [6811, 6846], weight: 3 },
  { city: "Nijmegen", region: "Gelderland", country: "NL", postcodeRange: [6511, 6546], weight: 3 },
  { city: "Maastricht", region: "Limburg", country: "NL", postcodeRange: [6211, 6229], weight: 3 },
  { city: "Antwerpen", region: "Antwerpen", country: "BE", postcodeRange: [2000, 2060], weight: 7 },
  { city: "Gent", region: "Oost-Vlaanderen", country: "BE", postcodeRange: [9000, 9052], weight: 5 },
  { city: "Brussel", region: "Brussel", country: "BE", postcodeRange: [1000, 1210], weight: 5 },
  { city: "Leuven", region: "Vlaams-Brabant", country: "BE", postcodeRange: [3000, 3012], weight: 3 },
  { city: "Köln", region: "Nordrhein-Westfalen", country: "DE", postcodeRange: [50667, 51149], weight: 6 },
  { city: "Düsseldorf", region: "Nordrhein-Westfalen", country: "DE", postcodeRange: [40210, 40629], weight: 4 },
  { city: "Berlin", region: "Berlin", country: "DE", postcodeRange: [10115, 14199], weight: 6 },
  { city: "Hamburg", region: "Hamburg", country: "DE", postcodeRange: [20095, 22769], weight: 4 },
  { city: "München", region: "Bayern", country: "DE", postcodeRange: [80331, 81929], weight: 3 },
];

/** English and plain-ASCII spellings people type for cities, regions and countries, used by the agent. */
export const PLACE_SYNONYMS: Record<string, string[]> = {
  "Den Haag": ["the hague", "s-gravenhage", "hague"],
  Antwerpen: ["antwerp", "anvers"],
  Gent: ["ghent", "gand"],
  Brussel: ["brussels", "bruxelles"],
  Leuven: ["louvain"],
  Köln: ["cologne", "koeln"],
  Düsseldorf: ["duesseldorf"],
  München: ["munich", "muenchen"],
  "Noord-Holland": ["north holland"],
  "Zuid-Holland": ["south holland"],
  "Noord-Brabant": ["north brabant", "brabant"],
  "Oost-Vlaanderen": ["east flanders"],
  "Vlaams-Brabant": ["flemish brabant"],
  "Nordrhein-Westfalen": ["north rhine-westphalia", "nrw"],
  Bayern: ["bavaria"],
  Netherlands: ["the netherlands", "holland", "nederland", "dutch"],
  Belgium: ["belgie", "belgique", "belgian"],
  Germany: ["deutschland", "german"],
};

export const STREET_NAMES: Record<Country, string[]> = {
  NL: ["Kerkstraat", "Dorpsstraat", "Molenweg", "Stationsweg", "Schoolstraat", "Julianalaan", "Beatrixlaan", "Wilhelminastraat", "Prinsengracht", "Hoofdstraat", "Parkweg", "Lindenlaan", "Eikenlaan", "Nieuwstraat", "Marktplein", "Duinweg"],
  BE: ["Kerkstraat", "Stationsstraat", "Dorpsstraat", "Nieuwstraat", "Molenstraat", "Schoolstraat", "Kapelstraat", "Veldstraat", "Lange Leemstraat", "Rue Royale", "Avenue Louise"],
  DE: ["Hauptstraße", "Bahnhofstraße", "Schulstraße", "Gartenstraße", "Dorfstraße", "Lindenstraße", "Bergstraße", "Kirchstraße", "Waldstraße", "Goethestraße", "Schillerstraße", "Am Markt"],
};

export const EMAIL_DOMAINS: Record<Country, string[]> = {
  NL: ["gmail.com", "outlook.com", "hotmail.com", "ziggo.nl", "kpnmail.nl", "icloud.com", "proton.me", "live.nl"],
  BE: ["gmail.com", "outlook.com", "hotmail.com", "telenet.be", "skynet.be", "icloud.com", "proximus.be"],
  DE: ["gmail.com", "web.de", "gmx.de", "t-online.de", "outlook.com", "icloud.com", "posteo.de"],
};

export interface CategoryRef {
  id: string;
  label: string;
  avgPrice: number;
}

export const CATEGORIES: CategoryRef[] = [
  { id: "tents", label: "Tents and shelters", avgPrice: 275 },
  { id: "footwear", label: "Hiking footwear", avgPrice: 170 },
  { id: "jackets", label: "Waterproof jackets", avgPrice: 240 },
  { id: "packs", label: "Rucksacks", avgPrice: 125 },
  { id: "sleep", label: "Sleeping bags and mats", avgPrice: 110 },
  { id: "climbing", label: "Climbing gear", avgPrice: 150 },
  { id: "cycling", label: "Cycling", avgPrice: 210 },
  { id: "cooking", label: "Camp cooking", avgPrice: 50 },
  { id: "kids", label: "Kids outdoor", avgPrice: 60 },
  { id: "accessories", label: "Accessories", avgPrice: 30 },
];

export const STORES = [
  { id: "ST01", name: "Kestrel Amsterdam Kalverstraat", city: "Amsterdam" },
  { id: "ST02", name: "Kestrel Rotterdam", city: "Rotterdam" },
  { id: "ST03", name: "Kestrel Utrecht", city: "Utrecht" },
  { id: "ST04", name: "Kestrel Den Haag", city: "Den Haag" },
  { id: "ST05", name: "Kestrel Eindhoven", city: "Eindhoven" },
  { id: "ST06", name: "Kestrel Groningen", city: "Groningen" },
  { id: "ST07", name: "Kestrel Antwerpen", city: "Antwerpen" },
  { id: "ST08", name: "Kestrel Gent", city: "Gent" },
  { id: "ST09", name: "Kestrel Brussel", city: "Brussel" },
  { id: "ST10", name: "Kestrel Köln", city: "Köln" },
  { id: "ST11", name: "Kestrel Berlin", city: "Berlin" },
  { id: "ST12", name: "Kestrel Hamburg", city: "Hamburg" },
];

export const CAMPAIGNS = [
  { id: "CMP-SPRING-26", name: "Spring trail launch", date: "2026-03-12" },
  { id: "CMP-KINGSDAY-26", name: "Koningsdag festival kit", date: "2026-04-20" },
  { id: "CMP-SUMMER-26", name: "Summer adventures", date: "2026-06-18" },
  { id: "CMP-WADDEN-26", name: "Wadden islands hiking", date: "2026-07-09" },
  { id: "CMP-AUTUMN-26", name: "Autumn layers", date: "2026-09-15" },
  { id: "CMP-WINBACK-26", name: "We miss you win-back", date: "2026-10-06" },
  { id: "CMP-SINT-26", name: "Sinterklaas gift guide", date: "2026-11-20" },
];

export const TICKET_CATEGORIES = ["Delivery", "Returns", "Product fault", "Sizing advice", "Account", "Loyalty points", "Payment"];

export const LEAD_SOURCES = ["Website", "Store event", "Partner", "Referral", "Trade show"];
