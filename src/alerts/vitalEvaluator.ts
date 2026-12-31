import { AlertSeverity, ClinicalAlert, NormalizedObservation } from "../models/clinical";

interface VitalThresholdRule {
  label: string;
  criticalHigh?: number;
  warningHigh?: number;
  criticalLow?: number;
  warningLow?: number;
}

const VITAL_RULES: Record<string, VitalThresholdRule> = {
  "8480-6": { label: "Systolic blood pressure", warningHigh: 140, criticalHigh: 180, warningLow: 90, criticalLow: 70 },
  "8462-4": { label: "Diastolic blood pressure", warningHigh: 90, criticalHigh: 120, warningLow: 60, criticalLow: 45 },
  "8867-4": { label: "Heart rate", warningHigh: 100, criticalHigh: 130, warningLow: 50, criticalLow: 40 },
  "59408-5": { label: "Oxygen saturation (SpO2)", warningLow: 94, criticalLow: 90 },
  "2339-0": { label: "Blood glucose", warningHigh: 180, criticalHigh: 250, warningLow: 70, criticalLow: 54 },
  "2345-7": { label: "Blood glucose", warningHigh: 180, criticalHigh: 250, warningLow: 70, criticalLow: 54 },
  "8310-5": { label: "Body temperature", warningHigh: 38.0, criticalHigh: 39.5, warningLow: 35.5, criticalLow: 34.0 },
};

function detectSeverity(value: number, rule: VitalThresholdRule): { severity: AlertSeverity; direction: "high" | "low" } | null {
  if (rule.criticalHigh !== undefined && value >= rule.criticalHigh) {
    return { severity: "critical", direction: "high" };
  }
  if (rule.criticalLow !== undefined && value <= rule.criticalLow) {
    return { severity: "critical", direction: "low" };
  }
  if (rule.warningHigh !== undefined && value >= rule.warningHigh) {
    return { severity: "warning", direction: "high" };
  }
  if (rule.warningLow !== undefined && value <= rule.warningLow) {
    return { severity: "warning", direction: "low" };
  }
  return null;
}

/**
 * Evaluates a normalized clinical observation against LOINC vital thresholds
 * and returns any triggered clinical alerts.
 */
export function evaluateObservationAlerts(obs: NormalizedObservation): ClinicalAlert[] {
  const rule = VITAL_RULES[obs.code];
  if (!rule) {
    return [];
  }

  const breach = detectSeverity(obs.value, rule);
  if (!breach) {
    return [];
  }

  return [
    {
      observationExternalId: obs.externalId,
      patientExternalId: obs.patientExternalId,
      code: obs.code,
      severity: breach.severity,
      message: `${breach.severity.toUpperCase()}: ${rule.label} ${breach.direction} (${obs.value} ${obs.unit})`,
    },
  ];
}
