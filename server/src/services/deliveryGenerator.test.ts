import { generateDelivery } from "./deliveryGenerator";

const VALID_WICKET_TYPES = new Set(["bowled", "caught", "lbw", "run out"]);

describe("deliveryGenerator.generateDelivery", () => {
  it("1. 1000 deliveries fall within loose sanity bands for distribution", () => {
    const count = 1000;
    let dots = 0;
    let singlesToThrees = 0;
    let boundaries = 0;
    let wides = 0;
    let noballs = 0;
    let byesOrLegbyes = 0;
    let wickets = 0;

    for (let i = 0; i < count; i++) {
      const d = generateDelivery({ legalBallsSoFarThisOver: i % 6 });
      if (d.isWicket) {
        wickets += 1;
      } else if (d.extrasType === "WIDE") {
        wides += 1;
      } else if (d.extrasType === "NOBALL") {
        noballs += 1;
      } else if (d.extrasType === "BYE" || d.extrasType === "LEGBYE") {
        byesOrLegbyes += 1;
      } else if (d.runsBatter === 0) {
        dots += 1;
      } else if (d.runsBatter >= 1 && d.runsBatter <= 3) {
        singlesToThrees += 1;
      } else if (d.runsBatter === 4 || d.runsBatter === 6) {
        boundaries += 1;
      }
    }

    // Loose sanity bands around targets (dot 35%, 1-3 40%, 4/6 12%, wide 6%, noball 2%, bye/legbye 3%, wicket 2%)
    expect(dots / count).toBeGreaterThan(0.25);
    expect(dots / count).toBeLessThan(0.45);
    expect(singlesToThrees / count).toBeGreaterThan(0.30);
    expect(singlesToThrees / count).toBeLessThan(0.50);
    expect(boundaries / count).toBeGreaterThan(0.06);
    expect(boundaries / count).toBeLessThan(0.18);
    expect(wides / count).toBeGreaterThan(0.02);
    expect(wides / count).toBeLessThan(0.12);
    expect(noballs / count).toBeGreaterThan(0.005);
    expect(noballs / count).toBeLessThan(0.06);
    expect(byesOrLegbyes / count).toBeGreaterThan(0.005);
    expect(byesOrLegbyes / count).toBeLessThan(0.07);
    expect(wickets / count).toBeGreaterThan(0.005);
    expect(wickets / count).toBeLessThan(0.05);
  });

  it("2. WIDE and NOBALL deliveries always have runsBatter = 0 and extrasRuns >= 1", () => {
    let seenWideOrNoball = 0;
    for (let i = 0; i < 1000; i++) {
      const d = generateDelivery({ legalBallsSoFarThisOver: i % 6 });
      if (d.extrasType === "WIDE" || d.extrasType === "NOBALL") {
        seenWideOrNoball += 1;
        expect(d.runsBatter).toBe(0);
        expect(d.extrasRuns).toBeGreaterThanOrEqual(1);
      }
    }
    expect(seenWideOrNoball).toBeGreaterThan(0);
  });

  it("3. wicket deliveries always have a valid wicketType string", () => {
    let seenWicket = 0;
    for (let i = 0; i < 2000; i++) {
      const d = generateDelivery({ legalBallsSoFarThisOver: i % 6 });
      if (d.isWicket) {
        seenWicket += 1;
        expect(typeof d.wicketType).toBe("string");
        expect(VALID_WICKET_TYPES.has(d.wicketType as string)).toBe(true);
      }
    }
    expect(seenWicket).toBeGreaterThan(0);
  });
});
