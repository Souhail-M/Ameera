import { listSessions } from "@/lib/chat";
import { listActiveProjects } from "@/lib/projects";
import { ChatClient } from "./chat-client";

export const dynamic = "force-dynamic";

export default async function ChatPage({ searchParams }: { searchParams: Promise<{ project?: string }> }) {
  const [{ project }, sessions, projects] = await Promise.all([searchParams, listSessions(), listActiveProjects()]);
  const initialProjectId = projects.some((p) => p.id === project) ? project! : null;
  return <ChatClient initialSessions={sessions} projects={projects} initialProjectId={initialProjectId} />;
}
