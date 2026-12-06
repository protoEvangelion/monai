/**
 * Runs in <head>, before the body paints.
 *
 * The CSS token layer switches on `html.dark` / `html.light`, and the choice
 * lives in localStorage, so without this the first frame would always be dark
 * and then flip. Kept dependency-free and wrapped in try/catch: on any failure
 * we fall back to dark, which is the app's original look.
 */
export const THEME_INIT_SCRIPT = `(function(){try{
var raw=localStorage.getItem("monai-theme");
var pref="system";
if(raw){var parsed=JSON.parse(raw);pref=(parsed&&parsed.state&&parsed.state.theme)||pref;}
if(pref!=="light"&&pref!=="dark")pref="system";
var dark=pref==="dark"||(pref==="system"&&window.matchMedia("(prefers-color-scheme: dark)").matches);
var el=document.documentElement;
el.classList.toggle("dark",dark);
el.classList.toggle("light",!dark);
el.dataset.theme=dark?"dark":"light";
}catch(e){document.documentElement.classList.add("dark");}})();`;
