import * as LucideIcons from "lucide-react";
import type { LucideProps } from "lucide-react";

export function DynamicToolIcon({
  name,
  ...props
}: { name: string } & LucideProps) {
  const iconsMap = LucideIcons as unknown as Record<
    string,
    React.ComponentType<LucideProps>
  >;
  const IconComp = iconsMap[name] ?? LucideIcons.FileText;
  return <IconComp {...props} />;
}
