/**
 * Boot splash.
 *
 * Why this exists: the app shell below renders nothing until React hydrates
 * (`mounted` in __root.tsx), so on an iPad PWA a reload showed a blank white
 * page for the whole JS download + hydrate window. A blank page on iOS looks
 * like a crash.
 *
 * So the splash is plain markup + CSS that the server renders into the initial
 * HTML. It paints with the first byte, needs no JS, and is removed by React
 * once the app has actually mounted. The CSS is inlined into <head> so it does
 * not wait on the stylesheet request.
 */

export const BOOT_SPLASH_CSS = `
html:has(.boot-splash){background:#0b0817}
.boot-splash{position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;
  padding-top:env(safe-area-inset-top,0px);
  padding-bottom:calc(env(safe-area-inset-bottom,0px) + 12px);
  background:radial-gradient(120% 90% at 50% -10%,#211543 0%,#0f0b1e 55%,#08060f 100%);
  color:#f4f4f5;overflow:hidden;opacity:1;transition:opacity .42s ease,visibility .42s ease;
  -webkit-user-select:none;user-select:none}
.boot-splash[data-phase="out"]{opacity:0;visibility:hidden;pointer-events:none}
.boot-splash *{box-sizing:border-box}
.bs-glow{position:absolute;border-radius:50%;filter:blur(70px);opacity:.55;will-change:transform}
.bs-glow-a{width:52vmin;height:52vmin;left:-8vmin;top:-10vmin;background:#6366f1;animation:bs-drift 16s ease-in-out infinite}
.bs-glow-b{width:46vmin;height:46vmin;right:-8vmin;bottom:-12vmin;background:#a855f7;animation:bs-drift-alt 20s ease-in-out infinite}
.bs-grid{position:absolute;inset:-40%;background-image:linear-gradient(rgba(255,255,255,.055) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.055) 1px,transparent 1px);
  background-size:44px 44px;transform:perspective(700px) rotateX(58deg);mask-image:radial-gradient(55% 55% at 50% 45%,#000 0%,transparent 72%);
  -webkit-mask-image:radial-gradient(55% 55% at 50% 45%,#000 0%,transparent 72%);animation:bs-grid 14s linear infinite}
.bs-center{position:relative;display:flex;flex-direction:column;align-items:center;gap:22px}
.bs-mark{position:relative;height:88px;width:88px;display:grid;place-items:center}
.bs-mark-ring{position:absolute;inset:-16px;border-radius:32px;
  background:conic-gradient(from 0deg,transparent 0%,rgba(129,140,248,.85) 25%,rgba(192,132,252,.9) 50%,transparent 72%);
  filter:blur(12px);opacity:.75;animation:bs-spin 2.4s linear infinite}
.bs-mark-tile{position:relative;height:88px;width:88px;border-radius:24px;display:grid;place-items:center;
  background:linear-gradient(140deg,#6366f1 0%,#8b5cf6 55%,#a855f7 100%);
  box-shadow:0 22px 48px -18px rgba(99,102,241,.95),inset 0 1px 0 rgba(255,255,255,.35);
  animation:bs-breathe 2.6s ease-in-out infinite}
.bs-mark-tile svg{width:56px;height:56px;display:block}
.bs-mark-tile polyline,.bs-mark-tile path{fill:none;stroke:#fff;stroke-width:2.6;stroke-linecap:round;stroke-linejoin:round;
  stroke-dasharray:52;stroke-dashoffset:52;animation:bs-draw 1.8s ease-in-out infinite}
.bs-mark-tile circle{fill:#fff;opacity:0;animation:bs-spark 1.8s ease-in-out infinite}
.bs-word{font:800 2.15rem/1 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;letter-spacing:-.04em;
  background:linear-gradient(100deg,#c7d2fe 0%,#ffffff 22%,#a855f7 46%,#6366f1 68%,#c7d2fe 100%);
  background-size:250% 100%;-webkit-background-clip:text;background-clip:text;color:transparent;
  animation:bs-shimmer 3.2s linear infinite}
.bs-bar{position:relative;height:4px;width:min(190px,46vw);border-radius:999px;overflow:hidden;background:rgba(255,255,255,.1)}
.bs-bar span{position:absolute;inset:0;width:42%;border-radius:999px;
  background:linear-gradient(90deg,transparent,#818cf8 35%,#e9d5ff 55%,transparent);
  animation:bs-sweep 1.35s cubic-bezier(.55,.1,.35,.9) infinite}
.bs-caption{font:600 .72rem/1 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;letter-spacing:.3em;
  text-transform:uppercase;color:rgba(244,244,245,.42);animation:bs-pulse 2.2s ease-in-out infinite}
@keyframes bs-drift{0%,100%{transform:translate3d(0,0,0) scale(1)}50%{transform:translate3d(6vmin,4vmin,0) scale(1.12)}}
@keyframes bs-drift-alt{0%,100%{transform:translate3d(0,0,0) scale(1.05)}50%{transform:translate3d(-6vmin,-5vmin,0) scale(.92)}}
@keyframes bs-grid{from{background-position:0 0,0 0}to{background-position:0 44px,44px 0}}
@keyframes bs-spin{to{transform:rotate(360deg)}}
@keyframes bs-breathe{0%,100%{transform:scale(1);box-shadow:0 22px 48px -18px rgba(99,102,241,.95),inset 0 1px 0 rgba(255,255,255,.35)}
  50%{transform:scale(1.045);box-shadow:0 26px 58px -16px rgba(168,85,247,1),inset 0 1px 0 rgba(255,255,255,.45)}}
@keyframes bs-draw{0%{stroke-dashoffset:52}55%,100%{stroke-dashoffset:0}}
@keyframes bs-shimmer{to{background-position:-250% 0}}
@keyframes bs-sweep{0%{transform:translateX(-115%)}100%{transform:translateX(255%)}}
@keyframes bs-pulse{0%,100%{opacity:.35}50%{opacity:.85}}
@keyframes bs-spark{0%,40%{opacity:0;transform:scale(.4)}60%,100%{opacity:1;transform:scale(1)}}
@media (prefers-reduced-motion:reduce){
  .bs-glow,.bs-mark-ring,.bs-mark-tile,.bs-mark-tile polyline,.bs-word,.bs-grid{animation:none}
  .bs-mark-tile polyline,.bs-mark-tile path{stroke-dashoffset:0}
  .bs-mark-tile circle{opacity:1}
  .bs-bar span{animation-duration:2.4s}
  .boot-splash{transition:none}
}
`.trim();

export function BootSplash({ phase }: { phase: "in" | "out" }) {
  return (
    <div
      className="boot-splash"
      data-phase={phase}
      role="status"
      aria-live="polite"
      aria-label="Loading Monai"
    >
      <div className="bs-grid" aria-hidden="true" />
      <div className="bs-glow bs-glow-a" aria-hidden="true" />
      <div className="bs-glow bs-glow-b" aria-hidden="true" />
      <div className="bs-center">
        <div className="bs-mark" aria-hidden="true">
          <div className="bs-mark-ring" />
          <div className="bs-mark-tile">
            <svg viewBox="0 0 32 32">
              <polyline points="6,23 12.5,15.5 18,20.5 25.5,9.5" />
              <polyline points="20.9,10.6 25.5,9.5 24.4,14.1" />
              <circle cx="7.4" cy="8.6" r="2" />
            </svg>
          </div>
        </div>
        <div className="bs-word">MONAI</div>
        <div className="bs-bar" aria-hidden="true">
          <span />
        </div>
        <div className="bs-caption">Loading your dashboard</div>
      </div>
    </div>
  );
}
