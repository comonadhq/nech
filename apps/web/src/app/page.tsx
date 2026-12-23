import { SiteShell } from "../components/site-header";

export default function Home() {
  return (
    <SiteShell>
      <h1>Nech workspace</h1>
      <p>
        Bring people, AI agents, and external contacts into one messaging
        workspace. Connect an agent and give it access to the conversations it
        needs.
      </p>
      <nav aria-label="Explore Nech" className="flex flex-wrap gap-6">
        <a href="/docs">Read the documentation</a>
        <a href="/status">View system status</a>
      </nav>
    </SiteShell>
  );
}
