import { Component, useEffect, useRef, useState, type ReactNode } from "react";
import ContextPanel from "./Context";
import Home from "./Home";
import PlanPanel from "./Plan";
import Settings from "./Settings";
import SetupPanel from "./Setup";
import TrendsPanel from "./Trends";
import { fetchMe, fetchSetup, type Me } from "./api";

type State =
  | { phase: "loading" }
  | { phase: "anonymous" }
  | { phase: "unreachable" }
  | { phase: "authed"; me: Me };

// One crashing panel must not blank the whole app (a malformed proposal payload
// did exactly that in the reference deployment): catch render errors per view and show an
// inline error instead.
class PanelBoundary extends Component<{ name: string; children: ReactNode }, { error: string | null }> {
  state: { error: string | null } = { error: null };
  static getDerivedStateFromError(e: unknown) {
    return { error: String(e) };
  }
  render() {
    if (this.state.error) {
      return (
        <div className="panel">
          <h2>{this.props.name}</h2>
          <p className="err">This page hit an error: {this.state.error}</p>
        </div>
      );
    }
    return this.props.children;
  }
}

const VIEWS = [
  { id: "home", name: "Home" },
  { id: "plan", name: "Plan" },
  { id: "trends", name: "Trends" },
  { id: "notes", name: "Notes" },
  { id: "settings", name: "Settings" },
  { id: "setup", name: "Setup" },
] as const;

// One-colour line icons for the tabs (24px grid, drawn with the text colour).
const ICONS: Record<string, string> = {
  home: "M4 10.5 12 4l8 6.5V20h-5.5v-5.5h-5V20H4z",
  plan: "M4 6.5h16V20H4zM4 10.5h16M8.5 4v4M15.5 4v4",
  trends: "M3.5 17.5l5.5-5.5 4 4 7.5-7.5M15 8.5h5.5V14",
  notes: "M5 19.5h3.5L19 9l-3.5-3.5L5 16zM13.5 7.5l3.5 3.5",
  settings: "M4 7h9M17 7h3M4 12h3M11 12h9M4 17h11M19 17h1M15 5v4M9 10v4M17 15v4",
  setup: "M4.5 7.5l2 2 3.5-3.5M4.5 15.5l2 2 3.5-3.5M13 8h7M13 16h7",
};
const Icon = ({ id }: { id: string }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth={2}
    strokeLinecap="round" strokeLinejoin="round"><path d={ICONS[id]} /></svg>
);
type View = (typeof VIEWS)[number]["id"];

function currentView(): View {
  // Google's calendar consent comes back to "/?calendar=connected".
  if (!window.location.hash && new URLSearchParams(window.location.search).has("calendar")) return "settings";
  const id = window.location.hash.slice(1);
  return VIEWS.find((v) => v.id === id)?.id ?? "home";
}

function Views({ me }: { me: Me }) {
  const [view, setView] = useState<View>(currentView);
  // Visited views stay mounted, so a half-written note or an open review survives a switch.
  const [visited, setVisited] = useState<View[]>([view]);
  const main = useRef<HTMLElement>(null);
  // Setup has a tab until every step is done; after that it is reached from Settings.
  const [unfinished, setUnfinished] = useState(false);

  useEffect(() => {
    fetchSetup().then((s) => {
      setUnfinished(!s.complete);
      // A new install opens where the work is, unless a page was asked for.
      if (s.blockers.length > 0 && !window.location.hash && currentView() === "home") window.location.hash = "setup";
    }).catch(() => {});
  }, [view]);

  useEffect(() => {
    const onHash = () => {
      const next = currentView();
      setView(next);
      setVisited((v) => (v.includes(next) ? v : [...v, next]));
      window.scrollTo(0, 0);
      main.current?.focus({ preventScroll: true });
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const content: Record<View, ReactNode> = {
    home: <Home />,
    plan: <PlanPanel />,
    trends: <TrendsPanel />,
    notes: <ContextPanel />,
    settings: <Settings me={me} />,
    setup: <SetupPanel />,
  };
  return (
    <>
      <nav className="nav" aria-label="Main">
        <span className="brand" aria-hidden="true">J2H<b>4All</b></span>
        {VIEWS.filter((v) => v.id !== "setup" || unfinished || view === "setup").map((v) => (
          <a key={v.id} href={`#${v.id}`} aria-current={v.id === view ? "page" : undefined}>
            <Icon id={v.id} /><span>{v.name}</span>
          </a>
        ))}
      </nav>
      <main ref={main} tabIndex={-1}>
        {VIEWS.filter((v) => visited.includes(v.id)).map((v) => (
          <div key={v.id} hidden={v.id !== view}>
            {v.id !== "home" && <h1 className="view-title">{v.name}</h1>}
            <PanelBoundary name={v.name}>{content[v.id]}</PanelBoundary>
          </div>
        ))}
      </main>
    </>
  );
}

export default function App() {
  const [state, setState] = useState<State>({ phase: "loading" });

  const load = () => {
    setState({ phase: "loading" });
    fetchMe()
      .then((me) => setState(me ? { phase: "authed", me } : { phase: "anonymous" }))
      // Unreachable isn't signed out: offering sign-in there leads to a dead page.
      .catch(() => setState({ phase: "unreachable" }));
  };
  useEffect(load, []);

  if (state.phase === "authed") return <Views me={state.me} />;
  return (
    <main className="gate">
      {state.phase === "loading" && <p className="quiet">Loading…</p>}
      {state.phase === "anonymous" && (
        <>
          <h1>J2H4All</h1>
          <p>Your own endurance coach. Sign in to see today's session and the build to your race.</p>
          <a className="button" href="/auth/login">Sign in with Google</a>
        </>
      )}
      {state.phase === "unreachable" && (
        <>
          <h1>Can't reach the server</h1>
          <p>Check your connection, then try again.</p>
          <button onClick={load}>Try again</button>
        </>
      )}
    </main>
  );
}
