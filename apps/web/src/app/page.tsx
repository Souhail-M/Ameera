import { redirect } from "next/navigation";

// Chat-first once chat ships (S6); until then Inbox is the working space.
export default function Home() {
  redirect("/inbox");
}
