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
  Marcel: [], Ronald: ["Ron"], Erik: [], Monique: [], Yvonne: [], Ingrid: [], Jolanda: [], Astrid: [],
  Niels: [], Jasper: [], Koen: [], Iris: [], Lisa: [], Roos: [], Merel: [], Naomi: [], Kevin: [],
  Luc: [], Marc: [], Patrick: [], Philippe: ["Phil"], Christine: [], Martine: [], Nathalie: [], Isabelle: ["Isa"], Katrien: [],
  Pieter: [], Laura: [], Charlotte: ["Lotje"], Robbe: [], Hanne: [], Amélie: [], Simon: [],
  Klaus: [], Wolfgang: ["Wolf"], Andreas: ["Andi"], Petra: [], Claudia: [], Martina: [], Andrea: [], Silke: [], Thorsten: [],
  Felix: [], Niklas: ["Nik"], Tobias: ["Tobi"], Sarah: [], Jana: [], Florian: ["Flo"],
  Gerrit: [], Bernardus: [], Franciscus: [], Antonius: [], Lambertus: [], Hubertus: [], Ruud: [], Edwin: [], Dennis: [], René: [], Arjan: [], Bart: [],
  Ernst: [], Jolande: [], Anneke: [], Tineke: [], Saskia: [], Linda: [], Mariska: [], Petronella: [], Geertruida: [], Hendrika: [], Sjoerd: [], Wendy: [],
  Brigitte: [], Thijmen: [], Jesse: [], Milan: [], Lars: [], Mees: [], Tijn: [], Luuk: [], Floris: [], Gijs: [], Hugo: [], Jelle: [],
  Rens: [], Sven: [], Joris: [], Maud: [], Fenna: [], Lieke: [], Noor: [], Evi: [], Lynn: [], Amber: [], Britt: [], Floor: [],
  Romy: [], Michelle: [], Rosanne: [], Jorrit: [], Guy: [], "Jean-Pierre": [], Michel: [], Alain: [], Danny: [], Rudi: [], Geert: [], Filip: [],
  Stefaan: [], Kristof: [], Veerle: [], Ann: [], Greta: [], Hilde: [], Carine: [], Dominique: [], Véronique: [], "Anne-Marie": [], Bernadette: [], Sylvie: [],
  Tom: [], Yves: [], Ludo: [], Griet: [], Tine: [], Maxime: [], Mathias: [], Senne: [], Seppe: [], Lander: [], Brecht: [], Dries: [],
  Kobe: [], Nicolas: [], Thibault: [], Axelle: [], Manon: [], Julie: [], Margaux: [], Lise: [], Ella: [], Ine: [], Jolien: [], Elke: [],
  Joke: [], Antoine: [], Guillaume: [], Ralf: [], Bernd: [], Rainer: [], Holger: [], Norbert: [], Volker: [], Detlef: [], Matthias: [], Michael: [],
  Carsten: [], Ulrich: [], Hartmut: [], Gabriele: [], Monika: [], Renate: [], Susanne: [], Kerstin: [], Angelika: [], Cornelia: [], Doris: [], Marion: [],
  Regina: [], Axel: [], Moritz: [], Jannik: [], Philipp: [], David: [], Fabian: [], Tim: [], Julian: [], Jakob: [], Emil: [], Lea: [],
  Nele: [], Clara: [], Vanessa: [], Carolin: [], Miriam: [], Paula: [], Theresa: [], Marlene: [], Lennart: [], Nina: [],
};

/**
 * Which names are common where, and in which generation. Somebody born in Köln in 1958 is a Jürgen or a
 * Heike, somebody born in Utrecht in 1999 a Daan or a Sanne. INTERNATIONAL names occur everywhere.
 */
export const FIRST_NAME_POOLS: Record<Country, { older: string[]; younger: string[] }> = {
  NL: {
    older: ["Johannes", "Cornelis", "Hendrik", "Jacobus", "Petrus", "Gerardus", "Wilhelmus", "Nicolaas", "Theodorus", "Alexander", "Johanna", "Catharina", "Elisabeth", "Margaretha", "Maria", "Wilhelmina", "Adriana", "Jeroen", "Maarten", "Rutger", "Mirjam", "Annemiek", "Esther", "Marcel", "Ronald", "Erik", "Monique", "Yvonne", "Ingrid", "Jolanda", "Astrid", "Gerrit", "Bernardus", "Franciscus", "Antonius", "Lambertus", "Hubertus", "Ruud", "Edwin", "Dennis", "René", "Arjan", "Bart", "Ernst", "Jolande", "Anneke", "Tineke", "Saskia", "Linda", "Mariska", "Petronella", "Geertruida", "Hendrika", "Sjoerd", "Wendy", "Brigitte"],
    younger: ["Matthijs", "Sebastiaan", "Daan", "Sem", "Lucas", "Finn", "Noah", "Liam", "Bram", "Stijn", "Ruben", "Thomas", "Emma", "Julia", "Sophie", "Tess", "Lotte", "Fleur", "Sanne", "Eva", "Anouk", "Femke", "Joost", "Wouter", "Ilse", "Marloes", "Niels", "Jasper", "Koen", "Iris", "Lisa", "Roos", "Merel", "Naomi", "Kevin", "Thijmen", "Jesse", "Milan", "Lars", "Mees", "Tijn", "Luuk", "Floris", "Gijs", "Hugo", "Jelle", "Rens", "Sven", "Joris", "Maud", "Fenna", "Lieke", "Noor", "Evi", "Lynn", "Amber", "Britt", "Floor", "Romy", "Michelle", "Rosanne", "Jorrit"],
  },
  BE: {
    older: ["Emmanuel", "Frederik", "Luc", "Marc", "Patrick", "Philippe", "Christine", "Martine", "Nathalie", "Isabelle", "Katrien", "Dirk", "Maria", "Elisabeth", "Petrus", "Guy", "Jean-Pierre", "Michel", "Alain", "Danny", "Rudi", "Geert", "Filip", "Stefaan", "Kristof", "Veerle", "Ann", "Greta", "Hilde", "Carine", "Dominique", "Véronique", "Anne-Marie", "Bernadette", "Sylvie", "Hugo", "Bart", "Ingrid", "Tom", "Yves", "Ludo", "Griet", "Tine"],
    younger: ["Louis", "Arthur", "Jules", "Victor", "Wout", "Camille", "Louise", "Elise", "Zoë", "Chloé", "Emma", "Noah", "Lotte", "Stijn", "Ruben", "Pieter", "Laura", "Charlotte", "Robbe", "Hanne", "Amélie", "Simon", "Maxime", "Mathias", "Jasper", "Senne", "Seppe", "Lander", "Brecht", "Dries", "Kobe", "Nicolas", "Thibault", "Axelle", "Manon", "Julie", "Margaux", "Lise", "Marie", "Ella", "Femke", "Ine", "Jolien", "Silke", "Elke", "Joke", "Antoine", "Guillaume"],
  },
  DE: {
    older: ["Jürgen", "Björn", "Jörg", "Sören", "Uwe", "Dirk", "Heike", "Sabine", "Ute", "Birgit", "Friedrich", "Christoph", "Stefanie", "Klaus", "Wolfgang", "Andreas", "Petra", "Claudia", "Martina", "Andrea", "Silke", "Thorsten", "Ralf", "Bernd", "Rainer", "Holger", "Norbert", "Volker", "Detlef", "Matthias", "Michael", "Carsten", "Ulrich", "Hartmut", "Gabriele", "Monika", "Renate", "Susanne", "Kerstin", "Angelika", "Cornelia", "Doris", "Elke", "Marion", "Regina", "Ingrid", "Axel"],
    younger: ["Lukas", "Leon", "Jonas", "Elias", "Paul", "Mia", "Hannah", "Lena", "Marie", "Anna", "Franziska", "Benedikt", "Maximilian", "Katharina", "Felix", "Niklas", "Tobias", "Laura", "Julia", "Sarah", "Jana", "Florian", "Finn", "Moritz", "Jannik", "Philipp", "Simon", "David", "Fabian", "Tim", "Julian", "Jakob", "Emil", "Sophie", "Lea", "Nele", "Clara", "Greta", "Vanessa", "Lisa", "Carolin", "Miriam", "Paula", "Johanna", "Theresa", "Marlene", "Lennart", "Hendrik", "Nina"],
  },
};
export const INTERNATIONAL_NAMES = ["Mohamed", "Yusuf", "Ayoub", "Fatima", "Ayşe", "Emre", "Priya", "Rajesh", "Mei", "Tomasz"];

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
    "van Veen", "Driessen", "van der Laan", "de Lange", "Schipper", "Bosch", "Nijland", "Wessels", "Rutten", "Franken", "van Kessel", "Hofman", "Veldhuis", "Bouwman", "Reitsma", "Terpstra", "Vink", "Snijders", "Goossens", "van den Brink", "Mol", "Roelofs", "Schuurman", "Kamphuis", "Teunissen", "Ploeg", "van Hout", "Aydın", "Haddad", "de Koning",
  ],
  BE: [
    "Peeters", "Janssens", "Maes", "Jacobs", "Mertens", "Willems", "Claes", "Goossens", "Wouters", "De Smet",
    "Dubois", "Lambert", "Dupont", "Martin", "Lemaire", "Vandenberghe", "Van Damme", "De Clercq", "Desmet", "Verstraete",
    "Van de Velde", "Hermans", "Michiels", "Coppens", "Vermeersch", "De Backer", "Leclercq", "Simon", "Laurent", "Benali",
    "Pauwels", "Aerts", "Smets", "Lemmens", "Verhaegen", "Van den Broeck", "Cools", "Segers", "Martens", "Renard",
    "Dumont", "Leroy", "Declercq", "Vandamme", "Baert", "De Vos", "Bogaert", "Thys", "El Idrissi", "Moreau",
    "Geerts", "Claeys", "Stevens", "Cornelis", "Lenaerts", "De Meyer", "Van Acker", "Verhoeven", "Van Hove", "Wuyts", "Bosmans", "Vercammen", "Timmermans", "Mathieu", "Denis", "Fontaine", "Gérard", "Lejeune", "Delvaux", "Collard", "Verlinden", "Nijs", "De Ridder", "Daems", "Cuypers", "Buyse", "Van Looy", "Hendrickx", "Ceulemans", "Lauwers", "De Wilde", "Noël", "Goethals", "Callens", "Vervoort", "Peeraer", "Sterckx", "Thijs", "Bauwens", "Demir",
  ],
  DE: [
    "Müller", "Schmidt", "Schneider", "Fischer", "Weber", "Meyer", "Wagner", "Becker", "Schulz", "Hoffmann",
    "Koch", "Richter", "Klein", "Wolf", "Schröder", "Neumann", "Schwarz", "Braun", "Zimmermann", "Krüger",
    "Hartmann", "Lange", "Werner", "Krause", "Köhler", "von Arnim", "Öztürk", "Yıldız", "Nowak", "Weiß",
    "Lehmann", "Schmitt", "Schmid", "Schulze", "Maier", "Köhn", "Herrmann", "König", "Walter", "Mayer",
    "Huber", "Kaiser", "Fuchs", "Peters", "Lang", "Scholz", "Möller", "Seidel", "Jung", "Hahn",
    "Vogel", "Friedrich", "Keller", "Günther", "Frank", "Berger", "Winkler", "Roth", "Beck", "Lorenz",
    "Baumann", "Franke", "Albrecht", "Schuster", "Simon", "Ludwig", "Böhm", "Winter", "Kraus", "Martin", "Schumacher", "Krämer", "Vogt", "Stein", "Jäger", "Otto", "Sommer", "Groß", "Seifert", "Brandt", "Haas", "Schreiber", "Graf", "Schulte", "Dietrich", "Ziegler", "Kuhn", "Kühn", "Pohl", "Engel", "Horn", "Busch", "Bergmann", "Thomas", "Voigt", "Sauer", "Arnold", "Wolff", "Pfeiffer", "Kowalczyk",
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
  { city: "Haarlem", region: "Noord-Holland", country: "NL", postcodeRange: [2011, 2037], weight: 2.5 },
  { city: "Leiden", region: "Zuid-Holland", country: "NL", postcodeRange: [2311, 2334], weight: 1.8 },
  { city: "Delft", region: "Zuid-Holland", country: "NL", postcodeRange: [2611, 2629], weight: 1.2 },
  { city: "Amersfoort", region: "Utrecht", country: "NL", postcodeRange: [3811, 3829], weight: 1.8 },
  { city: "Tilburg", region: "Noord-Brabant", country: "NL", postcodeRange: [5011, 5049], weight: 1.8 },
  { city: "Breda", region: "Noord-Brabant", country: "NL", postcodeRange: [4811, 4839], weight: 1.8 },
  { city: "Apeldoorn", region: "Gelderland", country: "NL", postcodeRange: [7311, 7339], weight: 1.3 },
  { city: "Zwolle", region: "Overijssel", country: "NL", postcodeRange: [8011, 8044], weight: 1.4 },
  { city: "Enschede", region: "Overijssel", country: "NL", postcodeRange: [7511, 7549], weight: 1.1 },
  { city: "Leeuwarden", region: "Friesland", country: "NL", postcodeRange: [8911, 8941], weight: 1.3 },
  { city: "Antwerpen", region: "Antwerpen", country: "BE", postcodeRange: [2000, 2060], weight: 6 },
  { city: "Gent", region: "Oost-Vlaanderen", country: "BE", postcodeRange: [9000, 9052], weight: 4 },
  { city: "Brussel", region: "Brussel", country: "BE", postcodeRange: [1000, 1210], weight: 4 },
  { city: "Leuven", region: "Vlaams-Brabant", country: "BE", postcodeRange: [3000, 3012], weight: 2.5 },
  { city: "Mechelen", region: "Antwerpen", country: "BE", postcodeRange: [2800, 2812], weight: 0.8 },
  { city: "Brugge", region: "West-Vlaanderen", country: "BE", postcodeRange: [8000, 8200], weight: 1.1 },
  { city: "Köln", region: "Nordrhein-Westfalen", country: "DE", postcodeRange: [50667, 51149], weight: 6 },
  { city: "Düsseldorf", region: "Nordrhein-Westfalen", country: "DE", postcodeRange: [40210, 40629], weight: 4 },
  { city: "Berlin", region: "Berlin", country: "DE", postcodeRange: [10115, 14199], weight: 6 },
  { city: "Hamburg", region: "Hamburg", country: "DE", postcodeRange: [20095, 22769], weight: 4 },
  { city: "München", region: "Bayern", country: "DE", postcodeRange: [80331, 81929], weight: 3 },
  { city: "Bonn", region: "Nordrhein-Westfalen", country: "DE", postcodeRange: [53111, 53229], weight: 1.2 },
  { city: "Münster", region: "Nordrhein-Westfalen", country: "DE", postcodeRange: [48143, 48167], weight: 1.5 },
  { city: "Aachen", region: "Nordrhein-Westfalen", country: "DE", postcodeRange: [52062, 52080], weight: 1.3 },
  { city: "Nürnberg", region: "Bayern", country: "DE", postcodeRange: [90402, 90491], weight: 1.1 },
  { city: "Frankfurt", region: "Hessen", country: "DE", postcodeRange: [60306, 60599], weight: 1.9 },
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
  Brugge: ["bruges"],
  Münster: ["muenster"],
  Nürnberg: ["nuremberg", "nuernberg"],
  Frankfurt: ["frankfurt am main"],
  "Noord-Holland": ["north holland"],
  "Zuid-Holland": ["south holland"],
  "Noord-Brabant": ["north brabant", "brabant"],
  "Oost-Vlaanderen": ["east flanders"],
  "Vlaams-Brabant": ["flemish brabant"],
  "Nordrhein-Westfalen": ["north rhine-westphalia", "nrw"],
  Bayern: ["bavaria"],
  Hessen: ["hesse"],
  Friesland: ["fryslan", "frisia"],
  "West-Vlaanderen": ["west flanders"],
  Netherlands: ["the netherlands", "holland", "nederland", "dutch"],
  Belgium: ["belgie", "belgique", "belgian"],
  Germany: ["deutschland", "german"],
};

export const STREET_NAMES: Record<Country, string[]> = {
  NL: ["Kerkstraat", "Dorpsstraat", "Molenweg", "Stationsweg", "Schoolstraat", "Julianalaan", "Beatrixlaan", "Wilhelminastraat", "Prinsengracht", "Hoofdstraat", "Parkweg", "Lindenlaan", "Eikenlaan", "Nieuwstraat", "Marktplein", "Duinweg", "Oranjestraat", "Singel", "Zandweg", "Burgemeester Jansenlaan", "Merelstraat", "Spoorlaan", "Vondelstraat", "Rozengracht", "Achterweg", "Oude Rijksweg", "Tulpstraat", "Havenstraat", "Kastanjelaan", "Westersingel", "Haydnlaan", "Weidepad"],
  BE: ["Kerkstraat", "Stationsstraat", "Dorpsstraat", "Nieuwstraat", "Molenstraat", "Schoolstraat", "Kapelstraat", "Veldstraat", "Lange Leemstraat", "Rue Royale", "Avenue Louise", "Brusselsesteenweg", "Gentsesteenweg", "Leopoldstraat", "Bloemenstraat", "Rue Haute", "Koningin Astridlaan", "Beekstraat", "Vlaanderenstraat", "Ooievaarstraat"],
  DE: ["Hauptstraße", "Bahnhofstraße", "Schulstraße", "Gartenstraße", "Dorfstraße", "Lindenstraße", "Bergstraße", "Kirchstraße", "Waldstraße", "Goethestraße", "Schillerstraße", "Am Markt", "Mozartstraße", "Rosenweg", "Ringstraße", "Friedrichstraße", "Wiesenweg", "Mühlenweg", "Am Stadtpark", "Uhlandstraße", "Beethovenstraße", "Ahornweg", "Eichendorffstraße"],
};

export const EMAIL_DOMAINS: Record<Country, string[]> = {
  NL: ["gmail.com", "outlook.com", "hotmail.com", "ziggo.nl", "kpnmail.nl", "icloud.com", "proton.me", "live.nl"],
  BE: ["gmail.com", "outlook.com", "hotmail.com", "telenet.be", "skynet.be", "icloud.com", "proximus.be"],
  DE: ["gmail.com", "web.de", "gmx.de", "t-online.de", "outlook.com", "icloud.com", "posteo.de"],
};

export interface CategoryRef {
  id: string;
  label: string;
  /** Typical item prices in euro, from entry level to premium. */
  prices: number[];
}

export const CATEGORIES: CategoryRef[] = [
  { id: "tents", label: "Tents and shelters", prices: [69, 129, 219, 329, 479, 699] },
  { id: "footwear", label: "Hiking footwear", prices: [79, 109, 139, 169, 209, 269] },
  { id: "jackets", label: "Waterproof jackets", prices: [89, 139, 189, 249, 349, 499] },
  { id: "packs", label: "Rucksacks", prices: [39, 69, 99, 139, 189, 259] },
  { id: "sleep", label: "Sleeping bags and mats", prices: [25, 55, 89, 139, 219, 349] },
  { id: "climbing", label: "Climbing gear", prices: [19, 49, 89, 129, 189, 279] },
  { id: "cycling", label: "Cycling", prices: [35, 79, 139, 229, 399, 749] },
  { id: "cooking", label: "Camp cooking", prices: [9, 19, 35, 59, 89, 149] },
  { id: "kids", label: "Kids outdoor", prices: [15, 29, 45, 65, 89, 129] },
  { id: "accessories", label: "Accessories", prices: [6, 12, 19, 29, 45, 69] },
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

export interface CampaignRef {
  id: string;
  name: string;
  date: string;
  /** Product categories the email is about: people open what they care about. */
  topics: string[];
  /** Left out when it goes to every country. */
  countries?: Country[];
  /** Only people without an order in this many days before the send. */
  inactiveDays?: number;
}

export const CAMPAIGNS: CampaignRef[] = [
  { id: "CMP-SPRING-26", name: "Spring trail launch", date: "2026-03-12", topics: ["footwear", "packs", "jackets"] },
  { id: "CMP-KINGSDAY-26", name: "Koningsdag festival kit", date: "2026-04-20", topics: ["tents", "sleep", "cooking"], countries: ["NL"] },
  { id: "CMP-SUMMER-26", name: "Summer adventures", date: "2026-06-18", topics: ["tents", "sleep", "cooking", "kids"] },
  { id: "CMP-WADDEN-26", name: "Wadden islands hiking", date: "2026-07-09", topics: ["footwear", "packs"] },
  { id: "CMP-AUTUMN-26", name: "Autumn layers", date: "2026-09-15", topics: ["jackets", "footwear"] },
  { id: "CMP-WINBACK-26", name: "We miss you win-back", date: "2026-10-06", topics: [], inactiveDays: 150 },
  { id: "CMP-SINT-26", name: "Sinterklaas gift guide", date: "2026-11-20", topics: ["kids", "accessories"], countries: ["NL", "BE"] },
];

export const TICKET_CATEGORIES = ["Delivery", "Returns", "Product fault", "Sizing advice", "Account", "Loyalty points", "Payment"];
