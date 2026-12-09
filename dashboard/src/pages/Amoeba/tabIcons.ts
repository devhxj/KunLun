const businessIcons = new Map([
  ["core", "📊"],
  ["oil", "⛽"],
  ["nonoil", "🛒"],
  ["energy", "⚡"],
  ["finance", "🧾"],
  ["pay", "💰"],
]);

export const defaultTabIcon = "📋";
export const tabIconOptions = [
  defaultTabIcon,
  ...businessIcons.values(),
  "📈",
  "📦",
  "🏪",
  "🏢",
  "🚚",
  "🎯",
  "👥",
  "🔧",
  "🗓️",
];

export function boardTabIcon(id: string, icon?: string | null) {
  return icon || businessIcons.get(id) || defaultTabIcon;
}
