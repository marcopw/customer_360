import { describe, expect, it } from "vitest";
import { canonicalEmail, jaroWinkler, normCity, normDob, normEmail, normPhone, normPostcode, postcodeArea, soundex, splitFullName, surnameKey } from "@/lib/resolution/normalize";
import { canonicalFirstName, firstNamesConflict, isNickname } from "@/lib/resolution/compare";

describe("standardisation", () => {
  it("cleans emails and collapses Gmail aliases", async () => {
    expect(normEmail("  Jan.Jansen@Example.NL ")).toBe("jan.jansen@example.nl");
    expect(canonicalEmail("j.a.n+outdoor@gmail.com")).toBe("jan@gmail.com");
    expect(canonicalEmail("j.jansen@outlook.com")).toBe("j.jansen@outlook.com");
  });

  it("normalises Dutch, Belgian and German mobile numbers to E.164 digits", async () => {
    for (const raw of ["06 12345678", "+31 6 1234 5678", "0031-612345678", "31612345678"]) expect(normPhone(raw)).toBe("31612345678");
    expect(normPhone("0470 12 34 56")).toBe("32470123456");
    expect(normPhone("+49 151 23456789")).toBe("4915123456789");
    expect(normPhone("0600000000")).toBeNull();
  });

  it("normalises postcodes per country and rejects placeholders", async () => {
    expect(normPostcode("1012ab")).toBe("1012 AB");
    expect(normPostcode("NL-1012 AB")).toBe("1012 AB");
    expect(normPostcode("B-2000")).toBe("2000");
    expect(normPostcode("D-50667")).toBe("50667");
    expect(normPostcode("9999 ZZ")).toBeNull();
    expect(postcodeArea("1012 AB")).toBe("NL-1012");
    expect(postcodeArea("50667")).toBe("DE-50667");
  });

  it("reads loyalty-style names, particles and dates", async () => {
    expect(splitFullName("JANSEN, Jan")).toEqual({ first: "Jan", last: "Jansen" });
    expect(splitFullName("MEER, Jan van der")).toEqual({ first: "Jan", last: "van der Meer" });
    expect(surnameKey("Van der Meer")).toBe(surnameKey("vander Meer"));
    expect(surnameKey("Müller")).toBe(surnameKey("Mueller"));
    expect(normDob("28-08-1977")).toBe("1977-08-28");
    expect(normDob("28.08.1977")).toBe("1977-08-28");
    expect(normDob("01/01/1900")).toBeNull();
  });

  it("maps city aliases to one spelling", async () => {
    expect(normCity("The Hague")).toBe("Den Haag");
    expect(normCity("'s-Gravenhage")).toBe("Den Haag");
    expect(normCity("Koeln")).toBe("Köln");
  });

  it("has sensible string similarity", async () => {
    expect(soundex("Robert")).toBe(soundex("Rupert"));
    expect(jaroWinkler("martha", "marhta")).toBeGreaterThan(0.95);
    expect(jaroWinkler("jansen", "bakker")).toBeLessThan(0.6);
  });

  it("understands call names and conflicting first names", async () => {
    expect(isNickname("Jan")).toBe(true);
    expect(canonicalFirstName("Jan")).toBe(canonicalFirstName("Johannes"));
    expect(firstNamesConflict("Johannes", "Jan")).toBe(false);
    expect(firstNamesConflict("Sanne", "Pieter")).toBe(true);
  });
});
