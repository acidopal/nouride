/**
 * The engine's scripts in an artifact's page, one for each way it is served to a member: for editing (below), and to
 * run (`previewScript`). Both speak to the dashboard's page over one channel, whose id is in every message.
 *
 * For editing it is the one script that runs there (by its nonce; the page's own do not), first in the document,
 * before any byte of the page.
 *
 * Nothing is marked until an element is picked (`artifact-script-pick.ts`: one outline, one bar with Ask and Edit
 * words). Edit words makes that element, where it has a `data-mid` and no mask or script behind its words, editable as
 * plain text (an SVG `<text>` through an input laid over its box, as SVG has no editable text of its own), and tells
 * the dashboard each change: the element's id, its words by slot
 * before and after, and the script that computed it where `data-computed` names one. Every message carries the
 * channel id the dashboard put in the address, written into this script's text and not into an attribute. The DOM
 * functions it uses are taken from the prototypes as it starts, so a `<form name="querySelectorAll">` in the page
 * replaces nothing it calls. An element marked `data-nr-masked` (it holds a stored secret) is left alone. Nothing of the
 * page is pressed or followed here: its clicks, links, forms and activation keys are stopped, and the mark of the
 * script's own elements, `data-nr-ui`, is taken off any element of the page that carries it before anything is
 * drawn, so none passes for the script's. What the script draws over the page (the outline, the bar, the pins, the
 * field over an SVG's text) is in a closed shadow root in the top layer, out of reach of the page's styles.
 *
 * A page made from what Preview drew is shown as it was left: a canvas gets its picture back from `data-nr-drawn` (a PNG
 * in the attribute, nothing loaded), the window its scroll from `data-nr-scroll`. Sources' outline of a figure
 * (`data-source`) is drawn here as it is in Preview.
 */

import { PICK } from "./artifact-script-pick.ts";

/**
 * A figure Sources points at, in both scripts: a ring that hugs it and a light wash over it. The ring reaches 2px past
 * the figure's own box and no further: one set off from the figure lay over the small label a figure stands under.
 */
const LIT = "[data-nr-lit]{outline:2px solid #f97316!important;outline-offset:0!important;box-shadow:inset 0 0 0 999px rgba(249,115,22,.14)!important}";

/** A channel id as the dashboard makes one: what goes into the script's text, so nothing else may. */
export const CHANNEL = /^[a-z0-9]{16,64}$/;

const BODY = String.raw`(function(){
"use strict";
var W=window,P=W.parent,D=document,DP=Document.prototype,EP=Element.prototype,NP=Node.prototype;
var g=function(o,k){return Object.getOwnPropertyDescriptor(o,k).get};
var qsa=DP.querySelectorAll,closest=EP.closest,getA=EP.getAttribute,setA=EP.setAttribute,hasA=EP.hasAttribute,box=EP.getBoundingClientRect;
var kids=g(NP,"childNodes"),type=g(NP,"nodeType"),ns=g(EP,"namespaceURI"),local=g(EP,"localName");
var dataGet=g(CharacterData.prototype,"data"),dataSet=Object.getOwnPropertyDescriptor(CharacterData.prototype,"data").set;
var contains=NP.contains,on=EventTarget.prototype.addEventListener,prevent=Event.prototype.preventDefault,make=DP.createElement,append=NP.appendChild,before=NP.insertBefore,remove=EP.remove;
var bodyOf=g(DP,"body"),headOf=g(DP,"head"),valueGet=g(HTMLInputElement.prototype,"value"),valueSet=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set;
var SVG="http://www.w3.org/2000/svg",said={},focusEl=HTMLElement.prototype.focus,remA=EP.removeAttribute,into=EP.scrollIntoView;
function lit(id){var l=qsa.call(D,"[data-nr-lit]"),i,first=null;for(i=0;i<l.length;i++)remA.call(l[i],"data-nr-lit");if(id===null)return;
l=qsa.call(D,"[data-source]");for(i=0;i<l.length;i++)if(getA.call(l[i],"data-source")===id){setA.call(l[i],"data-nr-lit","");first=first||l[i]}if(first)into.call(first,{block:"center",inline:"nearest"})}
function redraw(c){var u=getA.call(c,"data-nr-drawn");remA.call(c,"data-nr-drawn");if(u.indexOf("data:image/png;base64,")!==0)return;
var im=new Image();im.onload=function(){try{c.getContext("2d").drawImage(im,0,0)}catch(x){}};im.src=u}
function rescroll(){var s=/^(\d{1,7}),(\d{1,7})$/.exec(getA.call(D.documentElement,"data-nr-scroll")||"");if(s)W.scrollTo(+s[1],+s[2])}
function canWords(el){var n=local.call(el);return !!getA.call(el,"data-mid")&&!hasA.call(el,"data-nr-masked")&&!hasA.call(el,"data-nr-scripted")&&(ns.call(el)!==SVG||n==="text"||n==="tspan")}
function edit(el){if(ns.call(el)===SVG){overlay(el);return}setA.call(el,"contenteditable","plaintext-only");setA.call(el,"spellcheck","true");focusEl.call(el)}
function tell(m){m.nrArtifact=CH;P.postMessage(m,"*")}
function words(el){var out=[""],list=kids.call(el);for(var i=0;i<list.length;i++){var t=type.call(list[i]);if(t===1)out.push("");else if(t===3)out[out.length-1]+=dataGet.call(list[i])}return out}
function report(el){var id=getA.call(el,"data-mid");if(!id||hasA.call(el,"data-nr-masked"))return;var now=words(el),was=said[id];if(!was)return;
if(now.length!==was.before.length){tell({kind:"broken",id:id});return}
if(JSON.stringify(now)===JSON.stringify(was.last))return;was.last=now;tell({kind:"edit",id:id,before:was.before,after:now,computed:getA.call(el,"data-computed")})}
function within(host){var list=qsa.call(D,"[data-mid]");for(var i=0;i<list.length;i++){var el=list[i];if(el===host||contains.call(host,el))report(el)}}
function overlay(el){var id=getA.call(el,"data-mid"),r=box.call(el),w=words(el),slot=-1;
for(var i=0;i<w.length;i++)if(w[i].trim()){if(slot>=0)return;slot=i}if(slot<0)return;
var input=make.call(D,"input");valueSet.call(input,w[slot]);setA.call(input,"data-nr-ui","");setA.call(input,"style","position:fixed;z-index:2147483647;pointer-events:auto;left:"+r.left/K+"px;top:"+r.top/K+"px;width:"+Math.max(80,r.width/K+24)+"px;height:"+Math.max(22,r.height/K+6)+"px;font:14px system-ui;padding:2px 4px;border:2px solid #f97316;border-radius:6px;background:#fff;color:#111");
append.call(layer(),input);input.focus();
var done=function(){var list=kids.call(el),k=0,first=true,v=valueGet.call(input);for(var j=0;j<list.length;j++){var t=type.call(list[j]);if(t===1){k++;continue}if(t===3&&k===slot){dataSet.call(list[j],first?v:"");first=false}}remove.call(input);report(el)};
on.call(input,"keydown",function(e){if(e.key==="Enter"){prevent.call(e);done()}if(e.key==="Escape"){prevent.call(e);remove.call(input)}});on.call(input,"blur",done)}
`+PICK+String.raw`function start(){var own=qsa.call(D,"[data-nr-ui]"),k;for(k=0;k<own.length;k++)remA.call(own[k],"data-nr-ui");
var first=make.call(D,"style"),head=headOf.call(D)||D.documentElement;first.textContent="@layer nr"+Math.random().toString(36).slice(2)+"{[data-nr-layer]::backdrop{display:none!important}}";before.call(head,first,kids.call(head)[0]||null);
var css=make.call(D,"style");css.textContent="[contenteditable]{cursor:text}[contenteditable]:focus{outline:2px solid #f97316}[data-computed]{outline-color:rgba(202,138,4,.9)!important}${LIT}";append.call(headOf.call(D)||D.documentElement,css);
var drawn=qsa.call(D,"canvas[data-nr-drawn]");for(k=0;k<drawn.length;k++)redraw(drawn[k]);rescroll();on.call(W,"load",rescroll);
on.call(W,"message",function(e){var d=e.data;if(e.source!==P||!d||d.nrArtifact!==CH)return;if(d.kind==="outline")lit(typeof d.source==="string"?d.source:null)});
var list=qsa.call(D,"[data-mid]"),count=0;
for(var i=0;i<list.length;i++){var el=list[i];if(!canWords(el))continue;var id=getA.call(el,"data-mid"),w=words(el);said[id]={before:w,last:w};count++}
on.call(D,"input",function(e){var host=closest.call(e.target,"[contenteditable]");if(host)within(host)},true);
on.call(D,"focusout",function(e){var host=e.target&&type.call(e.target)===1?closest.call(e.target,"[contenteditable]"):null;if(host)within(host)},true);
on.call(D,"keydown",function(e){if(e.key==="Enter"&&e.target&&type.call(e.target)===1&&closest.call(e.target,"[contenteditable]"))prevent.call(e)},true);
pickStart();
on.call(D,"drop",function(e){prevent.call(e)},true);on.call(D,"dragover",function(e){prevent.call(e)},true);
on.call(D,"focusin",function(e){var t=e.target,el=t&&type.call(t)===1?closest.call(t,"[data-computed]"):null;if(el)tell({kind:"computed",id:getA.call(el,"data-mid"),script:getA.call(el,"data-computed")})},true);
tell({kind:"ready",count:count})}
if(D.readyState==="loading")on.call(D,"DOMContentLoaded",start);else start()})();`;

/**
 * The engine's script in a page served to run (Preview): first in the document, before the page's own. It tells the
 * dashboard which page of the folder is shown, and when asked hands over the page as it is drawn now, so the page for
 * editing can show the screen Preview left: the document written out, each canvas with a picture of what was drawn on
 * it, each field with what was typed in it (never a password or a file), and where it was scrolled to. It outlines
 * the element a figure of Sources names.
 *
 * The page's own scripts run beside it here, so nothing it says is believed: what it hands over is served only as a
 * page for editing, where no script of the page runs, and the words an edit changes are checked against the file.
 */
const PREVIEW_BODY = String.raw`(function(){
"use strict";
var W=window,P=W.parent,D=document,DP=Document.prototype,EP=Element.prototype,NP=Node.prototype;
var g=function(o,k){return Object.getOwnPropertyDescriptor(o,k).get};
var qsa=DP.querySelectorAll,eqsa=EP.querySelectorAll,getA=EP.getAttribute,setA=EP.setAttribute,remA=EP.removeAttribute,remove=EP.remove,clone=NP.cloneNode,outer=g(EP,"outerHTML");
var on=EventTarget.prototype.addEventListener,src=g(MessageEvent.prototype,"source"),data=g(MessageEvent.prototype,"data"),rootOf=g(DP,"documentElement"),headOf=g(DP,"head"),make=DP.createElement,append=NP.appendChild,into=EP.scrollIntoView;
var me=D.currentScript;if(me)remove.call(me);
function tell(m){m.nrArtifact=CH;P.postMessage(m,"*")}
function drawn(){var c=clone.call(rootOf.call(D),true),i,a=qsa.call(D,"canvas"),b=eqsa.call(c,"canvas");
for(i=0;i<a.length&&i<b.length;i++){try{var u=a[i].toDataURL("image/png");if(u.length<400000)setA.call(b[i],"data-nr-drawn",u)}catch(x){}}
a=qsa.call(D,"input,textarea,option");b=eqsa.call(c,"input,textarea,option");
if(a.length===b.length)for(i=0;i<a.length;i++){var x=a[i],y=b[i],n=x.localName,t=x.type;
if(n==="input"&&(t==="checkbox"||t==="radio")){if(x.checked)setA.call(y,"checked","");else remA.call(y,"checked")}
else if(n==="input"&&t!=="file"&&t!=="password")setA.call(y,"value",x.value);
else if(n==="textarea")y.textContent=x.value;
else if(n==="option"){if(x.selected)setA.call(y,"selected","");else remA.call(y,"selected")}}
b=eqsa.call(c,"[data-nr-lit]");for(i=0;i<b.length;i++)remA.call(b[i],"data-nr-lit");b=eqsa.call(c,"style[data-nr-lit-style]");for(i=0;i<b.length;i++)remove.call(b[i]);
setA.call(c,"data-nr-scroll",Math.round(W.scrollX)+","+Math.round(W.scrollY));
var h="<!doctype html>"+outer.call(c);return new Blob([h]).size>MAX?null:h}
function outline(id){var list=qsa.call(D,"[data-nr-lit]"),i,first=null;for(i=0;i<list.length;i++)remA.call(list[i],"data-nr-lit");
if(id===null)return;list=qsa.call(D,"[data-source]");for(i=0;i<list.length;i++)if(getA.call(list[i],"data-source")===id){setA.call(list[i],"data-nr-lit","");first=first||list[i]}
if(!first)return;if(!qsa.call(D,"style[data-nr-lit-style]").length){var css=make.call(D,"style");setA.call(css,"data-nr-lit-style","");css.textContent="${LIT}";append.call(headOf.call(D)||rootOf.call(D),css)}
into.call(first,{block:"center",inline:"nearest"})}
on.call(W,"message",function(e){var d=data.call(e);if(src.call(e)!==P||!d||d.nrArtifact!==CH)return;
if(d.kind==="snapshot?"){var h=null;try{h=drawn()}catch(x){}tell({kind:"snapshot",page:PG,html:h,scroll:[W.scrollX,W.scrollY]})}
else if(d.kind==="outline")outline(typeof d.source==="string"?d.source:null)});
tell({kind:"shown",page:PG})})();`;

/**
 * Preview's script for one load: the channel, the page's path in its folder and the most a page handed over may
 * weigh, written into its text. `channel` must match `CHANNEL`.
 */
export function previewScript(channel: string, page: string, max: number): string {
  if (!CHANNEL.test(channel)) throw new Error("not a channel id");
  // A page's name inside a script's text: `<` written so no name ends the script, and the two line ends JSON keeps.
  const name = JSON.stringify(page).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
  return `(function(){var CH="${channel}",PG=${name},MAX=${Math.floor(max)};${PREVIEW_BODY}})();`;
}

/** The script for one load: the channel written into its text. `channel` must match `CHANNEL`. */
export function editScript(channel: string): string {
  if (!CHANNEL.test(channel)) throw new Error("not a channel id");
  return `(function(){var CH="${channel}";${BODY}})();`;
}
