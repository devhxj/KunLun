export function designExpertPath(templateName: string | null): string | null {
  switch (templateName) {
    case "amoeba-frame-designer":
      return "/amoeba?design=frame";
    case "amoeba-tab-designer":
      return "/amoeba?edit=tabs";
    default:
      return null;
  }
}
