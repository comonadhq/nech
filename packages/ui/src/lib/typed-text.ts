export type TextFieldElement = HTMLInputElement | HTMLTextAreaElement;

const KEEPER = "nechKeepOnlyTypedText";

export const TYPED_TEXT_SCRIPT = `(function(){var typed=new WeakSet(),kinds=["textarea","text","search","url","tel","email","password","number"];function keep(f){if(typed.has(f)||kinds.indexOf(f.type)<0)return;var wish=f.getAttribute("autocomplete");if(wish&&wish!=="off")return;if(f.value!==f.defaultValue)f.value=f.defaultValue}function keepAll(){document.querySelectorAll("textarea,input").forEach(keep)}addEventListener("input",function(e){if(e.isTrusted&&e instanceof InputEvent)typed.add(e.target)},true);var parts=new MutationObserver(keepAll);parts.observe(document,{childList:true,subtree:true});addEventListener("DOMContentLoaded",function(){parts.disconnect()});["DOMContentLoaded","load","pageshow"].forEach(function(n){addEventListener(n,function(){keepAll();setTimeout(keepAll,0)})});window.${KEEPER}=keep})()`;

export function keepOnlyTypedText(field: TextFieldElement): void {
  const keep: unknown = Reflect.get(window, KEEPER);
  if (typeof keep === "function") keep(field);
}
