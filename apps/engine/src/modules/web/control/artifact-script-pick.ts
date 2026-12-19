/**
 * The part of the engine's edit script that picks an element: one outline, one small bar beside it with Ask and
 * Edit words, and the numbered pins the dashboard asks for. It is text joined into `artifact-script.ts`'s one function
 * and uses that function's variables (the prototype functions it took at start, `tell`, `edit`, `canWords`), so it
 * cannot run alone.
 *
 * Under a pointer the outline and the bar follow it, element to element. A click holds them on the element clicked:
 * the pointer moves nothing then, so it reaches the bar whatever it crosses on the way (it used to pick each element
 * it crossed, and the bar went with them). Held, the outline is thicker and the bar ends in a close button; that
 * button, Escape, a click on the page's empty space or Ask lets go, and a click on another element holds that one.
 * A tap holds the same way, so on a touch screen the close button is how the bar is put away.
 *
 * A button that lets go leaves the pointer resting over whatever the bar covered, and a browser says so at once, as a
 * pointer come over it. Picking that would draw an outline in the same instant the person closed one, so the place of
 * the press is kept (`still`) and the pointer is followed again from its first move away from it. Within a pixel is
 * the same place: a press's place is said in whole pixels and a pointer's in parts of one.
 *
 * The bar stands under its element, or over it where no room is left under. The frame's own height is not all a person
 * sees of it: on a phone the dashboard's chat stands along the window's foot, over the frame's. The dashboard says how
 * much of the foot is covered (`covered`), and the bar is laid in what is left: over its element, or right above the
 * chat for an element that is itself under it. From a tablet's width the chat is a card over part of the foot: the
 * dashboard names its columns too, and a bar beside the card is laid by the frame's own height. A pin of an element scrolled out of the frame is not drawn: it stood at
 * the frame's edge, over another element.
 *
 * Ask is drawn until the dashboard says the page has no conversation to collect into (`no-ask`): opened from Files or
 * by its address, an Ask took the press and collected nothing.
 *
 * The pointer come over the dashboard, out of the frame, takes the outline that only followed it (`leave`); a press
 * anywhere on the dashboard lets go of a held one too (`let-go`). Both are the dashboard's words: the frame's document
 * is not told reliably that the pointer left it.
 *
 * The bar names its element by its `data-label` (the artifacts skill asks a page for one on each element a person may
 * point at), else by its tag, and says what it is in: the nearest label around it, else the heading before it. Ask
 * sends those too, with the nearest `data-mid` around an element that has none, so the agent finds a part a script
 * drew by the element in the file that holds it.
 *
 * Everything it draws carries `data-nr-ui`: a pointer over it, or a press on it, is the script's and never picks
 * another element. The bar's top edge is padding, not a gap, so the pointer reaches it from the element it belongs to
 * without crossing another one.
 *
 * None of it is in the page's own tree. It is drawn in a closed shadow root on one element of the script's (`layer`),
 * shown as a popover: the page's styles do not reach into the root, so a rule on every `button` or `div` restyles
 * nothing of the bar, and a popover is drawn in the browser's top layer, over the whole page whatever `z-index` the
 * page gives an element of its own. The one element left in the page's tree takes every property from its own
 * `style`, each marked important, which no rule of the page's sheets outranks. Three things reach it another way,
 * and each is answered there. `all` leaves the writing direction alone, so `style` sets it: a page written right to
 * left drew the bar's buttons in the other order. A `zoom` on the page's own elements multiplies down into the
 * layer whatever the layer's own is, and a page that zooms its body to a twentieth and its content back drew the bar
 * as a dot in a corner of a page that looked as ever: the layer's zoom is set to undo what it stands in (`level`,
 * by a measure taken each time the bar is placed, and at every frame while a bar or a pin is drawn: a rule on
 * `:hover` or an animation of the page's changes it with no script and no event). And the
 * backdrop a popover has is a sheet's to paint, not a `style`'s: the script's rule takes it away from a cascade
 * layer named anew at each load and declared before any of the page's (`start`), which an important rule of the
 * page's cannot outrank, in a layer or not. To a listener on the document, an event from inside the root is the
 * layer's, which carries the mark too.
 *
 * The dashboard may draw the whole frame smaller or larger (its zoom), and says at what scale (`drawn`). What the
 * script draws would shrink with the page: at half the size the bar's words were 6px high and its buttons too small to
 * press. So the layer is zoomed by the inverse (`K`, through the same measure that undoes a page's own zoom), which
 * keeps the bar, the pins and the outline's line at their size on the screen, and each place written into the layer
 * is divided by it, so the outline still lies on its element.
 */

export const PICK = String.raw`
var UI="data-nr-ui",refs=[],cur=null,held=false,still=null,outline=null,bar=null,pinEls=[],low=0,lowL=-1e9,lowR=1e9,lay=null,layHost=null,layRule=null,layZoom=1,K=1,watching=false,asking=true;
var shadow=EP.attachShadow,popUp=HTMLElement.prototype.showPopover,frame=W.requestAnimationFrame;
var LAYER="all:initial!important;display:block!important;position:fixed!important;inset:0 auto auto 0!important;width:0!important;height:0!important;overflow:visible!important;pointer-events:none!important;z-index:2147483647!important;direction:ltr!important;unicode-bidi:isolate!important;";
var coarse=W.matchMedia("(pointer: coarse)").matches,text=DP.createTextNode,up=g(NP,"parentElement"),prev=g(EP,"previousElementSibling");
var OUT="position:fixed;z-index:2147483646;pointer-events:none;box-sizing:border-box;border:2px solid #6d5bd0;border-radius:4px;box-shadow:0 0 0 1px #fff;";
var HELD="border-width:3px;border-color:#5b48d0;box-shadow:0 0 0 1px #fff,0 0 0 5px rgba(91,72,208,.3);";
var PIN="position:fixed;z-index:2147483645;pointer-events:none;width:22px;height:22px;border-radius:11px;background:#5b48d0;color:#fff;font:700 12px/22px system-ui;text-align:center;box-shadow:0 0 0 2px #fff;";
var BAR="position:fixed;z-index:2147483647;pointer-events:auto;padding-top:6px;font:12px system-ui;";
function barCss(){return BAR+"max-width:"+(.92*W.innerWidth/K)+"px;"}
function layer(){if(!lay){var h=make.call(D,"div");setA.call(h,UI,"");setA.call(h,"data-nr-layer","");setA.call(h,"popover","manual");setA.call(h,"style",LAYER);lay=shadow.call(h,{mode:"closed"});layHost=h;
layRule=mk("position:fixed;left:0;top:0;width:100px;height:0;visibility:hidden;pointer-events:none");append.call(lay,layRule);append.call(bodyOf.call(D)||D.documentElement,h);if(popUp)popUp.call(h);level()}return lay}
function off(){var w=box.call(layRule).width;return w>0&&Math.abs(w-100*K)>.01*K?w:0}
function level(){if(!layHost)return;var w=off();if(w){layZoom=layZoom*100*K/w;setA.call(layHost,"style",LAYER+"zoom:"+layZoom+"!important;")}}
function watch(){if(watching)return;watching=true;frame.call(W,function tick(){if(!bar&&!pinEls.length){watching=false;return}if(off())place();frame.call(W,tick)})}
function ui(t){return !!t&&type.call(t)===1&&!!closest.call(t,"["+UI+"]")}
function mk(css,tag,label){var e=make.call(D,tag||"div");setA.call(e,UI,"");setA.call(e,"style",css);if(label)append.call(e,text.call(D,label));return e}
function button(label,css,fn){var b=mk("font:600 12px system-ui;border:0;border-radius:8px;color:#fff;cursor:pointer;padding:0 10px;min-height:"+(coarse?44:28)+"px;"+css,"button",label);setA.call(b,"type","button");on.call(b,"click",fn);return b}
function textOf(el){var s="",l=kids.call(el);for(var i=0;i<l.length;i++){var t=type.call(l[i]);if(t===3)s+=dataGet.call(l[i]);else if(t===1)s+=textOf(l[i])}return s}
function wordsOf(el){return plain(local.call(el)==="img"?getA.call(el,"alt"):textOf(el))}
function plain(t){t=(t||"").replace(/\s+/g," ").trim();return t.length>80?t.slice(0,80):t}
function labelOf(el){return plain(getA.call(el,"data-label")||getA.call(el,"aria-label"))}
function heading(el){for(var a=el,k=0;a&&k<12;a=up.call(a),k++)for(var s=prev.call(a);s;s=prev.call(s))if(/^h[1-6]$/.test(local.call(s)))return plain(textOf(s));return ""}
function about(el){var pa=up.call(el),l=pa?closest.call(pa,"[data-label]"):null,m=pa&&!getA.call(el,"data-mid")?closest.call(pa,"[data-mid]"):null;
return {label:labelOf(el),within:l?plain(getA.call(l,"data-label")):heading(el),withinId:m?getA.call(m,"data-mid"):null}}
function refOf(el){var i=refs.indexOf(el);if(i<0){i=refs.length;refs.push(el)}return "r"+i}
function why(el){if(hasA.call(el,"data-nr-masked"))return "Its words are kept secret here.";if(hasA.call(el,"data-nr-scripted"))return "A script writes its words: ask for a change instead.";return "Not words of the file: ask for a change instead."}
function pickBar(el){var b=mk(barCss()),row=mk("display:flex;flex-wrap:wrap;align-items:center;gap:6px;background:#26233a;color:#fff;border-radius:12px;padding:6px 8px;box-shadow:0 6px 20px rgba(0,0,0,.3)");
var at=about(el),name=at.label?mk("font-weight:600","div",at.label):mk("opacity:.75;font:11px ui-monospace,monospace","div",local.call(el));setA.call(name,"data-nr-name","");append.call(row,name);
if(at.within)append.call(row,mk("opacity:.7","div","in "+at.within));
if(asking)append.call(row,button("Ask","background:#5b48d0",function(e){tell({kind:"ask",ref:refOf(el),id:getA.call(el,"data-mid"),tag:local.call(el),words:wordsOf(el),label:at.label,within:at.within,withinId:at.withinId});if(held)letGo(e)}));
var own=canWords(el);if(own)append.call(row,button("Edit words","background:#3d3a52",function(){edit(el)}));
if(held){var x=button("\u00d7","background:transparent;margin-left:auto;font-size:18px;line-height:1;min-width:"+(coarse?44:28)+"px",letGo);setA.call(x,"aria-label","Close");setA.call(x,"title","Close");setA.call(x,"data-nr-close","");append.call(row,x)}
if(!own)append.call(row,mk("flex-basis:100%;opacity:.8;padding:2px 2px 0","div",why(el)));
setA.call(b,"data-nr-bar","");append.call(b,row);return b}
function place(){level();if(cur&&outline){var r=box.call(cur);setA.call(outline,"style",OUT+(held?HELD:"")+"left:"+r.left/K+"px;top:"+r.top/K+"px;width:"+r.width/K+"px;height:"+r.height/K+"px");
var br=box.call(bar),L=Math.max(4,Math.min(r.left,W.innerWidth-br.width-4)),hit=low&&L<lowR&&L+br.width>lowL,H=W.innerHeight-(hit?low:0),T=r.bottom+br.height>H-4?Math.max(4,r.top-br.height):r.bottom;
if(hit&&r.top<W.innerHeight)T=Math.max(4,Math.min(T,H-br.height-4));
setA.call(bar,"style",barCss()+"left:"+L/K+"px;top:"+T/K+"px")}
for(var i=0;i<pinEls.length;i++){var p=box.call(pinEls[i].at);setA.call(pinEls[i].el,"style",PIN+(p.bottom<0||p.top>W.innerHeight?"display:none;":"")+"left:"+Math.max(2,p.right-11*K)/K+"px;top:"+Math.max(2,p.top-11*K)/K+"px")}}
function show(el){var host=layer();if(bar)remove.call(bar);if(!outline){outline=mk(OUT);append.call(host,outline)}setA.call(outline,"data-nr-outline",held?"held":"");cur=el;bar=pickBar(el);append.call(host,bar);place();watch()}
function letGo(e){held=false;cur=null;still=e&&typeof e.clientX==="number"?[e.clientX,e.clientY]:null;if(bar){remove.call(bar);bar=null}if(outline){remove.call(outline);outline=null}}
function choose(t,hold){if(!t||type.call(t)!==1||ui(t))return;var n=local.call(t);if(n==="html"||n==="body"){if(hold)letGo();return}if(hold){held=true;show(t)}else if(!held&&t!==cur)show(t)}
function pins(list){var host=layer(),i;for(i=0;i<pinEls.length;i++)remove.call(pinEls[i].el);pinEls=[];
for(i=0;i<list.length;i++){var el=/^r[0-9]+$/.test(list[i])?refs[+list[i].slice(1)]:null;if(!el)continue;var pin=mk(PIN,"div",String(i+1));setA.call(pin,"data-nr-pin","");append.call(host,pin);pinEls.push({el:pin,at:el})}place();watch()}
function pickStart(){
on.call(D,"pointerover",function(e){if(coarse||e.pointerType==="touch"||(still&&Math.abs(e.clientX-still[0])<1&&Math.abs(e.clientY-still[1])<1))return;still=null;choose(e.target,false)},true);
var stop=function(e){if(ui(e.target))return;prevent.call(e);e.stopPropagation()};
on.call(D,"click",function(e){stop(e);choose(e.target,true)},true);
on.call(D,"mousedown",function(e){var t=e.target;if(ui(t)||(t&&type.call(t)===1&&closest.call(t,"[contenteditable]")))return;prevent.call(e)},true);
on.call(D,"auxclick",stop,true);on.call(D,"dblclick",stop,true);on.call(D,"submit",stop,true);
on.call(D,"keydown",function(e){var t=e.target;if(e.key==="Escape"&&held&&!ui(t)){letGo();return}if(ui(t)||(t&&type.call(t)===1&&closest.call(t,"[contenteditable]")))return;if(e.key==="Enter"||e.key===" ")prevent.call(e)},true);
on.call(W,"scroll",place,true);on.call(W,"resize",place);
on.call(W,"message",function(e){var d=e.data;if(e.source!==P||!d||d.nrArtifact!==CH)return;if(d.kind==="let-go"||d.kind==="leave"){if(cur&&(d.kind==="let-go"||!held))letGo()}else if(d.kind==="pins"&&Array.isArray(d.refs))pins(d.refs);else if(d.kind==="no-ask"){asking=false;if(cur)show(cur)}else if(d.kind==="covered"&&typeof d.bottom==="number"&&d.bottom>=0&&d.bottom<1e5){var col=function(v,n){return typeof v==="number"&&v>-1e5&&v<1e5?v:n};low=d.bottom;lowL=col(d.left,-1e9);lowR=col(d.right,1e9);place()}
else if(d.kind==="drawn"&&typeof d.scale==="number"&&d.scale>=.2&&d.scale<=4){K=1/d.scale;place()}})}
`;
