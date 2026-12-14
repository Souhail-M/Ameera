import { Library } from "lucide-react";
import { EmptyState } from "@/components/motion";

export default function LibraryPage() {
  return (
    <EmptyState
      icon={<Library className="size-6" />}
      title="Library arrive en S5"
      hint="Fiches entités avec leurs claims datées, thèmes et comparaisons. Elles se rempliront à partir des sources acceptées."
    />
  );
}
