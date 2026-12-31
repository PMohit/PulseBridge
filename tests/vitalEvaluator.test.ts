import { evaluateObservationAlerts } from "../src/alerts/vitalEvaluator";
import { NormalizedObservation } from "../src/models/clinical";

const baseObs: NormalizedObservation = {
  externalId: "obs-1",
  patientExternalId: "pat-1",
  code: "8480-6",
  display: "Systolic blood pressure",
  value: 120,
  unit: "mmHg",
  recordedAt: "2026-12-31T08:30:00Z",
};

describe("evaluateObservationAlerts", () => {
  it("returns no alerts for normal vitals", () => {
    expect(evaluateObservationAlerts(baseObs)).toEqual([]);
  });

  it("triggers a warning alert for elevated systolic BP", () => {
    const alerts = evaluateObservationAlerts({ ...baseObs, value: 152 });
    expect(alerts).toHaveLength(1);
    expect(alerts[0].severity).toBe("warning");
    expect(alerts[0].message).toContain("WARNING");
  });

  it("triggers a critical alert for dangerously low SpO2", () => {
    const alerts = evaluateObservationAlerts({
      ...baseObs,
      code: "59408-5",
      display: "Oxygen saturation",
      value: 88,
      unit: "%",
    });
    expect(alerts).toHaveLength(1);
    expect(alerts[0].severity).toBe("critical");
    expect(alerts[0].message).toContain("CRITICAL");
  });
});
