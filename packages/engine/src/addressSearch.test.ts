import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normaliseCountries, looksLikePostcode, addressStyleOf, suggestAllowed, addressRequestUrl,
  nominatimHit, photonHit, readAddressHits, filterHits, hitDetail, addressCacheKey,
} from "./addressSearch.js";

test("country codes: two letters, lower case, once each, however they were typed", () => {
  assert.deepEqual(normaliseCountries("IN, us ;gb|IN  de"), ["in", "us", "gb", "de"]);
  assert.deepEqual(normaliseCountries(["IN", "India", "U", 7, "fr"]), ["in", "fr"]);
  assert.deepEqual(normaliseCountries(undefined), []);
  assert.equal(normaliseCountries(Array.from({ length: 40 }, (_, i) => String.fromCharCode(97 + (i % 26)) + String.fromCharCode(97 + Math.floor(i / 26)))).length, 20);
});

test("a postal code on its own is recognised across formats; an address is not", () => {
  for (const p of ["110001", "SW1A 2AA", "90210", "90210-1234", "K1A 0B1", "1012 AB", "75008", "400 020"]) assert.equal(looksLikePostcode(p), true, p);
  for (const p of ["10 Downing Street", "London", "12", "Marine Drive Mumbai 400020", "221B Baker Street London", ""]) assert.equal(looksLikePostcode(p), false, p);
});

test("the style is what was declared, else read from the address of the service", () => {
  assert.equal(addressStyleOf("https://example.org/search"), "nominatim");
  assert.equal(addressStyleOf("https://photon.example.org/api"), "photon");
  assert.equal(addressStyleOf("https://geo.example.org/api/"), "photon");
  assert.equal(addressStyleOf("https://geo.example.org/api", "nominatim"), "nominatim");
  assert.equal(addressStyleOf("https://example.org/search", "PHOTON"), "photon");
  assert.equal(addressStyleOf("not a url"), "nominatim");
});

test("suggestions while typing are off against the public OpenStreetMap instance, on elsewhere, and the setting overrides", () => {
  assert.equal(suggestAllowed("https://nominatim.openstreetmap.org/search"), false);
  assert.equal(suggestAllowed("https://NOMINATIM.openstreetmap.org/search"), false);
  assert.equal(suggestAllowed("https://geo.example.org/v1/autocomplete"), true);
  assert.equal(suggestAllowed("fake:"), true);
  assert.equal(suggestAllowed("https://nominatim.openstreetmap.org/search", "on"), true);
  assert.equal(suggestAllowed("https://geo.example.org/search", "off"), false);
  assert.equal(suggestAllowed("nonsense"), false);
});

test("a Nominatim-style request carries the text, the countries and the language", () => {
  const u = addressRequestUrl("https://geo.example.org/search?source=x", "nominatim", { q: "  10 Downing  ", countries: ["GB", "ie"], lang: "en", limit: 5 }, { key: "k1", email: "ops@example.org" });
  assert.equal(u.searchParams.get("q"), "10 Downing");
  assert.equal(u.searchParams.get("format"), "jsonv2");
  assert.equal(u.searchParams.get("addressdetails"), "1");
  assert.equal(u.searchParams.get("limit"), "5");
  assert.equal(u.searchParams.get("countrycodes"), "gb,ie");
  assert.equal(u.searchParams.get("accept-language"), "en");
  assert.equal(u.searchParams.get("key"), "k1");
  assert.equal(u.searchParams.get("email"), "ops@example.org");
  assert.equal(u.searchParams.get("source"), "x", "what the configured address already carried is kept");
});

test("a postal code in a one-country question is asked AS a postal code; otherwise as free text", () => {
  const one = addressRequestUrl("https://geo.example.org/search", "nominatim", { q: "110001", countries: ["in"] }, { structured: true });
  assert.equal(one.searchParams.get("postalcode"), "110001");
  assert.equal(one.searchParams.get("q"), null);
  assert.equal(one.searchParams.get("countrycodes"), "in");
  const two = addressRequestUrl("https://geo.example.org/search", "nominatim", { q: "110001", countries: ["in", "us"] }, { structured: true });
  assert.equal(two.searchParams.get("q"), "110001", "two countries: the code could be either's, so it stays free text");
  const none = addressRequestUrl("https://geo.example.org/search", "nominatim", { q: "110001" }, { structured: true });
  assert.equal(none.searchParams.get("q"), "110001");
  const street = addressRequestUrl("https://geo.example.org/search", "nominatim", { q: "10 Downing Street", countries: ["gb"] }, { structured: true });
  assert.equal(street.searchParams.get("q"), "10 Downing Street");
  const plain = addressRequestUrl("https://geo.example.org/search", "nominatim", { q: "110001", countries: ["in"] });
  assert.equal(plain.searchParams.get("q"), "110001", "the fallback request");
});

test("a Photon-style request asks for more when countries are limited, and only sends a language the index carries", () => {
  const u = addressRequestUrl("https://photon.example.org/api", "photon", { q: "Marine Drive", countries: ["in"], lang: "hi", limit: 6 });
  assert.equal(u.searchParams.get("q"), "Marine Drive");
  assert.equal(u.searchParams.get("limit"), "18");
  assert.equal(u.searchParams.get("lang"), null);
  assert.equal(u.searchParams.get("format"), null);
  assert.equal(addressRequestUrl("https://photon.example.org/api", "photon", { q: "Berlin", lang: "de" }).searchParams.get("lang"), "de");
  assert.equal(addressRequestUrl("https://photon.example.org/api", "photon", { q: "Berlin" }).searchParams.get("limit"), "6");
});

test("the text sent is cut to 200 characters and the limit kept between 1 and 10", () => {
  const u = addressRequestUrl("https://geo.example.org/search", "nominatim", { q: "x".repeat(500), limit: 99 });
  assert.equal(u.searchParams.get("q")!.length, 200);
  assert.equal(u.searchParams.get("limit"), "10");
});

test("a Nominatim row becomes a hit with its parts; a row without coordinates is dropped", () => {
  const h = nominatimHit({ lat: "51.5034", lon: "-0.1276", display_name: "10 Downing Street, London, SW1A 2AA, United Kingdom", address: { house_number: "10", road: "Downing Street", city: "London", state: "England", postcode: "SW1A 2AA", country: "United Kingdom", country_code: "GB" } });
  assert.deepEqual(h, { formatted: "10 Downing Street, London, SW1A 2AA, United Kingdom", lat: 51.5034, lng: -0.1276, line1: "10 Downing Street", city: "London", region: "England", country: "United Kingdom", postal: "SW1A 2AA", countryCode: "gb" });
  assert.equal(nominatimHit({ display_name: "nowhere" }), null);
  assert.equal(nominatimHit({ lat: "abc", lon: "1" }), null);
  assert.equal(nominatimHit({ lat: "95", lon: "1" }), null, "outside the globe");
  assert.equal(nominatimHit(null), null);
  assert.equal(nominatimHit({ lat: "1", lon: "2", address: { village: "Kasol", county: "Kullu" } })!.city, "Kasol");
});

test("a Photon feature becomes a hit, its one line built from the parts without repeats", () => {
  const h = photonHit({ geometry: { coordinates: [72.8236, 18.9432] }, properties: { name: "Marine Drive", street: "Marine Drive", city: "Mumbai", state: "Maharashtra", postcode: "400020", country: "India", countrycode: "IN" } });
  assert.equal(h!.formatted, "Marine Drive, Mumbai 400020, Maharashtra, India");
  assert.equal(h!.lat, 18.9432); assert.equal(h!.lng, 72.8236);
  assert.equal(h!.countryCode, "in"); assert.equal(h!.postal, "400020"); assert.equal(h!.line1, "Marine Drive");
  const house = photonHit({ geometry: { coordinates: [13.4, 52.5] }, properties: { housenumber: "1", street: "Unter den Linden", city: "Berlin", postcode: "10117", country: "Germany", countrycode: "DE" } });
  assert.equal(house!.formatted, "1 Unter den Linden, Berlin 10117, Germany");
  assert.equal(photonHit({ geometry: { coordinates: [1] }, properties: { name: "x" } }), null);
  assert.equal(photonHit({ geometry: { coordinates: [1, 2] }, properties: {} }), null, "nothing to show");
  assert.equal(photonHit(undefined), null);
});

test("a provider's answer is read in its own style, and rubbish is no hits rather than an error", () => {
  assert.equal(readAddressHits("nominatim", [{ lat: "1", lon: "2", display_name: "A" }, { display_name: "B" }]).length, 1);
  assert.equal(readAddressHits("photon", { features: [{ geometry: { coordinates: [2, 1] }, properties: { name: "A" } }] }).length, 1);
  assert.deepEqual(readAddressHits("nominatim", { error: "over limit" }), []);
  assert.deepEqual(readAddressHits("photon", [1, 2]), []);
  assert.deepEqual(readAddressHits("photon", null), []);
  assert.deepEqual(readAddressHits("nominatim", [{ lat: "1", lon: "2" }]), [], "a hit with no text cannot be offered");
});

test("suggestions stay inside the allowed countries, without repeats, cut to the limit", () => {
  const hits = [
    { formatted: "A, India", lat: 1, lng: 1, countryCode: "in" },
    { formatted: "a, india", lat: 1, lng: 1, countryCode: "in" },
    { formatted: "B, France", lat: 1, lng: 1, countryCode: "fr" },
    { formatted: "C, somewhere", lat: 1, lng: 1 },
    { formatted: "D, India", lat: 1, lng: 1, countryCode: "in" },
  ];
  assert.deepEqual(filterHits(hits, { countries: ["IN"] }).map((h) => h.formatted), ["A, India", "D, India"]);
  assert.deepEqual(filterHits(hits, {}).map((h) => h.formatted), ["A, India", "B, France", "C, somewhere", "D, India"]);
  assert.equal(filterHits(hits, { limit: 2 }).length, 2);
});

test("the second line of a suggestion names the postal code first, then the place", () => {
  assert.equal(hitDetail({ formatted: "x", lat: 0, lng: 0, postal: "110001", city: "New Delhi", region: "Delhi", country: "India" }), "110001 · New Delhi · Delhi · India");
  assert.equal(hitDetail({ formatted: "x", lat: 0, lng: 0, city: "Berlin", region: "Berlin", country: "Germany" }), "Berlin · Germany");
  assert.equal(hitDetail({ formatted: "x", lat: 0, lng: 0 }), "");
});

test("the cache key separates the same text in another country, language or style", () => {
  const k = addressCacheKey("nominatim", { q: "  Main   Street ", countries: ["US"], lang: "en" });
  assert.equal(k, addressCacheKey("nominatim", { q: "main street", countries: ["us"], lang: "en" }));
  assert.notEqual(k, addressCacheKey("nominatim", { q: "main street", countries: ["ca"], lang: "en" }));
  assert.notEqual(k, addressCacheKey("nominatim", { q: "main street", countries: ["us"], lang: "fr" }));
  assert.notEqual(k, addressCacheKey("photon", { q: "main street", countries: ["us"], lang: "en" }));
});
