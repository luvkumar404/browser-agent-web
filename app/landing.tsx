import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { ClerkFailed, SignInButton, SignUpButton } from "@clerk/react";
import { Icon } from "./ui";
import "../public/fonts/familjen/font.css";
import "./landing.css";

const stays = [
  { name: "Hana Ryokan", rating: 4.9, price: 168 },
  { name: "Kamo House", rating: 4.8, price: 145 },
  { name: "Arashi Onsen", rating: 4.9, price: 192 },
];
const steps = ["Searching for stays in Kyoto", "Checking guest ratings", "Comparing nightly prices"];
const samples = [
  ["compass", "Plan a trip", "Find three stays in Kyoto under $200 a night with a guest rating of 4.5 or higher."],
  ["books", "Compare prices", "Check the first five books in this catalog. List the titles and prices, cheapest first."],
  ["search", "Research a topic", "Find the three latest articles about accessibility on the MDN blog and summarize each in one sentence."],
] as const;
const questions = [
  ["Can I try a task without using AI?", "Yes. Choose Demo in the workspace to run a scripted search in a sample book catalog. Review the proposed action, approve it, then download the reading list."],
  ["What websites can I use?", "Use public pages you have permission to automate. You can limit the agent to specific sites in Run settings. Keep credentials, payment details and personal information out of your tasks."],
  ["What happens if I miss an approval?", "The run stops when the approval window closes. The default is 60 seconds. You can change it in Run settings and review the stopped run in History."],
  ["Can I share results with someone else?", "Yes. Create a read-only replay link for a completed run. It includes the task, step summaries and result. Screenshots and raw browser actions stay private. Links expire after seven days and you can revoke them sooner."],
];

function Brand() {
  return <a className="brand" href="#top" rel="home">
    <Image src="/icon.svg" width={36} height={36} alt="" />Browser Agent
  </a>;
}

function GetStarted() {
  return <SignUpButton mode="modal">
    <button className="ts-button">Get started
      <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 12h16m-7-7 7 7-7 7" />
      </svg>
    </button>
  </SignUpButton>;
}

function Preview() {
  const preview = useRef<HTMLElement>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const step = progress ?? steps.length - 1;
  const complete = step === steps.length;

  useEffect(() => {
    if (!playing) return;
    const timer = window.setTimeout(() => {
      setProgress(step + 1);
      if (step + 1 === steps.length) setPlaying(false);
    }, 1800);
    return () => window.clearTimeout(timer);
  }, [playing, step]);

  function play() {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setProgress(reduced ? steps.length : 0);
    setPlaying(!reduced);
    preview.current?.focus({ preventScroll: true });
    preview.current?.scrollIntoView({ behavior: reduced ? "instant" : "smooth", block: "center" });
  }

  return <>
    <div className="landing-actions">
      <GetStarted />
      <button className="watch" onClick={play}><Icon name="play" size={15} />Watch demo</button>
    </div>
    <section className="run-preview" ref={preview} tabIndex={-1} aria-label="Sample hotel search">
      <div className="preview-window">
        <div className="preview-bar" aria-hidden="true">
          <span className="lights"><i /><i /><i /></span>
          <span className="preview-url">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <rect x="5" y="10" width="14" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" />
            </svg>
            stays.example/kyoto
          </span>
          <span className="window-menu">•••</span>
        </div>
        <div className="preview-content">
          <div className="agent-log">
            <h2><Image src="/icon.svg" width={25} height={25} alt="" />Agent activity</h2>
            <p>Find 3 top-rated stays in Kyoto under $200 per night.</p>
            <ol>
              {steps.map((label, index) => <li key={label} aria-current={step === index ? "step" : undefined} hidden={index > step}>
                <span>{index < step ? <Icon name="check" size={14} /> : <i />}</span>{label}
              </li>)}
            </ol>
            {complete && <strong role="status">Found 3 stays from $145 a night.</strong>}
          </div>
          <div className="stay-results">
            <h2>Stays in Kyoto</h2>
            <div className="stay-grid">
              {stays.map(stay => <div className="stay" key={stay.name}>
                <div className="stay-photo" />
                <h3>{stay.name}</h3>
                <div><b>${stay.price}</b> / night <span>★ {stay.rating}</span></div>
              </div>)}
              {!complete && <div className="agent-pointer" aria-hidden="true" style={{ left: ["13%", "77%", "47%"][step] }}>
                <svg width="32" height="34" viewBox="0 0 32 34" fill="currentColor" stroke="white" strokeWidth="2.3" strokeLinejoin="round">
                  <path d="M3 3 28 14 17 18 12 30Z" />
                </svg>
                <span>Agent</span>
              </div>}
            </div>
          </div>
        </div>
        <div className="demo-controls">
          <span>Sample task</span>
          <button onClick={() => progress === null || complete ? play() : setPlaying(!playing)}>
            <Icon name={playing ? "pause" : complete ? "refresh" : "play"} size={14} />
            {playing ? "Pause" : complete ? "Replay demo" : progress === null ? "Play demo" : "Resume"}
          </button>
        </div>
      </div>
    </section>
  </>;
}

function UseCases() {
  const [active, select] = useState(0);
  return <section id="use-cases" className="landing-split prompts">
    <div>
      <h2>What would you ask?</h2>
      <div className="prompt-options">
        {samples.map(([icon, task], index) =>
          <button key={task} aria-pressed={active === index} onClick={() => select(index)}>
            <Icon name={icon} />{task}<Icon name="chevron" size={16} />
          </button>)}
      </div>
    </div>
    <blockquote aria-live="polite">“{samples[active][2]}”</blockquote>
  </section>;
}

export default function Landing() {
  const [menu, setMenu] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const firstLink = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (menu) firstLink.current?.focus({ preventScroll: true });
  }, [menu]);

  return <div className="landing" id="top">
    <div className="landscape">
      <header className="landing-header" onKeyDown={event => {
        if (event.key === "Escape" && menu) {
          setMenu(false);
          menuButton.current?.focus();
        }
      }} onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setMenu(false);
      }}>
        <Brand />
        <nav id="site-links" aria-label="Main" data-open={menu} onClick={() => setMenu(false)}>
          <a ref={firstLink} href="#how-it-works">How it works</a>
          <a href="#use-cases">Use cases</a>
          <a href="#faq">FAQ</a>
        </nav>
        <div className="landing-auth">
          <SignInButton mode="modal"><button>Log in</button></SignInButton>
          <SignUpButton mode="modal"><button className="ts-button">Sign up</button></SignUpButton>
          <button className="menu-toggle" ref={menuButton} aria-label="Navigation menu" aria-expanded={menu}
            aria-controls="site-links" onClick={() => setMenu(!menu)}><Icon name={menu ? "close" : "menu"} size={22} /></button>
        </div>
      </header>
      <ClerkFailed><p role="alert">Sign-in is unavailable. Please refresh the page to try again.</p></ClerkFailed>
      <section className="landing-hero">
        <h1>Put your browser to work.</h1>
        <p>Describe a task in plain English. Your AI agent browses the web, checks with you before acting, and brings back the results.</p>
        <Preview />
      </section>
    </div>
    <main className="landing-story">
      <section id="how-it-works" className="landing-split">
        <h2>How it works</h2>
        <div className="landing-steps">
          <h3><Icon name="browser" />Describe the task</h3>
          <p>Give the agent a goal and an optional starting URL. Tell it which details to bring back.</p>
          <h3><Icon name="live" />Follow along</h3>
          <p>Watch the browser through step-by-step screenshots. Review proposed clicks, typing and selections before they happen.</p>
          <h3><Icon name="download" />Keep the result</h3>
          <p>Read the answer in your workspace or download it as JSON.</p>
        </div>
      </section>
      <UseCases />
      <div className="landing-features">
        <section>
          <Icon name="settings" size={28} />
          <h2>Set limits for each run</h2>
          <p>Choose which sites the agent can visit, how many steps it can take and how long it should wait for approval.</p>
        </section>
        <section>
          <Icon name="clock" size={28} />
          <h2>Repeat a task on schedule</h2>
          <p>Save a task and its settings as a template. Run it once, daily or weekly, and check History for any pending approvals.</p>
        </section>
      </div>
      <section className="landing-split" id="faq">
        <h2>Frequently asked questions</h2>
        <div>{questions.map(([question, answer]) =>
          <details key={question}>
            <summary>{question}<Icon name="plus" size={21} /></summary>
            <p>{answer}</p>
          </details>)}
        </div>
      </section>
      <section className="landing-end">
        <h2>Give your agent a task.</h2>
        <GetStarted />
      </section>
    </main>
    <footer><Brand /><a href="#top">Back to top ↑</a></footer>
  </div>;
}
