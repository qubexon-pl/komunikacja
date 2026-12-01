"use strict";

// Cities served by more than one airport. A trip to the city (its centre, or any spot within METRO_KM of it) is
// searched at every airport of the city, not only the nearest one: London means Heathrow, Gatwick, Stansted, Luton,
// City and Southend, so a Ryanair flight to Stansted is found for "Londyn" or "London City" too.
// Airports are listed main hub first; that order picks the airports asked through the fare API (duffel-api.js).
const METRO_KM = 60;

const AIRPORT_CITIES = [
  { id: "london", city: "Londyn", names: ["London"], country: "Wielka Brytania", lat: 51.5074, lon: -0.1278, airports: ["LHR", "LGW", "STN", "LTN", "LCY", "SEN"] },
  { id: "paris", city: "Paryż", names: ["Paris"], country: "Francja", lat: 48.8566, lon: 2.3522, airports: ["CDG", "ORY", "BVA"] },
  { id: "rome", city: "Rzym", names: ["Rome", "Roma"], country: "Włochy", lat: 41.9028, lon: 12.4964, airports: ["FCO", "CIA"] },
  { id: "milan", city: "Mediolan", names: ["Milan", "Milano"], country: "Włochy", lat: 45.4642, lon: 9.19, airports: ["MXP", "LIN", "BGY"] },
  { id: "venice", city: "Wenecja", names: ["Venice", "Venezia"], country: "Włochy", lat: 45.4408, lon: 12.3155, airports: ["VCE", "TSF"] },
  { id: "stockholm", city: "Sztokholm", names: ["Stockholm"], country: "Szwecja", lat: 59.3293, lon: 18.0686, airports: ["ARN", "BMA", "NYO", "VST"] },
  { id: "oslo", city: "Oslo", names: [], country: "Norwegia", lat: 59.9139, lon: 10.7522, airports: ["OSL", "TRF", "RYG"] },
  { id: "brussels", city: "Bruksela", names: ["Brussels", "Bruxelles"], country: "Belgia", lat: 50.8503, lon: 4.3517, airports: ["BRU", "CRL"] },
  { id: "barcelona", city: "Barcelona", names: [], country: "Hiszpania", lat: 41.3874, lon: 2.1686, airports: ["BCN", "GRO", "REU"] },
  { id: "istanbul", city: "Stambuł", names: ["Istanbul"], country: "Turcja", lat: 41.0082, lon: 28.9784, airports: ["IST", "SAW"] },
  { id: "warsaw", city: "Warszawa", names: ["Warsaw"], country: "Polska", lat: 52.2297, lon: 21.0122, airports: ["WAW", "WMI"] },
  { id: "frankfurt", city: "Frankfurt", names: [], country: "Niemcy", lat: 50.1109, lon: 8.6821, airports: ["FRA", "HHN"] },
  { id: "dusseldorf", city: "Düsseldorf", names: ["Dusseldorf"], country: "Niemcy", lat: 51.2277, lon: 6.7735, airports: ["DUS", "NRN"] },
  { id: "munich", city: "Monachium", names: ["Munich", "München"], country: "Niemcy", lat: 48.1351, lon: 11.582, airports: ["MUC", "FMM"] },
  { id: "hamburg", city: "Hamburg", names: [], country: "Niemcy", lat: 53.5511, lon: 9.9937, airports: ["HAM", "LBC"] },
  { id: "amsterdam", city: "Amsterdam", names: [], country: "Holandia", lat: 52.3676, lon: 4.9041, airports: ["AMS", "RTM", "EIN"] },
  { id: "glasgow", city: "Glasgow", names: [], country: "Wielka Brytania", lat: 55.8642, lon: -4.2518, airports: ["GLA", "PIK"] },
  { id: "manchester", city: "Manchester", names: [], country: "Wielka Brytania", lat: 53.4808, lon: -2.2426, airports: ["MAN", "LPL"] },
  { id: "belfast", city: "Belfast", names: [], country: "Wielka Brytania", lat: 54.5973, lon: -5.9301, airports: ["BFS", "BHD"] },
  { id: "copenhagen", city: "Kopenhaga", names: ["Copenhagen", "København"], country: "Dania", lat: 55.6761, lon: 12.5683, airports: ["CPH", "MMX"] },
  { id: "vienna", city: "Wiedeń", names: ["Vienna", "Wien"], country: "Austria", lat: 48.2082, lon: 16.3738, airports: ["VIE", "BTS"] },
  { id: "tenerife", city: "Teneryfa", names: ["Tenerife"], country: "Hiszpania", lat: 28.2916, lon: -16.6291, airports: ["TFS", "TFN"] },
];

const BY_AIRPORT = new Map();
for (const metro of AIRPORT_CITIES) for (const code of metro.airports) if (!BY_AIRPORT.has(code)) BY_AIRPORT.set(code, metro);

function km(a, b) {
  const rad = (value) => value * Math.PI / 180;
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

// The city whose centre is nearest the point, when within METRO_KM.
function metroNear(point) {
  if (!point || !Number.isFinite(point.lat) || !Number.isFinite(point.lon)) return null;
  let best = null, bestKm = Infinity;
  for (const metro of AIRPORT_CITIES) {
    const d = km(point, metro);
    if (d <= METRO_KM && d < bestKm) { best = metro; bestKm = d; }
  }
  return best;
}

// What the browser needs for "Londyn – wszystkie lotniska" suggestions.
function airportCities() {
  return AIRPORT_CITIES.map(({ id, city, names, country, lat, lon, airports }) => ({ id, city, names, country, lat, lon, airports: [...airports] }));
}

module.exports = { AIRPORT_CITIES, METRO_KM, airportCities, metroNear, metroOfAirport: (code) => BY_AIRPORT.get(code) || null };
