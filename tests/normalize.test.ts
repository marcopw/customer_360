import { describe, expect, it } from "vitest";
import { canonicalEmail, jaroWinkler, normDob, normEmail, normPhone, normPostcode, soundex, splitFullName } from "@/lib/resolution/normalize";
import { canonicalFirstName, firstNamesConflict, isNickname } from "@/lib/resolution/compare";

describe("standardisation", () => {
  it("cleans emails and collapses Gmail aliases", () => {
    expect(normEmail("  John.Smith@Example.COM ")).toBe("john.smith@example.com");
    expect(canonicalEmail("j.o.h.n+outdoor@gmail.com")).toBe("john@gmail.com");
    expect(canonicalEmail("j.smith@outlook.com")).toBe("j.smith@outlook.com");
  });

  it("normalises UK phone numbers in every format to E.164 digits", () => {
    for (const raw of ["07851 977757", "+44 7851 977757", "(0)7851-977757", "447851977757"]) expect(normPhone(raw)).toBe("447851977757");
    expect(normPhone("07000000000")).toBeNull();
  });

  it("normalises postcodes and rejects placeholders", () => {
    expect(normPostcode("cf146qq")).toBe("CF14 6QQ");
    expect(normPostcode("ZZ99 9ZZ")).toBeNull();
  });

  it("reads loyalty-style names and dates", () => {
    expect(splitFullName("SMITH, John")).toEqual({ first: "John", last: "Smith" });
    expect(normDob("28/08/1977")).toBe("1977-08-28");
    expect(normDob("01/01/1900")).toBeNull();
  });

  it("has sensible string similarity", () => {
    expect(soundex("Robert")).toBe(soundex("Rupert"));
    expect(jaroWinkler("martha", "marhta")).toBeGreaterThan(0.95);
    expect(jaroWinkler("smith", "jones")).toBeLessThan(0.6);
  });

  it("understands nicknames and conflicting first names", () => {
    expect(isNickname("Bill")).toBe(true);
    expect(canonicalFirstName("Bill")).toBe(canonicalFirstName("William"));
    expect(firstNamesConflict("William", "Bill")).toBe(false);
    expect(firstNamesConflict("Sarah", "Michael")).toBe(true);
  });
});
