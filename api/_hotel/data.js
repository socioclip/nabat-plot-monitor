// Fictional inventory for "Nuvo Bedbank", a made-up B2B hotel wholesaler.
// Every hotel, rate and allotment here is invented for the demo. Prices are AED per room per night.
// Availability and prices are derived from the date so the same search always gives the same answer.

const HOTELS = [
  // Dubai
  { id: 'NV-DXB-101', name: 'Marina Tide Hotel', city: 'Dubai', area: 'Dubai Marina', stars: 4, score: 8.6, amenities: ['pool', 'gym', 'beach shuttle', 'free wifi'], rooms: [
    { code: 'STD', name: 'Standard King', board: 'Room only', base: 420, refundable: true, cancelDays: 3 },
    { code: 'STD-NR', name: 'Standard King (non-refundable)', board: 'Room only', base: 365, refundable: false },
    { code: 'MV', name: 'Marina View Double', board: 'Breakfast', base: 560, refundable: true, cancelDays: 3 } ] },
  { id: 'NV-DXB-102', name: 'Harbour Lantern Suites', city: 'Dubai', area: 'Dubai Marina', stars: 4, score: 8.9, amenities: ['pool', 'kitchenette', 'free wifi'], rooms: [
    { code: 'STU', name: 'Studio Suite', board: 'Room only', base: 510, refundable: true, cancelDays: 2 },
    { code: '1BR', name: 'One-Bedroom Suite', board: 'Breakfast', base: 690, refundable: true, cancelDays: 5 } ] },
  { id: 'NV-DXB-103', name: 'Saffron Bay Resort', city: 'Dubai', area: 'JBR', stars: 5, score: 9.1, amenities: ['private beach', 'spa', 'kids club', 'pool'], rooms: [
    { code: 'DLX', name: 'Deluxe Sea View', board: 'Breakfast', base: 980, refundable: true, cancelDays: 7 },
    { code: 'DLX-NR', name: 'Deluxe Sea View (non-refundable)', board: 'Breakfast', base: 860, refundable: false },
    { code: 'FAM', name: 'Family Room', board: 'Half board', base: 1340, refundable: true, cancelDays: 7 } ] },
  { id: 'NV-DXB-104', name: 'Dune Line Hotel', city: 'Dubai', area: 'JBR', stars: 3, score: 8.0, amenities: ['pool', 'free wifi'], rooms: [
    { code: 'STD', name: 'Standard Twin', board: 'Room only', base: 330, refundable: true, cancelDays: 2 },
    { code: 'STD-NR', name: 'Standard Twin (non-refundable)', board: 'Room only', base: 289, refundable: false } ] },
  { id: 'NV-DXB-105', name: 'Qasr Fountain Downtown', city: 'Dubai', area: 'Downtown', stars: 5, score: 9.3, amenities: ['fountain view', 'spa', 'pool', 'metro nearby'], rooms: [
    { code: 'DLX', name: 'Deluxe King', board: 'Breakfast', base: 1150, refundable: true, cancelDays: 5 },
    { code: 'FV', name: 'Fountain View King', board: 'Breakfast', base: 1490, refundable: true, cancelDays: 7 } ] },
  { id: 'NV-DXB-106', name: 'Boulevard Nine Hotel', city: 'Dubai', area: 'Downtown', stars: 4, score: 8.7, amenities: ['pool', 'gym', 'metro nearby'], rooms: [
    { code: 'STD', name: 'Superior King', board: 'Room only', base: 590, refundable: true, cancelDays: 3 },
    { code: 'STD-NR', name: 'Superior King (non-refundable)', board: 'Room only', base: 515, refundable: false } ] },
  { id: 'NV-DXB-107', name: 'Canal Walk Hotel', city: 'Dubai', area: 'Business Bay', stars: 4, score: 8.4, amenities: ['pool', 'gym', 'free wifi', 'canal view'], rooms: [
    { code: 'STD', name: 'Deluxe Double', board: 'Room only', base: 450, refundable: true, cancelDays: 2 },
    { code: 'BB', name: 'Deluxe Double', board: 'Breakfast', base: 520, refundable: true, cancelDays: 2 } ] },
  { id: 'NV-DXB-108', name: 'Creekside Heritage Inn', city: 'Dubai', area: 'Deira', stars: 3, score: 8.2, amenities: ['free wifi', 'metro nearby', 'creek view'], rooms: [
    { code: 'STD', name: 'Classic Double', board: 'Breakfast', base: 240, refundable: true, cancelDays: 1 },
    { code: 'STD-NR', name: 'Classic Double (non-refundable)', board: 'Breakfast', base: 210, refundable: false } ] },
  { id: 'NV-DXB-109', name: 'Palm Crescent Retreat', city: 'Dubai', area: 'Palm Jumeirah', stars: 5, score: 9.0, amenities: ['private beach', 'spa', 'pool', 'kids club'], rooms: [
    { code: 'DLX', name: 'Deluxe Palm View', board: 'Breakfast', base: 1260, refundable: true, cancelDays: 7 },
    { code: 'VIL', name: 'Beach Villa', board: 'Half board', base: 2950, refundable: true, cancelDays: 14 } ] },
  // Abu Dhabi
  { id: 'NV-AUH-201', name: 'Corniche Pearl Hotel', city: 'Abu Dhabi', area: 'Corniche', stars: 5, score: 9.0, amenities: ['beach', 'spa', 'pool'], rooms: [
    { code: 'DLX', name: 'Deluxe Sea View', board: 'Breakfast', base: 840, refundable: true, cancelDays: 5 } ] },
  { id: 'NV-AUH-202', name: 'Yas Track Hotel', city: 'Abu Dhabi', area: 'Yas Island', stars: 4, score: 8.5, amenities: ['pool', 'theme park shuttle', 'gym'], rooms: [
    { code: 'STD', name: 'Standard King', board: 'Room only', base: 470, refundable: true, cancelDays: 3 },
    { code: 'FAM', name: 'Family Room', board: 'Breakfast', base: 720, refundable: true, cancelDays: 3 } ] },
  { id: 'NV-AUH-203', name: 'Saadiyat Shore Resort', city: 'Abu Dhabi', area: 'Saadiyat Island', stars: 5, score: 9.2, amenities: ['private beach', 'spa', 'museum shuttle'], rooms: [
    { code: 'DLX', name: 'Deluxe Garden', board: 'Breakfast', base: 1080, refundable: true, cancelDays: 7 } ] },
  // Riyadh
  { id: 'NV-RUH-301', name: 'Olaya Gate Hotel', city: 'Riyadh', area: 'Olaya', stars: 4, score: 8.6, amenities: ['gym', 'business centre', 'free wifi'], rooms: [
    { code: 'STD', name: 'Superior King', board: 'Breakfast', base: 520, refundable: true, cancelDays: 2 },
    { code: 'STD-NR', name: 'Superior King (non-refundable)', board: 'Breakfast', base: 455, refundable: false } ] },
  { id: 'NV-RUH-302', name: 'Najd Courtyard Residences', city: 'Riyadh', area: 'Al Malqa', stars: 4, score: 8.8, amenities: ['kitchenette', 'pool', 'parking'], rooms: [
    { code: '1BR', name: 'One-Bedroom Apartment', board: 'Room only', base: 610, refundable: true, cancelDays: 3 } ] },
  { id: 'NV-RUH-303', name: 'Diriyah Lantern Hotel', city: 'Riyadh', area: 'Diriyah', stars: 5, score: 9.1, amenities: ['heritage view', 'spa', 'pool'], rooms: [
    { code: 'DLX', name: 'Deluxe Courtyard', board: 'Breakfast', base: 1190, refundable: true, cancelDays: 5 } ] },
  // Jeddah
  { id: 'NV-JED-401', name: 'Red Sea Breeze Hotel', city: 'Jeddah', area: 'Corniche', stars: 4, score: 8.4, amenities: ['sea view', 'pool', 'free wifi'], rooms: [
    { code: 'STD', name: 'Superior Sea View', board: 'Breakfast', base: 480, refundable: true, cancelDays: 2 },
    { code: 'FAM', name: 'Family Suite', board: 'Breakfast', base: 760, refundable: true, cancelDays: 3 } ] },
  { id: 'NV-JED-402', name: 'Al Balad Merchant House', city: 'Jeddah', area: 'Al Balad', stars: 3, score: 8.3, amenities: ['heritage district', 'free wifi'], rooms: [
    { code: 'STD', name: 'Heritage Double', board: 'Breakfast', base: 290, refundable: true, cancelDays: 1 } ] },
  { id: 'NV-JED-403', name: 'Obhur Marina Resort', city: 'Jeddah', area: 'Obhur', stars: 5, score: 8.9, amenities: ['private beach', 'marina', 'spa'], rooms: [
    { code: 'DLX', name: 'Deluxe Lagoon', board: 'Breakfast', base: 990, refundable: true, cancelDays: 5 },
    { code: 'DLX-NR', name: 'Deluxe Lagoon (non-refundable)', board: 'Breakfast', base: 870, refundable: false } ] },
  // Makkah
  { id: 'NV-MKK-501', name: 'Ajyad Haram View Hotel', city: 'Makkah', area: 'Ajyad', stars: 5, score: 9.0, amenities: ['Haram view rooms', '3-minute walk to the Haram', 'prayer room', 'free wifi'], rooms: [
    { code: 'DLX', name: 'Deluxe Double, city view', board: 'Breakfast', base: 980, refundable: true, cancelDays: 5 },
    { code: 'HV', name: 'Haram View Double', board: 'Breakfast', base: 1620, refundable: true, cancelDays: 7 },
    { code: 'QUAD', name: 'Quad Room', board: 'Breakfast', base: 1380, refundable: true, cancelDays: 7 } ] },
  { id: 'NV-MKK-502', name: 'Ibrahim Khalil Towers', city: 'Makkah', area: 'Ibrahim Al Khalil', stars: 4, score: 8.5, amenities: ['8-minute walk to the Haram', 'family rooms', 'free wifi'], rooms: [
    { code: 'STD', name: 'Standard Double', board: 'Room only', base: 520, refundable: true, cancelDays: 3 },
    { code: 'STD-NR', name: 'Standard Double (non-refundable)', board: 'Room only', base: 455, refundable: false },
    { code: 'QUAD', name: 'Quad Room', board: 'Breakfast', base: 790, refundable: true, cancelDays: 3 } ] },
  { id: 'NV-MKK-503', name: 'Jabal Omar Pilgrim Suites', city: 'Makkah', area: 'Jabal Omar', stars: 5, score: 9.2, amenities: ['5-minute walk to the Haram', 'suites with kitchenette', 'concierge'], rooms: [
    { code: '1BR', name: 'One-Bedroom Suite', board: 'Breakfast', base: 1450, refundable: true, cancelDays: 7 } ] },
  { id: 'NV-MKK-504', name: 'Aziziyah Garden Hotel', city: 'Makkah', area: 'Aziziyah', stars: 3, score: 8.1, amenities: ['free Haram shuttle', 'family rooms', 'parking'], rooms: [
    { code: 'STD', name: 'Standard Twin', board: 'Breakfast', base: 290, refundable: true, cancelDays: 2 },
    { code: 'QUAD', name: 'Quad Room', board: 'Breakfast', base: 430, refundable: true, cancelDays: 2 } ] }
];

const CITIES = [...new Set(HOTELS.map(h => h.city))];
// Other spellings people use for a city.
const CITY_ALIASES = { mecca: 'Makkah', makka: 'Makkah', 'makkah al mukarramah': 'Makkah', jedda: 'Jeddah', jiddah: 'Jeddah', 'ar riyadh': 'Riyadh', 'abudhabi': 'Abu Dhabi' };

module.exports = { HOTELS, CITIES, CITY_ALIASES, SUPPLIER: 'Nuvo Bedbank', CURRENCY: 'AED' };
