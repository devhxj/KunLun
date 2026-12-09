import type {
  AmoebaBusinessUnit,
  AmoebaDim,
  AmoebaOverview,
} from "../../../api/modules/amoeba";

export interface DemoPageProps {
  data: AmoebaOverview;
  dim: AmoebaDim;
  level: AmoebaBusinessUnit["level"];
  locale: "en" | "zh";
  sectionId: string;
  availableSections?: string[];
  onSection: (sectionId: string) => void;
  onMetric: (metricKey: string) => void;
  unitName: string;
  units: AmoebaBusinessUnit[];
  onUnit: (departmentId: number) => void;
}
