import { Sparkles } from "lucide-react";
import { EmptyState } from "@/components/motion";

export default function SkillsPage() {
  return (
    <EmptyState
      icon={<Sparkles className="size-6" />}
      title="Skills arrive en S8"
      hint="Génère un SKILL.md depuis un thème ou une évaluation, relis le fichier complet, puis exporte-le vers dist/."
    />
  );
}
