import { IntakeValidationError } from "../src/mappers/fhirMapper";
import { parseHl7Message } from "../src/parsers/hl7Parser";

describe("parseHl7Message", () => {
  it("parses an HL7 v2 ORU^R01 message with PID, PV1, and multiple OBX segments", () => {
    const pv1 = Array(45).fill("");
    pv1[0] = "PV1";
    pv1[1] = "1";
    pv1[2] = "O";
    pv1[3] = "OPD-2";
    pv1[19] = "V-9001";
    pv1[44] = "20261231081500";

    const raw = [
      "MSH|^~\\&|EHR|CLINIC|PULSEBRIDGE|LAB|20261231083000||ORU^R01|MSG00042|P|2.5",
      "PID|1||PAT-7001^^^HOSP||Adhikari^Prakash||19850612|M|||Kathmandu||+977-9811111111",
      pv1.join("|"),
      "OBX|1|NM|8480-6^Systolic blood pressure^LN||162|mmHg|||||F|||20261231082000",
      "OBX|2|NM|59408-5^Oxygen saturation^LN||91|%|||||F|||20261231082000",
      "OBX|3|TX|NOTE^Clinician note||Patient reports mild dizziness||||||F",
    ].join("\r");

    const result = parseHl7Message(raw);

    expect(result.sourceFormat).toBe("hl7_v2");
    expect(result.patient).toEqual({
      externalId: "PAT-7001",
      firstName: "Prakash",
      lastName: "Adhikari",
      gender: "male",
      birthDate: "1985-06-12",
      phone: "+977-9811111111",
    });
    expect(result.encounters).toHaveLength(1);
    expect(result.encounters[0]).toMatchObject({
      externalId: "V-9001",
      encounterClass: "AMB",
      startedAt: "2026-12-31T08:15:00Z",
    });
    expect(result.observations).toHaveLength(2);
    expect(result.observations[0]).toMatchObject({
      externalId: "hl7-obs-MSG00042-1",
      encounterExternalId: "V-9001",
      code: "8480-6",
      value: 162,
      unit: "mmHg",
    });
    expect(result.observations[1]).toMatchObject({
      code: "59408-5",
      value: 91,
      unit: "%",
    });
  });

  it("rejects messages missing an MSH header", () => {
    expect(() => parseHl7Message("PID|1||PAT-1||Doe^Jane||19900101|F")).toThrow(
      IntakeValidationError,
    );
  });

  it("rejects messages missing a PID segment", () => {
    const raw = "MSH|^~\\&|EHR|CLINIC|PB|LAB|20261231083000||ADT^A01|MSG1|P|2.5";
    expect(() => parseHl7Message(raw)).toThrow(/missing a required PID segment/i);
  });
});
