import { isRecord } from "./shared";

const PAGE_KEY = "nechLostPage";

export interface LostPage {
  readonly becomesLive: () => void;
}

export const LOST_PAGE_SCRIPT = `(function(){
var isLive=false,line=null;
function make(tag,css){var part=document.createElement(tag);part.style.cssText=css;return part}
function fill(){
if(!line)return;
var words=make("p","margin:0;flex:1 1 16rem");
words.textContent="This page did not load completely. If you typed a text, copy it first, because it goes away with a new load.";
var again=make("button","min-height:44px;padding:0 16px;border:2px solid;border-radius:8px;background:ButtonFace;color:ButtonText;font:inherit;cursor:pointer");
again.type="button";
again.textContent="Load it again";
again.onclick=function(){location.reload()};
line.append(words,again)}
function show(){
if(isLive||line)return;
line=make("div","position:fixed;z-index:2147483647;top:0;left:0;right:0;display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px;padding:calc(12px + env(safe-area-inset-top, 0px)) calc(16px + env(safe-area-inset-right, 0px)) 12px calc(16px + env(safe-area-inset-left, 0px));border-bottom:2px solid;background:Canvas;color:CanvasText;color-scheme:light dark;font:16px/1.4 system-ui,sans-serif");
line.setAttribute("role","alert");
line.setAttribute("data-testid","lost-page");
document.body.append(line);
setTimeout(fill,100)}
function showSoon(){setTimeout(show,2000)}
addEventListener("error",function(e){
if(isLive||!(e.target instanceof HTMLScriptElement))return;
if(document.readyState==="complete")showSoon();else addEventListener("load",showSoon,{once:true})},true);
addEventListener("submit",function(){if(!isLive)setTimeout(show,10000)});
window.${PAGE_KEY}={becomesLive:function(){isLive=true;if(line)line.remove();line=null}}
})()`;

const isLostPage = (value: unknown): value is LostPage =>
  isRecord(value) && typeof value.becomesLive === "function";

export function tellPageIsLive(): void {
  const page: unknown = Reflect.get(window, PAGE_KEY);
  if (isLostPage(page)) page.becomesLive();
}
